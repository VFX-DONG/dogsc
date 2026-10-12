mod capture_frame;
mod capture_settings;
mod commands;
mod media_import;
mod media_properties;
mod project_manager;
mod recorder_panel;
mod wallpapers;
mod workspace;
use commands::*;
use std::{path::PathBuf, sync::Arc};
use tauri::{Emitter, Manager};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        if let Some(state) = app.try_state::<Arc<AppState>>() {
                            if let Ok(marker) = record_marker(&state) {
                                let _ = app.emit("recording-marker", marker);
                            }
                        }
                    }
                })
                .build(),
        )
        .setup(|app| {
            let runtime = app.path().resource_dir()?.join("runtime");
            let ffmpeg = if runtime.join("ffmpeg.exe").exists() {
                runtime.join("ffmpeg.exe")
            } else {
                std::env::var_os("DOGSC_FFMPEG")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| PathBuf::from("ffmpeg"))
            };
            let ffprobe = if runtime.join("ffprobe.exe").exists() {
                runtime.join("ffprobe.exe")
            } else {
                std::env::var_os("DOGSC_FFPROBE")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| PathBuf::from("ffprobe"))
            };
            app.manage(Arc::new(AppState::new(ffmpeg, ffprobe)));
            use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};
            let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyM);
            let registered = app.global_shortcut().register(shortcut).is_ok();
            app.state::<Arc<AppState>>()
                .marker_shortcut_available
                .store(registered, std::sync::atomic::Ordering::Relaxed);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_capabilities,
            import_video,
            open_project,
            save_project,
            get_project_directory,
            get_workspace_state,
            create_workspace_project,
            create_temporary_project,
            open_workspace_project,
            list_workspace_recordings,
            rename_workspace_recording,
            trash_workspace_recording,
            get_workspace_main_project,
            append_recording,
            set_default_project_directory,
            set_project_directory,
            prepare_recording_project,
            list_workspace_projects,
            rename_workspace_project,
            forget_workspace_project,
            trash_workspace_project,
            reveal_path,
            import_media_files,
            discard_recoverable_recordings,
            list_system_fonts,
            project_cover,
            toggle_monitor_window,
            prepare_subtitle_track,
            write_srt_file,
            read_srt_file,
            autosave_project,
            save_editor_session,
            load_editor_session,
            clear_editor_session,
            list_capture_sources,
            list_capture_devices,
            get_capture_settings,
            set_capture_settings,
            start_monitor,
            stop_monitor,
            monitor_status,
            start_recording,
            pause_recording,
            resume_recording,
            stop_recording,
            discard_recording,
            open_recording_diagnostics,
            recording_status,
            add_recording_marker,
            get_media_preview,
            get_media_properties,
            prepare_video_preview,
            render_project_preview,
            export_project,
            cancel_export,
            load_preferences,
            save_preferences,
            edit_project,
            evaluate_scene,
            open_recorder_window,
            resize_recorder_panel,
            open_memo_window,
            import_asset,
            list_system_wallpapers,
            open_region_selector,
            complete_region_selection,
            get_region_selection_context,
            get_capture_frame_state,
            begin_capture_frame_drag,
            list_recoverable_recordings,
            recover_recording
        ])
        // The floating monitor is a copy of the editor viewer: it closes with the editor.
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(monitor) = tauri::Manager::get_webview_window(window.app_handle(), "monitor") {
                    let _ = monitor.destroy();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("DogSC failed to start");
}
