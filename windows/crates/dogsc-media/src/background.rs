//! macOS canvas backgrounds: the five tiled patterns and the three animated
//! ones (`patternImage` and `dynamicFlowImage`), as the GPU draws them.

/// A pattern's look (macOS `patternPalette` and tile proportions).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PatternSpec {
    pub background: [f64; 3],
    /// Grid line or lattice colour and alpha.
    pub stroke: Option<([f64; 3], f64)>,
    pub dot: Option<([f64; 3], f64)>,
    /// Tile size, fraction of the canvas' short side.
    pub fraction: f64,
    /// Two diagonals instead of a square grid.
    pub isometric: bool,
}

pub fn pattern_spec(id: &str) -> Option<PatternSpec> {
    let gray = |w: f64| [w, w, w];
    Some(match id {
        "obsidianGrid" => PatternSpec { background: gray(0.060), stroke: Some((gray(0.32), 0.34)), dot: None, fraction: 0.0425, isometric: false },
        "engineeringWhiteGrid" => PatternSpec { background: gray(0.968), stroke: Some((gray(0.68), 0.34)), dot: None, fraction: 0.040, isometric: false },
        "midnightDots" => PatternSpec { background: gray(0.065), stroke: None, dot: Some(([0.76, 0.68, 0.54], 0.36)), fraction: 0.032, isometric: false },
        "architecturalDots" => PatternSpec { background: gray(0.972), stroke: None, dot: Some((gray(0.54), 0.30)), fraction: 0.030, isometric: false },
        "isometricMesh" => PatternSpec { background: gray(0.075), stroke: Some(([0.44, 0.41, 0.38], 0.34)), dot: None, fraction: 0.050, isometric: true },
        _ => return None,
    })
}

/// The tile size (output pixels) of pattern `id` on a canvas whose short side
/// is `short`, before it is snapped to half pixels.
pub fn tile_size(id: &str, short: f64, scale: f64) -> f64 {
    let fraction = pattern_spec(id).map(|s| s.fraction).unwrap_or(0.04);
    (short.max(2.0) * fraction * scale).max(9.0)
}

/// What a canvas background string asks the GPU to draw.
#[derive(Debug, Clone, PartialEq)]
pub enum BackgroundKind {
    /// A colour, gradient or image, drawn once into a picture.
    Picture,
    /// A pattern, drifting by `drift` tiles a second (the animated grids).
    Pattern { id: &'static str, drift: (f64, f64) },
    Aurora,
    Video(String),
}
pub fn background_kind(background: &str) -> BackgroundKind {
    let pattern = |id: &str| ["obsidianGrid", "engineeringWhiteGrid", "midnightDots", "architecturalDots", "isometricMesh"].into_iter().find(|p| *p == id);
    if let Some(id) = background.strip_prefix("pattern:") {
        return BackgroundKind::Pattern { id: pattern(id).unwrap_or("obsidianGrid"), drift: (0.0, 0.0) };
    }
    if let Some(id) = background.strip_prefix("dynamic:") {
        return match id {
            "starfieldDots" => BackgroundKind::Pattern { id: "midnightDots", drift: (0.07, 0.04) },
            "auroraFluid" => BackgroundKind::Aurora,
            // The macOS glow under the drifting grid never shows through it.
            _ => BackgroundKind::Pattern { id: "obsidianGrid", drift: (0.10, 0.065) },
        };
    }
    if let Some(path) = background.strip_prefix("video:") {
        return BackgroundKind::Video(path.into());
    }
    BackgroundKind::Picture
}

/// The repeated part of pattern `id` (its lines or dot, transparent
/// elsewhere) for tiles of `tile` pixels (a multiple of 0.5), drawn at twice
/// that size: straight-alpha RGBA and its side. None when it draws nothing.
pub fn pattern_tile(id: &str, tile: f64, opacity: f64) -> Option<(Vec<u8>, u32)> {
    let spec = pattern_spec(id)?;
    let opacity = (opacity.clamp(0.0, 1.0) * 100.0).round() / 100.0;
    if opacity <= 0.0 {
        return None;
    }
    let n = ((tile * 2.0).ceil() as u32).max(2);
    let k = n as f64 / tile;
    let line = (tile * 0.008).max(0.75);
    let mut rgba = vec![0u8; (n * n * 4) as usize];
    // Tile coordinates (y up, as Core Graphics draws the tile).
    for row in 0..n {
        for col in 0..n {
            let (x, y) = ((col as f64 + 0.5) / k, (n as f64 - row as f64 - 0.5) / k);
            let px = 1.0 / k;
            let mut layers: Vec<([f64; 3], f64)> = vec![];
            if let Some((color, alpha)) = spec.stroke {
                let d = if spec.isometric {
                    // Lines (0,0)-(t,t) and (0,t)-(t,0).
                    ((x - y).abs()).min((x + y - tile).abs()) / std::f64::consts::SQRT_2
                } else {
                    // The tile's border, inset by half a line.
                    let (inset, side) = (line / 2.0, (tile - line).max(1.0));
                    let (dx, dy) = ((x - inset).abs().min((x - inset - side).abs()), (y - inset).abs().min((y - inset - side).abs()));
                    let inside_x = x >= inset - line / 2.0 && x <= inset + side + line / 2.0;
                    let inside_y = y >= inset - line / 2.0 && y <= inset + side + line / 2.0;
                    match (inside_x, inside_y) {
                        (true, true) => dx.min(dy),
                        _ => f64::INFINITY,
                    }
                };
                let coverage = ((line / 2.0 - d) / px + 0.5).clamp(0.0, 1.0);
                layers.push((color, alpha * opacity * coverage));
            }
            if let Some((color, alpha)) = spec.dot {
                let radius = (tile * 0.026).max(0.8);
                let d = (x - tile / 2.0).hypot(y - tile / 2.0);
                let coverage = ((radius - d) / px + 0.5).clamp(0.0, 1.0);
                layers.push((color, alpha * opacity * coverage));
            }
            let (mut c, mut a) = ([0.0; 3], 0.0);
            for (color, alpha) in layers {
                for i in 0..3 {
                    c[i] = color[i] * alpha + c[i] * (1.0 - alpha);
                }
                a = alpha + a * (1.0 - alpha);
            }
            let i = ((row * n + col) * 4) as usize;
            if a > 0.0 {
                rgba[i..i + 4].copy_from_slice(&[
                    (c[0] / a * 255.0).round() as u8,
                    (c[1] / a * 255.0).round() as u8,
                    (c[2] / a * 255.0).round() as u8,
                    (a * 255.0).round() as u8,
                ]);
            }
        }
    }
    Some((rgba, n))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grid_tile_draws_its_border_and_dots_their_centre() {
        let (grid, n) = pattern_tile("obsidianGrid", 45.0, 1.0).unwrap();
        assert_eq!(n, 90);
        let alpha = |rgba: &[u8], n: u32, x: u32, y: u32| rgba[((y * n + x) * 4 + 3) as usize];
        assert!(alpha(&grid, n, 0, 45) > 60 && alpha(&grid, n, 0, 45) < 140 && alpha(&grid, n, 45, 45) == 0);
        let (dots, n) = pattern_tile("midnightDots", 34.0, 0.5).unwrap();
        assert!(alpha(&dots, n, 34, 34) > 30 && alpha(&dots, n, 34, 34) < 100 && alpha(&dots, n, 2, 2) == 0);
        assert!(pattern_tile("obsidianGrid", 45.0, 0.0).is_none());
    }
    #[test]
    fn background_strings_map_to_kinds() {
        assert_eq!(background_kind("dynamic:starfieldDots"), BackgroundKind::Pattern { id: "midnightDots", drift: (0.07, 0.04) });
        assert_eq!(background_kind("#ffffff"), BackgroundKind::Picture);
        assert_eq!(background_kind("video:C:/a.mp4"), BackgroundKind::Video("C:/a.mp4".into()));
    }
}
