//! Export-side cursor sprites and click feedback.
//!
//! Sprite shapes come from `shared/cursor-styles.json`, the same file the
//! WebView preview draws with SVG, and the click equations mirror
//! `clickPrimitives` in `src/cursorStyles.ts`.

use serde::Deserialize;
use std::{collections::HashMap, sync::OnceLock};

const LIBRARY_JSON: &str = include_str!("../../../shared/cursor-styles.json");
const SUPERSAMPLE: usize = 3;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Library {
    view_box: f64,
    styles: Vec<StyleDef>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Shadow {
    dx: f64,
    dy: f64,
    blur: f64,
    color: String,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StyleDef {
    id: String,
    hotspot: [f64; 2],
    shadow: Option<Shadow>,
    shapes: Vec<ShapeDef>,
}
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum ShapeDef {
    #[serde(rename_all = "camelCase")]
    Polygon { points: Vec<[f64; 2]>, fill: String, stroke: String, stroke_width: f64 },
    #[serde(rename_all = "camelCase")]
    Ellipse { cx: f64, cy: f64, rx: f64, ry: f64, fill: String, stroke: String, stroke_width: f64 },
}

/// A shape as a closed polygon in style units, with straight RGBA colours.
struct Shape {
    points: Vec<(f64, f64)>,
    fill: [f64; 4],
    stroke: [f64; 4],
    stroke_width: f64,
}
pub struct CursorSprite {
    view_box: f64,
    hotspot: (f64, f64),
    shadow: Option<((f64, f64), f64, [f64; 4])>,
    shapes: Vec<Shape>,
}

fn rgba(hex: &str) -> [f64; 4] {
    let value = hex.trim_start_matches('#');
    let channel = |i: usize| u8::from_str_radix(value.get(i..i + 2).unwrap_or("ff"), 16).unwrap_or(255) as f64 / 255.0;
    [channel(0), channel(2), channel(4), if value.len() >= 8 { channel(6) } else { 1.0 }]
}

fn library() -> &'static Library {
    static LIBRARY: OnceLock<Library> = OnceLock::new();
    LIBRARY.get_or_init(|| serde_json::from_str(LIBRARY_JSON).expect("shared/cursor-styles.json is valid"))
}

/// All sprite ids, in library order.
pub fn style_ids() -> Vec<&'static str> {
    library().styles.iter().map(|s| s.id.as_str()).collect()
}

impl CursorSprite {
    /// Load a sprite by id; unknown ids fall back to the arrow like the preview.
    pub fn new(id: &str) -> Self {
        let lib = library();
        let def = lib.styles.iter().find(|s| s.id == id).or_else(|| lib.styles.iter().find(|s| s.id == "arrow")).unwrap_or(&lib.styles[0]);
        let shapes = def
            .shapes
            .iter()
            .map(|shape| match shape {
                ShapeDef::Polygon { points, fill, stroke, stroke_width } => Shape {
                    points: points.iter().map(|p| (p[0], p[1])).collect(),
                    fill: rgba(fill),
                    stroke: rgba(stroke),
                    stroke_width: *stroke_width,
                },
                ShapeDef::Ellipse { cx, cy, rx, ry, fill, stroke, stroke_width } => Shape {
                    points: (0..72)
                        .map(|i| {
                            let a = i as f64 / 72.0 * std::f64::consts::TAU;
                            (cx + rx * a.cos(), cy + ry * a.sin())
                        })
                        .collect(),
                    fill: rgba(fill),
                    stroke: rgba(stroke),
                    stroke_width: *stroke_width,
                },
            })
            .collect();
        Self {
            view_box: lib.view_box,
            hotspot: (def.hotspot[0], def.hotspot[1]),
            shadow: def.shadow.as_ref().map(|s| ((s.dx, s.dy), s.blur, rgba(&s.color))),
            shapes,
        }
    }

    /// Straight-alpha colour of the sprite at a point in style units.
    fn sample(&self, x: f64, y: f64) -> [f64; 4] {
        let mut out = [0.0; 4];
        if let Some(((dx, dy), blur, color)) = self.shadow {
            let distance = self
                .shapes
                .iter()
                .map(|shape| signed_distance(&shape.points, x - dx, y - dy))
                .fold(f64::INFINITY, f64::min);
            // CSS drop-shadow blur is a radius; its Gaussian sigma is half of it.
            let sigma = (blur / 2.0).max(0.25);
            let coverage = 1.0 - smoothstep((distance + sigma) / (sigma * 3.0));
            over(&mut out, [color[0], color[1], color[2], color[3] * coverage]);
        }
        for shape in &self.shapes {
            let distance = signed_distance(&shape.points, x, y);
            if distance < 0.0 {
                over(&mut out, shape.fill);
            }
            if distance.abs() <= shape.stroke_width / 2.0 {
                over(&mut out, shape.stroke);
            }
        }
        out
    }

    /// Draw the sprite into a square RGBA buffer with the hotspot at its centre.
    /// `box_px` is the sprite box side in pixels; `degrees` rotates about the hotspot.
    pub fn rasterize(&self, size: usize, box_px: f64, degrees: f64) -> Vec<u8> {
        let mut frame = vec![0u8; size * size * 4];
        let mid = size as f64 / 2.0;
        let scale = box_px / self.view_box;
        if scale <= 0.0 {
            return frame;
        }
        let (sin, cos) = (-degrees.to_radians()).sin_cos();
        let reach = self.view_box * scale * 1.5 + 2.0;
        for py in 0..size {
            for px in 0..size {
                let (cx, cy) = (px as f64 + 0.5 - mid, py as f64 + 0.5 - mid);
                if cx.abs() > reach || cy.abs() > reach {
                    continue;
                }
                let mut sum = [0.0; 4];
                for sy in 0..SUPERSAMPLE {
                    for sx in 0..SUPERSAMPLE {
                        let qx = cx + (sx as f64 + 0.5) / SUPERSAMPLE as f64 - 0.5;
                        let qy = cy + (sy as f64 + 0.5) / SUPERSAMPLE as f64 - 0.5;
                        let (rx, ry) = (qx * cos - qy * sin, qx * sin + qy * cos);
                        let c = self.sample(rx / scale + self.hotspot.0, ry / scale + self.hotspot.1);
                        for k in 0..3 {
                            sum[k] += c[k] * c[3];
                        }
                        sum[3] += c[3];
                    }
                }
                let samples = (SUPERSAMPLE * SUPERSAMPLE) as f64;
                let alpha = sum[3] / samples;
                if alpha <= 0.0 {
                    continue;
                }
                let i = (py * size + px) * 4;
                for k in 0..3 {
                    frame[i + k] = ((sum[k] / sum[3]) * 255.0).round().clamp(0.0, 255.0) as u8;
                }
                frame[i + 3] = (alpha * 255.0).round().clamp(0.0, 255.0) as u8;
            }
        }
        frame
    }
}

fn smoothstep(value: f64) -> f64 {
    let t = value.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// "Over" composite of straight-alpha colours.
fn over(dst: &mut [f64; 4], src: [f64; 4]) {
    let a = src[3] + dst[3] * (1.0 - src[3]);
    if a <= 0.0 {
        return;
    }
    for k in 0..3 {
        dst[k] = (src[k] * src[3] + dst[k] * dst[3] * (1.0 - src[3])) / a;
    }
    dst[3] = a;
}

/// Distance to the polygon outline, negative inside (even-odd rule).
fn signed_distance(points: &[(f64, f64)], x: f64, y: f64) -> f64 {
    let mut inside = false;
    let mut best = f64::INFINITY;
    let mut j = points.len() - 1;
    for i in 0..points.len() {
        let (ax, ay) = points[i];
        let (bx, by) = points[j];
        if (ay > y) != (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax {
            inside = !inside;
        }
        let (ex, ey) = (bx - ax, by - ay);
        let t = (((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey).max(1e-12)).clamp(0.0, 1.0);
        best = best.min((x - ax - ex * t).hypot(y - ay - ey * t));
        j = i;
    }
    if inside { -best } else { best }
}

/// Caches rotated sprites; tilt angles are quantized to a quarter degree.
pub struct SpriteCache {
    sprite: CursorSprite,
    size: usize,
    box_px: f64,
    frames: HashMap<i32, Vec<u8>>,
}
impl SpriteCache {
    pub fn new(id: &str, size: usize, box_px: f64) -> Self {
        Self { sprite: CursorSprite::new(id), size, box_px, frames: HashMap::new() }
    }
    pub fn frame(&mut self, degrees: f64) -> &[u8] {
        let key = (degrees * 4.0).round() as i32;
        if self.frames.len() > 512 && !self.frames.contains_key(&key) {
            self.frames.clear();
        }
        let (sprite, size, box_px) = (&self.sprite, self.size, self.box_px);
        self.frames.entry(key).or_insert_with(|| sprite.rasterize(size, box_px, key as f64 / 4.0))
    }
}

pub enum ClickPrimitive {
    Ring { radius: f64, width: f64, alpha: f64 },
    Disc { radius: f64, alpha: f64 },
    Glow { radius: f64, alpha: f64 },
    Dot { x: f64, y: f64, radius: f64, alpha: f64 },
}

fn ease_out_cubic(t: f64) -> f64 {
    1.0 - (1.0 - t.clamp(0.0, 1.0)).powi(3)
}

/// Mirrors `clickPrimitives` in src/cursorStyles.ts. The ripple style keeps the
/// original ring and is drawn by the caller.
pub fn click_primitives(style: &str, progress: f64, base: f64, envelope: f64) -> Vec<ClickPrimitive> {
    let p = progress.clamp(0.0, 1.0);
    let e = ease_out_cubic(p);
    let h = base;
    if envelope <= 0.0 || p >= 1.0 {
        return vec![];
    }
    match style {
        "glow" => vec![ClickPrimitive::Glow { radius: h * (0.3 + 0.8 * e), alpha: envelope * (1.0 - p).sqrt() }],
        "pulse" => {
            let mut parts = vec![ClickPrimitive::Ring { radius: h * (0.25 + 0.625 * e), width: (h * 0.07).max(1.0), alpha: envelope }];
            if p <= 0.55 {
                parts.push(ClickPrimitive::Disc {
                    radius: h * 0.275 * (std::f64::consts::PI * (p / 0.55).min(1.0)).sin(),
                    alpha: envelope * 0.6 * (1.0 - p / 0.55),
                });
            }
            parts
        }
        "burst" => {
            let d = h * (0.2 + 0.4 * e);
            let r = h * 0.06 * (1.0 - p);
            vec![
                ClickPrimitive::Disc { radius: h * 0.25 * (1.0 - p), alpha: envelope },
                ClickPrimitive::Ring { radius: h * (0.15 + 0.6 * e), width: (h * 0.04).max(1.0), alpha: envelope * 0.8 },
                ClickPrimitive::Dot { x: d, y: 0.0, radius: r, alpha: envelope },
                ClickPrimitive::Dot { x: -d, y: 0.0, radius: r, alpha: envelope },
                ClickPrimitive::Dot { x: 0.0, y: d, radius: r, alpha: envelope },
                ClickPrimitive::Dot { x: 0.0, y: -d, radius: r, alpha: envelope },
            ]
        }
        _ => vec![],
    }
}

/// Alpha of the click primitives at an offset from the hotspot.
pub fn click_alpha_at(parts: &[ClickPrimitive], dx: f64, dy: f64) -> f64 {
    let r = dx.hypot(dy);
    let mut out = 0.0f64;
    for part in parts {
        let a = match *part {
            ClickPrimitive::Ring { radius, width, alpha } => alpha * (width / 2.0 + 0.5 - (r - radius).abs()).clamp(0.0, 1.0),
            ClickPrimitive::Disc { radius, alpha } => alpha * (radius + 0.5 - r).clamp(0.0, 1.0),
            ClickPrimitive::Glow { radius, alpha } => if radius > 0.0 { alpha * (1.0 - r / radius).clamp(0.0, 1.0) } else { 0.0 },
            ClickPrimitive::Dot { x, y, radius, alpha } => alpha * (radius + 0.5 - (dx - x).hypot(dy - y)).clamp(0.0, 1.0),
        };
        out = a + out * (1.0 - a);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alpha(frame: &[u8], size: usize, x: usize, y: usize) -> u8 {
        frame[(y * size + x) * 4 + 3]
    }

    #[test]
    fn every_shared_style_loads_and_unknown_ids_fall_back_to_the_arrow() {
        let ids = style_ids();
        assert!(ids.contains(&"arrow") && ids.contains(&"touch-dot") && ids.len() >= 6, "{ids:?}");
        for id in ids {
            let frame = CursorSprite::new(id).rasterize(96, 32.0, 0.0);
            assert!(frame.chunks(4).any(|p| p[3] > 200), "{id} draws nothing");
        }
        assert_eq!(CursorSprite::new("missing").rasterize(64, 32.0, 0.0), CursorSprite::new("arrow").rasterize(64, 32.0, 0.0));
    }

    #[test]
    fn arrow_hotspot_sits_at_the_sprite_centre_and_rotates_about_it() {
        // Box side 32 px means one pixel per style unit. Hotspot (4,3) is at the centre (48,48).
        let size = 96;
        let frame = CursorSprite::new("arrow").rasterize(size, 32.0, 0.0);
        assert!(alpha(&frame, size, 49, 52) > 200, "body just below-right of the tip");
        assert!(alpha(&frame, size, 44, 44) < 40, "nothing up-left of the tip");
        assert!(alpha(&frame, size, 50, 62) > 200, "arrow body extends downward");
        // Rotating 90° clockwise moves the body from below the hotspot to its left.
        let turned = CursorSprite::new("arrow").rasterize(size, 32.0, 90.0);
        assert!(alpha(&turned, size, 33, 50) > 200);
        assert!(alpha(&turned, size, 50, 62) < 40);
    }

    #[test]
    fn click_styles_match_preview_equations() {
        assert!(click_primitives("ripple", 0.3, 24.0, 1.0).is_empty());
        assert!(click_primitives("glow", 1.0, 24.0, 1.0).is_empty());
        let glow = click_primitives("glow", 0.0, 20.0, 0.8);
        assert!(matches!(glow[0], ClickPrimitive::Glow { radius, alpha } if (radius - 6.0).abs() < 1e-12 && (alpha - 0.8).abs() < 1e-12));
        let pulse = click_primitives("pulse", 0.6, 40.0, 1.0);
        assert_eq!(pulse.len(), 1, "inner disc ends after 55%");
        let burst = click_primitives("burst", 0.5, 40.0, 1.0);
        assert_eq!(burst.len(), 6);
        assert!(click_alpha_at(&burst, 0.0, 0.0) > 0.9);
        assert!(click_alpha_at(&[], 3.0, 3.0) == 0.0);
    }
}
