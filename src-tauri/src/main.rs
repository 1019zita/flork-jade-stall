// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// 免安装版没有 NSIS 的预检。缺少 WebView2 时用原生对话框，避免在 WebView 创建前崩溃。
#[cfg(windows)]
fn webview_ready() -> bool {
    use windows::core::{w, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, IDYES, MB_ICONINFORMATION, MB_OK, MB_YESNO, SW_SHOWNORMAL,
    };

    if tauri::webview_version().is_ok_and(|v| !v.trim().is_empty()) {
        return true;
    }
    let title = w!("FlorkPet · Microsoft Edge WebView2");
    // SAFETY: 所有参数都是静态 UTF-16 字符串或空指针。只在用户确认后打开微软的固定网址。
    unsafe {
        let answer = MessageBoxW(
            None,
            w!("当前账户缺少可用的 WebView2 运行时。\n\n要在默认浏览器中下载微软的自动适配安装程序吗？装好后请重新打开 FlorkPet。\n\n无法联网时，请使用内含 WebView2 的 FlorkPet 离线安装包。"),
            title,
            MB_YESNO | MB_ICONINFORMATION,
        );
        if answer == IDYES {
            let result = ShellExecuteW(
                None,
                w!("open"),
                w!("https://go.microsoft.com/fwlink/p/?LinkId=2124703"),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            );
            if result.0 as isize <= 32 {
                MessageBoxW(
                    None,
                    w!("无法打开浏览器。请访问 https://developer.microsoft.com/microsoft-edge/webview2/ 下载 WebView2。"),
                    title,
                    MB_OK | MB_ICONINFORMATION,
                );
            }
        }
    }
    false
}

fn main() {
    #[cfg(windows)]
    if !webview_ready() {
        return;
    }
    florkpet_lib::run()
}
