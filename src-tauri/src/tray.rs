use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Rect, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const POPOVER_WIDTH: f64 = 390.0;
const POPOVER_HEIGHT: f64 = 560.0;

#[derive(Clone)]
struct TrayClickState {
    last_click: Instant,
    timer_token: u64,
}

pub fn ensure_widget_windows(app: &AppHandle) -> tauri::Result<()> {
    let specs = [
        (
            "tray-popover",
            "index.html?mode=popover",
            POPOVER_WIDTH,
            POPOVER_HEIGHT,
            false,
        ),
        ("quick-hud", "index.html?mode=hud", 600.0, 320.0, false),
        (
            "mini-widget",
            "index.html?mode=widget",
            POPOVER_WIDTH,
            POPOVER_HEIGHT,
            true,
        ),
    ];

    for (label, url, width, height, resizable) in specs {
        if app.get_webview_window(label).is_some() {
            continue;
        }
        let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()))
            .title("TeamBin Widget")
            .inner_size(width, height)
            .resizable(resizable)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false);

        if label == "quick-hud" {
            builder = builder.center();
        }
        let window = builder.build()?;

        if label == "tray-popover" || label == "quick-hud" {
            let win_clone = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Focused(false) = event {
                    let _ = win_clone.hide();
                }
            });
        }
    }

    Ok(())
}

pub fn toggle_tray_popover(app: &AppHandle, rect: Option<Rect>) -> bool {
    let Some(window) = app.get_webview_window("tray-popover") else {
        return false;
    };
    let visible = window.is_visible().unwrap_or(false);
    if visible {
        let _ = window.hide();
        false
    } else {
        if let Some(rect) = rect {
            let scale_factor = window.scale_factor().unwrap_or(1.0);
            let (pos_x, pos_y) = match rect.position {
                tauri::Position::Physical(p) => (p.x as f64, p.y as f64),
                tauri::Position::Logical(l) => (l.x * scale_factor, l.y * scale_factor),
            };
            let (size_w, size_h) = match rect.size {
                tauri::Size::Physical(s) => (s.width as f64, s.height as f64),
                tauri::Size::Logical(l) => (l.width * scale_factor, l.height * scale_factor),
            };

            if size_w > 0.0 && size_h > 0.0 {
                let win_physical_width = POPOVER_WIDTH * scale_factor;
                let icon_center_x = pos_x + (size_w / 2.0);
                let mut target_x = icon_center_x - (win_physical_width / 2.0);

                if let Ok(Some(monitor)) = window.current_monitor() {
                    let mon_pos = monitor.position();
                    let mon_size = monitor.size();
                    let min_x = mon_pos.x as f64 + (8.0 * scale_factor);
                    let max_x = mon_pos.x as f64 + mon_size.width as f64
                        - win_physical_width
                        - (8.0 * scale_factor);
                    target_x = target_x.clamp(min_x, max_x);
                }

                #[cfg(target_os = "macos")]
                let target_y = pos_y + size_h + (4.0 * scale_factor);
                #[cfg(not(target_os = "macos"))]
                let target_y = {
                    let win_physical_height = POPOVER_HEIGHT * scale_factor;
                    if pos_y > win_physical_height {
                        pos_y - win_physical_height - (4.0 * scale_factor)
                    } else {
                        pos_y + size_h + (4.0 * scale_factor)
                    }
                };

                let _ = window.set_position(tauri::Position::Physical(tauri::PhysicalPosition {
                    x: target_x.round() as i32,
                    y: target_y.round() as i32,
                }));
            }
        }
        let _ = window.show();
        let _ = window.set_focus();
        true
    }
}

pub fn toggle_window_visibility(app: &AppHandle, label: &str) -> bool {
    if label == "tray-popover" {
        return toggle_tray_popover(app, None);
    }
    let Some(window) = app.get_webview_window(label) else {
        return false;
    };
    let visible = window.is_visible().unwrap_or(false);
    if visible {
        let _ = window.hide();
        false
    } else {
        if label == "quick-hud" {
            let _ = window.center();
        }
        let _ = window.show();
        let _ = window.set_focus();
        true
    }
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    ensure_widget_windows(app)?;

    let open_item = MenuItem::with_id(app, "open_main", "Open TeamBin", true, None::<&str>)?;
    let hud_item = MenuItem::with_id(app, "quick_hud", "Quick Capture HUD", true, None::<&str>)?;
    let popover_item = MenuItem::with_id(
        app,
        "tray_popover",
        "Today Checklist Popover",
        true,
        None::<&str>,
    )?;
    let mini_item = MenuItem::with_id(
        app,
        "mini_widget",
        "Toggle Pinned Mini-Widget",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit TeamBin", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[&open_item, &hud_item, &popover_item, &mini_item, &quit_item],
    )?;

    #[cfg(target_os = "macos")]
    let icon = tauri::include_image!("icons/tray-template.png");
    #[cfg(not(target_os = "macos"))]
    let icon = tauri::include_image!("icons/tray.png");

    let click_state = Arc::new(Mutex::new(TrayClickState {
        last_click: Instant::now() - Duration::from_secs(10),
        timer_token: 0,
    }));

    TrayIconBuilder::new()
        // macOS draws this as a template image; elsewhere it is a plain icon.
        .icon_templated(icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("TeamBin — Daily Ops & Quick Capture")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open_main" => show_main_window(app),
            "quick_hud" => {
                toggle_window_visibility(app, "quick-hud");
            }
            "tray_popover" => {
                toggle_tray_popover(app, None);
            }
            "mini_widget" => {
                toggle_window_visibility(app, "mini-widget");
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(move |tray, event| {
            let app = tray.app_handle();
            match event {
                TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                } => {
                    // Windows native double click or direct event
                    if let Ok(mut state) = click_state.lock() {
                        state.timer_token = state.timer_token.wrapping_add(1);
                        state.last_click = Instant::now() - Duration::from_secs(10);
                    }
                    if let Some(win) = app.get_webview_window("tray-popover") {
                        let _ = win.hide();
                    }
                    show_main_window(app);
                }
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    rect,
                    ..
                } => {
                    let now = Instant::now();
                    let (is_double_click, token) = {
                        let mut state = click_state.lock().unwrap_or_else(|e| e.into_inner());
                        let elapsed = now.duration_since(state.last_click);
                        if elapsed < Duration::from_millis(300) {
                            state.timer_token = state.timer_token.wrapping_add(1);
                            state.last_click = Instant::now() - Duration::from_secs(10);
                            (true, state.timer_token)
                        } else {
                            state.last_click = now;
                            state.timer_token = state.timer_token.wrapping_add(1);
                            (false, state.timer_token)
                        }
                    };

                    if is_double_click {
                        if let Some(win) = app.get_webview_window("tray-popover") {
                            let _ = win.hide();
                        }
                        show_main_window(app);
                    } else {
                        let app_handle = app.clone();
                        let state_clone = Arc::clone(&click_state);
                        std::thread::spawn(move || {
                            std::thread::sleep(Duration::from_millis(250));
                            let is_current = {
                                let state = state_clone.lock().unwrap_or_else(|e| e.into_inner());
                                state.timer_token == token
                            };
                            if is_current {
                                let app_target = app_handle.clone();
                                let _ = app_handle.run_on_main_thread(move || {
                                    toggle_tray_popover(&app_target, Some(rect));
                                });
                            }
                        });
                    }
                }
                _ => {}
            }
        })
        .build(app)?;
    Ok(())
}
