use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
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

#[cfg(target_os = "windows")]
#[repr(C)]
struct Point {
    x: i32,
    y: i32,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[cfg(target_os = "windows")]
#[link(name = "user32")]
unsafe extern "system" {
    #[link_name = "GetCursorPos"]
    fn get_cursor_pos(point: *mut Point) -> i32;
    #[link_name = "GetWindowRect"]
    fn get_window_rect(hwnd: isize, rect: *mut Rect) -> i32;
    #[link_name = "IsWindowVisible"]
    fn is_window_visible(hwnd: isize) -> i32;
}

/// Whether the desktop window lets clicks through. While it does, the page gets
/// no mouse events, so a background thread reports the cursor instead.
struct ClickThrough(Arc<AtomicBool>);

const CURSOR_EVENT: &str = "cursor-over-window";

#[tauri::command]
fn set_click_through(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, ClickThrough>,
    enabled: bool,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        window
            .set_ignore_cursor_events(enabled)
            .map_err(|error| error.to_string())?;
        state.0.store(enabled, Ordering::Relaxed);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, state, enabled);
        Err("滑鼠穿透目前只支援 Windows。".into())
    }
}

/// While click-through is on, reports the cursor (in physical pixels from the
/// window's top left) whenever it is over the window: at once when it moves,
/// and every 200 ms while it rests, since the pet may move under it. Outside
/// the window nothing is sent, so the page does no work.
#[cfg(target_os = "windows")]
fn watch_cursor(app: &tauri::AppHandle, enabled: Arc<AtomicBool>) {
    use std::time::Duration;
    use tauri::Emitter;

    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as isize;
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last: Option<(i32, i32)> = None;
        let mut still = 0;
        loop {
            if !enabled.load(Ordering::Relaxed) {
                last = None;
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            std::thread::sleep(Duration::from_millis(40));
            let mut cursor = Point { x: 0, y: 0 };
            let mut rect = Rect {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            let found = unsafe {
                is_window_visible(hwnd) != 0
                    && get_cursor_pos(&mut cursor) != 0
                    && get_window_rect(hwnd, &mut rect) != 0
            };
            if !found
                || cursor.x < rect.left
                || cursor.x >= rect.right
                || cursor.y < rect.top
                || cursor.y >= rect.bottom
            {
                last = None;
                continue;
            }
            let position = (cursor.x - rect.left, cursor.y - rect.top);
            still += 1;
            if last != Some(position) || still >= 5 {
                still = 0;
                last = Some(position);
                let _ = app.emit(CURSOR_EVENT, position);
            }
        }
    });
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

/// The tray's 顯示小精靈. The page resumes the pet's animation, and if the
/// away screen is up it ends away (another way out besides right-click).
fn show_companion(app: &tauri::AppHandle) {
    use tauri::Emitter;

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_focusable(true);
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit("companion-shown", ());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let click_through = Arc::new(AtomicBool::new(false));
    tauri::Builder::default()
        .manage(ClickThrough(click_through.clone()))
        .invoke_handler(tauri::generate_handler![
            get_idle_duration_ms,
            set_click_through
        ])
        .setup(move |app| {
            #[cfg(target_os = "windows")]
            watch_cursor(app.handle(), click_through.clone());
            #[cfg(not(target_os = "windows"))]
            let _ = &click_through;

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
