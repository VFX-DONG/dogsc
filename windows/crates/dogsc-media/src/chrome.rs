//! Screen frame chrome (macOS `screenChromeLayer`): the window or browser
//! toolbar with its traffic lights, title or address field, or a device's
//! metal rim, drawn into a picture of the whole framed card (content and
//! chrome). The content is drawn over it and the card's outer corners clip
//! it on the GPU.
use dogsc_core::{FrameKind, ScreenDecoration};

/// Straight-alpha RGBA, `width` × `height`.
pub struct ChromeImage {
    pub rgba: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

const fn rgb(v: u32) -> [f64; 3] {
    [((v >> 16) & 255) as f64 / 255.0, ((v >> 8) & 255) as f64 / 255.0, (v & 255) as f64 / 255.0]
}
struct Palette {
    surface: [f64; 3],
    toolbar: [f64; 3],
    separator: [f64; 3],
    field: [f64; 3],
    glyph: [f64; 3],
}
fn palette(dark: bool) -> Palette {
    if dark {
        Palette { surface: rgb(0x222327), toolbar: rgb(0x313238), separator: rgb(0x4B4D55), field: rgb(0x1B1C20), glyph: rgb(0xA9ABB3) }
    } else {
        Palette { surface: rgb(0xECEDF0), toolbar: rgb(0xF4F4F6), separator: rgb(0xC9CACE), field: rgb(0xFFFFFF), glyph: rgb(0x7A7C84) }
    }
}

/// A premultiplied canvas with antialiased shape fills.
struct Canvas {
    w: usize,
    h: usize,
    px: Vec<[f64; 4]>,
}
fn rounded_box(px: f64, py: f64, rect: [f64; 4], r: f64) -> f64 {
    let (hw, hh) = (rect[2] / 2.0, rect[3] / 2.0);
    let r = r.min(hw).min(hh).max(0.0);
    let (qx, qy) = ((px - rect[0] - hw).abs() - hw + r, (py - rect[1] - hh).abs() - hh + r);
    qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r
}
impl Canvas {
    fn new(w: usize, h: usize) -> Self {
        Self { w, h, px: vec![[0.0; 4]; w * h] }
    }
    /// Paints `color` (straight, with `alpha`) wherever `coverage` (0...1 at
    /// a pixel centre) is positive, within `bounds`.
    fn paint(&mut self, bounds: [f64; 4], color: [f64; 3], alpha: f64, coverage: impl Fn(f64, f64) -> f64) {
        let x0 = bounds[0].floor().max(0.0) as usize;
        let y0 = bounds[1].floor().max(0.0) as usize;
        let x1 = ((bounds[0] + bounds[2]).ceil().max(0.0) as usize).min(self.w);
        let y1 = ((bounds[1] + bounds[3]).ceil().max(0.0) as usize).min(self.h);
        for y in y0..y1 {
            for x in x0..x1 {
                let a = coverage(x as f64 + 0.5, y as f64 + 0.5).clamp(0.0, 1.0) * alpha;
                if a <= 0.0 {
                    continue;
                }
                let p = &mut self.px[y * self.w + x];
                for k in 0..3 {
                    p[k] = color[k] * a + p[k] * (1.0 - a);
                }
                p[3] = a + p[3] * (1.0 - a);
            }
        }
    }
    fn rect(&mut self, rect: [f64; 4], color: [f64; 3], alpha: f64) {
        self.rounded(rect, 0.0, color, alpha);
    }
    fn rounded(&mut self, rect: [f64; 4], r: f64, color: [f64; 3], alpha: f64) {
        self.paint([rect[0] - 1.0, rect[1] - 1.0, rect[2] + 2.0, rect[3] + 2.0], color, alpha, |x, y| 0.5 - rounded_box(x, y, rect, r));
    }
    fn circle(&mut self, cx: f64, cy: f64, d: f64, color: [f64; 3], alpha: f64) {
        self.rounded([cx - d / 2.0, cy - d / 2.0, d, d], d / 2.0, color, alpha);
    }
    /// A text coverage mask (`mask`, `mw` × `mh`) centred on (`cx`, `cy`),
    /// clipped to `clip`.
    fn text(&mut self, mask: &[u8], mw: usize, mh: usize, cx: f64, cy: f64, clip: [f64; 4], color: [f64; 3], alpha: f64) {
        let (ox, oy) = ((cx - mw as f64 / 2.0).round() as i64, (cy - mh as f64 / 2.0).round() as i64);
        for y in 0..mh {
            for x in 0..mw {
                let (tx, ty) = (ox + x as i64, oy + y as i64);
                let inside = tx >= 0 && ty >= 0 && (tx as usize) < self.w && (ty as usize) < self.h;
                let (fx, fy) = (tx as f64 + 0.5, ty as f64 + 0.5);
                if !inside || fx < clip[0] || fy < clip[1] || fx > clip[0] + clip[2] || fy > clip[1] + clip[3] {
                    continue;
                }
                let a = mask[y * mw + x] as f64 / 255.0 * alpha;
                let p = &mut self.px[ty as usize * self.w + tx as usize];
                for k in 0..3 {
                    p[k] = color[k] * a + p[k] * (1.0 - a);
                }
                p[3] = a + p[3] * (1.0 - a);
            }
        }
    }
    fn rgba(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.w * self.h * 4);
        for p in &self.px {
            let a = p[3];
            let c = |v: f64| if a > 0.0 { (v / a * 255.0).round().clamp(0.0, 255.0) as u8 } else { 0 };
            out.extend_from_slice(&[c(p[0]), c(p[1]), c(p[2]), (a * 255.0).round() as u8]);
        }
        out
    }
}

/// The chrome of `d` (its outer rectangle at the picture's origin, output
/// pixels at the picture's resolution).
pub fn chrome_image(d: &ScreenDecoration) -> ChromeImage {
    let (w, h) = (d.outer[2].ceil().max(1.0) as usize, d.outer[3].ceil().max(1.0) as usize);
    let mut c = Canvas::new(w, h);
    let at = |r: [f64; 4]| [r[0] - d.outer[0], r[1] - d.outer[1], r[2], r[3]];
    let outer = at(d.outer);
    let colors = palette(d.dark);
    let r = d.outer_radius;
    if matches!(d.kind, FrameKind::Phone | FrameKind::Tablet) {
        // A metal rim (top left light, bottom right dark), the dark face and
        // a faint highlight ring.
        let to_linear = |v: f64| v.powf(2.2);
        let (light, dark) = ([0.52, 0.54, 0.56].map(to_linear), [0.17, 0.18, 0.20].map(to_linear));
        let length = outer[2] * outer[2] + outer[3] * outer[3];
        for y in 0..h {
            for x in 0..w {
                let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                let t = ((px * outer[2] + py * outer[3]) / length).clamp(0.0, 1.0);
                let cov = (0.5 - rounded_box(px, py, outer, r)).clamp(0.0, 1.0);
                let color: [f64; 3] = std::array::from_fn(|k| (light[k] + (dark[k] - light[k]) * t).powf(1.0 / 2.2));
                c.px[y * w + x] = [color[0] * cov, color[1] * cov, color[2] * cov, cov];
            }
        }
        let short = outer[2].min(outer[3]);
        let rim = (short * 0.006).max(0.8);
        c.rounded([outer[0] + rim, outer[1] + rim, outer[2] - 2.0 * rim, outer[3] - 2.0 * rim], (r - rim).max(0.0), [0.055, 0.06, 0.065], 1.0);
        let hw = (short * 0.006).max(0.8);
        let inner = [outer[0] + hw * 0.7, outer[1] + hw * 0.7, outer[2] - hw * 1.4, outer[3] - hw * 1.4];
        let inner_r = (r - hw).max(0.0);
        c.paint(outer, colors.separator, 0.42, |x, y| {
            (0.5 - rounded_box(x, y, outer, r)).clamp(0.0, 1.0) * (0.5 + rounded_box(x, y, inner, inner_r)).clamp(0.0, 1.0)
        });
        return ChromeImage { rgba: c.rgba(), width: w as u32, height: h as u32 };
    }
    c.rect(outer, colors.surface, 1.0);
    let tb = at(d.toolbar);
    c.rect(tb, colors.toolbar, 1.0);
    let th = tb[3];
    let separator = (th * 0.035).max(0.75);
    c.rect([tb[0], tb[1] + th - separator, tb[2], separator], colors.separator, 1.0);
    let diameter = (th * 0.23).max(1.5).min(th * 0.32);
    let margin = (th * 0.31).max(diameter);
    let spacing = diameter * 1.62;
    let mid_y = tb[1] + th / 2.0;
    for (i, color) in [rgb(0xFF5F57), rgb(0xFEBC2E), rgb(0x28C840)].into_iter().enumerate() {
        c.circle(tb[0] + margin + i as f64 * spacing + diameter / 2.0, mid_y, diameter, color, 1.0);
    }
    let controls_end = tb[0] + margin + spacing * 2.0 + diameter;
    let mid_x = tb[0] + tb[2] / 2.0;
    match d.kind {
        FrameKind::Browser => {
            let field_margin = (th * 0.28).max(2.0);
            let (min_x, max_x) = (controls_end + field_margin, tb[0] + tb[2] - field_margin);
            let available = (max_x - min_x).max(2.0);
            let field_h = (th * 0.44).max(2.0);
            let font = (field_h * 0.38).max(5.0);
            let text = (!d.address.is_empty()).then(|| text_mask(&d.address, font, 400)).flatten();
            let text_w = text.as_ref().map(|t| t.1 as f64).unwrap_or(0.0);
            let field_w = (text_w + field_h * 1.7).max(field_h * 3.0).min(available);
            let cx = mid_x.max(min_x + field_w / 2.0).min(max_x - field_w / 2.0);
            let field = [cx - field_w / 2.0, mid_y - field_h / 2.0, field_w, field_h];
            c.rounded(field, field_h / 2.0, colors.field, 1.0);
            let glyph = (field_h * 0.22).max(1.0);
            c.circle(field[0] + field_h * 0.34, mid_y, glyph, colors.glyph, 0.62);
            if let Some((mask, mw, mh)) = fitted_text(&d.address, font, 400, (field_w - field_h * 1.35).max(2.0), text) {
                c.text(&mask, mw, mh, cx, mid_y, field, colors.glyph, 0.86);
            }
        }
        _ => {
            if d.title.is_empty() {
                let (tw, tht) = ((tb[2] * 0.22).min(th * 3.2), (th * 0.11).max(1.0));
                c.rounded([mid_x - tw / 2.0, mid_y - tht / 2.0, tw, tht], tht / 2.0, colors.glyph, 0.38);
            } else {
                let font = (th * 0.30).max(5.0);
                if let Some((mask, mw, mh)) = fitted_text(&d.title, font, 500, (tb[2] * 0.46).max(2.0), None) {
                    c.text(&mask, mw, mh, mid_x, mid_y, tb, colors.glyph, 0.86);
                }
            }
        }
    }
    ChromeImage { rgba: c.rgba(), width: w as u32, height: h as u32 }
}

/// `text` at `size` pixels, scaled down uniformly to fit `max_width`.
fn fitted_text(text: &str, size: f64, weight: i32, max_width: f64, measured: Option<(Vec<u8>, usize, usize)>) -> Option<(Vec<u8>, usize, usize)> {
    let first = measured.or_else(|| text_mask(text, size, weight))?;
    if first.1 as f64 <= max_width {
        return Some(first);
    }
    text_mask(text, size * max_width / first.1 as f64, weight)
}

/// A coverage mask of `text` in the system UI font, with a pixel of room.
#[cfg(windows)]
fn text_mask(text: &str, size: f64, weight: i32) -> Option<(Vec<u8>, usize, usize)> {
    use std::ffi::c_void;
    #[repr(C)]
    struct BitmapInfoHeader {
        size: u32,
        width: i32,
        height: i32,
        planes: u16,
        bit_count: u16,
        compression: u32,
        size_image: u32,
        x_ppm: i32,
        y_ppm: i32,
        clr_used: u32,
        clr_important: u32,
    }
    #[repr(C)]
    struct BitmapInfo {
        header: BitmapInfoHeader,
        colors: [u32; 1],
    }
    #[repr(C)]
    struct Size {
        cx: i32,
        cy: i32,
    }
    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn CreateCompatibleDC(dc: isize) -> isize;
        fn DeleteDC(dc: isize) -> i32;
        fn CreateFontW(h: i32, w: i32, esc: i32, orient: i32, weight: i32, italic: u32, underline: u32, strike: u32, charset: u32, out: u32, clip: u32, quality: u32, pitch: u32, face: *const u16) -> isize;
        fn CreateDIBSection(dc: isize, info: *const BitmapInfo, usage: u32, bits: *mut *mut c_void, section: isize, offset: u32) -> isize;
        fn SelectObject(dc: isize, object: isize) -> isize;
        fn DeleteObject(object: isize) -> i32;
        fn SetTextColor(dc: isize, color: u32) -> u32;
        fn SetBkMode(dc: isize, mode: i32) -> i32;
        fn GetTextExtentPoint32W(dc: isize, text: *const u16, count: i32, size: *mut Size) -> i32;
        fn TextOutW(dc: isize, x: i32, y: i32, text: *const u16, count: i32) -> i32;
        fn GdiFlush() -> i32;
    }
    let wide: Vec<u16> = text.encode_utf16().collect();
    let face: Vec<u16> = "Segoe UI".encode_utf16().chain([0]).collect();
    let height = size.round().max(1.0) as i32;
    unsafe {
        let dc = CreateCompatibleDC(0);
        if dc == 0 {
            return None;
        }
        // ANTIALIASED_QUALITY (4): grey antialiasing, no ClearType colour.
        let font = CreateFontW(-height, 0, 0, 0, weight, 0, 0, 0, 1, 0, 0, 4, 0, face.as_ptr());
        let previous_font = SelectObject(dc, font);
        let mut extent = Size { cx: 0, cy: 0 };
        GetTextExtentPoint32W(dc, wide.as_ptr(), wide.len() as i32, &mut extent);
        let (w, h) = ((extent.cx + 2).max(1) as usize, (extent.cy + 2).max(1) as usize);
        let info = BitmapInfo {
            header: BitmapInfoHeader { size: 40, width: w as i32, height: -(h as i32), planes: 1, bit_count: 32, compression: 0, size_image: 0, x_ppm: 0, y_ppm: 0, clr_used: 0, clr_important: 0 },
            colors: [0],
        };
        let mut bits: *mut c_void = std::ptr::null_mut();
        let bitmap = CreateDIBSection(dc, &info, 0, &mut bits, 0, 0);
        let mut mask = None;
        if bitmap != 0 && !bits.is_null() {
            let previous_bitmap = SelectObject(dc, bitmap);
            SetBkMode(dc, 1);
            SetTextColor(dc, 0x00FF_FFFF);
            TextOutW(dc, 1, 1, wide.as_ptr(), wide.len() as i32);
            GdiFlush();
            let pixels = std::slice::from_raw_parts(bits as *const u8, w * h * 4);
            mask = Some((pixels.chunks_exact(4).map(|p| p[0].max(p[1]).max(p[2])).collect(), w, h));
            SelectObject(dc, previous_bitmap);
            DeleteObject(bitmap);
        }
        SelectObject(dc, previous_font);
        DeleteObject(font);
        DeleteDC(dc);
        mask
    }
}
#[cfg(not(windows))]
fn text_mask(_: &str, _: f64, _: i32) -> Option<(Vec<u8>, usize, usize)> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    fn decoration(kind: FrameKind, title: &str) -> ScreenDecoration {
        ScreenDecoration {
            kind,
            dark: true,
            outer: [10.0, 20.0, 400.0, 300.0],
            toolbar: [10.0, 20.0, 400.0, 44.0],
            outer_radius: 18.0,
            content_radius: 0.0,
            scale: 1.0,
            title: title.into(),
            address: "example.com".into(),
        }
    }
    #[test]
    fn window_chrome_has_toolbar_lights_and_title() {
        let image = chrome_image(&decoration(FrameKind::Window, "DogSC 演示"));
        assert_eq!((image.width, image.height), (400, 300));
        let at = |x: usize, y: usize| &image.rgba[(y * 400 + x) * 4..(y * 400 + x) * 4 + 4];
        // The first traffic light (red) and the toolbar colour beside it.
        let d = (40.0f64 * 0.23).max(1.5);
        let x = ((40.0f64 * 0.31).max(d) + d / 2.0) as usize;
        assert!(at(x, 21)[0] > 200 && at(x, 21)[1] < 120, "{:?}", at(x, 21));
        assert_eq!(&at(380, 5)[..3], &[0x31, 0x32, 0x38]);
        // The title's glyphs in the toolbar's middle.
        let lit = (150..250).any(|x| (12..32).any(|y| at(x, y)[0] > 0x60));
        assert!(lit, "title text drawn");
        // The surface below the toolbar.
        assert_eq!(&at(200, 200)[..3], &[0x22, 0x23, 0x27]);
    }
    #[test]
    fn device_chrome_is_a_dark_face_in_a_metal_rim() {
        let image = chrome_image(&decoration(FrameKind::Phone, ""));
        let face = &image.rgba[(150 * 400 + 200) * 4..(150 * 400 + 200) * 4 + 3];
        assert!(face.iter().all(|&v| v < 30), "{face:?}");
    }
}
