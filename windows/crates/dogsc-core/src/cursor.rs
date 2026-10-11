//! Cursor motion equations shared with the TypeScript preview (src/cursorStyles.ts).

/// macOS "smooth" cursor motion profile.
pub const TILT_WINDOW: f64 = 0.08;
const TILT_MAX_DEGREES: f64 = 9.0;
const TILT_PREVIOUS_WEIGHT: f64 = 0.38;
const TILT_SPAN: f64 = 0.18;

/// Tilt-while-moving angle in degrees from pointer positions now, one window
/// earlier and two windows earlier (normalized coordinates). Positive values
/// rotate clockwise. `strength` 0 disables tilt; 2–4 match macOS 200–400%.
pub fn cursor_tilt_degrees(now: Option<(f64, f64)>, previous: Option<(f64, f64)>, earlier: Option<(f64, f64)>, strength: f64) -> f64 {
    let (Some(now), Some(previous)) = (now, previous) else { return 0.0 };
    if strength == 0.0 || !strength.is_finite() {
        return 0.0;
    }
    let before = earlier.unwrap_or(previous);
    let recent = ((now.0 - previous.0) / TILT_WINDOW, (now.1 - previous.1) / TILT_WINDOW);
    let prior = ((previous.0 - before.0) / TILT_WINDOW, (previous.1 - before.1) / TILT_WINDOW);
    let vx = recent.0 + (prior.0 - recent.0) * TILT_PREVIOUS_WEIGHT;
    let vy = recent.1 + (prior.1 - recent.1) * TILT_PREVIOUS_WEIGHT;
    let speed = vx.hypot(vy);
    if speed <= 1e-9 {
        return 0.0;
    }
    let s = strength.clamp(2.0, 4.0);
    let threshold = 0.006 / s;
    let torque = ((vx - vy) / speed / std::f64::consts::SQRT_2).clamp(-1.0, 1.0);
    let t = ((speed - threshold) / (TILT_SPAN / s)).clamp(0.0, 1.0);
    let response = t * t * (3.0 - 2.0 * t);
    let degrees = -TILT_MAX_DEGREES * (0.35 + 0.65 * s) * response * torque;
    if degrees == 0.0 { 0.0 } else { degrees }
}

/// Click progress recovered from the evaluated ripple radius (radius = size × (0.5 + progress)).
pub fn click_progress(click_radius: f64, cursor_size: f64) -> f64 {
    if cursor_size > 0.0 { (click_radius / cursor_size - 0.5).clamp(0.0, 1.0) } else { 1.0 }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The same vectors are asserted by tests/cursor-styles.mjs against the TypeScript implementation.
    #[test]
    fn tilt_matches_shared_vectors() {
        let cases: [((f64, f64), (f64, f64), (f64, f64), f64, f64); 6] = [
            ((0.5, 0.5), (0.5, 0.5), (0.5, 0.5), 2.0, 0.0),
            ((0.54, 0.5), (0.5, 0.5), (0.46, 0.5), 2.0, -10.50053570062023),
            ((0.5, 0.54), (0.5, 0.5), (0.5, 0.46), 3.0, 14.637110370561535),
            ((0.501, 0.5), (0.5, 0.5), (0.499, 0.5), 4.0, -2.8169283463242336),
            ((0.6, 0.6), (0.55, 0.55), (0.5, 0.5), 4.0, 0.0),
            ((0.52, 0.47), (0.5, 0.5), (0.49, 0.51), 2.5, -17.550051675381415),
        ];
        for (now, previous, earlier, strength, expected) in cases {
            let value = cursor_tilt_degrees(Some(now), Some(previous), Some(earlier), strength);
            assert!((value - expected).abs() < 1e-9, "{now:?} {strength}: {value} != {expected}");
        }
        assert_eq!(cursor_tilt_degrees(Some((0.6, 0.5)), Some((0.5, 0.5)), None, 0.0), 0.0);
        assert_eq!(cursor_tilt_degrees(Some((0.6, 0.5)), None, None, 3.0), 0.0);
    }

    #[test]
    fn click_progress_inverts_ripple_radius() {
        assert_eq!(click_progress(24.0 * 0.5, 24.0), 0.0);
        assert!((click_progress(24.0 * 1.25, 24.0) - 0.75).abs() < 1e-12);
        assert_eq!(click_progress(48.0, 24.0), 1.0);
        assert_eq!(click_progress(10.0, 0.0), 1.0);
    }
}
