use tauri::{
    Manager,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

#[cfg(target_os = "windows")]
#[repr(C)]
struct LastInputInfo {
    cb_size: u32,
    dw_time: u32,
}

#[cfg(target_os = "windows")]
#[link(name = "user32")]
unsafe extern "system" {
    #[link_name = "GetLastInputInfo"]
    fn get_last_input_info(info: *mut LastInputInfo) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "kernel32")]
unsafe extern "system" {
    #[link_name = "GetTickCount"]
    fn get_tick_count() -> u32;
}

#[tauri::command]
fn get_idle_duration_ms() -> Result<u64, String> {
    #[cfg(target_os = "windows")]
    {
        let mut info = LastInputInfo {
            cb_size: std::mem::size_of::<LastInputInfo>() as u32,
            dw_time: 0,
        };
        let succeeded = unsafe { get_last_input_info(&mut info) };
        if succeeded == 0 {
            return Err("Windows 無法取得最近輸入時間。".into());
        }
        let now = unsafe { get_tick_count() };
        Ok(now.wrapping_sub(info.dw_time) as u64)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("閒置偵測目前只支援 Windows。".into())
    }
}

fn show_companion(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_focusable(true);
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_idle_duration_ms])
        .setup(|app| {
            let show_item = MenuItem::with_id(app, "show", "顯示小精靈", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "結束程式", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;
            let icon = app
                .default_window_icon()
                .cloned()
                .expect("the application icon is configured");

            TrayIconBuilder::new()
                .icon(icon)
                .tooltip("PomoChibi 小精靈")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_companion(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_companion(tray.app_handle());
                    }
                })
                .build(app)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running PomoChibi");
}
