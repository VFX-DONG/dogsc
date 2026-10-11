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
    let mut warnings=vec!["Windows imports basic cuts, canvas geometry, markers and approximate zoom envelopes. The complete original document is preserved; advanced effects are not yet rendered identically.".into()];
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
    p.canvas.border_color = c["borderColor"].as_str().unwrap_or("#FFFFFF").into();
    p.canvas.frame_style = c["screenFrame"].as_str().unwrap_or("none").into();
    if !c["backgroundSource"].is_null() {
        warnings.push("macOS backgroundSource is preserved in legacyDocument; Windows uses its fallback background until the matching pattern or media renderer is implemented.".into());
    }
    if let Some(zooms) = document["timeline"]["zoomClips"].as_array() {
        for original in zooms {
            let start = required_number(original, "startTime")?;
            let end = required_number(original, "endTime")?;
            let exit = original["exitDuration"].as_f64().unwrap_or(0.7);
            if end + exit <= start {
                continue;
            }
            let mut z = Zoom::new(
                start,
                end + exit - start,
                original["scale"].as_f64().unwrap_or(1.6),
                original["focus"]["x"].as_f64().unwrap_or(0.5),
                original["focus"]["y"].as_f64().unwrap_or(0.5),
            );
            if let Some(id) = original["id"].as_str() {
                z.id = id.into();
            }
            z.transition = original["enterDuration"].as_f64().unwrap_or(0.7);
            z.origin = original["origin"].as_str().unwrap_or("manual").into();
            z.extra.insert("swiftOriginal".into(), original.clone());
            // Enables exact roundtrip of an unmodified asymmetric envelope.
            z.extra.insert("swiftImportedShape".into(),json!({"start":z.start,"duration":z.duration,"scale":z.scale,"x":z.x,"y":z.y,"transition":z.transition,"origin":z.origin}));
            z.focus_effect = import_focus(&original["focusEffect"], false);
            p.zooms.push(z);
        }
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
    warnings.push("Verify these macOS details before publishing: spring/custom easing and progress offsets; camera sync anchors/content crop; recorded cursor bitmap/tilt/modifiers; intro element stagger; sticker independent exit/diagonal transitions, borders and backdrop blur; focus masking/feathering; original pattern/dynamic backgrounds and frame chrome. Original values are retained, but Windows evaluates simplified equivalents where available.".into());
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
    p.camera.x = c["position"]["x"].as_f64().unwrap_or(0.96);
    p.camera.y = c["position"]["y"].as_f64().unwrap_or(0.47);
    p.camera.size = c["size"].as_f64().unwrap_or(0.29);
    p.camera.roundness = c["roundness"].as_f64().unwrap_or(0.5);
    p.camera.mirrored = c["isMirrored"].as_bool().unwrap_or(true);
    p.camera.scale_during_zoom = c["scaleDuringZoom"].as_f64().unwrap_or(0.7);
    p.camera.shape = match c["shape"].as_str().unwrap_or("方形") {
        "圆形" => "circle",
        "方形" => "square",
        _ => "rectangle",
    }
    .into();
    p.camera.extra.insert("swiftOriginal".into(), c.clone());
    let cursor = &document["cursorStyle"];
    // macOS stores a 0.25–6 multiplier of a 44-pixel arrow at a 1080-pixel canvas;
    // Windows stores the sprite box side, where the arrow fills 26.5 of 32 units.
    p.cursor.size = cursor["size"]
        .as_f64()
        .filter(|s| s.is_finite())
        .map(|s| (s.clamp(0.25, 6.0) * 44.0 * 32.0 / 26.5).clamp(8.0, 400.0))
        .unwrap_or(24.0);
    let asset = cursor["assetID"].as_str().unwrap_or(match cursor["appearance"].as_str().unwrap_or("") {
        "指向手势" => "system.pointing-hand",
        "十字准星" => "system.crosshair",
        "隐藏" => "system.hidden",
        _ => "system.arrow",
    });
    p.cursor.style = match asset {
        "system.touch-dot" => "touch-dot",
        "system.pointing-hand" => "pointing-hand",
        "system.crosshair" => "crosshair",
        "system.ibeam" => "ibeam",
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
    // macOS always tilts at 200% unless cursor motion is set to "无".
    p.cursor.tilt = if document["motion"]["cursor"].as_str() == Some("无") { 0.0 } else { 2.0 };
    p.cursor.hide_when_idle = cursor["hideWhenIdle"].as_bool().unwrap_or(false);
    p.cursor.idle_delay = cursor["idleDelay"].as_f64().unwrap_or(2.0);
    p.cursor.click_effect = cursor["clickEffectStyle"]
        .as_str()
        .is_none_or(|s| s != "none");
    p.cursor.click_color = cursor["clickColor"].as_str().unwrap_or("#FFD54A").into();
    p.cursor.time_offset = document["media"]["pointerEvents"]["startOffset"]
        .as_f64()
        .unwrap_or(0.0);
    p.cursor
        .extra
        .insert("swiftOriginal".into(), cursor.clone());
    let intro = &document["openingSequence"];
    p.intro.enabled = intro["isEnabled"].as_bool().unwrap_or(false);
    p.intro.duration = intro["duration"].as_f64().unwrap_or(1.2);
    p.intro.preset = match intro["preset"].as_str().unwrap_or("聚拢") {
        "侧滑" => "sideSlide",
        "轻 3D" => "light3D",
        _ => "converge",
    }
    .into();
    p.intro.extra.insert("swiftOriginal".into(), intro.clone());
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
            let t = &clip["timing"];
            let state = &clip["target"];
            let mut s = ScreenMotion {
                start: required_number(t, "startTime")?,
                duration: required_number(t, "duration")?,
                transition: t["leadInDuration"].as_f64().unwrap_or(0.7),
                return_duration: t["returnDuration"].as_f64().unwrap_or(0.0),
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
            p.screen_motions.push(s);
        }
    }
    if let Some(clips) = document["timeline"]["cameraMotionClips"].as_array() {
        for clip in clips {
            let t = &clip["timing"];
            let s = &clip["target"];
            let full = s["layout"]["kind"].as_str() == Some("fullscreen");
            let mut m = CameraMotion {
                start: required_number(t, "startTime")?,
                duration: required_number(t, "duration")?,
                transition: t["leadInDuration"].as_f64().unwrap_or(0.7),
                return_duration: t["returnDuration"].as_f64().unwrap_or(0.0),
                x: if full {
                    0.5
                } else {
                    s["position"]["x"].as_f64().unwrap_or(0.86)
                },
                y: if full {
                    0.5
                } else {
                    s["position"]["y"].as_f64().unwrap_or(0.82)
                },
                size: if full {
                    1.0
                } else {
                    s["size"].as_f64().unwrap_or(0.35)
                },
                roundness: if full {
                    0.0
                } else {
                    s["roundness"].as_f64().unwrap_or(0.5)
                },
                opacity: s["opacity"].as_f64().unwrap_or(1.0),
                shape: if full {
                    "rectangle"
                } else if s["layout"]["shape"].as_str() == Some("圆形") {
                    "circle"
                } else {
                    "square"
                }
                .into(),
                ..Default::default()
            };
            if let Some(id) = clip["id"].as_str() {
                m.id = id.into();
            }
            m.extra.insert("swiftOriginal".into(), clip.clone());
            p.camera_motions.push(m);
        }
    }
    if let Some(clips) = document["timeline"]["stickerClips"].as_array() {
        for clip in clips {
            // Unknown future clip variants remain in legacyDocument without inventing geometry.
            if clip["timing"]["startTime"].as_f64().is_none() {
                continue;
            }
            let mut s = Sticker {
                start: required_number(&clip["timing"], "startTime")?,
                duration: required_number(&clip["timing"], "duration")?,
                source_path: clip["relativePath"].as_str().unwrap_or("").into(),
                x: clip["position"]["x"].as_f64().unwrap_or(0.5),
                y: clip["position"]["y"].as_f64().unwrap_or(0.5),
                width: clip["width"].as_f64().unwrap_or(0.38),
                rotation: clip["rotationDegrees"].as_f64().unwrap_or(0.0),
                opacity: clip["opacity"].as_f64().unwrap_or(1.0),
                animation: clip["animation"].as_str().unwrap_or("pop").into(),
                transition: clip["enterDuration"].as_f64().unwrap_or(0.7),
                layer: clip["layerIndex"].as_i64().unwrap_or(0) as i32,
                ..Default::default()
            };
            if let Some(id) = clip["id"].as_str() {
                s.id = id.into();
            }
            s.extra.insert("swiftOriginal".into(), clip.clone());
            p.stickers.push(s);
        }
    }
    if let Some(clips) = document["timeline"]["mosaicClips"].as_array() {
        for clip in clips {
            let rect = &clip["sourceRect"];
            let mut r = Redaction {
                start: required_number(&clip["timing"], "startTime")?,
                duration: required_number(&clip["timing"], "duration")?,
                x: required_number(rect, "x")?,
                y: required_number(rect, "y")?,
                width: required_number(rect, "width")?,
                height: required_number(rect, "height")?,
                intensity: clip["intensity"].as_f64().unwrap_or(0.55),
                style: clip["style"].as_str().unwrap_or("blur").into(),
                transition: if clip["transitionStyle"].as_str() == Some("none") {
                    0.0
                } else {
                    clip["transitionInDuration"].as_f64().unwrap_or(0.3)
                },
                ..Default::default()
            };
            if let Some(id) = clip["id"].as_str() {
                r.id = id.into();
            }
            r.extra.insert("swiftOriginal".into(), clip.clone());
            p.redactions.push(r);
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
    document["canvas"]["borderColor"] = json!(project.canvas.border_color);
    document["canvas"]["screenFrame"] = json!(project.canvas.frame_style);
    document["canvas"]["aspectRatio"] = json!(match project.canvas.aspect_ratio.as_str() {
        "adaptive" | "source" => "适应",
        "custom" => "自定义",
        other => other,
    });
    if let Some(custom) = project.canvas.extra.get("customAspectRatio") {
        document["canvas"]["customAspectRatio"] = custom.clone();
    }
    let zooms:Vec<_>=project.zooms.iter().map(|z| {
        let shape=json!({"start":z.start,"duration":z.duration,"scale":z.scale,"x":z.x,"y":z.y,"transition":z.transition,"origin":z.origin});
        if z.extra.get("swiftImportedShape")==Some(&shape) {
            if let Some(original)=z.extra.get("swiftOriginal") { let mut original=original.clone(); original["id"]=json!(z.id); return original; }
        }
        let mut v=z.extra.get("swiftOriginal").cloned().unwrap_or_else(||json!({"easing":"三次方缓动","customCurve":{"x1":0.65,"y1":0.0,"x2":0.35,"y2":1.0},"enterProgressOffset":0.0,"exitProgressOffset":0.0}));
        let transition=z.transition.min(z.duration/2.0);
        v["id"]=json!(z.id); v["startTime"]=json!(z.start); v["endTime"]=json!(z.start+z.duration-transition);
        v["scale"]=json!(z.scale); v["focus"]=json!({"x":z.x,"y":z.y}); v["origin"]=json!(z.origin);
        v["enterDuration"]=json!(transition);v["exitDuration"]=json!(transition);v
    }).collect();
    document["timeline"]["zoomClips"] = json!(zooms);
    warnings.push("The original background and media references are preserved. Windows background/source replacements are not converted into macOS assets.".into());
    Ok(LegacyExport { document, warnings })
}

/// Parse Swift JSONL or JSON-array cursor files without losing unknown metadata.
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
