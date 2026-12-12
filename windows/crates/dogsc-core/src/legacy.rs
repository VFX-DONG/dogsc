//! Explicit adapter for macOS schema 23..27. The Windows document is a different
//! schema. Never deserialize a Swift document directly as a Windows Project.
use crate::*;
use serde_json::json;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceMetadata {
    pub source_path: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub project: Project,
    pub warnings: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LegacyExport {
    pub document: Value,
    pub warnings: Vec<String>,
}

#[cfg(test)]
mod custom_ratio_tests {
    use super::*;
    #[test]
    fn custom_ratio_survives_swift_import_windows_save_and_swift_export() {
        let document = json!({"version":27,"title":"比例","canvas":{"aspectRatio":"自定义","customAspectRatio":{"width":3.5,"height":2}},"timeline":{"sourceSequence":{"kind":"fullRecording"}}});
        let metadata = SourceMetadata { source_path:"screen.mp4".into(), duration:3.0, width:1920, height:1080, fps:30.0 };
        let mut project = import_swift_project(document, metadata).unwrap().project;
        assert_eq!(project.canvas.extra["customAspectRatio"], json!({"width":3.5,"height":2}));
        project.canvas.aspect_ratio = "custom".into();
        project.canvas.extra.insert("customAspectRatio".into(), json!({"width":7,"height":5}));
        let restored: Project = serde_json::from_str(&serde_json::to_string(&project).unwrap()).unwrap();
        let exported = export_swift_project(&restored).unwrap().document;
        assert_eq!(exported["canvas"]["aspectRatio"], "自定义");
        assert_eq!(exported["canvas"]["customAspectRatio"], json!({"width":7,"height":5}));
        project.canvas.aspect_ratio = "source".into();
        assert_eq!(export_swift_project(&project).unwrap().document["canvas"]["aspectRatio"], "适应");
    }
}

/// Resolve only a package-relative asset. Colon, rooted paths and traversal are
/// rejected on every host, including Windows path syntax on Unix.
pub fn package_asset_path(
    root: &std::path::Path,
    relative: &str,
) -> CoreResult<std::path::PathBuf> {
    if relative.is_empty()
        || relative.starts_with(['/', '\\'])
        || relative.contains(':')
        || relative.contains('\0')
    {
        return Err("Invalid project-relative media path".into());
    }
    let mut result = root.to_path_buf();
    for part in relative.split(['/', '\\']) {
        if part == ".." {
            return Err("Project media path escapes its package".into());
        }
        if part.is_empty() || part == "." {
            continue;
        }
        result.push(part);
    }
    // For existing assets, resolve links/junctions before accepting the path.
    if result.exists() {
        let real_root = root.canonicalize().map_err(|e| e.to_string())?;
        let real_asset = result.canonicalize().map_err(|e| e.to_string())?;
        if !real_asset.starts_with(&real_root) {
            return Err("Project media link escapes its package".into());
        }
    }
    Ok(result)
}

pub fn import_swift_project(document: Value, source: SourceMetadata) -> CoreResult<ImportResult> {
    let version = document
        .get("version")
        .and_then(Value::as_u64)
        .ok_or("Missing macOS project version")?;
    if !(23..=27).contains(&version) {
        return Err(format!(
            "Unsupported macOS project version {version}; supported: 23–27"
        ));
    }
    let mut p = Project::new(
        document["title"].as_str().unwrap_or("未命名录制"),
        source.source_path,
        source.duration,
        source.width,
        source.height,
        source.fps,
    );
    let mut warnings=vec!["Windows imports the cuts, canvas, backgrounds, frames, zooms, screen and camera motions, cursor, stickers, redactions and opening. The complete original document is preserved.".into()];
    let seq = &document["timeline"]["sourceSequence"];
    match seq["kind"].as_str() {
        Some("edited") => {
            p.segments = serde_json::from_value(seq["segments"].clone())
                .map_err(|e| format!("Invalid macOS segments: {e}"))?;
        }
        Some("fullRecording") | None => {}
        Some(other) => return Err(format!("Unsupported source sequence {other}")),
    }
    let c = &document["canvas"];
    if let Some(ratio) = c["aspectRatio"].as_str() {
        p.canvas.aspect_ratio = if ratio == "适应" { "adaptive" } else { ratio }.into();
    }
    if c["customAspectRatio"].is_object() {
        p.canvas.extra.insert("customAspectRatio".into(), c["customAspectRatio"].clone());
    }
    if let Some(value) = c["padding"].as_f64() {
        p.canvas.padding = value;
    }
    if let Some(value) = c["cornerRadius"].as_f64() {
        p.canvas.corner_radius = value;
    }
    if let Some(value) = c["shadowStrength"].as_f64() {
        p.canvas.shadow = value * 80.0;
    }
    if c["crop"].is_object() {
        p.canvas.crop = serde_json::from_value(c["crop"].clone()).map_err(|e| e.to_string())?;
    }
    p.canvas.position_x = c["contentPosition"]["x"].as_f64().unwrap_or(0.5);
    p.canvas.position_y = c["contentPosition"]["y"].as_f64().unwrap_or(0.5);
    p.canvas.scale = c["contentScale"].as_f64().unwrap_or(1.0);
    p.canvas.border_width = c["borderWidth"].as_f64().unwrap_or(0.0);
    // macOS stores the border colour as `borderHex` (older files: `borderColor`).
    p.canvas.border_color = c["borderHex"].as_str().or(c["borderColor"].as_str()).unwrap_or("#FFFFFF").into();
    p.canvas.frame_style = c["screenFrame"].as_str().unwrap_or("none").into();
    // The border's opacity is macOS `insetOpacity`.
    if let Some(alpha) = c["insetOpacity"].as_f64().filter(|a| a.is_finite() && *a < 1.0) {
        if p.canvas.border_color.len() == 7 {
            p.canvas.border_color = format!("{}{:02X}", p.canvas.border_color, (alpha.clamp(0.0, 1.0) * 255.0).round() as u8);
        }
    }
    let number = |key: &str, min: f64, max: f64, default: f64| c[key].as_f64().filter(|v| v.is_finite()).unwrap_or(default).clamp(min, max);
    p.canvas.frame_scale = number("screenFrameScale", 0.6, 1.6, 1.0);
    p.canvas.toolbar_scale = number("screenFrameToolbarScale", 0.65, 1.6, 1.0);
    p.canvas.frame_outer_radius = c["screenFrameOuterCornerRadius"].as_f64().filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 160.0));
    p.canvas.frame_content_radius = c["screenFrameContentCornerRadius"].as_f64().filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 160.0));
    p.canvas.frame_title = c["screenFrameTitle"].as_str().unwrap_or("").chars().take(120).collect();
    p.canvas.frame_address = c["screenFrameBrowserAddress"].as_str().unwrap_or("").chars().take(240).collect();
    p.canvas.pattern_scale = number("patternScale", 0.4, 6.0, 1.0);
    p.canvas.pattern_opacity = number("patternOpacity", 0.0, 1.0, 1.0);
    p.canvas.background_blur = number("backgroundBlur", 0.0, 96.0, 0.0);
    let b = &c["backgroundSource"];
    let raw = |table: &[(&'static str, &'static str)], key: &str| -> Option<&'static str> { table.iter().find(|(_, r)| b[key].as_str() == Some(*r)).map(|(id, _)| *id) };
    let background = match b["kind"].as_str() {
        Some("pattern") => Some(format!("pattern:{}", raw(&BACKGROUND_PATTERNS, "patternPreset").unwrap_or("obsidianGrid"))),
        Some("dynamicFlow") => Some(format!(
            "dynamic:{}",
            // (an older "旋转十字星阵" is the drifting grid)
            raw(&DYNAMIC_BACKGROUNDS, "dynamicPreset").unwrap_or("cyberDriftGrid")
        )),
        Some("projectImage") => b["relativePath"].as_str().map(|v| format!("image:{v}")),
        Some("systemImage") => b["absolutePath"].as_str().map(|v| format!("image:{v}")),
        Some("projectVideo") => b["relativePath"].as_str().map(|v| format!("video:{v}")),
        Some("systemVideo") => b["absolutePath"].as_str().map(|v| format!("video:{v}")),
        _ => None,
    };
    if let Some(background) = background {
        p.canvas.background = background;
    }
    if let Some(zooms) = document["timeline"]["zoomClips"].as_array() {
        for original in zooms {
            if let Some(z) = import_zoom(original)? {
                p.zooms.push(z);
            }
        }
    }
    if document["motion"].is_object() {
        let m = &document["motion"];
        let defaults = MotionSettings::default();
        p.motion = MotionSettings {
            screen_spring_mass: m["screenSpringMass"].as_f64().unwrap_or(defaults.screen_spring_mass),
            screen_spring_stiffness: m["screenSpringStiffness"].as_f64().unwrap_or(defaults.screen_spring_stiffness),
            screen_spring_damping: m["screenSpringDamping"].as_f64().unwrap_or(defaults.screen_spring_damping),
            default_zoom_easing: m["defaultZoomEasing"].as_str().and_then(Easing::from_swift).unwrap_or(Easing::Spring),
            default_zoom_transition_duration: m["defaultZoomTransitionDuration"].as_f64().unwrap_or(0.7).clamp(0.0, 5.0),
            cursor: CURSOR_MOTIONS
                .iter()
                .find(|(_, raw)| m["cursor"].as_str() == Some(*raw))
                .map(|(id, _)| *id)
                .unwrap_or("smooth")
                .into(),
            cursor_spring_mass: m["cursorSpringMass"].as_f64().filter(|v| v.is_finite() && *v > 0.0).unwrap_or(defaults.cursor_spring_mass),
            cursor_spring_stiffness: m["cursorSpringStiffness"].as_f64().filter(|v| v.is_finite() && *v > 0.0).unwrap_or(defaults.cursor_spring_stiffness),
            cursor_spring_damping: m["cursorSpringDamping"].as_f64().filter(|v| v.is_finite() && *v > 0.0).unwrap_or(defaults.cursor_spring_damping),
            extra: Extra::new(),
        };
    }
    if let Some(markers) = document.get("recordingMarkers") {
        p.markers = serde_json::from_value(markers.clone())
            .map_err(|e| format!("Invalid recording markers: {e}"))?;
    }
    for field in [
        "screenMotionClips",
        "cameraMotionClips",
        "mosaicClips",
        "stickerClips",
    ] {
        if document["timeline"][field]
            .as_array()
            .is_some_and(|a| !a.is_empty())
        {
            warnings.push(format!(
                "{field} is retained in full. Windows supports its basic scene model; verify advanced curves, masking and transitions before export."
            ));
        }
    }
    import_effects(&document, &mut p)?;
    warnings.push("Verify before publishing: Windows draws rounded corners as circular arcs (macOS uses continuous corners) and frame text in Segoe UI rather than SF Pro.".into());
    p.legacy_document = Some(document);
    p.validate()?;
    Ok(ImportResult {
        project: p,
        warnings,
    })
}

fn import_effects(document: &Value, p: &mut Project) -> CoreResult<()> {
    let c = &document["camera"];
    let media = &document["media"]["camera"];
    if let Some(path) = media["relativePath"].as_str() {
        p.camera.source_path = path.into();
        p.camera.enabled = !c["isHidden"].as_bool().unwrap_or(false);
    }
    p.camera.start_offset = media["startOffset"].as_f64().unwrap_or(0.0);
    p.camera.source_start_time = media["sourceStartTime"].as_f64().unwrap_or(0.0);
    p.camera.time_scale = media["sourceTimeScale"].as_f64().unwrap_or(1.0);
    p.camera.source_end_time = media["sourceEndTime"].as_f64();
    // The macOS layout, kept as authored.
    p.camera.placement = "fraction".into();
    p.camera.x = c["position"]["x"].as_f64().unwrap_or(0.96);
    p.camera.y = c["position"]["y"].as_f64().unwrap_or(0.47);
    p.camera.size = c["size"].as_f64().unwrap_or(0.29);
    p.camera.roundness = c["roundness"].as_f64().unwrap_or(0.5);
    p.camera.mirrored = c["isMirrored"].as_bool().unwrap_or(true);
    p.camera.scale_during_zoom = c["scaleDuringZoom"].as_f64().unwrap_or(0.7);
    p.camera.shape = camera_shape(c["shape"].as_str().unwrap_or("方形")).into();
    p.camera.border_width = c["borderWidth"].as_f64().unwrap_or(3.0);
    p.camera.shadow_strength = c["shadowStrength"].as_f64().unwrap_or(0.25);
    p.camera.content_x = c["contentPosition"]["x"].as_f64().unwrap_or(0.5);
    p.camera.content_y = c["contentPosition"]["y"].as_f64().unwrap_or(0.5);
    p.camera.content_scale = c["contentScale"].as_f64().unwrap_or(1.0);
    p.camera.extra.insert("swiftOriginal".into(), c.clone());
    let cursor = &document["cursorStyle"];
    // macOS stores a 0.25–6 multiplier of a 44-pixel arrow at a 1080-pixel canvas;
    // Windows stores the sprite box side, where the arrow fills 26.5 of 32 units.
    p.cursor.size = cursor["size"]
        .as_f64()
        .filter(|s| s.is_finite())
        .map(|s| (s.clamp(0.25, 6.0) * 44.0 * 32.0 / 26.5).clamp(8.0, 400.0))
        .unwrap_or(CursorStyle::default().size);
    let asset = cursor["assetID"].as_str().unwrap_or(match cursor["appearance"].as_str().unwrap_or("") {
        "指向手势" => "system.pointing-hand",
        "十字准星" => "system.crosshair",
        "隐藏" => "system.hidden",
        _ => "system.arrow",
    });
    // "Automatic" follows the shape recorded with each pointer event.
    p.cursor.style = match asset {
        "system.automatic" | "" => "automatic",
        "system.touch-dot" => "touch-dot",
        "system.pointing-hand" | "system.open-hand" | "system.closed-hand" => "pointing-hand",
        "system.crosshair" => "crosshair",
        "system.ibeam" => "ibeam",
        "system.not-allowed" => "not-allowed",
        _ => "arrow",
    }
    .into();
    if asset == "system.hidden" {
        p.cursor.visible = false;
    }
    if let Some(style @ ("ripple" | "glow" | "pulse" | "burst")) = cursor["clickEffectStyle"].as_str() {
        p.cursor.click_style = style.into();
    }
    if let Some(alpha) = cursor["clickOpacity"].as_f64().filter(|v| v.is_finite()) {
        p.cursor.click_alpha = alpha.clamp(0.05, 1.0);
    }
    if let Some(scale) = cursor["clickScale"].as_f64().filter(|v| v.is_finite()) {
        p.cursor.click_scale = scale.clamp(0.25, 3.0);
    }
    // macOS tilts at its saved strength (200% when absent); linear cursor
    // motion ("无") does not tilt.
    p.cursor.tilt = cursor["motionTiltStrength"].as_f64().filter(|v| v.is_finite()).unwrap_or(2.0).clamp(2.0, 4.0);
    p.cursor.hide_when_idle = cursor["hideWhenIdle"].as_bool().unwrap_or(false);
    p.cursor.idle_delay = cursor["idleDelay"].as_f64().filter(|v| v.is_finite()).unwrap_or(1.2).clamp(0.2, 8.0);
    p.cursor.click_effect = cursor["clickEffectStyle"]
        .as_str()
        .is_none_or(|s| s != "none");
    p.cursor.click_color = cursor["clickColor"].as_str().unwrap_or("#EDA647").into();
    p.cursor.time_offset = document["media"]["pointerEvents"]["startOffset"]
        .as_f64()
        .unwrap_or(0.0);
    p.cursor
        .extra
        .insert("swiftOriginal".into(), cursor.clone());
    p.intro = import_opening(&document["openingSequence"]);
    let a = &document["audio"];
    p.audio.system_volume = a["systemVolume"].as_f64().unwrap_or(0.82);
    p.audio.microphone_volume = a["microphoneVolume"].as_f64().unwrap_or(0.9);
    p.audio.system_muted = a["isSystemMuted"].as_bool().unwrap_or(false);
    p.audio.microphone_muted = a["isMicrophoneMuted"].as_bool().unwrap_or(false);
    p.audio.microphone_path = document["media"]["microphone"]["relativePath"]
        .as_str()
        .unwrap_or("")
        .into();
    p.audio.microphone_offset = document["media"]["microphone"]["startOffset"]
        .as_f64()
        .unwrap_or(0.0);
    if let Some(clips) = document["timeline"]["screenMotionClips"].as_array() {
        for clip in clips {
            p.screen_motions.push(import_screen_motion(clip)?);
        }
    }
    if let Some(clips) = document["timeline"]["cameraMotionClips"].as_array() {
        for clip in clips {
            p.camera_motions.push(import_camera_motion(clip)?);
        }
    }
    if let Some(clips) = document["timeline"]["stickerClips"].as_array() {
        for clip in clips {
            // Unknown future clip variants remain in legacyDocument without inventing geometry.
            if let Some(sticker) = import_sticker(clip)? {
                p.stickers.push(sticker);
            }
        }
    }
    if let Some(clips) = document["timeline"]["mosaicClips"].as_array() {
        for clip in clips {
            p.redactions.push(import_mosaic(clip)?);
        }
    }
    Ok(())
}

fn import_focus(value: &Value, screen: bool) -> Option<FocusEffect> {
    if !value.is_object() {
        return None;
    }
    Some(FocusEffect {
        shape: value["shape"]
            .as_str()
            .unwrap_or(if screen { "linear" } else { "radial" })
            .into(),
        target: value["target"]
            .as_str()
            .unwrap_or(if screen { "fixed" } else { "animation" })
            .into(),
        x: value["center"]["x"].as_f64().unwrap_or(0.5),
        y: value["center"]["y"].as_f64().unwrap_or(0.5),
        size: value["size"].as_f64().unwrap_or(0.45),
        blur: value["blur"].as_f64().unwrap_or(0.35),
        softness: value["softness"].as_f64().unwrap_or(0.5),
        dimming: value["dimming"].as_f64().unwrap_or(0.18),
        angle: value["angleDegrees"].as_f64().unwrap_or(0.0),
        extra: Extra::from_iter([("swiftOriginal".into(), value.clone())]),
    })
}

/// A macOS zoom clip; None for one without a hold interval.
fn import_zoom(original: &Value) -> CoreResult<Option<Zoom>> {
    let start = required_number(original, "startTime")?.max(0.0);
    let end = required_number(original, "endTime")?;
    // macOS ignores zooms without a hold interval.
    if end - start <= 0.001 {
        return Ok(None);
    }
    let mut z = Zoom::new(
        start,
        end - start,
        original["scale"].as_f64().unwrap_or(1.6).max(1.0),
        original["focus"]["x"].as_f64().unwrap_or(0.5),
        original["focus"]["y"].as_f64().unwrap_or(0.5),
    );
    if let Some(id) = original["id"].as_str() {
        z.id = id.into();
    }
    // macOS decodes missing transition fields as 0.55 s.
    z.transition = original["enterDuration"].as_f64().unwrap_or(0.55).clamp(0.0, 5.0);
    z.exit_duration = original["exitDuration"].as_f64().unwrap_or(0.55).clamp(0.0, 5.0);
    z.easing = import_easing(&original["easing"]);
    z.custom_curve = import_curve(&original["customCurve"]);
    z.enter_progress_offset = original["enterProgressOffset"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0);
    z.exit_progress_offset = original["exitProgressOffset"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0);
    z.preferred_enter_duration = original["preferredEnterDuration"].as_f64();
    z.preferred_exit_duration = original["preferredExitDuration"].as_f64();
    z.origin = original["origin"].as_str().unwrap_or("manual").into();
    z.extra.insert("swiftOriginal".into(), original.clone());
    z.focus_effect = import_focus(&original["focusEffect"], false);
    Ok(Some(z))
}
fn import_screen_motion(clip: &Value) -> CoreResult<ScreenMotion> {
    let t = &clip["timing"];
    let state = &clip["target"];
    let mut s = ScreenMotion {
        start: required_number(t, "startTime")?,
        duration: required_number(t, "duration")?,
        // macOS decodes a missing lead-in as 0.55 s.
        transition: t["leadInDuration"].as_f64().unwrap_or(0.55).clamp(0.0, 5.0),
        return_duration: t["returnDuration"].as_f64().unwrap_or(0.0).clamp(0.0, 5.0),
        easing: import_easing(&t["easing"]),
        custom_curve: import_curve(&t["customCurve"]),
        lead_in_progress_offset: t["leadInProgressOffset"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0),
        return_progress_offset: t["returnProgressOffset"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0),
        preferred_lead_in_duration: t["preferredLeadInDuration"].as_f64(),
        preferred_return_duration: t["preferredReturnDuration"].as_f64(),
        x: state["position"]["x"].as_f64().unwrap_or(0.5),
        y: state["position"]["y"].as_f64().unwrap_or(0.5),
        scale: state["scale"].as_f64().unwrap_or(1.0),
        rotation_x: state["rotationX"].as_f64().unwrap_or(0.0),
        rotation_y: state["rotationY"].as_f64().unwrap_or(0.0),
        rotation_z: state["rotationZ"].as_f64().unwrap_or(0.0),
        perspective: state["perspective"].as_f64().unwrap_or(0.65),
        ..Default::default()
    };
    if let Some(id) = clip["id"].as_str() {
        s.id = id.into();
    }
    s.extra.insert("swiftOriginal".into(), clip.clone());
    s.focus_effect = import_focus(&clip["focusEffect"], true);
    Ok(s)
}
fn import_camera_motion(clip: &Value) -> CoreResult<CameraMotion> {
    let t = &clip["timing"];
    let s = &clip["target"];
    let full = s["layout"]["kind"].as_str() == Some("fullscreen");
    let mut m = CameraMotion {
        start: required_number(t, "startTime")?,
        duration: required_number(t, "duration")?,
        // macOS decodes a missing lead-in as 0.55 s.
        transition: t["leadInDuration"].as_f64().unwrap_or(0.55).clamp(0.0, 5.0),
        return_duration: t["returnDuration"].as_f64().unwrap_or(0.0).clamp(0.0, 5.0),
        easing: import_easing(&t["easing"]),
        custom_curve: import_curve(&t["customCurve"]),
        lead_in_progress_offset: t["leadInProgressOffset"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0),
        return_progress_offset: t["returnProgressOffset"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0),
        preferred_lead_in_duration: t["preferredLeadInDuration"].as_f64(),
        preferred_return_duration: t["preferredReturnDuration"].as_f64(),
        x: s["position"]["x"].as_f64().unwrap_or(0.86),
        y: s["position"]["y"].as_f64().unwrap_or(0.82),
        size: s["size"].as_f64().unwrap_or(0.35),
        roundness: s["roundness"].as_f64().unwrap_or(0.5),
        opacity: s["opacity"].as_f64().unwrap_or(1.0),
        shape: if full { "fullscreen" } else { camera_shape(s["layout"]["shape"].as_str().unwrap_or("方形")) }.into(),
        ..Default::default()
    };
    if let Some(id) = clip["id"].as_str() {
        m.id = id.into();
    }
    m.extra.insert("swiftOriginal".into(), clip.clone());
    Ok(m)
}
const CAMERA_SHAPES: [(&str, &str); 5] = [("square", "方形"), ("horizontal", "横向"), ("vertical", "纵向"), ("original", "原始比例"), ("circle", "圆形")];
fn camera_shape(raw: &str) -> &'static str {
    CAMERA_SHAPES.iter().find(|(_, r)| *r == raw).map(|(id, _)| *id).unwrap_or("square")
}
fn camera_shape_raw(shape: &str) -> &'static str {
    CAMERA_SHAPES.iter().find(|(id, _)| *id == shape).map(|(_, r)| *r).unwrap_or("方形")
}
fn import_sticker(clip: &Value) -> CoreResult<Option<Sticker>> {
    if clip["timing"]["startTime"].as_f64().is_none() {
        return Ok(None);
    }
    let d = Sticker::default();
    let number = |key: &str, default: f64| clip[key].as_f64().unwrap_or(default);
    let mut s = Sticker {
        start: required_number(&clip["timing"], "startTime")?,
        duration: required_number(&clip["timing"], "duration")?,
        source_path: clip["relativePath"].as_str().unwrap_or("").into(),
        x: clip["position"]["x"].as_f64().unwrap_or(0.5),
        y: clip["position"]["y"].as_f64().unwrap_or(0.5),
        width: number("width", d.width),
        rotation: number("rotationDegrees", 0.0),
        opacity: number("opacity", 1.0),
        animation: clip["animation"].as_str().unwrap_or("pop").into(),
        exit_animation: clip["exitAnimation"].as_str().map(Into::into),
        animation_curve: serde_json::from_value(clip["animationCurve"].clone()).unwrap_or_default(),
        enter_duration: number("enterDuration", d.enter_duration),
        exit_duration: number("exitDuration", d.exit_duration),
        corner_radius: number("cornerRadius", d.corner_radius),
        border_width: number("borderWidth", d.border_width),
        border_color: clip["borderColor"].as_str().unwrap_or("#FFFFFF").into(),
        shadow_opacity: number("shadowOpacity", d.shadow_opacity),
        shadow_radius: number("shadowRadius", d.shadow_radius),
        shadow_offset_x: number("shadowOffsetX", d.shadow_offset_x),
        shadow_offset_y: number("shadowOffsetY", d.shadow_offset_y),
        backdrop_blur: number("backdropBlur", d.backdrop_blur),
        backdrop_dimming: clip["backdropDimming"].as_f64().unwrap_or(0.0),
        backdrop_blur_includes_camera: clip["backdropBlurIncludesCamera"].as_bool().unwrap_or(false),
        hides_screen: clip["hidesScreen"].as_bool().unwrap_or(false),
        hides_camera: clip["hidesCamera"].as_bool().unwrap_or(false),
        layer: clip["layerIndex"].as_i64().unwrap_or(0) as i32,
        ..Default::default()
    };
    if let Some(id) = clip["id"].as_str() {
        s.id = id.into();
    }
    s.extra.insert("swiftOriginal".into(), clip.clone());
    Ok(Some(s))
}
fn import_mosaic(clip: &Value) -> CoreResult<Redaction> {
    let rect = &clip["sourceRect"];
    let style = if clip["style"].as_str() == Some("spotlight") { "spotlight" } else { "blur" };
    let mut r = Redaction {
        start: required_number(&clip["timing"], "startTime")?,
        duration: required_number(&clip["timing"], "duration")?,
        x: required_number(rect, "x")?,
        y: required_number(rect, "y")?,
        width: required_number(rect, "width")?,
        height: required_number(rect, "height")?,
        intensity: clip["intensity"].as_f64().unwrap_or(0.55),
        style: style.into(),
        corner_radius: clip["cornerRadius"].as_f64().unwrap_or(0.08).clamp(0.0, 0.5),
        spotlight_dimming: clip["spotlightDimming"].as_f64().unwrap_or(0.22),
        transition_style: clip["transitionStyle"].as_str().unwrap_or(if style == "spotlight" { "smooth" } else { "none" }).into(),
        transition_in: clip["transitionInDuration"].as_f64().unwrap_or(0.3),
        transition_out: clip["transitionOutDuration"].as_f64().unwrap_or(0.3),
        ..Default::default()
    };
    if let Some(id) = clip["id"].as_str() {
        r.id = id.into();
    }
    r.extra.insert("swiftOriginal".into(), clip.clone());
    Ok(r)
}
fn export_sticker(s: &Sticker) -> Value {
    if let Some(original) = unchanged(&s.extra, |o| import_sticker(o).ok().flatten(), s) {
        return original;
    }
    let mut v = s.extra.get("swiftOriginal").filter(|v| v.is_object()).cloned().unwrap_or_else(|| json!({}));
    v["id"] = json!(s.id.to_uppercase());
    let mut timing = if v["timing"].is_object() { v["timing"].clone() } else { json!({}) };
    timing["startTime"] = json!(s.start);
    timing["duration"] = json!(s.duration);
    v["timing"] = timing;
    v["relativePath"] = json!(s.source_path);
    v["position"] = json!({"x": s.x, "y": s.y});
    v["width"] = json!(s.width);
    v["rotationDegrees"] = json!(s.rotation);
    v["opacity"] = json!(s.opacity);
    v["cornerRadius"] = json!(s.corner_radius);
    v["borderWidth"] = json!(s.border_width);
    v["borderColor"] = json!(s.border_color);
    v["shadowOpacity"] = json!(s.shadow_opacity);
    v["shadowRadius"] = json!(s.shadow_radius);
    v["shadowOffsetX"] = json!(s.shadow_offset_x);
    v["shadowOffsetY"] = json!(s.shadow_offset_y);
    v["animation"] = json!(s.animation);
    v["animationCurve"] = json!(s.animation_curve);
    match &s.exit_animation {
        Some(exit) => v["exitAnimation"] = json!(exit),
        None => {
            v.as_object_mut().unwrap().remove("exitAnimation");
        }
    }
    v["enterDuration"] = json!(s.enter_duration);
    v["exitDuration"] = json!(s.exit_duration);
    v["backdropBlur"] = json!(s.backdrop_blur);
    v["backdropDimming"] = json!(s.backdrop_dimming);
    v["backdropBlurIncludesCamera"] = json!(s.backdrop_blur_includes_camera);
    v["hidesScreen"] = json!(s.hides_screen);
    v["hidesCamera"] = json!(s.hides_camera);
    v["layerIndex"] = json!(s.layer);
    v
}
fn export_mosaic(r: &Redaction) -> Value {
    if let Some(original) = unchanged(&r.extra, |o| import_mosaic(o).ok(), r) {
        return original;
    }
    let mut v = r.extra.get("swiftOriginal").filter(|v| v.is_object()).cloned().unwrap_or_else(|| json!({}));
    v["id"] = json!(r.id.to_uppercase());
    let mut timing = if v["timing"].is_object() { v["timing"].clone() } else { json!({}) };
    timing["startTime"] = json!(r.start);
    timing["duration"] = json!(r.duration);
    v["timing"] = timing;
    v["sourceRect"] = json!({"x": r.x, "y": r.y, "width": r.width, "height": r.height});
    v["cornerRadius"] = json!(r.corner_radius);
    // macOS knows blur and spotlight; other Windows styles soften.
    v["style"] = json!(if r.style == "spotlight" { "spotlight" } else { "blur" });
    v["intensity"] = json!(r.intensity);
    v["spotlightDimming"] = json!(r.spotlight_dimming);
    v["transitionStyle"] = json!(match r.transition_style.as_str() {
        "linear" => "linear",
        "smooth" => "smooth",
        _ => "none",
    });
    v["transitionInDuration"] = json!(r.transition_in);
    v["transitionOutDuration"] = json!(r.transition_out);
    v
}
const OPENING_ELEMENT_NAMES: [(&str, &str); 3] = [("screen", "屏幕"), ("camera", "摄像头"), ("stickers", "贴图")];
const OPENING_PRESET_NAMES: [(&str, &str); 3] = [("converge", "聚拢"), ("sideSlide", "侧滑"), ("light3D", "轻 3D")];
fn import_opening(intro: &Value) -> Intro {
    let d = Intro::default();
    let elements = |key: &str, default: &[String]| -> Vec<String> {
        intro[key]
            .as_array()
            .map(|a| a.iter().filter_map(Value::as_str).filter_map(|raw| OPENING_ELEMENT_NAMES.iter().find(|(_, r)| *r == raw)).map(|(id, _)| id.to_string()).collect())
            .unwrap_or_else(|| default.to_vec())
    };
    let mut result = Intro {
        enabled: intro["isEnabled"].as_bool().unwrap_or(false),
        preset: OPENING_PRESET_NAMES.iter().find(|(_, raw)| Some(*raw) == intro["preset"].as_str()).map(|(id, _)| *id).unwrap_or("light3D").into(),
        duration: intro["duration"].as_f64().unwrap_or(2.2).clamp(0.4, 8.0),
        motion_curve: serde_json::from_value(intro["motionCurve"].clone()).unwrap_or_default(),
        custom_curve: None,
        stagger: intro["stagger"].as_f64().unwrap_or(0.16).clamp(0.0, 1.2),
        included_elements: elements("includedElements", &d.included_elements),
        element_order: elements("elementOrder", &d.element_order),
        extra: Extra::new(),
    };
    result.extra.insert("swiftOriginal".into(), intro.clone());
    result
}
fn export_opening(intro: &Intro) -> Value {
    let original = intro.extra.get("swiftOriginal").cloned().unwrap_or(Value::Null);
    if original.is_object() && import_opening(&original) == *intro {
        return original;
    }
    let mut v = if original.is_object() { original } else { json!({}) };
    let raw = |id: &String| OPENING_ELEMENT_NAMES.iter().find(|(e, _)| e == id).map(|(_, r)| *r);
    v["isEnabled"] = json!(intro.enabled);
    v["preset"] = json!(OPENING_PRESET_NAMES.iter().find(|(id, _)| *id == intro.preset).map(|(_, r)| *r).unwrap_or("轻 3D"));
    v["motionCurve"] = json!(intro.motion_curve);
    v["duration"] = json!(intro.duration);
    v["stagger"] = json!(intro.stagger);
    v["includedElements"] = json!(intro.included_elements.iter().filter_map(raw).collect::<Vec<_>>());
    v["elementOrder"] = json!(intro.element_order.iter().filter_map(raw).collect::<Vec<_>>());
    v
}
fn import_easing(value: &Value) -> Easing {
    value.as_str().and_then(Easing::from_swift).unwrap_or(Easing::Cubic)
}
fn import_curve(value: &Value) -> BezierCurve {
    let d = BezierCurve::CUBIC;
    BezierCurve {
        x1: value["x1"].as_f64().unwrap_or(d.x1),
        y1: value["y1"].as_f64().unwrap_or(d.y1),
        x2: value["x2"].as_f64().unwrap_or(d.x2),
        y2: value["y2"].as_f64().unwrap_or(d.y2),
    }
    .clamped()
}
fn export_curve(curve: &BezierCurve) -> Value {
    json!({"x1": curve.x1, "y1": curve.y1, "x2": curve.x2, "y2": curve.y2})
}
/// Sets or removes an optional key.
fn set_optional(object: &mut Value, key: &str, value: Option<f64>) {
    let Some(map) = object.as_object_mut() else { return };
    match value {
        Some(v) => {
            map.insert(key.into(), json!(v));
        }
        None => {
            map.remove(key);
        }
    }
}
/// A macOS `TransitionTiming` over the original one (unknown keys kept).
struct TimingFields<'a> {
    start: f64,
    duration: f64,
    lead_in: f64,
    ret: f64,
    easing: Easing,
    curve: &'a BezierCurve,
    offsets: (f64, f64),
    preferred: (Option<f64>, Option<f64>),
}
fn export_timing(original: &Value, f: TimingFields) -> Value {
    let mut t = if original.is_object() { original.clone() } else { json!({}) };
    t["startTime"] = json!(f.start);
    t["duration"] = json!(f.duration);
    t["leadInDuration"] = json!(f.lead_in);
    t["returnDuration"] = json!(f.ret);
    t["easing"] = json!(f.easing.swift());
    t["customCurve"] = export_curve(f.curve);
    t["leadInProgressOffset"] = json!(f.offsets.0);
    t["returnProgressOffset"] = json!(f.offsets.1);
    set_optional(&mut t, "preferredLeadInDuration", f.preferred.0);
    set_optional(&mut t, "preferredReturnDuration", f.preferred.1);
    t
}
/// A macOS focus effect over the original one.
fn export_focus(effect: &Option<FocusEffect>) -> Value {
    let Some(f) = effect else { return Value::Null };
    let mut v = f.extra.get("swiftOriginal").filter(|v| v.is_object()).cloned().unwrap_or_else(|| json!({}));
    v["shape"] = json!(f.shape);
    v["target"] = json!(f.target);
    v["center"] = json!({"x": f.x, "y": f.y});
    v["size"] = json!(f.size);
    v["blur"] = json!(f.blur);
    v["softness"] = json!(f.softness);
    v["dimming"] = json!(f.dimming);
    // macOS accepts 0...360 degrees.
    v["angleDegrees"] = json!(f.angle.rem_euclid(360.0));
    v
}
fn set_focus(object: &mut Value, effect: &Option<FocusEffect>) {
    let Some(map) = object.as_object_mut() else { return };
    match export_focus(effect) {
        Value::Null => {
            map.remove("focusEffect");
        }
        focus => {
            map.insert("focusEffect".into(), focus);
        }
    }
}
fn required_number(value: &Value, key: &str) -> CoreResult<f64> {
    value[key]
        .as_f64()
        .ok_or_else(|| format!("Missing or invalid {key}"))
}

/// Write changes into the original document. This is a manifest adapter only;
/// the host is responsible for copying media into the destination package.
/// A Windows-only project cannot pretend to be a fully valid macOS document.
pub fn export_swift_project(project: &Project) -> CoreResult<LegacyExport> {
    project.validate()?;
    let mut document = project
        .legacy_document
        .clone()
        .ok_or("Only an imported macOS project can be exported to the macOS manifest format")?;
    let mut warnings=vec!["This exports a project.json manifest only. Keep all original package media and events beside it.".into()];
    let original_sequence = document["timeline"]["sourceSequence"].clone();
    let edited_sequence = json!({"kind":"edited","segments":project.segments});
    if original_sequence != edited_sequence {
        for field in [
            "screenMotionClips",
            "cameraMotionClips",
            "mosaicClips",
            "stickerClips",
        ] {
            if document["timeline"][field]
                .as_array()
                .is_some_and(|a| !a.is_empty())
            {
                warnings.push(format!("Original {field} timing is preserved and must be checked in macOS after timeline edits."));
            }
        }
    }
    document["title"] = json!(project.name);
    document["timeline"]["sourceSequence"] = edited_sequence;
    document["recordingMarkers"] = json!(project.markers);
    document["canvas"]["padding"] = json!(project.canvas.padding);
    document["canvas"]["cornerRadius"] = json!(project.canvas.corner_radius);
    document["canvas"]["shadowStrength"] = json!(project.canvas.shadow / 80.0);
    document["canvas"]["crop"] = json!(project.canvas.crop);
    document["canvas"]["contentPosition"] =
        json!({"x":project.canvas.position_x,"y":project.canvas.position_y});
    document["canvas"]["contentScale"] = json!(project.canvas.scale);
    document["canvas"]["borderWidth"] = json!(project.canvas.border_width);
    document["canvas"]["borderHex"] = json!(project.canvas.border_color);
    document["canvas"]["screenFrame"] = json!(project.canvas.frame_style);
    let canvas = &project.canvas;
    document["canvas"]["screenFrameScale"] = json!(canvas.frame_scale);
    document["canvas"]["screenFrameToolbarScale"] = json!(canvas.toolbar_scale);
    for (key, value) in [("screenFrameOuterCornerRadius", canvas.frame_outer_radius), ("screenFrameContentCornerRadius", canvas.frame_content_radius)] {
        match value {
            Some(v) => document["canvas"][key] = json!(v),
            None => {
                if let Some(o) = document["canvas"].as_object_mut() {
                    o.remove(key);
                }
            }
        }
    }
    document["canvas"]["screenFrameTitle"] = json!(canvas.frame_title);
    document["canvas"]["screenFrameBrowserAddress"] = json!(canvas.frame_address);
    document["canvas"]["patternScale"] = json!(canvas.pattern_scale);
    document["canvas"]["patternOpacity"] = json!(canvas.pattern_opacity);
    document["canvas"]["backgroundBlur"] = json!(canvas.background_blur);
    // A border colour with alpha is macOS `borderHex` and `insetOpacity`.
    if canvas.border_color.len() == 9 {
        document["canvas"]["borderHex"] = json!(&canvas.border_color[..7]);
        if let Ok(alpha) = u8::from_str_radix(&canvas.border_color[7..], 16) {
            document["canvas"]["insetOpacity"] = json!(alpha as f64 / 255.0);
        }
    }
    // Backgrounds macOS has (it has no plain colours or gradients).
    let raw = |table: &[(&'static str, &'static str)], id: &str| table.iter().find(|(i, _)| *i == id).map(|(_, r)| *r);
    let source = if let Some(id) = canvas.background.strip_prefix("pattern:") {
        raw(&BACKGROUND_PATTERNS, id).map(|r| json!({"kind": "pattern", "patternPreset": r}))
    } else if let Some(id) = canvas.background.strip_prefix("dynamic:") {
        raw(&DYNAMIC_BACKGROUNDS, id).map(|r| json!({"kind": "dynamicFlow", "dynamicPreset": r}))
    } else if let Some(path) = canvas.background.strip_prefix("image:") {
        Some(json!({"kind": "systemImage", "absolutePath": path}))
    } else {
        canvas.background.strip_prefix("video:").map(|path| json!({"kind": "systemVideo", "absolutePath": path}))
    };
    if let Some(source) = source {
        // An unchanged package-relative medium keeps its original reference.
        let original = &document["canvas"]["backgroundSource"];
        let same = original["relativePath"].as_str().is_some_and(|r| canvas.background.ends_with(r));
        if !same {
            document["canvas"]["backgroundSource"] = source;
        }
    }
    document["canvas"]["aspectRatio"] = json!(match project.canvas.aspect_ratio.as_str() {
        "adaptive" | "source" => "适应",
        "custom" => "自定义",
        other => other,
    });
    if let Some(custom) = project.canvas.extra.get("customAspectRatio") {
        document["canvas"]["customAspectRatio"] = custom.clone();
    }
    let zooms: Vec<_> = project
        .zooms
        .iter()
        .map(|z| {
            if let Some(original) = unchanged(&z.extra, |o| import_zoom(o).ok().flatten(), z) {
                return original;
            }
            let mut v = z.extra.get("swiftOriginal").filter(|v| v.is_object()).cloned().unwrap_or_else(|| json!({}));
            v["id"] = json!(z.id.to_uppercase());
            v["startTime"] = json!(z.start);
            v["endTime"] = json!(z.end());
            v["scale"] = json!(z.scale);
            v["focus"] = json!({"x": z.x, "y": z.y});
            v["origin"] = json!(z.origin);
            v["easing"] = json!(z.easing.swift());
            v["customCurve"] = export_curve(&z.custom_curve);
            v["enterDuration"] = json!(z.transition);
            v["exitDuration"] = json!(z.exit_duration);
            v["enterProgressOffset"] = json!(z.enter_progress_offset);
            v["exitProgressOffset"] = json!(z.exit_progress_offset);
            set_optional(&mut v, "preferredEnterDuration", z.preferred_enter_duration);
            set_optional(&mut v, "preferredExitDuration", z.preferred_exit_duration);
            set_focus(&mut v, &z.focus_effect);
            v
        })
        .collect();
    document["timeline"]["zoomClips"] = json!(zooms);
    document["timeline"]["screenMotionClips"] = json!(project.screen_motions.iter().map(export_screen_motion).collect::<Vec<_>>());
    document["timeline"]["cameraMotionClips"] = json!(project.camera_motions.iter().map(export_camera_motion).collect::<Vec<_>>());
    // Stickers whose layout macOS cannot read (no start) were never imported
    // and stay as they were.
    let mut stickers: Vec<Value> = project.stickers.iter().map(export_sticker).collect();
    if let Some(original) = document["timeline"]["stickerClips"].as_array() {
        stickers.extend(original.iter().filter(|clip| clip["timing"]["startTime"].as_f64().is_none()).cloned());
    }
    document["timeline"]["stickerClips"] = json!(stickers);
    document["timeline"]["mosaicClips"] = json!(project.redactions.iter().map(export_mosaic).collect::<Vec<_>>());
    document["openingSequence"] = export_opening(&project.intro);
    if project.camera.is_placed() {
        let c = &project.camera;
        if !document["camera"].is_object() {
            document["camera"] = json!({});
        }
        let camera = &mut document["camera"];
        camera["shape"] = json!(camera_shape_raw(&c.shape));
        camera["position"] = json!({"x": c.x, "y": c.y});
        camera["size"] = json!(c.size);
        camera["borderWidth"] = json!(c.border_width);
        camera["shadowStrength"] = json!(c.shadow_strength);
        camera["roundness"] = json!(c.roundness);
        camera["isMirrored"] = json!(c.mirrored);
        camera["scaleDuringZoom"] = json!(c.scale_during_zoom);
        camera["contentPosition"] = json!({"x": c.content_x, "y": c.content_y});
        camera["contentScale"] = json!(c.content_scale);
        if !c.source_path.is_empty() {
            camera["isHidden"] = json!(!c.enabled);
        }
    }
    let motion = &project.motion;
    if !document["motion"].is_object() {
        document["motion"] = json!({});
    }
    document["motion"]["screenSpringMass"] = json!(motion.screen_spring_mass);
    document["motion"]["screenSpringStiffness"] = json!(motion.screen_spring_stiffness);
    document["motion"]["screenSpringDamping"] = json!(motion.screen_spring_damping);
    document["motion"]["defaultZoomEasing"] = json!(motion.default_zoom_easing.swift());
    let cursor = CURSOR_MOTIONS.iter().find(|(id, _)| *id == motion.cursor).map(|(_, raw)| *raw).unwrap_or("平滑");
    document["motion"]["cursor"] = json!(cursor);
    document["motion"]["cursorSpringMass"] = json!(motion.cursor_spring_mass);
    document["motion"]["cursorSpringStiffness"] = json!(motion.cursor_spring_stiffness);
    document["motion"]["cursorSpringDamping"] = json!(motion.cursor_spring_damping);
    document["motion"]["defaultZoomTransitionDuration"] = json!(motion.default_zoom_transition_duration);
    warnings.push("The original media references are preserved. Windows-only colour and gradient backgrounds and source replacements are not converted into macOS assets.".into());
    Ok(LegacyExport { document, warnings })
}

/// The original macOS value of an item that still equals its import.
fn unchanged<T: PartialEq>(extra: &Extra, import: impl Fn(&Value) -> Option<T>, current: &T) -> Option<Value> {
    let original = extra.get("swiftOriginal")?;
    (import(original).as_ref() == Some(current)).then(|| original.clone())
}
fn export_screen_motion(m: &ScreenMotion) -> Value {
    if let Some(original) = unchanged(&m.extra, |o| import_screen_motion(o).ok(), m) {
        return original;
    }
    let original = m.extra.get("swiftOriginal").filter(|v| v.is_object()).cloned().unwrap_or_else(|| json!({}));
    let mut v = original.clone();
    v["id"] = json!(m.id.to_uppercase());
    v["timing"] = export_timing(
        &original["timing"],
        TimingFields {
            start: m.start,
            duration: m.duration,
            lead_in: m.transition,
            ret: m.return_duration,
            easing: m.easing,
            curve: &m.custom_curve,
            offsets: (m.lead_in_progress_offset, m.return_progress_offset),
            preferred: (m.preferred_lead_in_duration, m.preferred_return_duration),
        },
    );
    let mut target = if original["target"].is_object() { original["target"].clone() } else { json!({}) };
    target["position"] = json!({"x": m.x, "y": m.y});
    target["scale"] = json!(m.scale);
    target["rotationX"] = json!(m.rotation_x);
    target["rotationY"] = json!(m.rotation_y);
    target["rotationZ"] = json!(m.rotation_z);
    target["perspective"] = json!(m.perspective);
    v["target"] = target;
    set_focus(&mut v, &m.focus_effect);
    v
}
fn export_camera_motion(m: &CameraMotion) -> Value {
    if let Some(original) = unchanged(&m.extra, |o| import_camera_motion(o).ok(), m) {
        return original;
    }
    let original = m.extra.get("swiftOriginal").filter(|v| v.is_object()).cloned().unwrap_or_else(|| json!({}));
    let mut v = original.clone();
    v["id"] = json!(m.id.to_uppercase());
    v["timing"] = export_timing(
        &original["timing"],
        TimingFields {
            start: m.start,
            duration: m.duration,
            lead_in: m.transition,
            ret: m.return_duration,
            easing: m.easing,
            curve: &m.custom_curve,
            offsets: (m.lead_in_progress_offset, m.return_progress_offset),
            preferred: (m.preferred_lead_in_duration, m.preferred_return_duration),
        },
    );
    let mut target = if original["target"].is_object() { original["target"].clone() } else { json!({}) };
    if m.shape == "fullscreen" {
        target["layout"] = json!({"kind": "fullscreen"});
    } else {
        target["layout"] = json!({"kind": "shape", "shape": camera_shape_raw(&m.shape)});
    }
    target["position"] = json!({"x": m.x, "y": m.y});
    target["size"] = json!(m.size);
    target["roundness"] = json!(m.roundness);
    target["opacity"] = json!(m.opacity);
    v["target"] = target;
    v
}

/// Parse Swift JSONL or JSON-array cursor files without losing unknown metadata.
/// Background patterns and animated backgrounds: Windows id, macOS raw value.
pub const BACKGROUND_PATTERNS: [(&str, &str); 5] = [
    ("obsidianGrid", "黑曜石网格"),
    ("engineeringWhiteGrid", "工程白网格"),
    ("midnightDots", "暗夜星阵"),
    ("architecturalDots", "建筑极简点"),
    ("isometricMesh", "立体等角网"),
];
pub const DYNAMIC_BACKGROUNDS: [(&str, &str); 3] = [("cyberDriftGrid", "赛博微流网格"), ("starfieldDots", "星辉漫步点阵"), ("auroraFluid", "极光流体星云")];
/// Cursor motion styles: Windows id, macOS raw value.
const CURSOR_MOTIONS: [(&str, &str); 4] = [("smooth", "平滑"), ("medium", "适中"), ("rapid", "快速"), ("none", "无")];
pub fn import_pointer_events(text: &str) -> CoreResult<Vec<PointerEvent>> {
    let values: Vec<Value> = if text.trim_start().starts_with('[') {
        serde_json::from_str(text).map_err(|e| e.to_string())?
    } else {
        text.lines()
            .filter(|line| !line.trim().is_empty())
            .map(|line| serde_json::from_str(line).map_err(|e| e.to_string()))
            .collect::<CoreResult<_>>()?
    };
    let mut events = vec![];
    for value in values {
        let mut extra = value
            .as_object()
            .cloned()
            .ok_or("Invalid pointer event object")?;
        let time = required_number(&value, "time")?;
        let x = value["location"]["x"]
            .as_f64()
            .or_else(|| value["x"].as_f64())
            .ok_or("Missing pointer x")?;
        let y = value["location"]["y"]
            .as_f64()
            .or_else(|| value["y"].as_f64())
            .ok_or("Missing pointer y")?;
        if time < 0.0 || !(0.0..=1.0).contains(&x) || !(0.0..=1.0).contains(&y) {
            return Err("Pointer coordinates or time out of range".into());
        }
        let kind = value["kind"].as_str().unwrap_or("move").to_owned();
        for key in ["time", "x", "y", "kind"] {
            extra.remove(key);
        }
        events.push(PointerEvent {
            time,
            x,
            y,
            kind,
            extra,
        });
    }
    events.sort_by(|a, b| a.time.total_cmp(&b.time));
    Ok(events)
}
