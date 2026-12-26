#[cfg(target_os = "android")]
use crate::domain::notifications::PLATFORM_ANDROID;
#[cfg(not(target_os = "android"))]
use crate::domain::notifications::PLATFORM_DESKTOP;
use crate::domain::notifications::{AppNotification, NotificationPlatformStatus};
#[cfg(not(any(target_os = "android", target_os = "macos")))]
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime};

pub fn current_notification_platform() -> &'static str {
    #[cfg(target_os = "android")]
    {
        PLATFORM_ANDROID
    }
    #[cfg(not(target_os = "android"))]
    {
        PLATFORM_DESKTOP
    }
}

pub fn get_platform_status() -> NotificationPlatformStatus {
    let platform = current_notification_platform().to_owned();
    #[cfg(target_os = "android")]
    {
        NotificationPlatformStatus {
            platform,
            permission_granted: android_bridge::has_permission(),
            supports_channels: true,
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        NotificationPlatformStatus {
            platform,
            permission_granted: true,
            supports_channels: false,
        }
    }
}

pub fn ensure_platform_channels() {
    #[cfg(target_os = "android")]
    android_bridge::ensure_channels();
}

pub fn dispatch_os_notification<R: Runtime>(
    app: &AppHandle<R>,
    notification: &AppNotification,
    subtitle: &str,
    _android_importance: &str,
    should_show_desktop_os_banner: bool,
) {
    #[cfg(target_os = "android")]
    {
        let _ = app;
        let _ = should_show_desktop_os_banner;
        let _ = subtitle;
        android_bridge::show_notification(
            &notification.id,
            &notification.group_key,
            &notification.title,
            &notification.body,
            _android_importance,
            &notification.payload_json,
        );
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = _android_importance;
        if !should_show_desktop_os_banner {
            return;
        }
        send_desktop_os_banner(app, &notification.title, &notification.body, subtitle);
    }
}

pub fn cancel_platform_notification(notification_id: &str) {
    #[cfg(target_os = "android")]
    {
        android_bridge::cancel_alarm(notification_id);
        android_bridge::cancel_notification(notification_id);
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = notification_id;
    }
}

#[allow(dead_code)]
pub fn sync_platform_scheduled_alarms(scheduled: &[(AppNotification, String)]) {
    #[cfg(target_os = "android")]
    {
        for (notif, importance) in scheduled {
            if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&notif.alert_at) {
                let epoch_ms = dt.timestamp_millis();
                if epoch_ms > chrono::Utc::now().timestamp_millis() {
                    android_bridge::schedule_alarm(
                        &notif.id,
                        &notif.group_key,
                        &notif.title,
                        &notif.body,
                        importance,
                        &notif.payload_json,
                        epoch_ms,
                    );
                }
            }
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = scheduled;
    }
}

pub fn request_platform_permission() -> bool {
    #[cfg(target_os = "android")]
    {
        android_bridge::request_permission();
        android_bridge::has_permission()
    }
    #[cfg(not(target_os = "android"))]
    {
        true
    }
}

pub fn open_android_channel_settings(group_key: &str) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        android_bridge::open_channel_settings(group_key);
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = group_key;
        Err("Android notification channel settings are only available on Android".to_owned())
    }
}

pub fn consume_pending_opened_notification_id() -> Option<String> {
    #[cfg(target_os = "android")]
    {
        android_bridge::consume_pending_opened_notification_id()
    }
    #[cfg(not(target_os = "android"))]
    {
        None
    }
}

pub fn send_test_os_notification<R: Runtime>(
    app: &AppHandle<R>,
    title: &str,
    body: &str,
    subtitle: &str,
    group_key: &str,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let _ = app;
        let _ = subtitle;
        android_bridge::ensure_channels();
        if !android_bridge::has_permission() {
            return Err(
                "Notification permission is disabled on Android. Grant notification permission first."
                    .to_owned(),
            );
        }
        let id = format!("test-{}", uuid::Uuid::new_v4());
        android_bridge::show_notification(&id, group_key, title, body, "high", "{}");
        Ok(())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = group_key;
        #[cfg(target_os = "macos")]
        {
            let _ = subtitle;
            use tauri_plugin_notification::NotificationExt;
            app.notification()
                .builder()
                .title(title)
                .body(if body.trim().is_empty() { title } else { body })
                .sound("Ping")
                .show()
                .map_err(|err| format!("Failed to show macOS notification: {err}"))?;
            Ok(())
        }

        #[cfg(not(target_os = "macos"))]
        {
            let Some(mut cmd) = build_desktop_notification_command(
                title,
                body,
                subtitle,
                &app.config().identifier,
                notification_icon(app).as_deref(),
            ) else {
                return Err("OS notifications are not supported on this platform".to_owned());
            };
            let output = cmd
                .output()
                .map_err(|err| format!("Failed to launch OS notification command: {err}"))?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
                let detail = if stderr.is_empty() {
                    format!("exit status {}", output.status)
                } else {
                    stderr
                };
                return Err(format!("OS notification failed: {detail}"));
            }
            Ok(())
        }
    }
}

#[cfg(not(target_os = "android"))]
fn send_desktop_os_banner<R: Runtime>(app: &AppHandle<R>, title: &str, body: &str, subtitle: &str) {
    #[cfg(target_os = "macos")]
    {
        let _ = subtitle;
        use tauri_plugin_notification::NotificationExt;
        let _ = app
            .notification()
            .builder()
            .title(title)
            .body(if body.trim().is_empty() { title } else { body })
            .sound("Ping")
            .show();
    }

    #[cfg(not(target_os = "macos"))]
    {
        if let Some(mut cmd) = build_desktop_notification_command(
            title,
            body,
            subtitle,
            &app.config().identifier,
            notification_icon(app).as_deref(),
        ) {
            let _ = cmd.spawn();
        }
    }
}

/// The app icon as a file, because the notification services of Linux and Windows take a path.
#[cfg(not(any(target_os = "android", target_os = "macos")))]
fn notification_icon<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    use tauri::Manager;

    let content: &[u8] = include_bytes!("../../icons/128x128.png");
    let dir = app.path().app_cache_dir().ok()?;
    let path = dir.join("notification-icon.png");
    if std::fs::read(&path).ok().as_deref() != Some(content) {
        std::fs::create_dir_all(&dir).ok()?;
        std::fs::write(&path, content).ok()?;
    }
    Some(path)
}

/// Linux and Windows. macOS uses the notification plugin and takes the icon from the app bundle.
#[cfg(not(any(target_os = "android", target_os = "macos")))]
#[cfg_attr(target_os = "linux", allow(unused_variables))]
pub fn build_desktop_notification_command(
    title: &str,
    body: &str,
    subtitle: &str,
    app_id: &str,
    icon: Option<&Path>,
) -> Option<std::process::Command> {
    let body_arg = if body.trim().is_empty() { title } else { body };

    #[cfg(target_os = "linux")]
    {
        let summary = if subtitle.trim().is_empty() {
            title.to_owned()
        } else {
            format!("{subtitle}: {title}")
        };
        let mut cmd = std::process::Command::new("notify-send");
        cmd.arg("--app-name=TeamBin");
        if let Some(icon) = icon {
            cmd.arg("--icon").arg(icon);
        }
        cmd.arg("--").arg(summary).arg(body_arg);
        return Some(cmd);
    }

    #[cfg(target_os = "windows")]
    {
        // Windows takes the name and the icon from the registered app ID. The installer
        // puts the same ID on the Start menu shortcut.
        let script = r#"
$key = "HKCU:\Software\Classes\AppUserModelId\$env:TP_NOTIF_APP_ID"
if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
Set-ItemProperty -Path $key -Name DisplayName -Value 'TeamBin'
if ($env:TP_NOTIF_ICON) { Set-ItemProperty -Path $key -Name IconUri -Value $env:TP_NOTIF_ICON }
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$t = [System.Security.SecurityElement]::Escape($env:TP_NOTIF_TITLE)
$s = [System.Security.SecurityElement]::Escape($env:TP_NOTIF_SUBTITLE)
$b = [System.Security.SecurityElement]::Escape($env:TP_NOTIF_BODY)
$xmlStr = "<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$s</text><text>$b</text></binding></visual></toast>"
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml($xmlStr)
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:TP_NOTIF_APP_ID).Show($toast)
"#;
        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            script,
        ])
        .env("TP_NOTIF_TITLE", title)
        .env("TP_NOTIF_SUBTITLE", subtitle)
        .env("TP_NOTIF_BODY", body_arg)
        .env("TP_NOTIF_APP_ID", app_id)
        .env("TP_NOTIF_ICON", icon.unwrap_or(Path::new("")));
        return Some(cmd);
    }

    #[allow(unreachable_code)]
    None
}

#[cfg(target_os = "android")]
mod android_bridge {
    use jni::objects::{JClass, JObject, JString, JValue};
    use jni::JNIEnv;

    fn load_bridge_class<'local>(
        env: &mut JNIEnv<'local>,
        activity: &JObject<'local>,
    ) -> Result<JClass<'local>, jni::errors::Error> {
        let loader = env
            .call_method(activity, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?
            .l()?;
        let class_name = env.new_string("com.teambin.desktop.NotificationBridge")?;
        let cls_obj = env
            .call_method(
                &loader,
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::Object(&class_name)],
            )?
            .l()?;
        Ok(JClass::from(cls_obj))
    }

    fn with_bridge<F, R>(f: F) -> Option<R>
    where
        F: FnOnce(&mut JNIEnv<'_>, &JObject<'_>, &JClass<'_>) -> Result<R, jni::errors::Error>,
    {
        let ctx = ndk_context::android_context();
        let vm = unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }.ok()?;
        let mut env = vm.attach_current_thread().ok()?;
        let activity = unsafe { JObject::from_raw(ctx.context().cast()) };
        let cls = load_bridge_class(&mut env, &activity).ok()?;
        match f(&mut env, &activity, &cls) {
            Ok(v) => Some(v),
            Err(err) => {
                if env.exception_check().unwrap_or(false) {
                    let _ = env.exception_clear();
                }
                eprintln!("NotificationBridge JNI error: {err:?}");
                None
            }
        }
    }

    pub fn ensure_channels() {
        let _ = with_bridge(|env, activity, cls| {
            env.call_static_method(
                cls,
                "ensureChannels",
                "(Landroid/content/Context;)V",
                &[JValue::Object(activity)],
            )?;
            Ok(())
        });
    }

    pub fn show_notification(
        notification_id: &str,
        group_key: &str,
        title: &str,
        body: &str,
        importance: &str,
        payload_json: &str,
    ) {
        let _ = with_bridge(|env, activity, cls| {
            let j_id = env.new_string(notification_id)?;
            let j_group = env.new_string(group_key)?;
            let j_title = env.new_string(title)?;
            let j_body = env.new_string(body)?;
            let j_imp = env.new_string(importance)?;
            let j_payload = env.new_string(payload_json)?;
            env.call_static_method(
                cls,
                "showNotification",
                "(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V",
                &[
                    JValue::Object(activity),
                    JValue::Object(&j_id),
                    JValue::Object(&j_group),
                    JValue::Object(&j_title),
                    JValue::Object(&j_body),
                    JValue::Object(&j_imp),
                    JValue::Object(&j_payload),
                ],
            )?;
            Ok(())
        });
    }

    pub fn cancel_notification(notification_id: &str) {
        let _ = with_bridge(|env, activity, cls| {
            let j_id = env.new_string(notification_id)?;
            env.call_static_method(
                cls,
                "cancelNotification",
                "(Landroid/content/Context;Ljava/lang/String;)V",
                &[JValue::Object(activity), JValue::Object(&j_id)],
            )?;
            Ok(())
        });
    }

    pub fn schedule_alarm(
        notification_id: &str,
        group_key: &str,
        title: &str,
        body: &str,
        importance: &str,
        payload_json: &str,
        trigger_at_epoch_ms: i64,
    ) {
        let _ = with_bridge(|env, activity, cls| {
            let j_id = env.new_string(notification_id)?;
            let j_group = env.new_string(group_key)?;
            let j_title = env.new_string(title)?;
            let j_body = env.new_string(body)?;
            let j_imp = env.new_string(importance)?;
            let j_payload = env.new_string(payload_json)?;
            env.call_static_method(
                cls,
                "scheduleAlarm",
                "(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;J)V",
                &[
                    JValue::Object(activity),
                    JValue::Object(&j_id),
                    JValue::Object(&j_group),
                    JValue::Object(&j_title),
                    JValue::Object(&j_body),
                    JValue::Object(&j_imp),
                    JValue::Object(&j_payload),
                    JValue::Long(trigger_at_epoch_ms),
                ],
            )?;
            Ok(())
        });
    }

    pub fn cancel_alarm(notification_id: &str) {
        let _ = with_bridge(|env, activity, cls| {
            let j_id = env.new_string(notification_id)?;
            env.call_static_method(
                cls,
                "cancelAlarm",
                "(Landroid/content/Context;Ljava/lang/String;)V",
                &[JValue::Object(activity), JValue::Object(&j_id)],
            )?;
            Ok(())
        });
    }

    pub fn has_permission() -> bool {
        with_bridge(|env, activity, cls| {
            let res = env.call_static_method(
                cls,
                "hasNotificationPermission",
                "(Landroid/content/Context;)Z",
                &[JValue::Object(activity)],
            )?;
            res.z()
        })
        .unwrap_or(false)
    }

    pub fn request_permission() {
        let _ = with_bridge(|env, activity, cls| {
            env.call_static_method(
                cls,
                "requestNotificationPermission",
                "(Landroid/content/Context;)V",
                &[JValue::Object(activity)],
            )?;
            Ok(())
        });
    }

    pub fn open_channel_settings(group_key: &str) {
        let _ = with_bridge(|env, activity, cls| {
            let j_group = env.new_string(group_key)?;
            env.call_static_method(
                cls,
                "openChannelSettings",
                "(Landroid/content/Context;Ljava/lang/String;)V",
                &[JValue::Object(activity), JValue::Object(&j_group)],
            )?;
            Ok(())
        });
    }

    pub fn consume_pending_opened_notification_id() -> Option<String> {
        with_bridge(|env, _activity, cls| {
            let obj = env
                .call_static_method(
                    cls,
                    "consumePendingOpenedNotificationId",
                    "()Ljava/lang/String;",
                    &[],
                )?
                .l()?;
            if obj.is_null() {
                return Ok(None);
            }
            let j_str = JString::from(obj);
            let rust_str: String = env.get_string(&j_str)?.into();
            Ok(Some(rust_str))
        })
        .flatten()
    }
}
