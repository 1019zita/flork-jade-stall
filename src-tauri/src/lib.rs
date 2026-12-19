use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager};

const MAIN_WINDOW: &str = "main";
const TRAY_EXIT_ID: &str = "florkpet-exit";

/// 穿透态下窗口收不到任何鼠标消息，光标位置只能由后端轮询提供（docs/HOW-IT-WORKS.md §3）。
const CURSOR_EVENT: &str = "cursor-moved";
const CURSOR_POLL_INTERVAL: Duration = Duration::from_millis(8);
/// 即使位置未变也按该间隔重发，避免前端晚于首次采样注册监听后一直拿不到位置。
const CURSOR_HEARTBEAT: Duration = Duration::from_millis(500);

/// 相对窗口客户区左上角的物理像素位置。
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
struct CursorPosition {
    x: i32,
    y: i32,
}

/// 全屏透明（docs/HOW-IT-WORKS.md §3）：让调用它的窗口铺满所在显示器的工作区（不含任务栏）。
///
/// 只铺工作区而不盖住任务栏：任务栏上沿就是桌宠的“地面”，也不会被系统当成全屏应用。
/// 已经铺好时什么都不做，前端可以定期调用它来跟上分辨率、缩放和任务栏的变化。
/// 返回是否改动了窗口。
#[tauri::command]
fn fit_to_work_area(window: tauri::WebviewWindow) -> Result<bool, String> {
    let monitor = match window
        .current_monitor()
        .map_err(|error| error.to_string())?
    {
        Some(monitor) => monitor,
        None => window
            .primary_monitor()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "no monitor".to_string())?,
    };
    let area = monitor.work_area();
    let (x, y) = (area.position.x, area.position.y);
    let (width, height) = (area.size.width, area.size.height);

    let position = window.outer_position().map_err(|error| error.to_string())?;
    let size = window.inner_size().map_err(|error| error.to_string())?;
    if position.x == x && position.y == y && size.width == width && size.height == height {
        return Ok(false);
    }
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|error| error.to_string())?;
    window
        .set_size(tauri::PhysicalSize::new(width, height))
        .map_err(|error| error.to_string())?;
    Ok(true)
}

/// 窗口无边框且 `skipTaskbar`，托盘菜单是唯一可靠的退出入口（docs/HOW-IT-WORKS.md §3）。
fn install_tray(app: &AppHandle) -> tauri::Result<()> {
    let exit_item = MenuItem::with_id(app, TRAY_EXIT_ID, "退出 FlorkPet", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&exit_item])?;

    let mut builder = TrayIconBuilder::new()
        .tooltip("FlorkPet")
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, event| {
            if event.id() == TRAY_EXIT_ID {
                app.exit(0);
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

/// 轮询全局光标位置并在变化时推送给前端。前端用该数据做命中判定，
/// 因为窗口处于穿透态时 WebView 收不到 `pointermove`。
#[cfg(any(windows, target_os = "macos"))]
fn poll_cursor(app: &AppHandle, mut read: impl FnMut() -> Option<CursorPosition>) {
    let mut last = None;
    let mut last_emit = Instant::now();
    loop {
        if let Some(position) = read() {
            let now = Instant::now();
            if last != Some(position) || now.duration_since(last_emit) >= CURSOR_HEARTBEAT {
                last = Some(position);
                last_emit = now;
                let _ = app.emit_to(MAIN_WINDOW, CURSOR_EVENT, position);
            }
        }
        std::thread::sleep(CURSOR_POLL_INTERVAL);
    }
}

#[cfg(windows)]
fn start_cursor_feed(app: AppHandle) {
    std::thread::spawn(move || {
        if let Some(hwnd) = app
            .get_webview_window(MAIN_WINDOW)
            .and_then(|window| window.hwnd().ok())
        {
            poll_cursor(&app, || client_cursor_position(hwnd));
        }
    });
}

#[cfg(windows)]
fn client_cursor_position(hwnd: windows::Win32::Foundation::HWND) -> Option<CursorPosition> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::ScreenToClient;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut point = POINT::default();
    unsafe {
        GetCursorPos(&mut point).ok()?;
        if !ScreenToClient(hwnd, &mut point).as_bool() {
            return None;
        }
    }
    Some(CursorPosition {
        x: point.x,
        y: point.y,
    })
}

/// AppKit 使用左下角为原点的窗口坐标（点）。前端与 Windows 共用左上角物理像素协议。
#[cfg(any(target_os = "macos", test))]
fn appkit_cursor(x: f64, y: f64, height: f64, scale: f64) -> CursorPosition {
    CursorPosition {
        x: (x * scale).round() as i32,
        y: ((height - y) * scale).round() as i32,
    }
}

#[cfg(target_os = "macos")]
fn start_cursor_feed(app: AppHandle) {
    use objc2_app_kit::NSWindow;
    use std::sync::mpsc::sync_channel;

    std::thread::spawn(move || {
        // 等一帧采样返回再派下一帧，避免主线程忙时积压事件。
        let (tx, rx) = sync_channel(1);
        poll_cursor(&app, || {
            let window = app.get_webview_window(MAIN_WINDOW)?;
            let reply = tx.clone();
            app.run_on_main_thread(move || {
                let result = window.ns_window().ok().and_then(|ptr| {
                    // SAFETY: Tauri 持有此 NSWindow，只在本次主线程回调内借用。
                    let native = unsafe { ptr.cast::<NSWindow>().as_ref() }?;
                    // 直接读窗口内的相对坐标，不混用主显示器和当前显示器的缩放。
                    let point = native.mouseLocationOutsideOfEventStream();
                    Some(appkit_cursor(
                        point.x,
                        point.y,
                        native.frame().size.height,
                        native.backingScaleFactor(),
                    ))
                });
                let _ = reply.send(result);
            })
            .ok()?;
            rx.recv().ok().flatten()
        });
    });
}

#[cfg(not(any(windows, target_os = "macos")))]
fn start_cursor_feed(_app: AppHandle) {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .invoke_handler(tauri::generate_handler![fit_to_work_area])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                window.set_ignore_cursor_events(true)?;
            }
            install_tray(app.handle())?;
            start_cursor_feed(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running FlorkPet");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appkit_coordinates_keep_the_same_css_hit_point_at_both_scales() {
        for factor in [1, 2] {
            let pos = appkit_cursor(135.0, 31.0, 900.0, factor as f64);
            assert_eq!((pos.x, pos.y), (135 * factor, 869 * factor));
        }
    }

    #[test]
    fn outside_cursor_is_not_clamped_into_a_hit_area() {
        let pos = appkit_cursor(-2.5, 810.5, 800.0, 2.0);
        assert_eq!((pos.x, pos.y), (-5, -21));
    }
}
