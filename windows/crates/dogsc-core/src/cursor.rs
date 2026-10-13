//! Cursor sizing and click effects (macOS `CursorRenderGeometry`), shared
//! with the TypeScript mirror (src/cursorStyles.ts).

/// The arrow's height in output pixels (macOS: 44 pixels at a 1080-pixel
/// short side, times the size multiplier) for a sprite box of `size` pixels
/// at 1080, where the arrow fills 26.5 of its 32 units.
pub fn cursor_reference_height(size: f64, short_edge: f64) -> f64 {
    (short_edge * size * 26.5 / 32.0 / 1080.0).max(1.0)
}

/// A circle of a click effect, centred on the hotspot: filled, or a ring of
/// `line_width` inside its `diameter`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClickCircle {
    pub diameter: f64,
    pub line_width: f64,
    pub opacity: f64,
    pub filled: bool,
}

/// A click effect's shapes at one moment (export drawing order: accents,
/// secondary, primary). `glow`: the primary is a radial gradient instead.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClickGeometry {
    pub glow: bool,
    pub primary: ClickCircle,
    pub secondary: ClickCircle,
    /// Four dots on the axes: offset from the hotspot, diameter, opacity.
    pub accent: (f64, f64, f64),
    /// The widest extent, for the sprite's room.
    pub footprint: f64,
}

/// The click effect `style` at `progress` (0...1) for a cursor of
/// `base_height` (its reference height), with the user's opacity and scale.
pub fn click_geometry(style: &str, progress: f64, base_height: f64, opacity: f64, scale: f64) -> Option<ClickGeometry> {
    if !(0.0..=1.0).contains(&progress) || base_height <= 0.0 {
        return None;
    }
    let p = progress;
    let o = opacity.clamp(0.05, 1.0);
    let h = base_height * scale.clamp(0.4, 3.0);
    let none = ClickCircle { diameter: 0.0, line_width: 0.0, opacity: 0.0, filled: false };
    Some(match style {
        "glow" => {
            let (diameter, opacity) = if p < 0.18 {
                let b = p / 0.18;
                (h * (0.75 + 0.50 * (1.0 - (1.0 - b).powi(2))), (o * 0.78 * b).max(0.0))
            } else {
                let f = (p - 0.18) / 0.82;
                (h * (1.25 + 0.55 * f), (o * 0.78 * (1.0 - f.powf(1.4))).max(0.0))
            };
            ClickGeometry {
                glow: true,
                primary: ClickCircle { diameter, line_width: 0.0, opacity, filled: true },
                secondary: ClickCircle { diameter: diameter * 0.5, line_width: 0.0, opacity: opacity * 0.75, filled: true },
                accent: (0.0, 0.0, 0.0),
                footprint: h * 2.2,
            }
        }
        "pulse" => {
            let e = 1.0 - (1.0 - p).powf(2.5);
            let secondary = if p <= 0.55 {
                let q = p / 0.55;
                ClickCircle {
                    diameter: h * (0.25 + 0.45 * (q * std::f64::consts::PI).sin()),
                    line_width: 0.0,
                    opacity: (o * 0.55 * (1.0 - q)).max(0.0),
                    filled: true,
                }
            } else {
                none
            };
            ClickGeometry {
                glow: false,
                primary: ClickCircle {
                    diameter: h * (0.50 + 1.25 * e),
                    line_width: (h * 0.065).max(1.2),
                    opacity: (o * 0.90 * (1.0 - p)).max(0.0),
                    filled: false,
                },
                secondary,
                accent: (0.0, 0.0, 0.0),
                footprint: h * 2.0,
            }
        }
        "burst" => {
            let e = 1.0 - (1.0 - p).powi(2);
            ClickGeometry {
                glow: false,
                primary: ClickCircle {
                    diameter: (h * (0.35 - 0.18 * p)).max(1.0),
                    line_width: 0.0,
                    opacity: (o * 0.95 * (1.0 - p * p)).max(0.0),
                    filled: true,
                },
                secondary: ClickCircle {
                    diameter: h * (0.45 + 0.55 * p),
                    line_width: (h * 0.035).max(1.0),
                    opacity: (o * 0.55 * (1.0 - p)).max(0.0),
                    filled: false,
                },
                accent: (h * (0.28 + 0.38 * e), (h * 0.075 * (1.0 - p)).max(1.2), (o * 0.85 * (1.0 - p)).max(0.0)),
                footprint: h * 1.8,
            }
        }
        // Ripple.
        _ => {
            let e = 1.0 - (1.0 - p).powi(3);
            let secondary = if p < 0.35 {
                let d = p / 0.35;
                ClickCircle { diameter: h * 0.28 * (1.0 - d), line_width: 0.0, opacity: (o * 0.85 * (1.0 - d)).max(0.0), filled: true }
            } else {
                none
            };
            ClickGeometry {
                glow: false,
                primary: ClickCircle {
                    diameter: h * (0.45 + 1.45 * e),
                    line_width: (h * (0.075 - 0.04 * p)).max(1.2),
                    opacity: (o * 0.95 * (1.0 - p.powf(1.3))).max(0.0),
                    filled: false,
                },
                secondary,
                accent: (0.0, 0.0, 0.0),
                footprint: h * 2.2,
            }
        }
    })
}

/// Coverage-weighted opacity of a click effect at offset (`dx`, `dy`) from
/// the hotspot (premultiplied "over" of its shapes in drawing order).
pub fn click_alpha_at(g: &ClickGeometry, dx: f64, dy: f64) -> f64 {
    let r = dx.hypot(dy);
    let circle = |c: &ClickCircle, r: f64| -> f64 {
        if c.diameter <= 0.0 || c.opacity <= 0.001 {
            return 0.0;
        }
        let outer = c.diameter / 2.0;
        let inside = (outer - r + 0.5).clamp(0.0, 1.0);
        let coverage = if c.filled { inside } else { inside * (r - (outer - c.line_width) + 0.5).clamp(0.0, 1.0) };
        coverage * c.opacity
    };
    let over = |top: f64, below: f64| top + below * (1.0 - top);
    if g.glow {
        // A two-stop radial gradient over the primary circle.
        let outer = g.primary.diameter / 2.0;
        return if outer > 0.0 && r < outer { g.primary.opacity * (1.0 - r / outer) } else { 0.0 };
    }
    let mut alpha = 0.0;
    let (offset, size, opacity) = g.accent;
    if size > 0.0 && opacity > 0.001 && offset > 0.0 {
        let dot = ClickCircle { diameter: size, line_width: 0.0, opacity, filled: true };
        for (ax, ay) in [(0.0, -offset), (0.0, offset), (-offset, 0.0), (offset, 0.0)] {
            alpha = over(alpha, circle(&dot, (dx - ax).hypot(dy - ay)));
        }
    }
    alpha = over(circle(&g.secondary, r), alpha);
    over(circle(&g.primary, r), alpha)
}

#[cfg(test)]
mod tests {
    use super::*;

    // The same values are asserted by tests/cursor-styles.mjs against the TypeScript mirror.
    #[test]
    fn click_geometry_follows_macos() {
        let ripple = click_geometry("ripple", 0.5, 40.0, 0.8, 1.0).unwrap();
        assert!((ripple.primary.diameter - 40.0 * (0.45 + 1.45 * 0.875)).abs() < 1e-12);
        assert_eq!(ripple.secondary.diameter, 0.0);
        let glow = click_geometry("glow", 0.09, 40.0, 0.8, 1.0).unwrap();
        assert!((glow.primary.opacity - 0.8 * 0.78 * 0.5).abs() < 1e-12);
        let burst = click_geometry("burst", 0.0, 40.0, 1.0, 2.0).unwrap();
        assert!((burst.accent.0 - 80.0 * 0.28).abs() < 1e-12);
        assert!(click_geometry("pulse", 1.5, 40.0, 1.0, 1.0).is_none());
        assert!((cursor_reference_height(1.25 * 44.0 * 32.0 / 26.5, 1080.0) - 55.0).abs() < 1e-9);
    }
    #[test]
    fn ring_alpha_peaks_on_its_stroke() {
        let g = click_geometry("ripple", 0.5, 40.0, 1.0, 1.0).unwrap();
        let outer = g.primary.diameter / 2.0;
        assert!(click_alpha_at(&g, outer - g.primary.line_width / 2.0, 0.0) > 0.4);
        assert_eq!(click_alpha_at(&g, 0.0, 0.0), 0.0);
    }
}
