//! Screen recording without leaving video memory: Windows Graphics Capture
//! delivers each picture as a texture of our own device (`Capture`), the
//! GPU crops and converts it to the encoder's NV12 (`Converter::to_nv12`),
//! NVENC encodes it. Only the live preview reads back a small copy
//! (`Converter::shrink`).
use crate::{texture, view, win, Gpu, Result};
use std::{
    collections::HashMap,
    ffi::c_void,
    sync::Mutex,
};
use windows::{
    core::{factory, IInspectable, Interface},
    Foundation::TypedEventHandler,
    Graphics::{
        Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession},
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        SizeInt32,
    },
    Win32::{
        Foundation::HWND,
        Graphics::{Direct3D11::*, Dxgi::Common::*, Dxgi::IDXGIDevice, Gdi::HMONITOR},
        System::WinRT::{
            Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
            Graphics::Capture::IGraphicsCaptureItemInterop,
            RoInitialize, RO_INIT_MULTITHREADED,
        },
    },
};

/// The capture's device for its free-threaded frame pool callbacks.
struct SendDevice(IDirect3DDevice);
unsafe impl Send for SendDevice {}

impl SendDevice {
    fn get(&self) -> &IDirect3DDevice {
        &self.0
    }
}

/// What to capture.
#[derive(Clone, Copy, Debug)]
pub enum Target {
    /// A display, by its HMONITOR.
    Display(isize),
    /// A window, by its HWND.
    Window(isize),
}

/// A running capture. Each picture is handed to the frame callback on a
/// capture thread as a texture of the capture's device, valid during the
/// call only (copy what is kept). The cursor is not drawn into the pictures.
pub struct Capture {
    session: GraphicsCaptureSession,
    pool: Direct3D11CaptureFramePool,
    _item: GraphicsCaptureItem,
}

/// Buffers in the capture's frame pool.
const POOL_BUFFERS: i32 = 2;

impl Capture {
    /// Start capturing `target` on `gpu`. `on_frame(texture, width, height)`
    /// gets every picture (the picture is the top-left `width`×`height` of
    /// the texture); `on_closed` runs once the source is gone.
    pub fn start(
        gpu: &Gpu,
        target: Target,
        on_frame: impl FnMut(&ID3D11Texture2D, u32, u32) + Send + 'static,
        on_closed: impl FnMut() + Send + 'static,
    ) -> Result<Self> {
        unsafe {
            // Already initialized (either way) is fine.
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
            let dxgi: IDXGIDevice = win(gpu.device.cast(), "DXGI device")?;
            let inspectable: IInspectable = win(CreateDirect3D11DeviceFromDXGIDevice(&dxgi), "capture device")?;
            let device: IDirect3DDevice = win(inspectable.cast(), "capture device")?;
            let interop = win(factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>(), "capture interop")?;
            let item: GraphicsCaptureItem = match target {
                Target::Display(monitor) => win(interop.CreateForMonitor(HMONITOR(monitor as *mut c_void)), "capture display")?,
                Target::Window(window) => win(interop.CreateForWindow(HWND(window as *mut c_void)), "capture window")?,
            };
            let size = win(item.Size(), "capture size")?;
            let pool = win(Direct3D11CaptureFramePool::CreateFreeThreaded(&device, DirectXPixelFormat::B8G8R8A8UIntNormalized, POOL_BUFFERS, size), "capture frame pool")?;
            let session = win(pool.CreateCaptureSession(&item), "capture session")?;
            // Older Windows lacks these; the defaults then apply.
            let _ = session.SetIsCursorCaptureEnabled(false);
            let _ = session.SetIsBorderRequired(false);
            let state = Mutex::new((on_frame, size));
            // Free-threaded: the pool calls back on its own threads.
            let pool_device = SendDevice(device.clone());
            win(
                pool.FrameArrived(&TypedEventHandler::new(move |pool: windows::core::Ref<'_, Direct3D11CaptureFramePool>, _| {
                    let Some(pool) = pool.as_ref() else { return Ok(()) };
                    let frame = pool.TryGetNextFrame()?;
                    let content = frame.ContentSize()?;
                    let texture: ID3D11Texture2D = frame.Surface()?.cast::<IDirect3DDxgiInterfaceAccess>()?.GetInterface()?;
                    let mut desc = D3D11_TEXTURE2D_DESC::default();
                    texture.GetDesc(&mut desc);
                    let (width, height) = ((content.Width.max(1) as u32).min(desc.Width), (content.Height.max(1) as u32).min(desc.Height));
                    let mut state = state.lock().unwrap();
                    (state.0)(&texture, width, height);
                    drop(texture);
                    frame.Close()?;
                    // The source changed size: the next pictures come at it.
                    if content != state.1 && content.Width > 0 && content.Height > 0 {
                        state.1 = content;
                        pool.Recreate(pool_device.get(), DirectXPixelFormat::B8G8R8A8UIntNormalized, POOL_BUFFERS, content)?;
                    }
                    Ok(())
                })),
                "capture frames",
            )?;
            let closed = Mutex::new(on_closed);
            win(item.Closed(&TypedEventHandler::new(move |_, _| {
                (closed.lock().unwrap())();
                Ok(())
            })), "capture closed")?;
            win(session.StartCapture(), "start capture")?;
            Ok(Self { session, pool, _item: item })
        }
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

/// Size of a capture item (its size when the capture starts).
pub fn target_size(target: Target) -> Result<(u32, u32)> {
    unsafe {
        let _ = RoInitialize(RO_INIT_MULTITHREADED);
        let interop = win(factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>(), "capture interop")?;
        let item: GraphicsCaptureItem = match target {
            Target::Display(monitor) => win(interop.CreateForMonitor(HMONITOR(monitor as *mut c_void)), "capture display")?,
            Target::Window(window) => win(interop.CreateForWindow(HWND(window as *mut c_void)), "capture window")?,
        };
        let SizeInt32 { Width, Height } = win(item.Size(), "capture size")?;
        Ok((Width.max(0) as u32, Height.max(0) as u32))
    }
}

/// Mirrors `Params` in convert.hlsl.
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Params {
    source_rect: [f32; 4],
    target_rect: [f32; 4],
    sizes: [f32; 4],
}

const CONVERT: &str = include_str!("convert.hlsl");

/// Captured pictures to NV12 for the encoder, and small copies for the
/// preview. Its passes hold the device's drawing lock (`Gpu::lock`): the
/// capture, recording and preview threads share one device.
pub struct Converter {
    vertex: ID3D11VertexShader,
    luma: ID3D11PixelShader,
    chroma: ID3D11PixelShader,
    shrink: ID3D11PixelShader,
    sampler: ID3D11SamplerState,
    constants: ID3D11Buffer,
    /// Render targets of encoder textures: (texture, slice) → (luma, chroma).
    targets: Mutex<HashMap<(usize, u32), (ID3D11RenderTargetView, ID3D11RenderTargetView)>>,
    /// The preview's picture and readback texture, by size.
    small: Mutex<Option<((u32, u32), ID3D11Texture2D, ID3D11RenderTargetView, ID3D11Texture2D)>>,
}

// The views and shaders are only used under the device's drawing lock.
unsafe impl Send for Converter {}
unsafe impl Sync for Converter {}

impl Converter {
    pub fn new(gpu: &Gpu) -> Result<Self> {
        let device = &gpu.device;
        let pixel = |entry: &str| -> Result<ID3D11PixelShader> {
            let code = crate::compile_from(CONVERT, "convert.hlsl", entry, "ps_5_0")?;
            let mut shader = None;
            win(unsafe { device.CreatePixelShader(&code, None, Some(&mut shader)) }, entry)?;
            shader.ok_or_else(|| "No shader".into())
        };
        let code = crate::compile_from(CONVERT, "convert.hlsl", "vs_full", "vs_5_0")?;
        let mut vertex = None;
        win(unsafe { device.CreateVertexShader(&code, None, Some(&mut vertex)) }, "vertex shader")?;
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
        let mut constants = None;
        win(
            unsafe {
                device.CreateBuffer(
                    &D3D11_BUFFER_DESC {
                        ByteWidth: std::mem::size_of::<Params>().next_multiple_of(16) as u32,
                        Usage: D3D11_USAGE_DYNAMIC,
                        BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
                        CPUAccessFlags: D3D11_CPU_ACCESS_WRITE.0 as u32,
                        ..Default::default()
                    },
                    None,
                    Some(&mut constants),
                )
            },
            "constants",
        )?;
        Ok(Self {
            vertex: vertex.ok_or("No vertex shader")?,
            luma: pixel("ps_luma")?,
            chroma: pixel("ps_chroma")?,
            shrink: pixel("ps_shrink")?,
            sampler: sampler.ok_or("No sampler")?,
            constants: constants.ok_or("No constants")?,
            targets: Mutex::new(HashMap::new()),
            small: Mutex::new(None),
        })
    }

    /// One pass: `shader` reading `source` into `target` of `size`.
    fn pass(&self, gpu: &Gpu, shader: &ID3D11PixelShader, source: &ID3D11ShaderResourceView, target: &ID3D11RenderTargetView, size: (u32, u32), params: &Params) -> Result<()> {
        let context = &gpu.context;
        unsafe {
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            win(context.Map(&self.constants, 0, D3D11_MAP_WRITE_DISCARD, 0, Some(&mut mapped)), "map constants")?;
            std::ptr::copy_nonoverlapping(params as *const Params as *const u8, mapped.pData as *mut u8, std::mem::size_of::<Params>());
            context.Unmap(&self.constants, 0);
            context.IASetInputLayout(None);
            context.IASetPrimitiveTopology(windows::Win32::Graphics::Direct3D::D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.VSSetShader(&self.vertex, None);
            context.PSSetShader(shader, None);
            context.PSSetSamplers(0, Some(&[Some(self.sampler.clone())]));
            context.PSSetConstantBuffers(0, Some(&[Some(self.constants.clone())]));
            context.OMSetBlendState(None, None, 0xffff_ffff);
            context.OMSetRenderTargets(Some(&[Some(target.clone())]), None);
            context.RSSetViewports(Some(&[D3D11_VIEWPORT { TopLeftX: 0.0, TopLeftY: 0.0, Width: size.0 as f32, Height: size.1 as f32, MinDepth: 0.0, MaxDepth: 1.0 }]));
            context.PSSetShaderResources(0, Some(&[Some(source.clone())]));
            context.Draw(3, 0);
            context.PSSetShaderResources(0, Some(&[None]));
            context.OMSetRenderTargets(None, None);
        }
        Ok(())
    }

    /// Draw the `crop` (x, y, w, h in source pixels) of `source` (BGRA) into
    /// `fit` (x, y, w, h) of the encoder's NV12 picture `output` (texture,
    /// array slice) of `size`; black around.
    pub fn to_nv12(&self, gpu: &Gpu, source: &ID3D11Texture2D, crop: [f32; 4], output: (&ID3D11Texture2D, u32), size: (u32, u32), fit: [f32; 4]) -> Result<()> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { source.GetDesc(&mut desc) };
        let params = Params { source_rect: crop, target_rect: fit, sizes: [desc.Width as f32, desc.Height as f32, size.0 as f32, size.1 as f32] };
        let key = (output.0.as_raw() as usize, output.1);
        let (luma, chroma) = {
            let mut targets = self.targets.lock().map_err(|e| e.to_string())?;
            if !targets.contains_key(&key) {
                let pair = (crate::target(gpu, output.0, DXGI_FORMAT_R8_UNORM, output.1)?, crate::target(gpu, output.0, DXGI_FORMAT_R8G8_UNORM, output.1)?);
                targets.insert(key, pair);
            }
            targets[&key].clone()
        };
        let view = view(gpu, source, DXGI_FORMAT_B8G8R8A8_UNORM)?;
        let _drawing = gpu.lock.lock().map_err(|e| e.to_string())?;
        self.pass(gpu, &self.luma, &view, &luma, size, &params)?;
        self.pass(gpu, &self.chroma, &view, &chroma, (size.0 / 2, size.1 / 2), &params)
    }

    /// A copy of `source` (BGRA) at most `edge` pixels on its longer side,
    /// read back: BGRA bytes, width, height.
    pub fn shrink(&self, gpu: &Gpu, source: &ID3D11Texture2D, edge: u32) -> Result<(Vec<u8>, u32, u32)> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { source.GetDesc(&mut desc) };
        let scale = (edge as f64 / desc.Width.max(desc.Height) as f64).min(1.0);
        let (w, h) = (((desc.Width as f64 * scale).round() as u32).max(1), ((desc.Height as f64 * scale).round() as u32).max(1));
        let mut small = self.small.lock().map_err(|e| e.to_string())?;
        if small.as_ref().is_none_or(|s| s.0 != (w, h)) {
            let picture = texture(gpu, w, h, DXGI_FORMAT_B8G8R8A8_UNORM, D3D11_BIND_RENDER_TARGET, None)?;
            let target = crate::target(gpu, &picture, DXGI_FORMAT_B8G8R8A8_UNORM, 0)?;
            let staging_desc = D3D11_TEXTURE2D_DESC {
                Width: w,
                Height: h,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                Usage: D3D11_USAGE_STAGING,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                ..Default::default()
            };
            let mut staging = None;
            win(unsafe { gpu.device.CreateTexture2D(&staging_desc, None, Some(&mut staging)) }, "preview readback")?;
            *small = Some(((w, h), picture, target, staging.ok_or("No readback texture")?));
        }
        let (_, picture, target, staging) = small.as_ref().unwrap();
        let params = Params { sizes: [desc.Width as f32, desc.Height as f32, w as f32, h as f32], ..Default::default() };
        let view = view(gpu, source, DXGI_FORMAT_B8G8R8A8_UNORM)?;
        let mut pixels = vec![0u8; (w * h * 4) as usize];
        let _drawing = gpu.lock.lock().map_err(|e| e.to_string())?;
        self.pass(gpu, &self.shrink, &view, target, (w, h), &params)?;
        unsafe {
            gpu.context.CopyResource(staging, picture);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            win(gpu.context.Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)), "preview readback")?;
            for row in 0..h as usize {
                let from = std::slice::from_raw_parts((mapped.pData as *const u8).add(row * mapped.RowPitch as usize), (w * 4) as usize);
                pixels[row * (w * 4) as usize..(row + 1) * (w * 4) as usize].copy_from_slice(from);
            }
            gpu.context.Unmap(staging, 0);
        }
        Ok((pixels, w, h))
    }
}

/// Copies of captured pictures in textures of our own (the capture's
/// pictures go back to its pool when the callback returns): a few, used in
/// turn; one device's queue keeps writing and reading them in order.
pub struct PictureRing {
    pictures: Vec<((u32, u32), ID3D11Texture2D)>,
    next: usize,
}

/// Pictures in a ring: one being written, the latest, one being encoded.
const RING_PICTURES: usize = 3;

impl Default for PictureRing {
    fn default() -> Self {
        Self { pictures: Vec::new(), next: 0 }
    }
}

impl PictureRing {
    /// Copy `crop` (x, y, w, h) of `from` into the next picture and return it.
    pub fn copy(&mut self, gpu: &Gpu, from: &ID3D11Texture2D, crop: (u32, u32, u32, u32)) -> Result<ID3D11Texture2D> {
        let (x, y, w, h) = crop;
        let slot = self.next % RING_PICTURES;
        self.next += 1;
        if self.pictures.len() <= slot || self.pictures[slot].0 != (w, h) {
            let picture = texture(gpu, w, h, DXGI_FORMAT_B8G8R8A8_UNORM, D3D11_BIND_SHADER_RESOURCE, None)?;
            if self.pictures.len() <= slot {
                self.pictures.push(((w, h), picture));
            } else {
                self.pictures[slot] = ((w, h), picture);
            }
        }
        let picture = self.pictures[slot].1.clone();
        let region = D3D11_BOX { left: x, top: y, front: 0, right: x + w, bottom: y + h, back: 1 };
        unsafe { gpu.context.CopySubresourceRegion(&picture, 0, 0, 0, 0, from, 0, Some(&region)) };
        Ok(picture)
    }
}
