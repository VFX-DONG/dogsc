//! GPU export pipeline: frames are decoded by the video hardware into D3D11
//! textures, composited by D3D11 shaders (composite.hlsl) and handed to the
//! hardware encoder as NV12 D3D11 textures, never leaving video memory.
//! FFmpeg is loaded at run time from DogSC's media runtime (`load`).
#![cfg(windows)]

use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    os::windows::ffi::OsStrExt,
    path::Path,
};
use windows::{
    core::Interface,
    Win32::{
        Foundation::{CloseHandle, GENERIC_ALL, HANDLE, HMODULE},
        Graphics::{
            Direct3D::{D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST, D3D11_SRV_DIMENSION_TEXTURE2D, D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_11_1},
            Direct3D11::*,
            Dxgi::{Common::*, CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory1, IDXGIResource1, DXGI_ADAPTER_DESC1, DXGI_SHARED_RESOURCE_READ, DXGI_SHARED_RESOURCE_WRITE},
        },
    },
};

pub mod capture;
mod surface;
pub use windows::Win32::Graphics::Direct3D11::ID3D11Texture2D;
pub use surface::Surface;

pub type Result<T> = std::result::Result<T, String>;

/// PCI vendor id of NVIDIA.
pub const NVIDIA: u32 = 0x10DE;

fn win<T>(result: windows::core::Result<T>, what: &str) -> Result<T> {
    result.map_err(|e| format!("{what}: {e}"))
}

unsafe extern "C" {
    fn dg_load(avutil: *const u16, avcodec: *const u16, avformat: *const u16, swscale: *const u16, error: *mut c_char, error_size: c_int) -> c_int;
    fn dg_decoder_open(path: *const c_char, device: *mut c_void, width: *mut c_int, height: *mut c_int, fps: *mut f64, duration: *mut f64, colors: *mut c_int, error: *mut c_char, error_size: c_int) -> *mut c_void;
    fn dg_decoder_next(decoder: *mut c_void, texture: *mut *mut c_void, index: *mut c_int, seconds: *mut f64) -> c_int;
    fn dg_decoder_seek(decoder: *mut c_void, seconds: f64) -> c_int;
    fn dg_decoder_close(decoder: *mut c_void);
    fn dg_encoder_open(path: *const c_char, device: *mut c_void, codec: *const c_char, options: *const c_char, mux_options: *const c_char, width: c_int, height: c_int, fps: c_int, error: *mut c_char, error_size: c_int) -> *mut c_void;
    fn dg_encoder_frame(encoder: *mut c_void, texture: *mut *mut c_void, index: *mut c_int) -> c_int;
    fn dg_encoder_submit(encoder: *mut c_void) -> c_int;
    fn dg_encoder_finish(encoder: *mut c_void) -> c_int;
    fn dg_encoder_free(encoder: *mut c_void);
}

fn error_text(buffer: &[c_char]) -> String {
    unsafe { CStr::from_ptr(buffer.as_ptr()) }.to_string_lossy().into_owned()
}

fn c_path(path: &Path) -> Result<CString> {
    CString::new(path.to_string_lossy().as_bytes()).map_err(|_| "Path contains a NUL character".to_string())
}

/// Load FFmpeg's libraries (avutil, avcodec, avformat, swscale) from `directory`, the
/// folder holding the shared build's DLLs. Safe to call more than once.
pub fn load(directory: &Path) -> Result<()> {
    let find = |prefix: &str| -> Result<Vec<u16>> {
        let entry = std::fs::read_dir(directory)
            .map_err(|e| format!("FFmpeg runtime {}: {e}", directory.display()))?
            .flatten()
            .map(|e| e.path())
            .find(|p| {
                let name = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
                name.starts_with(&format!("{prefix}-")) && name.ends_with(".dll")
            })
            .ok_or_else(|| format!("{prefix} DLL not found in {}", directory.display()))?;
        Ok(entry.as_os_str().encode_wide().chain(Some(0)).collect())
    };
    let (avutil, avcodec, avformat, swscale) = (find("avutil")?, find("avcodec")?, find("avformat")?, find("swscale")?);
    let mut error = [0 as c_char; 256];
    if unsafe { dg_load(avutil.as_ptr(), avcodec.as_ptr(), avformat.as_ptr(), swscale.as_ptr(), error.as_mut_ptr(), error.len() as c_int) } == 0 {
        return Err(error_text(&error));
    }
    Ok(())
}

/// The D3D11 device all stages share: the NVIDIA GPU when there is one,
/// otherwise the hardware adapter with the most video memory.
#[derive(Clone)]
pub struct Gpu {
    pub device: ID3D11Device,
    pub context: ID3D11DeviceContext,
    pub adapter: String,
    pub vendor: u32,
    /// Dedicated video memory, bytes.
    pub video_memory: u64,
    /// Held around a sequence of drawing calls by code that shares the
    /// device across threads (the context's state is the device's).
    pub lock: std::sync::Arc<std::sync::Mutex<()>>,
}

impl Gpu {
    /// The NVIDIA GPU DogSC renders, decodes and encodes on; an error without one.
    pub fn nvidia() -> Result<Self> {
        let gpu = Self::new()?;
        if gpu.vendor != NVIDIA {
            return Err(format!("No NVIDIA graphics card (found {})", gpu.adapter));
        }
        Ok(gpu)
    }

    pub fn new() -> Result<Self> {
        unsafe {
            let factory: IDXGIFactory1 = win(CreateDXGIFactory1(), "DXGI factory")?;
            let mut best: Option<(IDXGIAdapter1, DXGI_ADAPTER_DESC1)> = None;
            let mut index = 0;
            while let Ok(adapter) = factory.EnumAdapters1(index) {
                index += 1;
                let desc = win(adapter.GetDesc1(), "adapter description")?;
                if desc.Flags & 2 != 0 {
                    continue; // software adapter
                }
                let score = |d: &DXGI_ADAPTER_DESC1| ((d.VendorId == 0x10DE) as u64) << 62 | d.DedicatedVideoMemory as u64;
                if best.as_ref().is_none_or(|(_, b)| score(&desc) > score(b)) {
                    best = Some((adapter, desc));
                }
            }
            let (adapter, desc) = best.ok_or("No hardware GPU found")?;
            let name = String::from_utf16_lossy(&desc.Description).trim_end_matches('\0').to_string();
            let (mut device, mut context) = (None, None);
            win(
                D3D11CreateDevice(
                    &adapter,
                    D3D_DRIVER_TYPE_UNKNOWN,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                    Some(&[D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0]),
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                ),
                "D3D11 device",
            )?;
            let device: ID3D11Device = device.ok_or("No D3D11 device")?;
            if let Ok(multithread) = device.cast::<ID3D11Multithread>() {
                let _ = multithread.SetMultithreadProtected(true);
            }
            Ok(Self { device, context: context.ok_or("No D3D11 context")?, adapter: name, vendor: desc.VendorId, video_memory: desc.DedicatedVideoMemory as u64, lock: Default::default() })
        }
    }
}

/// A decoded frame: a slice of the decoder's texture array, valid until the decoder moves on.
pub struct DecodedFrame {
    pub texture: ID3D11Texture2D,
    pub index: u32,
    pub seconds: f64,
}

/// Decoder of the first video stream of a file into D3D11 textures: on the
/// GPU (D3D11VA) for what it decodes, in software otherwise.
pub struct Decoder {
    raw: *mut c_void,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration: f64,
    /// BT.709 matrix (else BT.601) and full range (else limited), as tagged.
    pub bt709: bool,
    pub full_range: bool,
}

impl Decoder {
    pub fn open(gpu: &Gpu, path: &Path) -> Result<Self> {
        let path = c_path(path)?;
        let mut error = [0 as c_char; 256];
        let (mut width, mut height, mut fps, mut duration, mut colors) = (0, 0, 0.0, 0.0, 0);
        let raw = unsafe { dg_decoder_open(path.as_ptr(), gpu.device.as_raw(), &mut width, &mut height, &mut fps, &mut duration, &mut colors, error.as_mut_ptr(), error.len() as c_int) };
        if raw.is_null() {
            return Err(format!("Decoder: {}", error_text(&error)));
        }
        Ok(Self { raw, width: width as u32, height: height as u32, fps, duration, bt709: colors & 1 != 0, full_range: colors & 2 != 0 })
    }

    pub fn next(&mut self) -> Result<Option<DecodedFrame>> {
        let (mut texture, mut index, mut seconds) = (std::ptr::null_mut(), 0, 0.0);
        match unsafe { dg_decoder_next(self.raw, &mut texture, &mut index, &mut seconds) } {
            0 => Ok(None),
            1 => {
                let texture = unsafe { ID3D11Texture2D::from_raw_borrowed(&texture) }.ok_or("Decoder returned no texture")?.clone();
                Ok(Some(DecodedFrame { texture, index: index as u32, seconds }))
            }
            code => Err(format!("Decoding failed ({code})")),
        }
    }

    /// Continue from the keyframe at or before `seconds`.
    pub fn seek(&mut self, seconds: f64) -> Result<()> {
        match unsafe { dg_decoder_seek(self.raw, seconds) } {
            code if code < 0 => Err(format!("Seeking failed ({code})")),
            _ => Ok(()),
        }
    }
}

impl Drop for Decoder {
    fn drop(&mut self) {
        unsafe { dg_decoder_close(self.raw) }
    }
}

/// Hardware encoder writing an MP4 from NV12 D3D11 textures.
pub struct Encoder {
    raw: *mut c_void,
}

impl Encoder {
    /// `options`: encoder options as "key=value:key=value".
    pub fn open(gpu: &Gpu, path: &Path, codec: &str, options: &str, width: u32, height: u32, fps: u32) -> Result<Self> {
        Self::open_with(gpu, path, codec, options, "", width, height, fps)
    }

    /// Like `open`, with options for the MP4 muxer (`mux_options`, e.g.
    /// "movflags=frag_keyframe+empty_moov" for a file readable after a crash).
    #[allow(clippy::too_many_arguments)]
    pub fn open_with(gpu: &Gpu, path: &Path, codec: &str, options: &str, mux_options: &str, width: u32, height: u32, fps: u32) -> Result<Self> {
        let path = c_path(path)?;
        let codec = CString::new(codec).map_err(|e| e.to_string())?;
        let options = CString::new(options).map_err(|e| e.to_string())?;
        let mux_options = CString::new(mux_options).map_err(|e| e.to_string())?;
        let mut error = [0 as c_char; 256];
        let raw = unsafe { dg_encoder_open(path.as_ptr(), gpu.device.as_raw(), codec.as_ptr(), options.as_ptr(), mux_options.as_ptr(), width as c_int, height as c_int, fps as c_int, error.as_mut_ptr(), error.len() as c_int) };
        if raw.is_null() {
            return Err(format!("Hardware encoder: {}", error_text(&error)));
        }
        Ok(Self { raw })
    }

    /// The NV12 texture (and array slice) to render the next frame into.
    pub fn frame(&mut self) -> Result<(ID3D11Texture2D, u32)> {
        let (mut texture, mut index) = (std::ptr::null_mut(), 0);
        let code = unsafe { dg_encoder_frame(self.raw, &mut texture, &mut index) };
        if code < 0 {
            return Err(format!("Encoder frame ({code})"));
        }
        let texture = unsafe { ID3D11Texture2D::from_raw_borrowed(&texture) }.ok_or("Encoder returned no texture")?.clone();
        Ok((texture, index as u32))
    }

    pub fn submit(&mut self) -> Result<()> {
        match unsafe { dg_encoder_submit(self.raw) } {
            code if code < 0 => Err(format!("Encoding failed ({code})")),
            _ => Ok(()),
        }
    }

    pub fn finish(mut self) -> Result<()> {
        let raw = std::mem::replace(&mut self.raw, std::ptr::null_mut());
        match unsafe { dg_encoder_finish(raw) } {
            code if code < 0 => Err(format!("Finishing the file failed ({code})")),
            _ => Ok(()),
        }
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        if !self.raw.is_null() {
            unsafe { dg_encoder_free(self.raw) }
        }
    }
}

// ---- Textures -----------------------------------------------------------------

impl Gpu {
    /// An R8G8B8A8 texture to render into (an `Output::Rgba`) and copy from.
    pub fn render_target(&self, width: u32, height: u32) -> Result<ID3D11Texture2D> {
        texture(self, width, height, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_FLAG(D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0), None)
    }

    /// The pixels of an R8G8B8A8 texture, row by row (waits for the GPU).
    pub fn read_rgba(&self, source: &ID3D11Texture2D) -> Result<Vec<u8>> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { source.GetDesc(&mut desc) };
        let staging_desc = D3D11_TEXTURE2D_DESC {
            Usage: D3D11_USAGE_STAGING,
            BindFlags: 0,
            CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
            MiscFlags: 0,
            MipLevels: 1,
            ArraySize: 1,
            ..desc
        };
        let mut staging = None;
        win(unsafe { self.device.CreateTexture2D(&staging_desc, None, Some(&mut staging)) }, "staging texture")?;
        let staging = staging.ok_or("No staging texture")?;
        let row = (desc.Width * 4) as usize;
        let mut pixels = vec![0u8; row * desc.Height as usize];
        unsafe {
            self.context.CopyResource(&staging, source);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            win(self.context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)), "map staging texture")?;
            for y in 0..desc.Height as usize {
                let from = (mapped.pData as *const u8).add(y * mapped.RowPitch as usize);
                std::ptr::copy_nonoverlapping(from, pixels[y * row..].as_mut_ptr(), row);
            }
            self.context.Unmap(&staging, 0);
        }
        Ok(pixels)
    }
}

fn texture(gpu: &Gpu, width: u32, height: u32, format: DXGI_FORMAT, bind: D3D11_BIND_FLAG, data: Option<(&[u8], u32)>) -> Result<ID3D11Texture2D> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: width,
        Height: height,
        MipLevels: 1,
        ArraySize: 1,
        Format: format,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: D3D11_USAGE_DEFAULT,
        BindFlags: bind.0 as u32,
        ..Default::default()
    };
    let initial = data.map(|(bytes, pitch)| D3D11_SUBRESOURCE_DATA { pSysMem: bytes.as_ptr() as *const c_void, SysMemPitch: pitch, SysMemSlicePitch: 0 });
    let mut out = None;
    win(unsafe { gpu.device.CreateTexture2D(&desc, initial.as_ref().map(|d| d as *const _), Some(&mut out)) }, "texture")?;
    out.ok_or_else(|| "No texture".into())
}

fn view(gpu: &Gpu, texture: &ID3D11Texture2D, format: DXGI_FORMAT) -> Result<ID3D11ShaderResourceView> {
    let desc = D3D11_SHADER_RESOURCE_VIEW_DESC {
        Format: format,
        ViewDimension: D3D11_SRV_DIMENSION_TEXTURE2D,
        Anonymous: D3D11_SHADER_RESOURCE_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_SRV { MostDetailedMip: 0, MipLevels: 1 } },
    };
    let mut out = None;
    win(unsafe { gpu.device.CreateShaderResourceView(texture, Some(&desc), Some(&mut out)) }, "shader view")?;
    out.ok_or_else(|| "No shader view".into())
}

fn target(gpu: &Gpu, texture: &ID3D11Texture2D, format: DXGI_FORMAT, index: u32) -> Result<ID3D11RenderTargetView> {
    let mut desc = D3D11_TEXTURE2D_DESC::default();
    unsafe { texture.GetDesc(&mut desc) };
    let view_desc = if desc.ArraySize > 1 {
        D3D11_RENDER_TARGET_VIEW_DESC {
            Format: format,
            ViewDimension: D3D11_RTV_DIMENSION_TEXTURE2DARRAY,
            Anonymous: D3D11_RENDER_TARGET_VIEW_DESC_0 { Texture2DArray: D3D11_TEX2D_ARRAY_RTV { MipSlice: 0, FirstArraySlice: index, ArraySize: 1 } },
        }
    } else {
        D3D11_RENDER_TARGET_VIEW_DESC {
            Format: format,
            ViewDimension: D3D11_RTV_DIMENSION_TEXTURE2D,
            Anonymous: D3D11_RENDER_TARGET_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_RTV { MipSlice: 0 } },
        }
    };
    let mut out = None;
    win(unsafe { gpu.device.CreateRenderTargetView(texture, Some(&view_desc), Some(&mut out)) }, "render target")?;
    out.ok_or_else(|| "No render target".into())
}

/// Decoding on a device of its own: creating a hardware decoder holds its
/// device for tens of milliseconds, which on the drawing device would stall
/// a frame. Each picture crosses to the drawing device through a small ring
/// of textures shared by both (many shared textures make the driver stall
/// now and then): written on the decoding device, copied out on the drawing
/// device. Two shared fences order it without waiting here: a slot is copied
/// out after it was written, and written again after it was copied out.
pub struct Link {
    decode: Gpu,
    /// Signalled by the decoding device when a slot is written.
    written: (ID3D11Fence, ID3D11Fence),
    /// Signalled by the drawing device when a slot is copied out.
    copied: (ID3D11Fence, ID3D11Fence),
    /// Slots: the texture as the drawing and the decoding device see it, and
    /// the `copied` value after which it is free again.
    ring: Vec<(ID3D11Texture2D, ID3D11Texture2D, u64)>,
    size: (u32, u32),
    /// Pictures sent, and `copied` values signalled.
    sent: u64,
}

/// Slots in a link's ring.
const RING: usize = 4;

/// A fence of `from` shared with `to`: (as `from` sees it, as `to` does).
fn shared_fence(from: &Gpu, to: &Gpu) -> Result<(ID3D11Fence, ID3D11Fence)> {
    unsafe {
        let device: ID3D11Device5 = win(from.device.cast(), "device")?;
        let mut fence: Option<ID3D11Fence> = None;
        win(device.CreateFence(0, D3D11_FENCE_FLAG_SHARED, &mut fence), "fence")?;
        let fence = fence.ok_or("No fence")?;
        let handle = win(fence.CreateSharedHandle(None, GENERIC_ALL.0, None), "shared fence")?;
        let device: ID3D11Device5 = win(to.device.cast(), "device")?;
        let mut opened: Option<ID3D11Fence> = None;
        let result = device.OpenSharedFence(handle, &mut opened);
        let _ = CloseHandle(handle);
        win(result, "open shared fence")?;
        Ok((fence, opened.ok_or("No shared fence")?))
    }
}

/// An NV12 texture made on `owner` and opened on `other`: (owner's, other's).
fn shared_picture(owner: &Gpu, other: &Gpu, width: u32, height: u32) -> Result<(ID3D11Texture2D, ID3D11Texture2D)> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: width,
        Height: height,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_NV12,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: D3D11_USAGE_DEFAULT,
        BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32,
        MiscFlags: (D3D11_RESOURCE_MISC_SHARED_NTHANDLE.0 | D3D11_RESOURCE_MISC_SHARED.0) as u32,
        ..Default::default()
    };
    unsafe {
        let mut texture = None;
        win(owner.device.CreateTexture2D(&desc, None, Some(&mut texture)), "shared picture")?;
        let texture: ID3D11Texture2D = texture.ok_or("No shared picture")?;
        let resource: IDXGIResource1 = win(texture.cast(), "shared picture")?;
        let handle: HANDLE = win(resource.CreateSharedHandle(None, DXGI_SHARED_RESOURCE_READ.0 | DXGI_SHARED_RESOURCE_WRITE.0, None), "shared picture handle")?;
        let device: ID3D11Device1 = win(other.device.cast(), "device")?;
        let opened: windows::core::Result<ID3D11Texture2D> = device.OpenSharedResource1(handle);
        let _ = CloseHandle(handle);
        Ok((texture, win(opened, "open shared picture")?))
    }
}

impl Link {
    /// Pictures decoded on `decode` (another device on the same graphics
    /// card) for drawing on `render`.
    pub fn new(render: &Gpu, decode: Gpu) -> Result<Self> {
        Ok(Self { written: shared_fence(&decode, render)?, copied: shared_fence(render, &decode)?, decode, ring: Vec::new(), size: (0, 0), sent: 0 })
    }

    /// The device the pictures are decoded on.
    pub fn decode_gpu(&self) -> &Gpu {
        &self.decode
    }

    /// Give the decoding device back (for another file).
    pub fn into_decode_gpu(self) -> Gpu {
        self.decode
    }

    /// Copy `frame` (decoded on the decoding device) into `source` (on `render`).
    pub fn upload(&mut self, render: &Gpu, source: &Source, frame: &DecodedFrame) -> Result<()> {
        let (width, height) = (source.width & !1, source.height & !1);
        if self.size != (width, height) {
            self.ring = (0..RING).map(|_| shared_picture(render, &self.decode, width, height).map(|(r, d)| (r, d, 0))).collect::<Result<_>>()?;
            self.size = (width, height);
        }
        let slot = (self.sent % RING as u64) as usize;
        self.sent += 1;
        let n = self.sent;
        let (on_render, on_decode, free_after) = &self.ring[slot];
        let region = D3D11_BOX { left: 0, top: 0, front: 0, right: width, bottom: height, back: 1 };
        unsafe {
            let decode: ID3D11DeviceContext4 = win(self.decode.context.cast(), "decoding context")?;
            win(decode.Wait(&self.copied.1, *free_after), "fence wait")?;
            self.decode.context.CopySubresourceRegion(on_decode, 0, 0, 0, 0, &frame.texture, frame.index, Some(&region));
            win(decode.Signal(&self.written.0, n), "fence signal")?;
            self.decode.context.Flush();
            let draw: ID3D11DeviceContext4 = win(render.context.cast(), "drawing context")?;
            win(draw.Wait(&self.written.1, n), "fence wait")?;
            render.context.CopySubresourceRegion(&source.texture, 0, 0, 0, 0, on_render, 0, Some(&region));
            win(draw.Signal(&self.copied.0, n), "fence signal")?;
            render.context.Flush();
        }
        self.ring[slot].2 = n;
        Ok(())
    }
}

/// A video source's current picture: a shader-readable NV12 copy of a decoded
/// frame (decoder arrays cannot be read by shaders).
pub struct Source {
    texture: ID3D11Texture2D,
    luma: ID3D11ShaderResourceView,
    chroma: ID3D11ShaderResourceView,
    pub width: u32,
    pub height: u32,
    /// How to read the pictures: BT.709 (else BT.601), full range (else limited).
    pub bt709: bool,
    pub full_range: bool,
    pub rgba: Option<ID3D11ShaderResourceView>,
    pub clip: [f32; 4],
    pub corner_radius: f32,
    pub rotation: f32,
    pub card: Option<SpriteCard>,
    pub opacity: f32,
}

impl Source {
    /// A child compositor's premultiplied texture; no readback or movie encoding.
    pub fn from_render_texture(gpu: &Gpu, image: &ID3D11Texture2D, width: u32, height: u32) -> Result<Self> {
        let mut source = Self::new(gpu, width, height)?;
        source.rgba = Some(view(gpu, image, DXGI_FORMAT_R8G8B8A8_UNORM)?);
        Ok(source)
    }
    pub fn from_rgba(gpu: &Gpu, width:u32, height:u32, pixels:&[u8]) -> Result<Self> {
        let mut source=Self::new(gpu,width,height)?;
        let image=texture(gpu,width,height,DXGI_FORMAT_R8G8B8A8_UNORM,D3D11_BIND_SHADER_RESOURCE,Some((&premultiply(pixels),width*4)))?;
        source.rgba=Some(view(gpu,&image,DXGI_FORMAT_R8G8B8A8_UNORM)?);
        Ok(source)
    }

    pub fn new(gpu: &Gpu, width: u32, height: u32) -> Result<Self> {
        let texture = texture(gpu, width, height, DXGI_FORMAT_NV12, D3D11_BIND_SHADER_RESOURCE, None)?;
        Ok(Self { luma: view(gpu, &texture, DXGI_FORMAT_R8_UNORM)?, chroma: view(gpu, &texture, DXGI_FORMAT_R8G8_UNORM)?, texture, width, height, bt709: true, full_range: false, rgba: None, clip: [0.0,0.0,1.0,1.0], rotation: 0.0, corner_radius: 0.0, card:None, opacity:1.0 })
    }

    /// Take the decoded frame (a GPU copy).
    pub fn upload(&self, gpu: &Gpu, frame: &DecodedFrame) {
        let region = D3D11_BOX { left: 0, top: 0, front: 0, right: self.width & !1, bottom: self.height & !1, back: 1 };
        unsafe { gpu.context.CopySubresourceRegion(&self.texture, 0, 0, 0, 0, &frame.texture, frame.index, Some(&region)) };
    }
}

// ---- Composition -------------------------------------------------------------

/// Mirrors the `Frame` constant buffer in composite.hlsl.
#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq)]
struct Constants {
    output: [f32; 4],
    screen: [f32; 4],
    crop: [f32; 4],
    window: [f32; 4],
    border_color: [f32; 4],
    shadow: [f32; 4],
    misc: [f32; 4],
    cursor_rect: [f32; 4],
    cursor_frost: [f32; 4],
    cursor_tint: [f32; 4],
    layers: [[f32; 4]; MAX_LAYERS],
    layer_texels: [[f32; 4]; MAX_LAYERS],
    /// Per layer: BT.709 matrix, full range.
    layer_colors: [[f32; 4]; MAX_LAYERS],
    layer_clip: [[f32; 4]; MAX_LAYERS],
    layer_shape: [[f32; 4]; MAX_LAYERS],
    layer_card: [f32;4],
    layer_shadow: [f32;4],
    layer_border: [f32;4],
    blur: [f32; 4],
    /// Output pixel → pixel before the screen motion (rows of a homography).
    warp: [[f32; 4]; 3],
    /// Motion opacity, window chrome shown, motion on, sprite count.
    extra: [f32; 4],
    /// Per sprite: centre x, y, width, height (output pixels).
    sprites: [[f32; 4]; SPRITES_PER_PASS],
    /// Per sprite: cos and sin of its rotation, opacity.
    sprite_params: [[f32; 4]; SPRITES_PER_PASS],
    focus_a: [f32; 4],
    focus_b: [f32; 4],
    focus_c: [f32; 4],
    focus_d: [f32; 4],
    redactions: [[f32; 4]; MAX_REDACTIONS],
    redaction_params: [[f32; 4]; MAX_REDACTIONS],
    region: [f32; 4],
    camera_rect: [f32; 4],
    camera_params: [f32; 4],
    camera_texels: [f32; 4],
    camera_colors: [f32; 4],
    /// Per sprite: corner radius, border width, shadow opacity, shadow sigma (output px).
    sprite_style: [[f32; 4]; SPRITES_PER_PASS],
    /// Per sprite: shadow offset x, y (before its rotation), styled card.
    sprite_shadow: [[f32; 4]; SPRITES_PER_PASS],
    /// Per sprite: border colour (straight rgb, alpha).
    sprite_border: [[f32; 4]; SPRITES_PER_PASS],
    /// Screen hidden, camera hidden, blurred canvas ready, blurred camera ready.
    backdrop: [f32; 4],
    backdrop_tone: [f32; 4],
    camera_content: [f32; 4],
    /// Border width, shadow opacity, sigma, offset y.
    camera_style: [f32; 4],
    /// The frame's insets around the content: top, right, bottom, left.
    frame_insets: [f32; 4],
    /// The framed card's outer corner radius.
    frame_shape: [f32; 4],
    background_kind: [f32; 4],
    background_extra: [f32; 4],
    bg_texels: [f32; 4],
    bg_colors: [f32; 4],
    bg_fill: [f32; 4],
}

/// What is under the screen (macOS canvas backgrounds).
#[derive(Clone, Copy)]
pub enum Background<'a> {
    Transparent { checkerboard: bool },
    /// The picture set with `Renderer::set_background`.
    Picture,
    /// The tile set with `set_pattern_tile`, `tile` output pixels large,
    /// repeated from the canvas' bottom-left corner moved by `offset`
    /// (right and up), over `color`.
    Pattern { color: [f32; 3], tile: f32, offset: [f32; 2] },
    /// The drifting aurora at `time` seconds.
    Aurora { time: f32, scale: f32, opacity: f32 },
    /// A video picture: its visible part `fill` (fractions of it) filling the
    /// canvas, blurred by `blur` (Gaussian sigma, output pixels).
    Video { source: &'a Source, fill: [f32; 4], blur: f32 },
}

/// The camera picture-in-picture (macOS): `content` (the visible part of the
/// camera picture, fractions of it) in a rectangle `rect` (output pixels)
/// rounded by `radius`, a white `border` ring outside it and a blurred shadow.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Camera {
    pub rect: [f32; 4],
    pub radius: f32,
    pub border: f32,
    /// Opacity, Gaussian sigma and downward offset (output pixels).
    pub shadow: Option<(f32, f32, f32)>,
    pub content: [f32; 4],
    pub opacity: f32,
    pub mirrored: bool,
}

/// Redactions one frame can draw.
pub const MAX_REDACTIONS: usize = 16;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum RedactionStyle {
    Black,
    /// Averages over a grid of `columns` × `rows` cells.
    Pixelate { columns: u32, rows: u32 },
    /// Gaussian sigma in plane pixels.
    Blur(f32),
    /// Leaves the area as it is and darkens everything else (the whole
    /// picture under the camera) by `dimming`.
    Spotlight { dimming: f32 },
    /// Crisp optical magnifier loupe resampling the underlying plane at `zoom`x.
    Magnifier { zoom: f32 },
}

/// A patch over the video layers (under the cursor), `rect` in plane pixels,
/// rounded by `radius` plane pixels (pixelation stays square).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Redaction {
    pub rect: [f32; 4],
    pub style: RedactionStyle,
    pub opacity: f32,
    pub radius: f32,
}

/// What stickers do to the picture behind them: hide the screen or camera
/// (0...1), blur the picture under the camera or the camera (sigma, output px).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Backdrop {
    pub screen_hidden: f32,
    pub camera_hidden: f32,
    pub screen_blur: f32,
    pub camera_blur: f32,
    pub dimming: f32,
}

/// A styled sticker card: the picture in a rounded rectangle with a border
/// ring and a blurred rounded shadow (output pixels).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpriteCard {
    pub flip: [bool;2],
    pub radius: f32,
    pub border: f32,
    /// Straight rgb and alpha.
    pub border_color: [f32; 4],
    pub shadow_opacity: f32,
    pub shadow_sigma: f32,
    /// Before the card's rotation.
    pub shadow_offset: [f32; 2],
}

/// The focus effect (macOS spotlight focus): outside a radial or linear
/// clear region of the screen, the canvas under the camera and stickers is
/// blurred and darkened, across a linear feather. The region follows the
/// screen's zoom and 3D motion.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Focus {
    /// Center as fractions of the screen rectangle.
    pub center: [f32; 2],
    /// Clear radius (radial/rect/ellipse) or half-width (linear), in output pixels.
    pub radius: f32,
    pub feather: f32,
    /// Shape mode: 0 = radial circle, 1 = linear band, 2 = rounded rectangle, 3 = wide ellipse.
    pub shape: u8,
    pub angle: f32,
    pub amount: f32,
    pub dimming: f32,
    pub blur: f32,
}

/// Sprites drawn per pass; a frame draws any number, in passes.
const SPRITES_PER_PASS: usize = 8;
/// Video layers (displays of a screen group) one frame can draw.
pub const MAX_LAYERS: usize = 16;

/// Shader resource slots, as composite.hlsl declares them.
mod slot {
    pub const LUMA: u32 = 0;
    pub const CHROMA: u32 = 16;
    pub const CURSOR: u32 = 32;
    pub const BACKGROUND: u32 = 33;
    pub const SHADOW: u32 = 34;
    pub const BLUR_SOURCE: u32 = 35;
    pub const COMPOSED: u32 = 36;
    pub const CHROME: u32 = 37;
    pub const SPRITES: u32 = 38;
    pub const FOCUS_BLURRED: u32 = 46;
    pub const BLUR_SOURCE4: u32 = 47;
    pub const REDACTIONS: u32 = 48;
    pub const SCALE: u32 = 64;
    pub const CAMERA_LUMA: u32 = 65;
    pub const CAMERA_CHROMA: u32 = 66;
    pub const BACKDROP_BLURRED: u32 = 67;
    pub const CAMERA_BLURRED: u32 = 68;
    pub const PATTERN: u32 = 69;
    pub const BG_LUMA: u32 = 70;
    pub const BG_CHROMA: u32 = 71;
}

/// An image drawn over the finished canvas, centred on `center`, `size` output
/// pixels large, turned clockwise by `rotation` radians.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sprite {
    /// The texture set with `Renderer::set_sprite`.
    pub slot: usize,
    pub center: [f32; 2],
    pub size: [f32; 2],
    pub rotation: f32,
    pub opacity: f32,
    /// A sticker's card styling; None draws the picture as it is.
    pub card: Option<SpriteCard>,
    /// Vertical wipe boundary in output pixels. True keeps the left side.
    pub wipe: Option<(f32, bool)>,
}

/// A drop shadow: the screen's shape, offset, blurred and darkened.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shadow {
    /// Offset in output pixels.
    pub offset: [f32; 2],
    pub opacity: f32,
    /// Gaussian sigma in output pixels.
    pub sigma: f32,
}

/// One output frame. Plane rectangles are in project plane pixels; `screen`
/// is in output pixels.
pub struct Frame<'a> {
    /// Screen content rectangle in the output (before the border ring).
    pub screen: [f32; 4],
    /// Canvas crop on the plane.
    pub crop: [f32; 4],
    /// Zoom window inside the crop (plane pixels, sub-pixel).
    pub window: [f32; 4],
    pub radius: f32,
    pub border_width: f32,
    pub border_color: [f32; 4],
    pub shadow: Option<Shadow>,
    /// Video layers, bottom to top, with their rectangle on the plane (at most 4).
    pub layers: Vec<(&'a Source, [f32; 4])>,
    /// Cursor sprite rectangle in output pixels before the screen motion,
    /// over the screen and its chrome (sprite set with `set_cursor`).
    pub cursor: Option<[f32; 4]>,
    pub cursor_frost: [f32; 4],
    pub cursor_tint: [f32; 4],
    /// Draw the frame chrome set with `set_chrome` under the screen content,
    /// across the framed card.
    pub chrome: bool,
    /// The frame around the content (output pixels before the motion): top,
    /// right, bottom, left, and the framed card's outer corner radius. The
    /// border and shadow follow the framed card.
    pub insets: [f32; 4],
    pub outer_radius: f32,
    pub background: Background<'a>,
    /// 3D screen motion: where the screen's corners (clockwise from top left)
    /// land in the output, moving its shadow and border with it, and its opacity.
    pub motion: Option<Motion>,
    /// Drawn last, in order (any number).
    pub sprites: Vec<Sprite>,
    pub focus: Option<Focus>,
    /// At most `MAX_REDACTIONS`, in order.
    pub redactions: Vec<Redaction>,
    /// Over the canvas, under the sprites.
    pub camera: Option<(&'a Source, Camera)>,
    pub backdrop: Backdrop,
}
impl<'a> Frame<'a> {
    /// An undecorated video plane, used before parent effects and overlays.
    pub fn video_plane(layers: Vec<(&'a Source, [f32; 4])>, plane: (u32,u32), output: (u32,u32)) -> Self {
        Self { layers, screen:[0.0,0.0,output.0 as f32,output.1 as f32],
            crop:[0.0,0.0,plane.0 as f32,plane.1 as f32], window:[0.0,0.0,plane.0 as f32,plane.1 as f32],
            radius:0.0,border_width:0.0,border_color:[0.0;4],shadow:None,cursor:None,cursor_frost:[0.0;4],cursor_tint:[0.0;4],
            chrome:false,insets:[0.0;4],outer_radius:0.0,background:Background::Transparent{checkerboard:false},
            motion:None,sprites:Vec::new(),focus:None,redactions:Vec::new(),camera:None,backdrop:Backdrop::default() }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Motion {
    pub corners: [[f64; 2]; 4],
    pub opacity: f32,
}

/// The homography taking the unit square's corners (0,0), (1,0), (1,1), (0,1)
/// to `q` (Heckbert's square-to-quad), as a row-major 3×3 matrix.
fn square_to_quad(q: [[f64; 2]; 4]) -> [[f64; 3]; 3] {
    let [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
    let (sx, sy) = (x0 - x1 + x2 - x3, y0 - y1 + y2 - y3);
    let (g, h) = if sx.abs() < 1e-12 && sy.abs() < 1e-12 {
        (0.0, 0.0)
    } else {
        let (dx1, dx2, dy1, dy2) = (x1 - x2, x3 - x2, y1 - y2, y3 - y2);
        let det = dx1 * dy2 - dx2 * dy1;
        ((sx * dy2 - dx2 * sy) / det, (dx1 * sy - sx * dy1) / det)
    };
    [[x1 - x0 + g * x1, x3 - x0 + h * x3, x0], [y1 - y0 + g * y1, y3 - y0 + h * y3, y0], [g, h, 1.0]]
}

fn multiply(a: [[f64; 3]; 3], b: [[f64; 3]; 3]) -> [[f64; 3]; 3] {
    std::array::from_fn(|i| std::array::from_fn(|j| (0..3).map(|k| a[i][k] * b[k][j]).sum()))
}

fn invert(m: [[f64; 3]; 3]) -> Option<[[f64; 3]; 3]> {
    let c = |i: usize, j: usize| m[(i + 1) % 3][(j + 1) % 3] * m[(i + 2) % 3][(j + 2) % 3] - m[(i + 1) % 3][(j + 2) % 3] * m[(i + 2) % 3][(j + 1) % 3];
    let det = m[0][0] * c(0, 0) + m[0][1] * c(0, 1) + m[0][2] * c(0, 2);
    (det.abs() > 1e-12).then(|| std::array::from_fn(|i| std::array::from_fn(|j| c(j, i) / det)))
}

/// Output pixel → pixel before the motion, for a screen at `rect` moved to `corners`.
fn motion_warp(rect: [f32; 4], corners: [[f64; 2]; 4]) -> Option<[[f64; 3]; 3]> {
    let [x, y, w, h] = rect.map(|v| v as f64);
    // Before the motion: pixel → unit square of the screen; then square → corners.
    let to_unit = [[1.0 / w, 0.0, -x / w], [0.0, 1.0 / h, -y / h], [0.0, 0.0, 1.0]];
    invert(multiply(square_to_quad(corners), to_unit))
}

mod shader_compiler;
use shader_compiler::compile_now;
include!(concat!(env!("OUT_DIR"),"/composite_shaders.rs"));

/// `entry` of the HLSL `source` (named `name` in errors), cached on disk.
fn compile_from(source: &str, name: &str, entry: &str, profile: &str) -> Result<Vec<u8>> {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    (source, entry, profile).hash(&mut hasher);
    let cache = std::env::temp_dir().join("dogsc-shaders").join(format!("{entry}-{:016x}.cso", hasher.finish()));
    if let Ok(code) = std::fs::read(&cache) {
        if !code.is_empty() {
            return Ok(code);
        }
    }
    let code = compile_now(source, name, entry, profile)?;
    if std::fs::create_dir_all(cache.parent().unwrap()).is_ok() {
        // Written aside and renamed, so a reader never sees half a file.
        let part = cache.with_extension(format!("{}.part", std::process::id()));
        if std::fs::write(&part, &code).is_ok() && std::fs::rename(&part, &cache).is_err() {
            let _ = std::fs::remove_file(&part);
        }
    }
    Ok(code)
}

struct Plane {
    texture: ID3D11Texture2D,
    target: ID3D11RenderTargetView,
    view: ID3D11ShaderResourceView,
    width: u32,
    height: u32,
}

impl Plane {
    fn new(gpu: &Gpu, width: u32, height: u32, format: DXGI_FORMAT) -> Result<Self> {
        let texture = texture(gpu, width, height, format, D3D11_BIND_FLAG(D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0), None)?;
        Ok(Self { target: target(gpu, &texture, format, 0)?, view: view(gpu, &texture, format)?, texture, width, height })
    }
}

fn premultiply(rgba: &[u8]) -> Vec<u8> {
    rgba.chunks_exact(4)
        .flat_map(|p| {
            let a = p[3] as u32;
            [(p[0] as u32 * a / 255) as u8, (p[1] as u32 * a / 255) as u8, (p[2] as u32 * a / 255) as u8, p[3]]
        })
        .collect()
}

/// Where a rendered frame goes.
pub enum Output<'a> {
    /// A slice of an NV12 texture array (the encoder's frames), BT.709 limited range.
    Nv12(&'a ID3D11Texture2D, u32),
    /// An R8G8B8A8 texture of the renderer's size (a swap chain's back buffer).
    Rgba(&'a ID3D11Texture2D),
}

/// Renders frames into encoder textures or onto the screen.
pub struct Renderer {
    transition: ID3D11PixelShader,
    width: u32,
    height: u32,
    vertex: ID3D11VertexShader,
    mask: ID3D11PixelShader,
    blur: ID3D11PixelShader,
    base: ID3D11PixelShader,
    blur4: ID3D11PixelShader,
    /// The canvas at a working size and its blur (two passes), for the focus effect.
    focus_planes: Option<(Plane, Plane, Plane)>,
    /// The canvas under the camera, and the camera, at the working size and
    /// blurred (two passes), behind stickers.
    backdrop_planes: Option<(Plane, Plane, Plane)>,
    camera_planes: Option<(Plane, Plane, Plane)>,
    precamera: ID3D11PixelShader,
    camera_pass: ID3D11PixelShader,
    /// The background video at the output (or, blurred, the working) size.
    video_pass: ID3D11PixelShader,
    video_planes: Option<(Plane, Plane, Plane)>,
    /// A pattern background's tile.
    pattern: Option<ID3D11ShaderResourceView>,
    wrap_sampler: ID3D11SamplerState,
    /// Per redaction: its rectangle at a reduced size, then blurred (two passes).
    redaction_planes: [Option<(Plane, Plane, Plane)>; MAX_REDACTIONS],
    region: ID3D11PixelShader,
    scale: ID3D11PixelShader,
    sprite_pass: ID3D11PixelShader,
    /// Premultiplied "over": sprite passes onto the finished frame.
    over: ID3D11BlendState,
    /// Shader views of finished frames `blit` scales from.
    blit_sources: std::collections::HashMap<usize, ID3D11ShaderResourceView>,
    composite: ID3D11PixelShader,
    luma: ID3D11PixelShader,
    chroma: ID3D11PixelShader,
    sampler: ID3D11SamplerState,
    /// Transparent outside the texture: smooth sprite edges.
    border_sampler: ID3D11SamplerState,
    constants: ID3D11Buffer,
    background: ID3D11ShaderResourceView,
    cursor: Option<(ID3D11Texture2D, ID3D11ShaderResourceView, u32)>,
    chrome: Option<ID3D11ShaderResourceView>,
    sprites: Vec<Option<(ID3D11Texture2D, ID3D11ShaderResourceView, u32, u32)>>,
    composed: Plane,
    shadow_mask: Plane,
    shadow_temp: Plane,
    shadow_blurred: Plane,
    /// The constants the shadow was last drawn for.
    shadow_for: Option<Constants>,
    targets: std::collections::HashMap<(usize, u32), (ID3D11RenderTargetView, ID3D11RenderTargetView)>,
}

impl Renderer {
    /// `background`: the output-sized RGBA background, drawn once.
    pub fn new(gpu: &Gpu, width: u32, height: u32, background: &[u8]) -> Result<Self> {
        if background.len() != (width * height * 4) as usize {
            return Err("Background must be width × height RGBA".into());
        }
        let device = &gpu.device;
        let pixel = |entry: &str| -> Result<ID3D11PixelShader> {
            let code = code_of(entry)?;
            let mut shader = None;
            win(unsafe { device.CreatePixelShader(code, None, Some(&mut shader)) }, entry)?;
            shader.ok_or_else(|| "No shader".into())
        };
        let code = code_of("vs_main")?;
        let mut vertex = None;
        win(unsafe { device.CreateVertexShader(code, None, Some(&mut vertex)) }, "vertex shader")?;
        let mut sampler = None;
        win(
            unsafe {
                device.CreateSamplerState(
                    &D3D11_SAMPLER_DESC {
                        Filter: D3D11_FILTER_MIN_MAG_MIP_LINEAR,
                        AddressU: D3D11_TEXTURE_ADDRESS_CLAMP,
                        AddressV: D3D11_TEXTURE_ADDRESS_CLAMP,
                        AddressW: D3D11_TEXTURE_ADDRESS_CLAMP,
                        MaxLOD: f32::MAX,
                        ..Default::default()
                    },
                    Some(&mut sampler),
                )
            },
            "sampler",
        )?;
        let mut border_sampler = None;
        win(
            unsafe {
                device.CreateSamplerState(
                    &D3D11_SAMPLER_DESC {
                        Filter: D3D11_FILTER_MIN_MAG_MIP_LINEAR,
                        AddressU: D3D11_TEXTURE_ADDRESS_BORDER,
                        AddressV: D3D11_TEXTURE_ADDRESS_BORDER,
                        AddressW: D3D11_TEXTURE_ADDRESS_BORDER,
                        BorderColor: [0.0; 4],
                        MaxLOD: f32::MAX,
                        ..Default::default()
                    },
                    Some(&mut border_sampler),
                )
            },
            "sampler",
        )?;
        let mut wrap_sampler = None;
        win(
            unsafe {
                device.CreateSamplerState(
                    &D3D11_SAMPLER_DESC {
                        Filter: D3D11_FILTER_MIN_MAG_MIP_LINEAR,
                        AddressU: D3D11_TEXTURE_ADDRESS_WRAP,
                        AddressV: D3D11_TEXTURE_ADDRESS_WRAP,
                        AddressW: D3D11_TEXTURE_ADDRESS_WRAP,
                        MaxLOD: f32::MAX,
                        ..Default::default()
                    },
                    Some(&mut wrap_sampler),
                )
            },
            "sampler",
        )?;
        let mut constants = None;
        win(
            unsafe {
                device.CreateBuffer(
                    &D3D11_BUFFER_DESC {
                        ByteWidth: std::mem::size_of::<Constants>().next_multiple_of(16) as u32,
                        Usage: D3D11_USAGE_DYNAMIC,
                        BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
                        CPUAccessFlags: D3D11_CPU_ACCESS_WRITE.0 as u32,
                        ..Default::default()
                    },
                    None,
                    Some(&mut constants),
                )
            },
            "constant buffer",
        )?;
        let background = texture(gpu, width, height, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_SHADER_RESOURCE, Some((background, width * 4)))?;
        let (half_w, half_h) = (width.div_ceil(2), height.div_ceil(2));
        Ok(Self {
            width,
            height,
            vertex: vertex.ok_or("No vertex shader")?,
            mask: pixel("ps_mask")?,
            blur: pixel("ps_blur")?,
            base: pixel("ps_base")?,
            blur4: pixel("ps_blur4")?,
            focus_planes: None,
            backdrop_planes: None,
            camera_planes: None,
            precamera: pixel("ps_precamera")?,
            camera_pass: pixel("ps_camera")?,
            video_pass: pixel("ps_video")?,
            video_planes: None,
            pattern: None,
            wrap_sampler: wrap_sampler.ok_or("No sampler")?,
            redaction_planes: Default::default(),
            region: pixel("ps_region")?,
            scale: pixel("ps_scale")?,
            transition: pixel("ps_transition")?,
            sprite_pass: pixel("ps_sprites")?,
            over: {
                let mut desc = D3D11_BLEND_DESC::default();
                desc.RenderTarget[0] = D3D11_RENDER_TARGET_BLEND_DESC {
                    BlendEnable: true.into(),
                    SrcBlend: D3D11_BLEND_ONE,
                    DestBlend: D3D11_BLEND_INV_SRC_ALPHA,
                    BlendOp: D3D11_BLEND_OP_ADD,
                    SrcBlendAlpha: D3D11_BLEND_ONE,
                    DestBlendAlpha: D3D11_BLEND_INV_SRC_ALPHA,
                    BlendOpAlpha: D3D11_BLEND_OP_ADD,
                    RenderTargetWriteMask: D3D11_COLOR_WRITE_ENABLE_ALL.0 as u8,
                };
                let mut state = None;
                win(unsafe { device.CreateBlendState(&desc, Some(&mut state)) }, "blend state")?;
                state.ok_or("No blend state")?
            },
            blit_sources: Default::default(),
            composite: pixel("ps_composite")?,
            luma: pixel("ps_luma")?,
            chroma: pixel("ps_chroma")?,
            sampler: sampler.ok_or("No sampler")?,
            border_sampler: border_sampler.ok_or("No sampler")?,
            constants: constants.ok_or("No constant buffer")?,
            background: view(gpu, &background, DXGI_FORMAT_R8G8B8A8_UNORM)?,
            cursor: None,
            chrome: None,
            sprites: Default::default(),
            composed: Plane::new(gpu, width, height, DXGI_FORMAT_R8G8B8A8_UNORM)?,
            shadow_mask: Plane::new(gpu, half_w, half_h, DXGI_FORMAT_R8_UNORM)?,
            shadow_temp: Plane::new(gpu, half_w, half_h, DXGI_FORMAT_R8_UNORM)?,
            shadow_blurred: Plane::new(gpu, half_w, half_h, DXGI_FORMAT_R8_UNORM)?,
            shadow_for: None,
            targets: Default::default(),
        })
    }

    /// The cursor sprite for the next frames: square, straight-alpha RGBA.
    pub fn set_cursor(&mut self, gpu: &Gpu, rgba: &[u8], size: u32) -> Result<()> {
        let premultiplied = premultiply(rgba);
        if self.cursor.as_ref().is_none_or(|c| c.2 != size) {
            let texture = texture(gpu, size, size, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_SHADER_RESOURCE, Some((&premultiplied, size * 4)))?;
            let view = view(gpu, &texture, DXGI_FORMAT_R8G8B8A8_UNORM)?;
            self.cursor = Some((texture, view, size));
        } else if let Some((texture, _, _)) = &self.cursor {
            unsafe { gpu.context.UpdateSubresource(texture, 0, None, premultiplied.as_ptr() as *const c_void, size * 4, 0) };
        }
        Ok(())
    }

    /// Draw at a new size over a new background (output-sized RGBA), keeping
    /// the compiled shaders. Drops every cached view of earlier outputs.
    pub fn resize(&mut self, gpu: &Gpu, width: u32, height: u32, background: &[u8]) -> Result<()> {
        if background.len() != (width * height * 4) as usize {
            return Err("Background must be width × height RGBA".into());
        }
        if (width, height) != (self.width, self.height) {
            let (half_w, half_h) = (width.div_ceil(2), height.div_ceil(2));
            self.composed = Plane::new(gpu, width, height, DXGI_FORMAT_R8G8B8A8_UNORM)?;
            self.shadow_mask = Plane::new(gpu, half_w, half_h, DXGI_FORMAT_R8_UNORM)?;
            self.shadow_temp = Plane::new(gpu, half_w, half_h, DXGI_FORMAT_R8_UNORM)?;
            self.shadow_blurred = Plane::new(gpu, half_w, half_h, DXGI_FORMAT_R8_UNORM)?;
            (self.width, self.height) = (width, height);
        }
        self.set_background(gpu, background)?;
        self.shadow_for = None;
        self.targets.clear();
        Ok(())
    }

    /// A new output-sized RGBA background.
    pub fn set_background(&mut self, gpu: &Gpu, background: &[u8]) -> Result<()> {
        if background.len() != (self.width * self.height * 4) as usize {
            return Err("Background must be width × height RGBA".into());
        }
        let texture = texture(gpu, self.width, self.height, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_SHADER_RESOURCE, Some((background, self.width * 4)))?;
        self.background = view(gpu, &texture, DXGI_FORMAT_R8G8B8A8_UNORM)?;
        Ok(())
    }

    /// Forget views of `texture` (before it is released or resized, as a swap chain's buffers).
    pub fn release_output(&mut self, texture: &ID3D11Texture2D) {
        let raw = texture.as_raw() as usize;
        self.targets.retain(|(key, _), _| *key != raw);
        self.blit_sources.remove(&raw);
    }
    /// A mixed video plane changes its alpha silhouette without changing layout.
    pub fn invalidate_shadow(&mut self) { self.shadow_for = None; }

    /// Draw the finished frame `from` (an R8G8B8A8 render target) into `to`
    /// (R8G8B8A8, any size), scaled to fit at its own shape, black around it.
    pub fn blit(&mut self, gpu: &Gpu, from: &ID3D11Texture2D, to: &ID3D11Texture2D) -> Result<()> {
        let size = |t: &ID3D11Texture2D| {
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            unsafe { t.GetDesc(&mut desc) };
            (desc.Width as f32, desc.Height as f32)
        };
        let ((fw, fh), (tw, th)) = (size(from), size(to));
        let scale = (tw / fw).min(th / fh);
        let (w, h) = ((fw * scale).round().max(1.0), (fh * scale).round().max(1.0));
        let (x, y) = (((tw - w) / 2.0).floor(), ((th - h) / 2.0).floor());
        let source_key = from.as_raw() as usize;
        if !self.blit_sources.contains_key(&source_key) {
            self.blit_sources.insert(source_key, view(gpu, from, DXGI_FORMAT_R8G8B8A8_UNORM)?);
        }
        let target_key = (to.as_raw() as usize, u32::MAX - 1);
        if !self.targets.contains_key(&target_key) {
            let rgba = target(gpu, to, DXGI_FORMAT_R8G8B8A8_UNORM, 0)?;
            self.targets.insert(target_key, (rgba.clone(), rgba));
        }
        let constants = Constants { region: [1.0 / fw, 1.0 / fh, fw / w, fh / h], ..Default::default() };
        self.upload_constants(gpu, &constants)?;
        let rtv = self.targets[&target_key].0.clone();
        let source = Some(self.blit_sources[&source_key].clone());
        let context = &gpu.context;
        unsafe {
            if (w, h) != (tw, th) {
                context.ClearRenderTargetView(&rtv, &[0.0, 0.0, 0.0, 1.0]);
            }
            context.IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.IASetInputLayout(None);
            context.VSSetShader(&self.vertex, None);
            context.PSSetConstantBuffers(0, Some(&[Some(self.constants.clone())]));
            context.PSSetSamplers(0, Some(&[Some(self.sampler.clone()), Some(self.border_sampler.clone()), Some(self.wrap_sampler.clone())]));
            context.OMSetRenderTargets(Some(&[Some(rtv)]), None);
            context.RSSetViewports(Some(&[D3D11_VIEWPORT { TopLeftX: x, TopLeftY: y, Width: w, Height: h, MinDepth: 0.0, MaxDepth: 1.0 }]));
            context.PSSetShaderResources(slot::SCALE, Some(&[source]));
            context.PSSetShader(&self.scale, None);
            context.Draw(3, 0);
            context.PSSetShaderResources(slot::SCALE, Some(&[None]));
            context.OMSetRenderTargets(None, None);
        }
        Ok(())
    }

    /// Mix two premultiplied video planes entirely on the GPU. Both preview
    /// and all export formats feed the result into the ordinary compositor.
    pub fn transition(&mut self, gpu: &Gpu, a: &Source, b: &Source, to: &ID3D11Texture2D, progress: f32, kind: f32, direction: [f32;2]) -> Result<()> {
        let key = (to.as_raw() as usize,u32::MAX);
        if !self.targets.contains_key(&key) {
            let rgba=target(gpu,to,DXGI_FORMAT_R8G8B8A8_UNORM,0)?;
            self.targets.insert(key,(rgba.clone(),rgba));
        }
        let constants=Constants{region:[progress,kind,direction[0],direction[1]],..Default::default()};
        self.upload_constants(gpu,&constants)?;
        unsafe {
            gpu.context.IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            gpu.context.IASetInputLayout(None);gpu.context.VSSetShader(&self.vertex,None);
            gpu.context.PSSetConstantBuffers(0,Some(&[Some(self.constants.clone())]));
            gpu.context.PSSetSamplers(0,Some(&[Some(self.sampler.clone()),Some(self.border_sampler.clone())]));
        }
        self.pass(gpu,&self.transition,&self.targets[&key].0,(self.width,self.height),
            &[(slot::SCALE,a.rgba.clone()),(slot::COMPOSED,b.rgba.clone())]);
        Ok(())
    }

    /// No pattern tile (a pattern draws its colour alone).
    pub fn clear_pattern_tile(&mut self) {
        self.pattern = None;
    }

    /// A pattern background's tile: straight-alpha RGBA, `size` × `size`.
    pub fn set_pattern_tile(&mut self, gpu: &Gpu, rgba: &[u8], size: u32) -> Result<()> {
        if rgba.len() != (size * size * 4) as usize {
            return Err("Pattern tile must be size × size RGBA".into());
        }
        let texture = texture(gpu, size, size, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_SHADER_RESOURCE, Some((&premultiply(rgba), size * 4)))?;
        self.pattern = Some(view(gpu, &texture, DXGI_FORMAT_R8G8B8A8_UNORM)?);
        Ok(())
    }

    /// The frame chrome of the whole framed card: straight-alpha RGBA (any size).
    pub fn set_chrome(&mut self, gpu: &Gpu, rgba: &[u8], width: u32, height: u32) -> Result<()> {
        if rgba.len() != (width * height * 4) as usize {
            return Err("Chrome must be width × height RGBA".into());
        }
        let texture = texture(gpu, width, height, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_SHADER_RESOURCE, Some((&premultiply(rgba), width * 4)))?;
        self.chrome = Some(view(gpu, &texture, DXGI_FORMAT_R8G8B8A8_UNORM)?);
        Ok(())
    }

    /// The picture of sprite `slot`: straight-alpha RGBA.
    pub fn set_sprite(&mut self, gpu: &Gpu, slot: usize, rgba: &[u8], width: u32, height: u32) -> Result<()> {
        if rgba.len() != (width * height * 4) as usize {
            return Err("Sprite must be width × height RGBA".into());
        }
        if self.sprites.len() <= slot {
            self.sprites.resize(slot + 1, None);
        }
        let premultiplied = premultiply(rgba);
        match &self.sprites[slot] {
            Some((texture, _, w, h)) if (*w, *h) == (width, height) => unsafe {
                gpu.context.UpdateSubresource(texture, 0, None, premultiplied.as_ptr() as *const c_void, width * 4, 0)
            },
            _ => {
                let texture = texture(gpu, width, height, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_SHADER_RESOURCE, Some((&premultiplied, width * 4)))?;
                let view = view(gpu, &texture, DXGI_FORMAT_R8G8B8A8_UNORM)?;
                self.sprites[slot] = Some((texture, view, width, height));
            }
        }
        Ok(())
    }

    /// Keep composed video overlays on the GPU. Like sprite textures, render
    /// targets already contain premultiplied RGBA.
    pub fn set_sprite_region(&mut self, gpu: &Gpu, slot: usize, source: &ID3D11Texture2D, [x,y,w,h]: [u32;4]) -> Result<()> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { source.GetDesc(&mut desc) };
        if w == 0 || h == 0 || x.saturating_add(w) > desc.Width || y.saturating_add(h) > desc.Height {
            return Err("Invalid overlay crop".into());
        }
        if self.sprites.len() <= slot { self.sprites.resize(slot + 1, None); }
        if self.sprites[slot].as_ref().is_none_or(|(_,_,a,b)| (*a,*b) != (w,h)) {
            let tex = texture(gpu,w,h,DXGI_FORMAT_R8G8B8A8_UNORM,D3D11_BIND_SHADER_RESOURCE,None)?;
            let srv = view(gpu,&tex,DXGI_FORMAT_R8G8B8A8_UNORM)?;
            self.sprites[slot] = Some((tex,srv,w,h));
        }
        let region = D3D11_BOX { left:x, top:y, front:0, right:x+w, bottom:y+h, back:1 };
        unsafe { gpu.context.CopySubresourceRegion(&self.sprites[slot].as_ref().unwrap().0,0,0,0,0,source,0,Some(&region)) };
        Ok(())
    }

    fn upload_constants(&self, gpu: &Gpu, constants: &Constants) -> Result<()> {
        unsafe {
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            win(gpu.context.Map(&self.constants, 0, D3D11_MAP_WRITE_DISCARD, 0, Some(&mut mapped)), "map constants")?;
            std::ptr::copy_nonoverlapping(constants as *const Constants as *const u8, mapped.pData as *mut u8, std::mem::size_of::<Constants>());
            gpu.context.Unmap(&self.constants, 0);
        }
        Ok(())
    }

    fn pass(&self, gpu: &Gpu, shader: &ID3D11PixelShader, target: &ID3D11RenderTargetView, size: (u32, u32), inputs: &[(u32, Option<ID3D11ShaderResourceView>)]) {
        let context = &gpu.context;
        unsafe {
            context.OMSetRenderTargets(Some(&[Some(target.clone())]), None);
            context.RSSetViewports(Some(&[D3D11_VIEWPORT { TopLeftX: 0.0, TopLeftY: 0.0, Width: size.0 as f32, Height: size.1 as f32, MinDepth: 0.0, MaxDepth: 1.0 }]));
            for (slot, view) in inputs {
                context.PSSetShaderResources(*slot, Some(&[view.clone()]));
            }
            context.PSSetShader(shader, None);
            context.Draw(3, 0);
            for (slot, _) in inputs {
                context.PSSetShaderResources(*slot, Some(&[None]));
            }
            context.OMSetRenderTargets(None, None);
        }
    }

    /// The frame's sprites over the finished frame in `target`, a batch per pass.
    /// Blur `planes.0` into `planes.2` (through `planes.1`) with `sigma` texels.
    fn blur_plane(&self, gpu: &Gpu, base: &Constants, planes: &(Plane, Plane, Plane), sigma: f32, size: (u32, u32)) -> Result<()> {
        let mut pass = *base;
        let sigma = sigma.max(0.05);
        for (direction, from, to) in [([1.0 / size.0 as f32, 0.0], &planes.0, &planes.1), ([0.0, 1.0 / size.1 as f32], &planes.1, &planes.2)] {
            pass.blur = [direction[0], direction[1], sigma, (sigma * 3.0).ceil().min(96.0)];
            self.upload_constants(gpu, &pass)?;
            self.pass(gpu, &self.blur4, &to.target, size, &[(slot::BLUR_SOURCE4, Some(from.view.clone()))]);
        }
        Ok(())
    }

    fn draw_sprites(&self, gpu: &Gpu, frame: &Frame, base: &Constants, target: &ID3D11RenderTargetView) -> Result<()> {
        for batch in frame.sprites.chunks(SPRITES_PER_PASS) {
            let mut c = *base;
            for (i, s) in batch.iter().enumerate() {
                c.sprites[i] = [s.center[0], s.center[1], s.size[0], s.size[1]];
                c.sprite_params[i] = [s.rotation.cos(), s.rotation.sin(), s.opacity, 0.0];
                if let Some(card) = s.card {
                    c.sprite_style[i] = [card.radius, card.border, card.shadow_opacity, card.shadow_sigma];
                    c.sprite_shadow[i] = [card.shadow_offset[0],card.shadow_offset[1],if card.flip[0]{-1.0}else{1.0},if card.flip[1]{-1.0}else{1.0}];
                    c.sprite_border[i] = card.border_color;
                } else {
                    c.sprite_shadow[i] = [0.0; 4];
                    if let Some((edge, left)) = s.wipe {
                        c.sprite_params[i][3] = if left { 1.0 } else { -1.0 };
                        c.sprite_style[i][0] = edge;
                    }
                }
            }
            c.extra[3] = batch.len() as f32;
            self.upload_constants(gpu, &c)?;
            let views: Vec<(u32, Option<ID3D11ShaderResourceView>)> =
                batch.iter().enumerate().map(|(i, s)| (slot::SPRITES + i as u32, self.sprites[s.slot].as_ref().map(|t| t.1.clone()))).collect();
            unsafe { gpu.context.OMSetBlendState(&self.over, None, 0xffff_ffff) };
            self.pass(gpu, &self.sprite_pass, target, (self.width, self.height), &views);
            unsafe { gpu.context.OMSetBlendState(None, None, 0xffff_ffff) };
        }
        Ok(())
    }

    /// Render `frame` into the encoder's NV12 texture slice `output`.
    pub fn render(&mut self, gpu: &Gpu, frame: &Frame, output: Output) -> Result<()> {
        if frame.layers.len() > MAX_LAYERS {
            return Err(format!("At most {MAX_LAYERS} displays in a screen group"));
        }
        if frame.redactions.len() > MAX_REDACTIONS {
            return Err(format!("At most {MAX_REDACTIONS} redactions at once"));
        }
        if frame.sprites.iter().any(|s| self.sprites.get(s.slot).is_none_or(|t| t.is_none())) {
            return Err("Sprite without a picture".into());
        }
        let (w, h) = (self.width as f32, self.height as f32);
        let mut c = Constants {
            output: [w, h, 1.0 / w, 1.0 / h],
            screen: frame.screen,
            crop: frame.crop,
            window: frame.window,
            border_color: frame.border_color,
            misc: [frame.radius, frame.border_width, frame.layers.len() as f32, frame.cursor.is_some() as u8 as f32],
            cursor_rect: frame.cursor.unwrap_or_default(),
            cursor_frost: frame.cursor_frost, cursor_tint: frame.cursor_tint,
            extra: [1.0, (frame.chrome && self.chrome.is_some()) as u8 as f32, 0.0, 0.0],
            frame_insets: frame.insets,
            frame_shape: [frame.outer_radius, 0.0, 0.0, 0.0],
            ..Default::default()
        };
        match frame.background {
            Background::Transparent { checkerboard } => c.background_kind[0] = if checkerboard { 4.0 } else { 3.0 },
            Background::Pattern { color, tile, offset } if self.pattern.is_some() => {
                c.background_kind = [1.0, tile.max(1.0), offset[0], offset[1]];
                c.background_extra = [color[0], color[1], color[2], 0.0];
            }
            Background::Pattern { color, .. } => {
                // Nothing drawn over the colour: an all-transparent tile.
                c.background_kind = [1.0, 1.0, 0.0, 0.0];
                c.background_extra = [color[0], color[1], color[2], 0.0];
            }
            Background::Aurora { time, scale, opacity } => {
                c.background_kind = [2.0, 0.0, 0.0, 0.0];
                c.background_extra = [time, scale, opacity, 0.0];
            }
            _ => {}
        }
        if let Some(motion) = frame.motion {
            // A degenerate motion (the screen seen edge-on) shows nothing.
            let warp = motion_warp(frame.screen, motion.corners);
            let m = warp.unwrap_or([[0.0; 3], [0.0; 3], [0.0, 0.0, -1.0]]);
            c.warp = m.map(|row| [row[0] as f32, row[1] as f32, row[2] as f32, 0.0]);
            c.extra[0] = if warp.is_some() { motion.opacity } else { 0.0 };
            c.extra[2] = 1.0;
        }
        for (i, (source, rect)) in frame.layers.iter().enumerate() {
            c.layers[i] = *rect;
            c.layer_texels[i] = [source.width as f32, source.height as f32, 1.0 / source.width as f32, 1.0 / source.height as f32];
            c.layer_colors[i] = [source.bt709 as u8 as f32, source.full_range as u8 as f32, source.rgba.is_some() as u8 as f32, source.rotation];
            c.layer_clip[i] = source.clip;
            c.layer_shape[i] = [source.corner_radius,source.opacity,1.0,1.0];
            if let Some(card)=source.card {
                c.layer_shape[i][2]=if card.flip[0]{-1.0}else{1.0};
                c.layer_shape[i][3]=if card.flip[1]{-1.0}else{1.0};
                c.layer_card=[card.radius,card.border,card.shadow_opacity,card.shadow_sigma.max(0.001)];
                c.layer_shadow=[card.shadow_offset[0],card.shadow_offset[1],0.0,0.0];
                c.layer_border=card.border_color;
            }
        }
        for (i, r) in frame.redactions.iter().enumerate() {
            c.redactions[i] = r.rect;
            c.redaction_params[i] = match r.style {
                RedactionStyle::Black => [1.0, r.opacity, 0.0, r.radius],
                RedactionStyle::Pixelate { columns, rows } => [2.0, r.opacity, columns.max(1) as f32, if r.radius < -0.5 { -(rows.max(1) as f32) } else { rows.max(1) as f32 }],
                RedactionStyle::Blur(_) => [3.0, r.opacity, 0.0, r.radius],
                RedactionStyle::Spotlight { dimming } => [4.0, dimming * r.opacity, r.opacity, r.radius],
                RedactionStyle::Magnifier { zoom } => [5.0, r.opacity, zoom.clamp(1.1, 6.0), r.radius],
            };
        }
        c.region[3] = frame.redactions.len() as f32;
        c.backdrop_tone[0] = frame.backdrop.dimming.clamp(0.0, 1.0);
        c.backdrop = [frame.backdrop.screen_hidden.clamp(0.0, 1.0), frame.backdrop.camera_hidden.clamp(0.0, 1.0), 0.0, 0.0];
        if let Some((source, camera)) = &frame.camera {
            c.camera_rect = camera.rect;
            c.camera_params = [camera.opacity, camera.mirrored as u8 as f32, 1.0, camera.radius];
            c.camera_content = camera.content;
            let (shadow_opacity, sigma, offset) = camera.shadow.unwrap_or((0.0, 0.0, 0.0));
            c.camera_style = [camera.border, shadow_opacity, sigma, offset];
            c.camera_texels = [source.width as f32, source.height as f32, 1.0 / source.width as f32, 1.0 / source.height as f32];
            c.camera_colors = [source.bt709 as u8 as f32, source.full_range as u8 as f32, 0.0, 0.0];
        }
        if let Some(f) = frame.focus {
            c.focus_a = [f.center[0], f.center[1], f.radius, f.feather];
            c.focus_b = [-f.angle.sin(), f.angle.cos(), f.shape as f32, f.amount];
            c.focus_c = [f.dimming, 0.0, 1.0, 0.0];
            // A tilted screen carries the mask over its own rectangle only.
            if let Some(motion) = frame.motion {
                let [x, y, w, h] = frame.screen.map(|v| v as f64);
                let still = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
                let moved = motion.corners.iter().zip(still).any(|(a, b)| (a[0] - b[0]).abs() > 0.35 || (a[1] - b[1]).abs() > 0.35);
                if moved {
                    let b = frame.border_width;
                    c.focus_c[3] = 1.0;
                    c.focus_d = [frame.screen[0] - b, frame.screen[1] - b, frame.screen[2] + 2.0 * b, frame.screen[3] + 2.0 * b];
                }
            }
        }
        let context = &gpu.context;
        unsafe {
            context.IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.IASetInputLayout(None);
            context.VSSetShader(&self.vertex, None);
            context.PSSetConstantBuffers(0, Some(&[Some(self.constants.clone())]));
            context.PSSetSamplers(0, Some(&[Some(self.sampler.clone()), Some(self.border_sampler.clone()), Some(self.wrap_sampler.clone())]));
        }
        let mut layer_views: Vec<(u32, Option<ID3D11ShaderResourceView>)> = Vec::new();
        for (i, (source, _)) in frame.layers.iter().enumerate() {
            layer_views.push((72 + i as u32, source.rgba.clone()));
            layer_views.push((slot::LUMA + i as u32, Some(source.luma.clone())));
            layer_views.push((slot::CHROMA + i as u32, Some(source.chroma.clone())));
        }
        layer_views.push((slot::CURSOR, self.cursor.as_ref().map(|c| c.1.clone())));
        layer_views.push((slot::CHROME, self.chrome.clone()));
        // The shadow follows the screen's shape; redraw it only when that changes
        // (a new clip, a zoom moving), not for every frame.
        if let Some(shadow) = frame.shadow {
            c.shadow = [shadow.offset[0], shadow.offset[1], shadow.opacity, 1.0];
            let mut shape = c;
            shape.cursor_rect = [0.0; 4];
            shape.misc[3] = 0.0;
            // The shadow is drawn unmoved; the composition moves it with the screen.
            shape.warp = [[0.0; 4]; 3];
            // The chrome stays: the shadow is the whole framed card's.
            shape.extra = [0.0, c.extra[1], 0.0, 0.0];
            shape.sprites = Default::default();
            shape.sprite_params = Default::default();
            (shape.focus_a, shape.focus_b, shape.focus_c, shape.focus_d) = Default::default();
            (shape.redactions, shape.redaction_params, shape.region) = Default::default();
            (shape.camera_rect, shape.camera_params, shape.camera_texels, shape.camera_colors) = Default::default();
            (shape.camera_content, shape.camera_style) = Default::default();
            shape.backdrop = [0.0; 4];
            shape.backdrop_tone = [0.0; 4];
            if self.shadow_for != Some(shape) {
                self.upload_constants(gpu, &shape)?;
                let half = (self.shadow_mask.width, self.shadow_mask.height);
                self.pass(gpu, &self.mask, &self.shadow_mask.target, half, &layer_views);
                // Sigma in half-resolution texels, three sigmas each side.
                let sigma = (shadow.sigma / 2.0).max(0.05);
                let radius = (sigma * 3.0).ceil().min(96.0);
                for (direction, from, to) in [([1.0 / half.0 as f32, 0.0], &self.shadow_mask, &self.shadow_temp), ([0.0, 1.0 / half.1 as f32], &self.shadow_temp, &self.shadow_blurred)] {
                    let mut pass = shape;
                    pass.blur = [direction[0], direction[1], sigma, radius];
                    self.upload_constants(gpu, &pass)?;
                    self.pass(gpu, &self.blur, &to.target, half, &[(slot::BLUR_SOURCE, Some(from.view.clone()))]);
                }
                self.shadow_for = Some(shape);
            }
        }
        // Blurred redactions: each rectangle drawn at 1/k size and blurred.
        // Pixelated ones: drawn at one texel per cell (each the average of
        // its cell), which the composite reads back cell by cell.
        let mut redaction_views: Vec<(u32, Option<ID3D11ShaderResourceView>)> = Vec::new();
        for (i, r) in frame.redactions.iter().enumerate() {
            if let RedactionStyle::Pixelate { columns, rows } = r.style {
                let size = (columns.max(1), rows.max(1));
                if self.redaction_planes[i].as_ref().is_none_or(|p| (p.0.width, p.0.height) != size) {
                    let plane = || Plane::new(gpu, size.0, size.1, DXGI_FORMAT_R8G8B8A8_UNORM);
                    self.redaction_planes[i] = Some((plane()?, plane()?, plane()?));
                }
                let planes = self.redaction_planes[i].as_ref().unwrap();
                let mut pass = c;
                pass.output = [size.0 as f32, size.1 as f32, 1.0 / size.0 as f32, 1.0 / size.1 as f32];
                pass.region = [r.rect[0], r.rect[1], r.rect[2], r.rect[3]];
                self.upload_constants(gpu, &pass)?;
                self.pass(gpu, &self.region, &planes.0.target, size, &layer_views);
                redaction_views.push((slot::REDACTIONS + i as u32, Some(planes.0.view.clone())));
                continue;
            }
            if let RedactionStyle::Magnifier { zoom } = r.style {
                let z = zoom.clamp(1.1, 6.0);
                let size = ((r.rect[2].ceil() as u32).clamp(2, 2048), (r.rect[3].ceil() as u32).clamp(2, 2048));
                if self.redaction_planes[i].as_ref().is_none_or(|p| (p.0.width, p.0.height) != size) {
                    let plane = || Plane::new(gpu, size.0, size.1, DXGI_FORMAT_R8G8B8A8_UNORM);
                    self.redaction_planes[i] = Some((plane()?, plane()?, plane()?));
                }
                let planes = self.redaction_planes[i].as_ref().unwrap();
                let sw = r.rect[2] / z;
                let sh = r.rect[3] / z;
                let sx = r.rect[0] + (r.rect[2] - sw) * 0.5;
                let sy = r.rect[1] + (r.rect[3] - sh) * 0.5;
                let mut pass = c;
                pass.output = [size.0 as f32, size.1 as f32, 1.0 / size.0 as f32, 1.0 / size.1 as f32];
                pass.region = [sx, sy, sw, sh];
                self.upload_constants(gpu, &pass)?;
                self.pass(gpu, &self.region, &planes.0.target, size, &layer_views);
                redaction_views.push((slot::REDACTIONS + i as u32, Some(planes.0.view.clone())));
                continue;
            }
            let RedactionStyle::Blur(sigma) = r.style else { continue };
            let k = (sigma / 16.0).ceil().max(1.0);
            let size = (((r.rect[2] / k).ceil() as u32).max(1), ((r.rect[3] / k).ceil() as u32).max(1));
            if self.redaction_planes[i].as_ref().is_none_or(|p| (p.0.width, p.0.height) != size) {
                let plane = || Plane::new(gpu, size.0, size.1, DXGI_FORMAT_R8G8B8A8_UNORM);
                self.redaction_planes[i] = Some((plane()?, plane()?, plane()?));
            }
            let planes = self.redaction_planes[i].as_ref().unwrap();
            let mut pass = c;
            pass.output = [size.0 as f32, size.1 as f32, 1.0 / size.0 as f32, 1.0 / size.1 as f32];
            pass.region = [r.rect[0], r.rect[1], r.rect[2], r.rect[3]];
            self.upload_constants(gpu, &pass)?;
            self.pass(gpu, &self.region, &planes.0.target, size, &layer_views);
            let sigma = (sigma / k).max(0.05);
            for (direction, from, to) in [([1.0 / size.0 as f32, 0.0], &planes.0, &planes.1), ([0.0, 1.0 / size.1 as f32], &planes.1, &planes.2)] {
                pass.blur = [direction[0], direction[1], sigma, (sigma * 3.0).ceil().min(96.0)];
                self.upload_constants(gpu, &pass)?;
                self.pass(gpu, &self.blur4, &to.target, size, &[(slot::BLUR_SOURCE4, Some(from.view.clone()))]);
            }
            redaction_views.push((slot::REDACTIONS + i as u32, Some(planes.2.view.clone())));
        }
        layer_views.extend(redaction_views);
        // A background video: drawn into a picture of its own (blurred at
        // the working size), which the canvas then reads as its background.
        let mut background_view = self.background.clone();
        if let Background::Video { source, fill, blur } = frame.background {
            let k = if blur >= 0.3 { (self.width.max(self.height) as f32 / 1600.0).max(1.0) } else { 1.0 };
            let size = (((self.width as f32 / k).round() as u32).max(1), ((self.height as f32 / k).round() as u32).max(1));
            if self.video_planes.as_ref().is_none_or(|p| (p.0.width, p.0.height) != size) {
                let plane = || Plane::new(gpu, size.0, size.1, DXGI_FORMAT_R8G8B8A8_UNORM);
                self.video_planes = Some((plane()?, plane()?, plane()?));
            }
            let mut pass = c;
            pass.output = [size.0 as f32, size.1 as f32, 1.0 / size.0 as f32, 1.0 / size.1 as f32];
            pass.bg_texels = [source.width as f32, source.height as f32, 1.0 / source.width as f32, 1.0 / source.height as f32];
            pass.bg_colors = [source.bt709 as u8 as f32, source.full_range as u8 as f32, 0.0, 0.0];
            pass.bg_fill = fill;
            self.upload_constants(gpu, &pass)?;
            let planes = self.video_planes.as_ref().unwrap();
            self.pass(gpu, &self.video_pass, &planes.0.target, size, &[(slot::BG_LUMA, Some(source.luma.clone())), (slot::BG_CHROMA, Some(source.chroma.clone()))]);
            if blur >= 0.3 {
                self.blur_plane(gpu, &pass, planes, blur / k, size)?;
                background_view = planes.2.view.clone();
            } else {
                background_view = planes.0.view.clone();
            }
        }
        layer_views.push((slot::PATTERN, self.pattern.clone()));
        // The blurred canvas for the focus effect, drawn and blurred at a
        // working size of at most 1600 pixels (as macOS), then stretched.
        if let Some(f) = frame.focus.filter(|f| f.blur >= 0.3 && f.amount > 0.0) {
            let k = (self.width.max(self.height) as f32 / 1600.0).max(1.0);
            let size = (((self.width as f32 / k).round() as u32).max(1), ((self.height as f32 / k).round() as u32).max(1));
            if self.focus_planes.as_ref().is_none_or(|p| (p.0.width, p.0.height) != size) {
                let plane = || Plane::new(gpu, size.0, size.1, DXGI_FORMAT_R8G8B8A8_UNORM);
                self.focus_planes = Some((plane()?, plane()?, plane()?));
            }
            let planes = self.focus_planes.as_ref().unwrap();
            let mut pass = c;
            self.upload_constants(gpu, &pass)?;
            let mut base_inputs = layer_views.clone();
            base_inputs.push((slot::BACKGROUND, Some(background_view.clone())));
            base_inputs.push((slot::SHADOW, Some(self.shadow_blurred.view.clone())));
            self.pass(gpu, &self.base, &planes.0.target, size, &base_inputs);
            let sigma = f.blur / k;
            for (direction, from, to) in [([1.0 / size.0 as f32, 0.0], &planes.0, &planes.1), ([0.0, 1.0 / size.1 as f32], &planes.1, &planes.2)] {
                pass.blur = [direction[0], direction[1], sigma, (sigma * 3.0).ceil().min(96.0)];
                self.upload_constants(gpu, &pass)?;
                self.pass(gpu, &self.blur4, &to.target, size, &[(slot::BLUR_SOURCE4, Some(from.view.clone()))]);
            }
            c.focus_c[1] = 1.0;
        }
        let mut inputs = layer_views.clone();
        if c.focus_c[1] > 0.0 {
            inputs.push((slot::FOCUS_BLURRED, self.focus_planes.as_ref().map(|p| p.2.view.clone())));
        }
        inputs.push((slot::BACKGROUND, Some(background_view.clone())));
        inputs.push((slot::SHADOW, Some(self.shadow_blurred.view.clone())));
        if let Some((source, _)) = &frame.camera {
            inputs.push((slot::CAMERA_LUMA, Some(source.luma.clone())));
            inputs.push((slot::CAMERA_CHROMA, Some(source.chroma.clone())));
        }
        // Behind stickers: the canvas under the camera, and the camera,
        // blurred at the working size.
        let k = (self.width.max(self.height) as f32 / 1600.0).max(1.0);
        let size = (((self.width as f32 / k).round() as u32).max(1), ((self.height as f32 / k).round() as u32).max(1));
        let blurred = |planes: &mut Option<(Plane, Plane, Plane)>| -> Result<()> {
            if planes.as_ref().is_none_or(|p| (p.0.width, p.0.height) != size) {
                let plane = || Plane::new(gpu, size.0, size.1, DXGI_FORMAT_R8G8B8A8_UNORM);
                *planes = Some((plane()?, plane()?, plane()?));
            }
            Ok(())
        };
        if frame.backdrop.screen_blur >= 0.3 {
            blurred(&mut self.backdrop_planes)?;
            self.upload_constants(gpu, &c)?;
            let planes = self.backdrop_planes.as_ref().unwrap();
            self.pass(gpu, &self.precamera, &planes.0.target, size, &inputs);
            self.blur_plane(gpu, &c, planes, frame.backdrop.screen_blur / k, size)?;
            c.backdrop[2] = 1.0;
            inputs.push((slot::BACKDROP_BLURRED, Some(planes.2.view.clone())));
        }
        if frame.backdrop.camera_blur >= 0.3 && frame.camera.is_some() {
            blurred(&mut self.camera_planes)?;
            self.upload_constants(gpu, &c)?;
            let planes = self.camera_planes.as_ref().unwrap();
            self.pass(gpu, &self.camera_pass, &planes.0.target, size, &inputs);
            self.blur_plane(gpu, &c, planes, frame.backdrop.camera_blur / k, size)?;
            c.backdrop[3] = 1.0;
            inputs.push((slot::CAMERA_BLURRED, Some(planes.2.view.clone())));
        }
        self.upload_constants(gpu, &c)?;
        let (texture, index) = match output {
            Output::Nv12(texture, index) => (texture, index),
            Output::Rgba(texture) => {
                let key = (texture.as_raw() as usize, u32::MAX);
                if !self.targets.contains_key(&key) {
                    let rgba = target(gpu, texture, DXGI_FORMAT_R8G8B8A8_UNORM, 0)?;
                    self.targets.insert(key, (rgba.clone(), rgba));
                }
                let rgba = self.targets[&key].0.clone();
                self.pass(gpu, &self.composite, &rgba, (self.width, self.height), &inputs);
                self.draw_sprites(gpu, frame, &c, &rgba)?;
                return Ok(());
            }
        };
        self.pass(gpu, &self.composite, &self.composed.target, (self.width, self.height), &inputs);
        let composed_target = self.composed.target.clone();
        self.draw_sprites(gpu, frame, &c, &composed_target)?;
        // NV12 planes of the encoder texture.
        let key = (texture.as_raw() as usize, index);
        if !self.targets.contains_key(&key) {
            let y = target(gpu, texture, DXGI_FORMAT_R8_UNORM, index)?;
            let uv = target(gpu, texture, DXGI_FORMAT_R8G8_UNORM, index)?;
            self.targets.insert(key, (y, uv));
        }
        let (y, uv) = self.targets[&key].clone();
        let composed = [(slot::COMPOSED, Some(self.composed.view.clone()))];
        self.pass(gpu, &self.luma, &y, (self.width, self.height), &composed);
        self.pass(gpu, &self.chroma, &uv, (self.width / 2, self.height / 2), &composed);
        unsafe { context.Flush() };
        let _ = &self.composed.texture;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply(m: [[f64; 3]; 3], p: [f64; 2]) -> [f64; 2] {
        let v: [f64; 3] = std::array::from_fn(|i| m[i][0] * p[0] + m[i][1] * p[1] + m[i][2]);
        [v[0] / v[2], v[1] / v[2]]
    }

    #[test]
    fn motion_warp_maps_moved_corners_back_to_the_screen() {
        let rect = [100.0, 50.0, 400.0, 300.0];
        let corners = [[130.0, 70.0], [480.0, 40.0], [450.0, 330.0], [90.0, 300.0]];
        let warp = motion_warp(rect, corners).unwrap();
        for (corner, expected) in corners.iter().zip([[100.0, 50.0], [500.0, 50.0], [500.0, 350.0], [100.0, 350.0]]) {
            let got = apply(warp, *corner);
            assert!((got[0] - expected[0]).abs() < 1e-6 && (got[1] - expected[1]).abs() < 1e-6, "{got:?} vs {expected:?}");
        }
        // No motion: the identity.
        let still = motion_warp(rect, [[100.0, 50.0], [500.0, 50.0], [500.0, 350.0], [100.0, 350.0]]).unwrap();
        let got = apply(still, [321.0, 123.0]);
        assert!((got[0] - 321.0).abs() < 1e-9 && (got[1] - 123.0).abs() < 1e-9);
    }
}
