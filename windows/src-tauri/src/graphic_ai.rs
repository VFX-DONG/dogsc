//! An explicit, one-shot Chat Completions request. Never inspect a project,
//! log credentials, follow redirects, or return service error bodies.
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    ffi::c_void,
    ptr::{null, null_mut},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::Url;
use windows::{
    core::{w, PCWSTR},
    Win32::Networking::WinHttp::*,
};

#[derive(Deserialize)]
pub struct Request {
    endpoint: String,
    model: String,
    token: String,
    prompt: String,
    consent: bool,
    id: String,
}
#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[tauri::command]
pub fn cancel_graphic_ai(id: String, requests: tauri::State<'_, Requests>) {
    if let Ok(map) = requests.0.lock() {
        if let Some(cancel) = map.get(&id) {
            cancel.store(true, Ordering::Release);
        }
    }
}
#[tauri::command]
pub async fn generate_graphic_ai(
    window: tauri::Window,
    request: Request,
    requests: tauri::State<'_, Requests>,
) -> Result<String, String> {
    if window.label() != "main" || request.id.len() > 64 || request.id.is_empty() {
        return Err("invalid".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    let id = request.id.clone();
    {
        let mut map = requests.0.lock().map_err(|_| "busy")?;
        if map.len() >= 3 || map.contains_key(&id) {
            return Err("busy".into());
        }
        map.insert(id.clone(), cancel.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || send(request, &cancel)).await;
    requests.0.lock().map_err(|_| "busy")?.remove(&id);
    result.map_err(|_| "network")?.map_err(String::from)
}

fn endpoint(r: &Request) -> Result<Url, &'static str> {
    if !r.consent
        || r.endpoint.len() > 1024
        || r.model.trim().is_empty()
        || r.model.len() > 128
        || r.prompt.trim().is_empty()
        || r.prompt.len() > 32768
        || r.token.len() > 4096
        || !r.token.bytes().all(|b| b.is_ascii_graphic())
    {
        return Err("invalid");
    }
    let url = Url::parse(&r.endpoint).map_err(|_| "invalid")?;
    let local = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if !(url.scheme() == "https" || (local && url.scheme() == "http"))
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.path().ends_with("/chat/completions")
    {
        return Err("invalid");
    }
    Ok(url)
}
struct Handle(*mut c_void);
impl Handle {
    fn open(p: *mut c_void) -> Result<Self, &'static str> {
        if p.is_null() {
            Err("network")
        } else {
            Ok(Self(p))
        }
    }
}
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = WinHttpCloseHandle(self.0);
        }
    }
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
fn send(r: Request, cancel: &AtomicBool) -> Result<String, &'static str> {
    let url = endpoint(&r)?;
    let start = Instant::now();
    let check = || {
        if cancel.load(Ordering::Acquire) {
            "cancelled"
        } else if start.elapsed() > Duration::from_secs(75) {
            "timeout"
        } else {
            ""
        }
    };
    let host = wide(url.host_str().ok_or("invalid")?);
    let path = wide(url.path());
    let body =
        json!({"model":r.model,"messages":[{"role":"user","content":r.prompt}],"stream":false})
            .to_string();
    let mut headers =
        String::from("Content-Type: application/json\r\nAccept: application/json\r\n");
    if !r.token.is_empty() {
        headers.push_str(&format!("Authorization: Bearer {}\r\n", r.token));
    }
    let headers: Vec<_> = headers.encode_utf16().collect();
    let mut bytes = Vec::new();
    // All handles are synchronous, thread-local and dropped in reverse order.
    // Lengths are byte counts except the explicitly UTF-16 header slice.
    unsafe {
        let session = Handle::open(WinHttpOpen(
            w!("DogSC"),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        ))?;
        WinHttpSetTimeouts(session.0, 5000, 10000, 10000, 60000).map_err(|_| "network")?;
        let connection = Handle::open(WinHttpConnect(
            session.0,
            PCWSTR(host.as_ptr()),
            url.port_or_known_default().ok_or("invalid")?,
            0,
        ))?;
        let flags = if url.scheme() == "https" {
            WINHTTP_FLAG_SECURE
        } else {
            WINHTTP_OPEN_REQUEST_FLAGS(0)
        };
        let request = Handle::open(WinHttpOpenRequest(
            connection.0,
            w!("POST"),
            PCWSTR(path.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            null(),
            flags,
        ))?;
        let disable =
            WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
        WinHttpSetOption(
            Some(request.0),
            WINHTTP_OPTION_DISABLE_FEATURE,
            Some(&disable.to_ne_bytes()),
        )
        .map_err(|_| "network")?;
        if !check().is_empty() {
            return Err(check());
        }
        WinHttpSendRequest(
            request.0,
            Some(&headers),
            Some(body.as_ptr().cast()),
            body.len() as u32,
            body.len() as u32,
            0,
        )
        .map_err(|_| "network")?;
        WinHttpReceiveResponse(request.0, null_mut()).map_err(|_| "network")?;
        let mut status = 0u32;
        let mut len = 4u32;
        WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            PCWSTR::null(),
            Some((&mut status as *mut u32).cast()),
            &mut len,
            null_mut(),
        )
        .map_err(|_| "network")?;
        if !(200..300).contains(&status) {
            return Err(if matches!(status, 401 | 403) {
                "auth"
            } else {
                "service"
            });
        }
        loop {
            if !check().is_empty() {
                return Err(check());
            }
            let mut buf = [0u8; 8192];
            let mut n = 0;
            WinHttpReadData(request.0, buf.as_mut_ptr().cast(), buf.len() as u32, &mut n)
                .map_err(|_| "network")?;
            if n == 0 {
                break;
            }
            if bytes.len() + n as usize > 131072 {
                return Err("response");
            }
            bytes.extend_from_slice(&buf[..n as usize]);
        }
    }
    let data: Value = serde_json::from_slice(&bytes).map_err(|_| "response")?;
    let reply = data
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .ok_or("response")?;
    if reply.len() > 16384 || (!r.token.is_empty() && reply.contains(&r.token)) {
        return Err("response");
    }
    Ok(reply.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };
    fn request(endpoint: String) -> Request {
        Request {
            endpoint,
            model: "fixture".into(),
            token: "fixture-only".into(),
            prompt: "PUBLIC".into(),
            consent: true,
            id: "test".into(),
        }
    }
    #[test]
    fn graphic_ai_requires_consent_and_safe_destination() {
        for url in [
            "http://example.org/chat/completions",
            "https://a:b@example.org/chat/completions",
            "file:///chat/completions",
            "https://example.org/chat/completions?key=x",
        ] {
            assert!(endpoint(&request(url.into())).is_err());
        }
        let mut r = request("https://example.org/v1/chat/completions".into());
        assert!(endpoint(&r).is_ok());
        r.consent = false;
        assert!(endpoint(&r).is_err());
        r.consent = true;
        r.token = "x\r\nOther: injected".into();
        assert!(endpoint(&r).is_err());
    }
    #[test]
    fn graphic_ai_mock_service_and_redirect() {
        for status in [200, 302, 401] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let r = request(format!(
                "http://{}/v1/chat/completions",
                listener.local_addr().unwrap()
            ));
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let mut raw = Vec::new();
                let mut buf = [0; 4096];
                loop {
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    raw.extend_from_slice(&buf[..n]);
                    if String::from_utf8_lossy(&raw).contains("\"stream\":false}") {
                        break;
                    }
                }
                let raw = String::from_utf8_lossy(&raw);
                assert!(raw.contains("Bearer fixture-only") && raw.contains("PUBLIC"));
                let body = json!({"choices":[{"message":{"content":"{}"}}]}).to_string();
                write!(stream,"HTTP/1.1 {status} Test\r\nLocation: http://127.0.0.1:1/redirect\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
            });
            let result = send(r, &AtomicBool::new(false));
            assert_eq!(
                result,
                match status {
                    200 => Ok("{}".into()),
                    401 => Err("auth"),
                    _ => Err("service"),
                }
            );
            server.join().unwrap();
        }
        assert_eq!(
            send(
                request("http://127.0.0.1:1/chat/completions".into()),
                &AtomicBool::new(true)
            ),
            Err("cancelled")
        );
    }
}
