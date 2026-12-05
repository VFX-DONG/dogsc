use super::*;

#[tauri::command]
pub async fn open_recorder_window(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state
            .recorder_panel_lock
            .lock()
            .map_err(|e| e.to_string())?;
        crate::recorder_panel::open(&app, state.recorder_panel_expanded.load(Ordering::Relaxed))?;
        crate::capture_frame::start(&app, &state, read_capture_settings(&app, &state)?)
    })
    .await
}
#[tauri::command]
pub async fn resize_recorder_panel(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    expanded: bool,
    recording: Option<bool>,
) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state
            .recorder_panel_lock
            .lock()
            .map_err(|e| e.to_string())?;
        if let Some(recording) = recording {
            crate::recorder_panel::resize_with_state(&app, expanded, recording)?;
        } else {
            crate::recorder_panel::resize(&app, expanded)?;
        }
        state
            .recorder_panel_expanded
            .store(expanded, Ordering::Relaxed);
        app.emit("recorder-panel-changed", json!({"expanded":expanded}))
            .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn open_memo_window(app: AppHandle) -> Result<()> {
    if let Some(window) = app.get_webview_window("memo") {
        window.show().map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    tauri::WebviewWindowBuilder::new(
        &app,
        "memo",
        tauri::WebviewUrl::App("index.html?view=memo".into()),
    )
    .title("DogSC · 备忘录")
    .transparent(true)
    .background_color(tauri::webview::Color(0, 0, 0, 0))
    .inner_size(440.0, 400.0)
    .min_inner_size(300.0, 200.0)
    .always_on_top(true)
    .content_protected(true)
    .resizable(true)
    .on_page_load(|webview, payload| {
        if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
            crate::capture_frame::reinforce_capture_exclusion(&webview);
        }
    })
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Floating monitor: an independent borderless window (a copy of the viewer)
/// that can be moved to any screen and made fullscreen there. Toggles.
#[tauri::command]
pub async fn toggle_monitor_window(app: AppHandle, width: Option<f64>, height: Option<f64>) -> Result<bool> {
    if let Some(window) = app.get_webview_window("monitor") {
        // The GPU preview stops drawing into it first.
        crate::gpu_preview::detach_monitor(&app.state::<crate::gpu_preview::GpuPreview>());
        // Destroy, not close: closing waits on the page's close handler.
        window.destroy().map_err(|e| e.to_string())?;
        return Ok(false);
    }
    let (width, height) = (width.unwrap_or(640.0).clamp(240.0, 4000.0), height.unwrap_or(360.0).clamp(135.0, 4000.0));
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        "monitor",
        tauri::WebviewUrl::App("index.html?view=monitor".into()),
    )
    .title("")
    .decorations(false)
    .shadow(false)
    .resizable(true)
    .always_on_top(true)
    // The monitor is an output view: screenshots and screen capture must see it.
    .content_protected(false)
    .inner_size(width, height)
    .min_inner_size(240.0, 135.0)
    .background_color(tauri::webview::Color(0, 0, 0, 255))
    .build()
    .map_err(|e| e.to_string())?;
    crate::recorder_panel::native_frame::install(&window)?;
    Ok(true)
}
#[tauri::command]
pub async fn open_region_selector(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    source_id: String,
) -> Result<()> {
    // Compatibility command: one permanent hollow frame, never a second selector.
    let state = state.inner().clone();
    blocking(move || {
        let previous = read_capture_settings(&app, &state)?.ok_or("请先选择录制来源。")?;
        let next = crate::capture_frame::adjustment_settings(
            &previous,
            &source_id,
            &state.engine().list_sources()?,
        )?;
        let applied = commit_capture_settings(&app, &state, next)?;
        if let Some(old) = app.get_webview_window("region") {
            old.close().map_err(|e| e.to_string())?;
        }
        let _guard = state
            .recorder_panel_lock
            .lock()
            .map_err(|e| e.to_string())?;
        crate::recorder_panel::open(&app, state.recorder_panel_expanded.load(Ordering::Relaxed))?;
        crate::capture_frame::start(&app, &state, Some(applied))?;
        state.capture_frame.invalidate();
        Ok(())
    })
    .await
}

#[derive(serde::Deserialize)]
pub struct SelectionRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
#[tauri::command]
pub fn complete_region_selection(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    window: tauri::WebviewWindow,
    rect: SelectionRect,
) -> Result<()> {
    if window.label() != "region" {
        return Err("区域选择只能由框选窗口提交。".into());
    }
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let position = window.inner_position().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let region = selection_to_region(rect, scale, position, size)?;
    let previous = read_capture_settings(&app, &state)?.ok_or("请先选择录制来源。")?;
    let settings =
        crate::capture_frame::recognize(&previous, region, &state.engine().list_sources()?, scale)?;
    commit_capture_settings(&app, &state, settings)?;
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_region_selection_context(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Value> {
    Ok(
        json!({"sources":state.engine().list_sources()?,"settings":read_capture_settings(&app,&state)?}),
    )
}
#[tauri::command]
pub fn get_capture_frame_state(
    state: State<'_, Arc<AppState>>,
) -> Result<Option<crate::capture_frame::FrameState>> {
    Ok(state
        .capture_frame
        .snapshot
        .lock()
        .map_err(|e| e.to_string())?
        .clone())
}
#[tauri::command]
pub async fn begin_capture_frame_drag(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    window: tauri::WebviewWindow,
    direction: String,
    pointer: Option<crate::capture_frame::PointerAnchor>,
) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || crate::capture_frame::begin_drag(&app, &state, &window, &direction, pointer)).await
}

fn selection_to_region(
    rect: SelectionRect,
    scale: f64,
    position: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
) -> Result<dogsc_media::Region> {
    if [rect.x, rect.y, rect.width, rect.height]
        .iter()
        .any(|v| !v.is_finite() || *v < 0.0)
        || rect.width < 16.0
        || rect.height < 16.0
    {
        return Err("录制区域过小或坐标无效。".into());
    }
    if !scale.is_finite() || scale <= 0.0 {
        return Err("显示器缩放比例无效。".into());
    }
    if (rect.x + rect.width) * scale > size.width as f64 + 1.0
        || (rect.y + rect.height) * scale > size.height as f64 + 1.0
    {
        return Err("录制区域超出显示器范围。".into());
    }
    let x = (rect.x * scale).round() as u32;
    let y = (rect.y * scale).round() as u32;
    Ok(dogsc_media::Region {
        x: position.x + x as i32,
        y: position.y + y as i32,
        width: (rect.width * scale)
            .round()
            .min(size.width.saturating_sub(x) as f64) as u32
            & !1,
        height: (rect.height * scale)
            .round()
            .min(size.height.saturating_sub(y) as f64) as u32
            & !1,
    })
}

#[cfg(test)]
mod region_tests {
    use super::*;

    #[test]
    fn region_handles_negative_monitor_origin_and_fractional_dpi() {
        let region = selection_to_region(
            SelectionRect {
                x: 10.0,
                y: 20.0,
                width: 101.0,
                height: 81.0,
            },
            1.25,
            tauri::PhysicalPosition::new(-1920, 0),
            tauri::PhysicalSize::new(1920, 1080),
        )
        .unwrap();
        assert_eq!(
            (region.x, region.y, region.width, region.height),
            (-1907, 25, 126, 100)
        );
    }

    #[test]
    fn region_rejects_invalid_bounds_and_keeps_even_encoder_dimensions() {
        let origin = tauri::PhysicalPosition::new(0, 0);
        let size = tauri::PhysicalSize::new(1920, 1080);
        for rect in [
            SelectionRect {
                x: -1.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
            },
            SelectionRect {
                x: 0.0,
                y: 0.0,
                width: f64::NAN,
                height: 100.0,
            },
            SelectionRect {
                x: 1900.0,
                y: 0.0,
                width: 40.0,
                height: 100.0,
            },
        ] {
            assert!(selection_to_region(rect, 1.0, origin, size).is_err());
        }
        let region = selection_to_region(
            SelectionRect {
                x: 0.0,
                y: 0.0,
                width: 1919.0,
                height: 1079.0,
            },
            1.0,
            origin,
            size,
        )
        .unwrap();
        assert_eq!((region.width, region.height), (1918, 1078));
    }
}
