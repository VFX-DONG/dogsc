//! Opt-in check of the live capture preview (MJPEG over HTTP): starts the
//! monitor on a display, reads a few preview pictures, reports their size and
//! rate, and keeps nothing. This captures the screen.
//! Usage: cargo run --release --example preview_check -- --capture <display id> [fps]
use dogsc_media::{MediaEngine, MonitorOptions};
use std::{io::{Read, Write}, net::TcpStream, time::{Duration, Instant}};

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) != Some("--capture") {
        return Err("Pass --capture: this captures the screen".into());
    }
    let id = args.get(2).cloned().unwrap_or_else(|| "display:0".into());
    let fps: u32 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(30);
    let mut media = MediaEngine::default();
    let started = Instant::now();
    let status = media.start_monitor(MonitorOptions { source_id: id.clone(), source_kind: "display".into(), region: None, fps, screens: vec![] })?;
    println!("MONITOR {} {}x{} backend {:?} encoder {:?} in {:.0} ms", id, status.width, status.height, status.backend, status.encoder, started.elapsed().as_secs_f64() * 1000.0);
    let address = status.url.trim_start_matches("http://");
    let (host, path) = address.split_once('/').ok_or("bad url")?;
    let mut stream = TcpStream::connect(host).map_err(|e| e.to_string())?;
    write!(stream, "GET /{path} HTTP/1.1\r\nHost: {host}\r\n\r\n").map_err(|e| e.to_string())?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).map_err(|e| e.to_string())?;
    let (mut bytes, mut buf, begun) = (Vec::new(), [0u8; 65536], Instant::now());
    let mut jpegs = Vec::new();
    while jpegs.len() < 20 && begun.elapsed() < Duration::from_secs(5) {
        let n = stream.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 { break; }
        bytes.extend_from_slice(&buf[..n]);
        while let (Some(start), Some(end)) = (bytes.windows(2).position(|w| w == [0xFF, 0xD8]), bytes.windows(2).position(|w| w == [0xFF, 0xD9])) {
            if end > start { jpegs.push(bytes[start..end + 2].to_vec()); }
            bytes.drain(..end + 2);
        }
    }
    let rate = jpegs.len() as f64 / begun.elapsed().as_secs_f64();
    // Size from the JPEG's SOF0 marker.
    let size = jpegs.last().and_then(|j| j.windows(2).position(|w| w == [0xFF, 0xC0]).map(|i| (u16::from_be_bytes([j[i + 7], j[i + 8]]), u16::from_be_bytes([j[i + 5], j[i + 6]]))));
    println!("PREVIEW {} pictures at {rate:.1}/s, last {:?} ({} bytes)", jpegs.len(), size, jpegs.last().map_or(0, Vec::len));
    let after = media.monitor_status().ok_or("no monitor")?;
    println!("CAPTURE {} frames, error {:?}", after.frames, after.error);
    media.stop_monitor()?;
    Ok(())
}
