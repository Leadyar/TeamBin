use crate::error::AppError;
use tauri::{AppHandle, Manager};

#[tauri::command]
pub async fn widget_open_main(app: AppHandle) -> Result<(), AppError> {
    #[cfg(desktop)]
    crate::tray::show_main_window(&app);
    #[cfg(not(desktop))]
    let _ = app;
    Ok(())
}

#[tauri::command]
pub async fn widget_hide_window(app: AppHandle, label: String) -> Result<(), AppError> {
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.hide();
    }
    Ok(())
}

#[tauri::command]
pub async fn widget_show_hud(app: AppHandle) -> Result<bool, AppError> {
    #[cfg(desktop)]
    return Ok(crate::tray::toggle_window_visibility(&app, "quick-hud"));
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
pub async fn widget_toggle_popover(app: AppHandle) -> Result<bool, AppError> {
    #[cfg(desktop)]
    return Ok(crate::tray::toggle_window_visibility(&app, "tray-popover"));
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
pub async fn widget_toggle_mini(app: AppHandle) -> Result<bool, AppError> {
    #[cfg(desktop)]
    return Ok(crate::tray::toggle_window_visibility(&app, "mini-widget"));
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
pub async fn open_external_url(url: String) -> Result<(), AppError> {
    let mut trimmed = url.trim().to_string();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        if trimmed.starts_with("www.") || trimmed.contains('.') {
            trimmed = format!("https://{trimmed}");
        } else {
            return Err(AppError::InvalidInput(
                "only http and https URLs can be opened".to_string(),
            ));
        }
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&trimmed)
            .spawn()
            .map_err(|e| AppError::Unavailable(format!("failed to open URL: {e}")))?;
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &trimmed])
            .spawn()
            .map_err(|e| AppError::Unavailable(format!("failed to open URL: {e}")))?;
        Ok(())
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&trimmed)
            .spawn()
            .map_err(|e| AppError::Unavailable(format!("failed to open URL: {e}")))?;
        Ok(())
    }

    #[cfg(target_os = "android")]
    {
        open_url_android(&trimmed)
    }

    #[cfg(not(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "linux",
        target_os = "android"
    )))]
    {
        let _ = trimmed;
        Err(AppError::Unavailable(
            "opening external URLs from backend is not supported on this platform".to_string(),
        ))
    }
}

#[cfg(target_os = "android")]
fn open_url_android(url: &str) -> Result<(), AppError> {
    use jni::objects::{JObject, JValue};

    const FLAG_ACTIVITY_NEW_TASK: i32 = 0x1000_0000;

    let ctx = ndk_context::android_context();
    let vm = unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }
        .map_err(|e| AppError::Unavailable(format!("failed to access Android JVM: {e}")))?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| AppError::Unavailable(format!("failed to attach Android thread: {e}")))?;
    let activity = unsafe { JObject::from_raw(ctx.context().cast()) };

    let uri_str = env
        .new_string(url)
        .map_err(|e| AppError::Unavailable(format!("failed to create URL string: {e}")))?;
    let uri = env
        .call_static_method(
            "android/net/Uri",
            "parse",
            "(Ljava/lang/String;)Landroid/net/Uri;",
            &[JValue::Object(&uri_str)],
        )
        .and_then(|v| v.l())
        .map_err(|e| AppError::Unavailable(format!("failed to parse Android URI: {e}")))?;

    let action = env
        .new_string("android.intent.action.VIEW")
        .map_err(|e| AppError::Unavailable(format!("failed to create Intent action: {e}")))?;
    let intent = env
        .new_object(
            "android/content/Intent",
            "(Ljava/lang/String;Landroid/net/Uri;)V",
            &[JValue::Object(&action), JValue::Object(&uri)],
        )
        .map_err(|e| AppError::Unavailable(format!("failed to create Android Intent: {e}")))?;

    env.call_method(
        &intent,
        "addFlags",
        "(I)Landroid/content/Intent;",
        &[JValue::Int(FLAG_ACTIVITY_NEW_TASK)],
    )
    .map_err(|e| AppError::Unavailable(format!("failed to set Intent flags: {e}")))?;

    env.call_method(
        &activity,
        "startActivity",
        "(Landroid/content/Intent;)V",
        &[JValue::Object(&intent)],
    )
    .map_err(|e| AppError::Unavailable(format!("failed to launch Android browser: {e}")))?;

    Ok(())
}

#[tauri::command]
pub async fn open_app_settings() -> Result<(), AppError> {
    #[cfg(target_os = "android")]
    {
        open_app_settings_android()
    }
    #[cfg(not(target_os = "android"))]
    {
        Err(AppError::Unavailable(
            "opening app settings is only supported on Android".to_string(),
        ))
    }
}

#[cfg(target_os = "android")]
fn open_app_settings_android() -> Result<(), AppError> {
    use jni::objects::{JObject, JValue};

    const FLAG_ACTIVITY_NEW_TASK: i32 = 0x1000_0000;

    let ctx = ndk_context::android_context();
    let vm = unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }
        .map_err(|e| AppError::Unavailable(format!("failed to access Android JVM: {e}")))?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| AppError::Unavailable(format!("failed to attach Android thread: {e}")))?;
    let activity = unsafe { JObject::from_raw(ctx.context().cast()) };

    let pkg_name = env
        .call_method(&activity, "getPackageName", "()Ljava/lang/String;", &[])
        .and_then(|v| v.l())
        .map_err(|e| AppError::Unavailable(format!("failed to read package name: {e}")))?;

    let scheme = env
        .new_string("package")
        .map_err(|e| AppError::Unavailable(format!("failed to create scheme string: {e}")))?;
    let uri = env
        .call_static_method(
            "android/net/Uri",
            "fromParts",
            "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Landroid/net/Uri;",
            &[
                JValue::Object(&scheme),
                JValue::Object(&pkg_name),
                JValue::Object(&JObject::null()),
            ],
        )
        .and_then(|v| v.l())
        .map_err(|e| AppError::Unavailable(format!("failed to build package URI: {e}")))?;

    let action = env
        .new_string("android.settings.APPLICATION_DETAILS_SETTINGS")
        .map_err(|e| AppError::Unavailable(format!("failed to create Intent action: {e}")))?;
    let intent = env
        .new_object(
            "android/content/Intent",
            "(Ljava/lang/String;Landroid/net/Uri;)V",
            &[JValue::Object(&action), JValue::Object(&uri)],
        )
        .map_err(|e| AppError::Unavailable(format!("failed to create settings Intent: {e}")))?;

    env.call_method(
        &intent,
        "addFlags",
        "(I)Landroid/content/Intent;",
        &[JValue::Int(FLAG_ACTIVITY_NEW_TASK)],
    )
    .map_err(|e| AppError::Unavailable(format!("failed to set Intent flags: {e}")))?;

    env.call_method(
        &activity,
        "startActivity",
        "(Landroid/content/Intent;)V",
        &[JValue::Object(&intent)],
    )
    .map_err(|e| AppError::Unavailable(format!("failed to launch Android app settings: {e}")))?;

    Ok(())
}

#[tauri::command]
pub async fn print_webview(app: AppHandle) -> Result<(), AppError> {
    #[cfg(desktop)]
    {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.print();
        }
        Ok(())
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err(AppError::Unavailable(
            "printing is not supported on this platform".to_string(),
        ))
    }
}

/// Asks where to save a file and writes `bytes` there. Returns the saved
/// path, or `None` when the user cancels the dialog.
#[cfg(desktop)]
async fn save_with_dialog(
    app: &AppHandle,
    default_name: &str,
    filter: (&str, &str),
    bytes: &[u8],
) -> Result<Option<String>, AppError> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(default_name.replace(['/', '\\', ':'], "-"))
        .add_filter(filter.0, &[filter.1])
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let chosen = rx
        .await
        .map_err(|_| AppError::Unavailable("save dialog closed".into()))?;
    let Some(path) = chosen.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    std::fs::write(&path, bytes).map_err(|e| AppError::Unavailable(e.to_string()))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Asks where to save a text file (Markdown reports) and writes it there.
/// Returns the saved path, or `None` when the user cancels the dialog.
#[tauri::command]
pub async fn save_text_file(
    app: AppHandle,
    default_name: String,
    content: String,
) -> Result<Option<String>, AppError> {
    #[cfg(desktop)]
    {
        save_with_dialog(&app, &default_name, ("Markdown", "md"), content.as_bytes()).await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, default_name, content);
        Err(AppError::Unavailable(
            "saving files is not supported on this platform".to_string(),
        ))
    }
}

/// Lays out a 1:1 report as PDF slides (see `assets/one_on_one_report.typ`),
/// then asks where to save it. The payload is built and translated by the
/// app. Returns the saved path, or `None` when the user cancels.
#[tauri::command]
pub async fn save_one_on_one_pdf(
    app: AppHandle,
    default_name: String,
    payload: serde_json::Value,
) -> Result<Option<String>, AppError> {
    let pdf = tokio::task::spawn_blocking(move || {
        crate::infrastructure::pdf_report::one_on_one_pdf(&payload)
    })
    .await
    .map_err(|e| AppError::Unavailable(e.to_string()))?
    .map_err(AppError::Unavailable)?;
    #[cfg(desktop)]
    {
        save_with_dialog(&app, &default_name, ("PDF", "pdf"), &pdf).await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, default_name, pdf);
        Err(AppError::Unavailable(
            "saving files is not supported on this platform".to_string(),
        ))
    }
}

/// Renders the post-mortem PDF's pages as PNG images (base64) for a preview.
#[tauri::command]
pub async fn preview_post_mortem_pdf(
    state: tauri::State<'_, crate::state::AppState>,
    workspace_id: String,
    meeting_note_id: String,
    payload: serde_json::Value,
) -> Result<Vec<String>, AppError> {
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
    let (payload, images) = crate::application::post_mortems::pdf_inputs(
        &state.pool().await,
        &state.attachments_dir,
        &workspace_id,
        &meeting_note_id,
        payload,
    )
    .await?;
    let pages = tokio::task::spawn_blocking(move || {
        crate::infrastructure::pdf_report::post_mortem_pages(&payload, images)
    })
    .await
    .map_err(|e| AppError::Unavailable(e.to_string()))?
    .map_err(AppError::Unavailable)?;
    Ok(pages.iter().map(|png| BASE64.encode(png)).collect())
}

/// Lays out post-mortem minutes as an A4 PDF (see
/// `assets/post_mortem_report.typ`), then asks where to save it. The payload is
/// built and translated by the app. Returns the saved path, or `None` when the
/// user cancels.
#[tauri::command]
pub async fn save_post_mortem_pdf(
    app: AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    workspace_id: String,
    meeting_note_id: String,
    default_name: String,
    payload: serde_json::Value,
) -> Result<Option<String>, AppError> {
    // Screenshots stored on this device go into the PDF with their captions.
    let (payload, bytes) = crate::application::post_mortems::pdf_inputs(
        &state.pool().await,
        &state.attachments_dir,
        &workspace_id,
        &meeting_note_id,
        payload,
    )
    .await?;
    let pdf = tokio::task::spawn_blocking(move || {
        crate::infrastructure::pdf_report::post_mortem_pdf(&payload, bytes)
    })
    .await
    .map_err(|e| AppError::Unavailable(e.to_string()))?
    .map_err(AppError::Unavailable)?;
    #[cfg(desktop)]
    {
        save_with_dialog(&app, &default_name, ("PDF", "pdf"), &pdf).await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, default_name, pdf);
        Err(AppError::Unavailable(
            "saving files is not supported on this platform".to_string(),
        ))
    }
}
