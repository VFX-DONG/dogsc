//! Screen groups: one source whose picture is several displays recorded at
//! the same time, each kept at its own resolution and laid out side by side.
//! The timeline treats the group as a single source; only reading its picture
//! (preview, thumbnails, export) composes the tiles.
use crate::{CoreResult, Extra, PointerEvent};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScreenTile {
    /// Media file of this display. Empty for the first tile, which is the
    /// source's own media (it carries the audio).
    #[serde(default)]
    pub source_path: String,
    /// Native size of the recording.
    pub width: u32,
    pub height: u32,
    /// Placement inside the composed picture, in source pixels.
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Display name shown in the editor (e.g. "DISPLAY1").
    #[serde(default)]
    pub name: String,
    #[serde(default, flatten)]
    pub extra: Extra,
}

/// How the displays of a group are arranged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScreenArrangement {
    Row,
    Column,
}

/// A display as captured: its desktop rectangle (physical pixels) and the
/// recording's native size.
#[derive(Debug, Clone)]
pub struct CapturedScreen {
    pub name: String,
    pub source_path: String,
    pub desktop: (i32, i32, u32, u32),
    pub width: u32,
    pub height: u32,
}

/// Lay displays out like the desktop: side by side when they do not overlap
/// horizontally, otherwise stacked; each scaled to the tallest (row) or widest
/// (column) display so they read at equal size. Returns the tiles in the input
/// order and the composed size.
pub fn layout_screens(screens: &[CapturedScreen], gap: f64) -> (Vec<ScreenTile>, u32, u32) {
    let arrangement = arrangement(screens);
    let mut order: Vec<usize> = (0..screens.len()).collect();
    match arrangement {
        ScreenArrangement::Row => order.sort_by_key(|&i| screens[i].desktop.0),
        ScreenArrangement::Column => order.sort_by_key(|&i| screens[i].desktop.1),
    }
    let mut tiles: Vec<ScreenTile> = screens
        .iter()
        .map(|s| ScreenTile {
            source_path: s.source_path.clone(),
            width: s.width,
            height: s.height,
            name: s.name.clone(),
            ..Default::default()
        })
        .collect();
    let (width, height) = place(&mut tiles, &order, arrangement, gap);
    (tiles, width, height)
}

fn arrangement(screens: &[CapturedScreen]) -> ScreenArrangement {
    let overlaps_horizontally = screens.iter().enumerate().any(|(i, a)| {
        screens.iter().skip(i + 1).any(|b| {
            let (al, ar) = (a.desktop.0 as i64, a.desktop.0 as i64 + a.desktop.2 as i64);
            let (bl, br) = (b.desktop.0 as i64, b.desktop.0 as i64 + b.desktop.2 as i64);
            al < br && bl < ar
        })
    });
    if overlaps_horizontally {
        ScreenArrangement::Column
    } else {
        ScreenArrangement::Row
    }
}

/// Place tiles in `order`, equal height (row) or equal width (column).
pub fn place(tiles: &mut [ScreenTile], order: &[usize], arrangement: ScreenArrangement, gap: f64) -> (u32, u32) {
    let gap = gap.max(0.0).round();
    match arrangement {
        ScreenArrangement::Row => {
            let height = tiles.iter().map(|t| t.height).max().unwrap_or(1).max(2) as f64;
            let mut x = 0.0;
            for (n, &i) in order.iter().enumerate() {
                let t = &mut tiles[i];
                let w = (t.width as f64 * height / t.height.max(1) as f64).round();
                if n > 0 {
                    x += gap;
                }
                (t.x, t.y, t.w, t.h) = (x, 0.0, w, height);
                x += w;
            }
            (even(x), even(height))
        }
        ScreenArrangement::Column => {
            let width = tiles.iter().map(|t| t.width).max().unwrap_or(1).max(2) as f64;
            let mut y = 0.0;
            for (n, &i) in order.iter().enumerate() {
                let t = &mut tiles[i];
                let h = (t.height as f64 * width / t.width.max(1) as f64).round();
                if n > 0 {
                    y += gap;
                }
                (t.x, t.y, t.w, t.h) = (0.0, y, width, h);
                y += h;
            }
            (even(width), even(y))
        }
    }
}

fn even(value: f64) -> u32 {
    ((value.round() as u32).max(2) + 1) & !1
}

/// Map a pointer sample on a display (normalized to that display) into the
/// composed picture of `width` x `height`.
pub fn tile_point(tile: &ScreenTile, u: f64, v: f64, width: u32, height: u32) -> (f64, f64) {
    (
        (tile.x + u.clamp(0.0, 1.0) * tile.w) / width.max(1) as f64,
        (tile.y + v.clamp(0.0, 1.0) * tile.h) / height.max(1) as f64,
    )
}

/// Move pointer events from one layout of a group to another: each event is
/// located in the tile that contained it and re-placed in that tile's new
/// rectangle. Events that fell between tiles keep their position.
pub fn relayout_pointer_events(
    events: &[PointerEvent],
    old: &[ScreenTile],
    old_size: (u32, u32),
    new: &[ScreenTile],
    new_size: (u32, u32),
) -> Vec<PointerEvent> {
    events
        .iter()
        .map(|e| {
            let (px, py) = (e.x * old_size.0 as f64, e.y * old_size.1 as f64);
            let mut moved = e.clone();
            if let Some((i, t)) = old
                .iter()
                .enumerate()
                .find(|(_, t)| px >= t.x && px <= t.x + t.w && py >= t.y && py <= t.y + t.h)
            {
                if let Some(target) = new.get(i) {
                    let (x, y) = tile_point(target, (px - t.x) / t.w.max(1.0), (py - t.y) / t.h.max(1.0), new_size.0, new_size.1);
                    moved.x = x;
                    moved.y = y;
                }
            }
            moved
        })
        .collect()
}

pub fn validate_screens(tiles: &[ScreenTile], width: u32, height: u32) -> CoreResult<()> {
    if tiles.len() == 1 {
        return Err("A screen group needs at least two screens".into());
    }
    for (i, t) in tiles.iter().enumerate() {
        let finite = [t.x, t.y, t.w, t.h].iter().all(|v| v.is_finite());
        if !finite
            || t.width == 0
            || t.height == 0
            || t.w <= 0.0
            || t.h <= 0.0
            || t.x < -0.5
            || t.y < -0.5
            || t.x + t.w > width as f64 + 0.5
            || t.y + t.h > height as f64 + 0.5
        {
            return Err("Invalid screen group layout".into());
        }
        if i > 0 && t.source_path.is_empty() {
            return Err("A screen group tile is missing its media".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(name: &str, x: i32, y: i32, w: u32, h: u32) -> CapturedScreen {
        CapturedScreen { name: name.into(), source_path: format!("{name}.mp4"), desktop: (x, y, w, h), width: w, height: h }
    }

    #[test]
    fn side_by_side_displays_share_one_height() {
        // 4K on the left, 1080p on the right: the 1080p display is drawn at 4K height.
        let (tiles, w, h) = layout_screens(&[screen("4k", 0, 0, 3840, 2160), screen("hd", 3840, 0, 1920, 1080)], 0.0);
        assert_eq!((w, h), (7680, 2160));
        assert_eq!((tiles[0].x, tiles[0].w, tiles[0].h), (0.0, 3840.0, 2160.0));
        assert_eq!((tiles[1].x, tiles[1].w, tiles[1].h), (3840.0, 3840.0, 2160.0));
        validate_screens(&tiles, w, h).unwrap();
        let mut missing = tiles.clone();
        missing[1].source_path.clear();
        assert!(validate_screens(&missing, w, h).is_err(), "other screens need their media");
        assert!(validate_screens(&tiles[..1], w, h).is_err(), "a group has two or more screens");
    }

    #[test]
    fn desktop_order_decides_left_and_right() {
        // The secondary display sits left of the primary one.
        let (tiles, w, _) = layout_screens(&[screen("main", 0, 0, 1920, 1080), screen("left", -2560, 0, 2560, 1440)], 40.0);
        // Equal height follows the tallest display (1440): 1080p becomes 2560 wide.
        assert_eq!(tiles[1].x, 0.0);
        assert_eq!(tiles[0].x, 2560.0 + 40.0);
        assert_eq!(w, 2560 + 40 + 2560);
    }

    #[test]
    fn stacked_displays_share_one_width() {
        let (tiles, w, h) = layout_screens(&[screen("top", 0, -1080, 1920, 1080), screen("bottom", 0, 0, 3840, 2160)], 0.0);
        assert_eq!((w, h), (3840, 4320));
        assert_eq!((tiles[0].y, tiles[0].h), (0.0, 2160.0));
        assert_eq!((tiles[1].y, tiles[1].h), (2160.0, 2160.0));
    }

    #[test]
    fn pointer_events_follow_their_screen_when_the_layout_changes() {
        let (old, ow, oh) = layout_screens(&[screen("a", 0, 0, 1920, 1080), screen("b", 1920, 0, 1920, 1080)], 0.0);
        // Swap the order: b on the left.
        let mut new = old.clone();
        let (nw, nh) = place(&mut new, &[1, 0], ScreenArrangement::Row, 0.0);
        let event = PointerEvent { time: 1.0, x: 0.25, y: 0.5, kind: "move".into(), extra: Default::default() }; // middle of a
        let moved = relayout_pointer_events(&[event], &old, (ow, oh), &new, (nw, nh));
        assert!((moved[0].x - 0.75).abs() < 1e-9, "{}", moved[0].x);
        assert!((moved[0].y - 0.5).abs() < 1e-9);
    }
}
