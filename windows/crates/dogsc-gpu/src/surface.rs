//! A swap chain shown in a window through DirectComposition, under the
//! window's child windows: the editor's webview stays on top, and wherever
//! the page is transparent the rendered frames show through.
use crate::{win, Gpu, Result};
use windows::{
    core::Interface,
    Win32::{
        Foundation::{HWND, RECT},
        UI::WindowsAndMessaging::GetClientRect,
        Graphics::{
            Direct3D11::ID3D11Texture2D,
            DirectComposition::{DCompositionCreateDevice, IDCompositionDevice, IDCompositionTarget, IDCompositionVisual},
            Dxgi::{Common::*, *},
        },
    },
};

pub struct Surface {
    swapchain: IDXGISwapChain1,
    device: IDCompositionDevice,
    _target: IDCompositionTarget,
    visual: IDCompositionVisual,
    back: Option<ID3D11Texture2D>,
    pub width: u32,
    pub height: u32,
}

impl Surface {
    /// Read physical client pixels, including a DPI change still in flight in
    /// the webview. A queued DOM resize can otherwise restore an obsolete size.
    pub fn client_size(hwnd: isize) -> Result<(u32, u32)> {
        let mut rect = RECT::default();
        unsafe { win(GetClientRect(HWND(hwnd as _), &mut rect), "client size")?; }
        Ok(((rect.right - rect.left).max(0) as u32, (rect.bottom - rect.top).max(0) as u32))
    }

    /// A `width` × `height` surface in window `hwnd` (its client area's top left).
    pub fn new(gpu: &Gpu, hwnd: isize, width: u32, height: u32) -> Result<Self> {
        let (width, height) = (width.max(1), height.max(1));
        unsafe {
            let dxgi: IDXGIDevice = win(gpu.device.cast(), "DXGI device")?;
            let adapter = win(dxgi.GetAdapter(), "DXGI adapter")?;
            let factory: IDXGIFactory2 = win(adapter.GetParent(), "DXGI factory")?;
            let swapchain = win(
                factory.CreateSwapChainForComposition(
                    &gpu.device,
                    &DXGI_SWAP_CHAIN_DESC1 {
                        Width: width,
                        Height: height,
                        Format: DXGI_FORMAT_R8G8B8A8_UNORM,
                        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                        BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
                        BufferCount: 2,
                        SwapEffect: DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL,
                        AlphaMode: DXGI_ALPHA_MODE_IGNORE,
                        ..Default::default()
                    },
                    None,
                ),
                "swap chain",
            )?;
            let device: IDCompositionDevice = win(DCompositionCreateDevice(&dxgi), "DirectComposition")?;
            // Not topmost: below the child windows (the webview).
            let target = win(device.CreateTargetForHwnd(HWND(hwnd as _), false), "composition target")?;
            let visual = win(device.CreateVisual(), "composition visual")?;
            win(visual.SetContent(&swapchain), "composition content")?;
            win(target.SetRoot(&visual), "composition root")?;
            win(device.Commit(), "composition commit")?;
            let back = win(swapchain.GetBuffer(0), "back buffer")?;
            Ok(Self { swapchain, device, _target: target, visual, back: Some(back), width, height })
        }
    }

    /// Change the size (physical pixels). Nothing may still hold the old back
    /// buffer (drop the renderer that drew into it first).
    pub fn resize(&mut self, width: u32, height: u32) -> Result<()> {
        let (width, height) = (width.max(1), height.max(1));
        if (width, height) == (self.width, self.height) {
            return Ok(());
        }
        self.back = None;
        unsafe {
            win(self.swapchain.ResizeBuffers(0, width, height, DXGI_FORMAT_UNKNOWN, DXGI_SWAP_CHAIN_FLAG(0)), "resize swap chain")?;
            self.back = Some(win(self.swapchain.GetBuffer(0), "back buffer")?);
        }
        self.width = width;
        self.height = height;
        Ok(())
    }

    /// Put the surface's top left at (`x`, `y`) of the window's client area
    /// (physical pixels), or hide it.
    pub fn place(&self, x: f32, y: f32, visible: bool) -> Result<()> {
        unsafe {
            let (x, y) = if visible { (x, y) } else { (-100_000.0, -100_000.0) };
            win(self.visual.SetOffsetX2(x), "composition offset")?;
            win(self.visual.SetOffsetY2(y), "composition offset")?;
            win(self.device.Commit(), "composition commit")
        }
    }

    /// The texture the next frame is drawn into (R8G8B8A8, the surface's size).
    pub fn back_buffer(&self) -> &ID3D11Texture2D {
        self.back.as_ref().expect("back buffer after a failed resize")
    }

    /// Show the drawn frame, at the next vertical blank when `vsync`.
    pub fn present(&self, vsync: bool) -> Result<()> {
        unsafe { win(self.swapchain.Present(vsync as u32, DXGI_PRESENT(0)).ok(), "present") }
    }

    /// Optional DXGI counters for the last displayed present. Remote drivers
    /// or a recent mode switch can make frame statistics unavailable.
    pub fn frame_counters(&self) -> Option<(u32, u32, u32)> {
        let mut stats = DXGI_FRAME_STATISTICS::default();
        unsafe { self.swapchain.GetFrameStatistics(&mut stats).ok()?; }
        Some((stats.PresentCount, stats.PresentRefreshCount, stats.SyncRefreshCount))
    }
}
