use std::ffi::{c_void,CString};
use windows::{core::PCSTR,Win32::Graphics::Direct3D::{Fxc::D3DCompile,ID3DBlob}};

pub fn compile_now(source: &str, name: &str, entry: &str, profile: &str) -> Result<Vec<u8>, String> {
    let entry_c = CString::new(entry).unwrap();
    let name_c = CString::new(name).unwrap();
    let profile_c = CString::new(profile).unwrap();
    let (mut code, mut errors) = (None, None);
    let result = unsafe {
        D3DCompile(
            source.as_ptr() as *const c_void,
            source.len(),
            PCSTR(name_c.as_ptr() as *const u8),
            None,
            None,
            PCSTR(entry_c.as_ptr() as *const u8),
            PCSTR(profile_c.as_ptr() as *const u8),
            0,
            0,
            &mut code,
            Some(&mut errors),
        )
    };
    let bytes = |b: &ID3DBlob| unsafe { std::slice::from_raw_parts(b.GetBufferPointer() as *const u8, b.GetBufferSize()).to_vec() };
    if let Err(e) = result {
        let message = errors.as_ref().map(|b| String::from_utf8_lossy(&bytes(b)).into_owned()).unwrap_or_default();
        return Err(format!("Shader {entry}: {e} {message}"));
    }
    Ok(bytes(&code.ok_or("Shader compiled to nothing")?))
}
