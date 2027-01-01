#[cfg(windows)]
mod login;

use std::{
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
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
#[link(name = "powrprof")]
unsafe extern "system" {
    #[link_name = "CallNtPowerInformation"]
    fn call_nt_power_information(
        level: i32,
        input: *const core::ffi::c_void,
        input_length: u32,
        output: *mut u32,
        output_length: u32,
    ) -> i32;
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
    #[link_name = "GetForegroundWindow"]
    fn get_foreground_window() -> isize;
}

/// The window that has the keyboard focus now, as `(id, ours)`: an opaque id,
/// only compared with earlier answers, and whether it is this app's window.
/// While the settings are open the page asks often and closes them when
/// another window takes over, since WebView2 does not reliably tell the page
/// that the window lost the focus. No title or other detail is read.
#[tauri::command]
fn foreground_window(window: tauri::WebviewWindow) -> Result<(i64, bool), String> {
    #[cfg(target_os = "windows")]
    {
        let ours = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
        let id = unsafe { get_foreground_window() };
        Ok((id as i64, id == ours))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
        Ok((0, true))
    }
}

/// Whether the desktop window lets clicks through. While it does, the page gets
/// no mouse events, so a background thread reports the cursor instead.
struct ClickThrough(Arc<AtomicBool>);

mod playback;
mod pomodoro;

/// Following the pomodoro app: the switch, and the link's latest status for a
/// page that has just loaded (later changes come as `pomodoro-link` events).
#[derive(Default)]
struct Following {
    follow: Arc<pomodoro::Follow>,
    status: Arc<Mutex<pomodoro::Status>>,
}

/// Passes the link's news to the page.
struct PageSink {
    app: tauri::AppHandle,
    status: Arc<Mutex<pomodoro::Status>>,
}

impl pomodoro::Sink for PageSink {
    fn status(&self, status: pomodoro::Status) {
        use tauri::Emitter;
        *self.status.lock().unwrap_or_else(|e| e.into_inner()) = status;
        let _ = self.app.emit("pomodoro-link", status.as_str());
    }

    fn state(&self, state: serde_json::Value) {
        use tauri::Emitter;
        let _ = self.app.emit("pomodoro-state", state);
    }

    fn quit(&self) {
        use tauri::Emitter;
        let _ = self.app.emit("pomodoro-quit", ());
    }
}

/// Passed by the pomodoro app when it starts the pet (its 桌面小精靈 switch):
/// follow it for this run, and quit with it.
const WITH_POMODORO_ARG: &str = "--with-pomodoro";

fn with_pomodoro<T: AsRef<std::ffi::OsStr>>(args: impl IntoIterator<Item = T>) -> bool {
    args.into_iter()
        .any(|arg| arg.as_ref() == WITH_POMODORO_ARG)
}

/// The pet was started again while it runs (it never runs twice). From the
/// pomodoro app: follow it from now on, as asked; the page keeps that this
/// pet was started by the user, so it does not quit with the pomodoro app,
/// and a hidden pet stays hidden. By the user: show the pet.
fn started_again(app: &tauri::AppHandle, args: Vec<String>) {
    use tauri::Emitter;
    if with_pomodoro(&args) {
        app.state::<Following>().follow.set(true);
        let _ = app.emit("pomodoro-asked", ());
    } else {
        show_companion(app);
    }
}

const POLICY_WINDOW: &str = "privacy-policy";

// Create WebView2 off the synchronous command path on Windows. The document
// has no script, settings bridge, external resources or main-window permissions.
#[tauri::command]
async fn open_privacy_policy(app: tauri::AppHandle) -> tauri::Result<()> {
    if let Some(policy) = app.get_webview_window(POLICY_WINDOW) {
        policy.unminimize()?;
        policy.show()?;
        return policy.set_focus();
    }

    tauri::WebviewWindowBuilder::new(
        &app,
        POLICY_WINDOW,
        tauri::WebviewUrl::App("privacy.html".into()),
    )
    .title("隱私權 · PomoChibi")
    .inner_size(480.0, 536.0)
    .min_inner_size(300.0, 240.0)
    .center()
    .disable_javascript()
    .build()?;
    Ok(())
}

/// Quits the app (a pet started by the pomodoro app, once its exit has played).
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// A development build has its own identifier, so it runs next to an
/// installed PomoChibi (one instance each) and keeps its own data.
const DEV_IDENTIFIER: &str = "com.pomochibi.desktop.dev";

/// Turns following the pomodoro app on or off. Off closes the link at once
/// and stops looking for the app.
#[tauri::command]
fn set_pomodoro_follow(following: tauri::State<'_, Following>, enabled: bool) {
    following.follow.set(enabled);
}

#[tauri::command]
fn pomodoro_link_status(following: tauri::State<'_, Following>) -> &'static str {
    following
        .status
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_str()
}

/// The thread that follows the pomodoro app; it does nothing until following
/// is turned on.
#[cfg(target_os = "windows")]
fn spawn_following(app: &tauri::AppHandle, following: &Following) {
    let follow = following.follow.clone();
    let sink = PageSink {
        app: app.clone(),
        status: following.status.clone(),
    };
    std::thread::spawn(move || {
        let name = pomodoro::pipe_name(&std::env::var("USERNAME").unwrap_or_default());
        pomodoro::run(&follow, || pomodoro::connect(&name), &sink);
    });
}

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

/// How often the cursor is checked: often near the window, so the window
/// takes input soon after the cursor reaches the pet (a click right after
/// would otherwise go through to the program below), and rarely elsewhere.
const CURSOR_POLL_NEAR: Duration = Duration::from_millis(8);
const CURSOR_POLL_FAR: Duration = Duration::from_millis(40);
/// Physical pixels around the window that count as near. Wide enough that a
/// fast cursor (5000 px/s) is seen there before it reaches the window.
const CURSOR_NEAR_MARGIN: i32 = 200;
/// While the cursor rests over the window it is sent again this often, since
/// the pet may move under it.
const CURSOR_RESEND: Duration = Duration::from_millis(200);

fn cursor_poll_interval(cursor: (i32, i32), window: (i32, i32, i32, i32)) -> Duration {
    let (left, top, right, bottom) = window;
    let near = cursor.0 >= left - CURSOR_NEAR_MARGIN
        && cursor.0 < right + CURSOR_NEAR_MARGIN
        && cursor.1 >= top - CURSOR_NEAR_MARGIN
        && cursor.1 < bottom + CURSOR_NEAR_MARGIN;
    if near {
        CURSOR_POLL_NEAR
    } else {
        CURSOR_POLL_FAR
    }
}

/// While click-through is on, reports the cursor (in physical pixels from the
/// window's top left) whenever it is over the window: at once when it moves,
/// and every 200 ms while it rests. Outside the window nothing is sent, so the
/// page does no work.
#[cfg(target_os = "windows")]
fn watch_cursor(app: &tauri::AppHandle, enabled: Arc<AtomicBool>) {
    use tauri::Emitter;

    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as isize;
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last: Option<(i32, i32)> = None;
        let mut sent_at = std::time::Instant::now();
        let mut interval = CURSOR_POLL_FAR;
        loop {
            if !enabled.load(Ordering::Relaxed) {
                last = None;
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            std::thread::sleep(interval);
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
            interval = if found {
                cursor_poll_interval(
                    (cursor.x, cursor.y),
                    (rect.left, rect.top, rect.right, rect.bottom),
                )
            } else {
                CURSOR_POLL_FAR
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
            if last != Some(position) || sent_at.elapsed() >= CURSOR_RESEND {
                sent_at = std::time::Instant::now();
                last = Some(position);
                let _ = app.emit(CURSOR_EVENT, position);
            }
        }
    });
}

/// Left beside the webview's profile by clear_all_data, until the next start
/// has deleted the profile.
const CLEAR_MARKER: &str = "clear-data.pending";

// A retained profile can contain consent from a previous installation.
// The uninstaller advances this local counter without editing WebView2 databases.
const CONSENT_GENERATION: &str = "consent-generation";

fn consent_generation(data: &Path) -> Option<u32> {
    match std::fs::read_to_string(data.join(CONSENT_GENERATION)) {
        Ok(value) => value.trim().parse::<u32>().ok().filter(|n| *n > 0),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(0),
        Err(_) => None,
    }
}

/// The folder WebView2 keeps its data in: Tauri passes the app's local data
/// folder, but WebView2 prefers this variable. The profile itself (settings in
/// localStorage, caches) is its EBWebView subfolder.
fn webview_data_dir(app_data: &Path) -> PathBuf {
    std::env::var_os("WEBVIEW2_USER_DATA_FOLDER")
        .map(PathBuf::from)
        .unwrap_or_else(|| app_data.to_path_buf())
}

/// 設定 › 清除所有資料. The page has already emptied its storage, but WebView2's
/// files can keep earlier values (an old away sign text, say) on disk. They
/// are in use while the app runs, so mark the request and restart; the next
/// start deletes them before the webview opens them again.
#[tauri::command]
fn clear_all_data(app: tauri::AppHandle) -> Result<(), String> {
    let app_data = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?;
    let data = webview_data_dir(&app_data);
    std::fs::create_dir_all(&data).map_err(|error| error.to_string())?;
    #[cfg(windows)]
    login::clear(&app)?;
    std::fs::write(data.join(CLEAR_MARKER), b"").map_err(|error| error.to_string())?;
    // Under `tauri dev` the CLI stops the Vite server when this process exits,
    // so a restarted dev app cannot load anything it has not loaded yet. The
    // page reloads instead, and the next dev start deletes the files.
    if cfg!(debug_assertions) {
        return Ok(());
    }
    app.restart();
}

/// The uninstaller the installer put next to the app (installer.nsi), if
/// there is one: not for a development build.
fn uninstaller_path(exe: &Path) -> Option<PathBuf> {
    let path = exe.parent()?.join("uninstall.exe");
    path.is_file().then_some(path)
}

/// 設定 › 解除安裝. Opens the uninstaller and quits, so the uninstaller finds
/// the app closed. The user still chooses there whether to keep the settings,
/// or cancels and opens the app again from the Start menu.
#[tauri::command]
fn uninstall(app: tauri::AppHandle) -> Result<(), String> {
    const MISSING: &str = "找不到解除安裝程式，請從 Windows 設定的「已安裝的應用程式」移除小精靈。";
    let exe = std::env::current_exe().map_err(|_| MISSING.to_owned())?;
    let uninstaller = uninstaller_path(&exe).ok_or_else(|| MISSING.to_owned())?;
    std::process::Command::new(uninstaller)
        .spawn()
        .map_err(|error| format!("無法開啟解除安裝程式：{error}"))?;
    app.exit(0);
    Ok(())
}

/// Finishes a clear_all_data request, if there is one. Returns false if the
/// files could not be deleted yet; the marker then stays for the next start.
fn finish_clearing_data(marker: &Path, profile: &Path) -> bool {
    if !marker.exists() {
        return true;
    }
    // The previous run's WebView2 processes may hold the files for a moment.
    for _ in 0..50 {
        match std::fs::remove_dir_all(profile) {
            Ok(()) => break,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
    if profile.exists() {
        return false;
    }
    let _ = std::fs::remove_file(profile.with_file_name(CONSENT_GENERATION));
    std::fs::remove_file(marker).is_ok() || !marker.exists()
}

/// Passed by the installer's 執行 after it updated or repaired the app (installer.nsi).
const AFTER_UPDATE_ARG: &str = "--after-update";

/// How this run began, for the page's opening animation (startupIntro.ts):
/// "launch" (by the user or at sign-in) and "cleared" (restarted by 清除所有資料,
/// as from factory settings) play it; "update" (reopened by the installer) does not.
fn launch_kind(args: impl IntoIterator<Item = std::ffi::OsString>, clearing: bool) -> &'static str {
    if clearing {
        "cleared"
    } else if args.into_iter().any(|arg| arg == AFTER_UPDATE_ARG) {
        "update"
    } else {
        "launch"
    }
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

/// Whether any program asks Windows to keep the display on right now
/// (ES_DISPLAY_REQUIRED in the system execution state). Browsers do this while
/// a video plays where it can be seen, not for music or a minimized video, so
/// automatic away treats it as the user still being there. Only this one flag
/// is read: not which program asked, nor what it is playing.
#[tauri::command]
fn display_required() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        const SYSTEM_EXECUTION_STATE: i32 = 16;
        const ES_DISPLAY_REQUIRED: u32 = 0x2;
        let mut state = 0u32;
        let status = unsafe {
            call_nt_power_information(
                SYSTEM_EXECUTION_STATE,
                core::ptr::null(),
                0,
                &mut state,
                std::mem::size_of::<u32>() as u32,
            )
        };
        if status != 0 {
            return Err("Windows 無法取得螢幕保持開啟的狀態。".into());
        }
        Ok(state & ES_DISPLAY_REQUIRED != 0)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("只支援 Windows。".into())
    }
}

/// The tray icon's size in px: Windows shows it at 16 px times the display's
/// scale, so take the drawn size nearest to that (the larger on a tie).
fn tray_icon_size(scale: f64) -> u32 {
    let wanted = 16.0 * scale;
    let mut best = 16;
    for size in [24, 32] {
        if (f64::from(size) - wanted).abs() <= (f64::from(best) - wanted).abs() {
            best = size;
        }
    }
    best
}

/// The tray's icon, drawn at that size (icons/tray-*.png) rather than the
/// application icon scaled down.
fn tray_icon(scale: f64) -> tauri::Result<tauri::image::Image<'static>> {
    let bytes: &[u8] = match tray_icon_size(scale) {
        16 => include_bytes!("../icons/tray-16.png"),
        24 => include_bytes!("../icons/tray-24.png"),
        _ => include_bytes!("../icons/tray-32.png"),
    };
    tauri::image::Image::from_bytes(bytes)
}

/// The tray's 顯示小精靈. The page resumes the pet's animation, and if the
/// away screen is up it ends away (another way out besides right-click).
fn show_companion(app: &tauri::AppHandle) {
    use tauri::Emitter;

    // Only show it: the window is always on top, and the desktop pet must not
    // take keyboard focus (it would stay focusable, so later clicks on the pet
    // would pull focus away from whatever the user is typing in).
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
    }
    let _ = app.emit("companion-shown", ());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let click_through = Arc::new(AtomicBool::new(false));
    let mut context = tauri::generate_context!();
    if cfg!(debug_assertions) {
        context.config_mut().identifier = DEV_IDENTIFIER.to_owned();
    }
    tauri::Builder::default()
        // First, so a second start hands its arguments over before anything else runs.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            started_again(app, args)
        }))
        // 設定 › 更新: checks the signed latest.json (see tauri.conf.json) and
        // runs the new installer with its usual pages.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ClickThrough(click_through.clone()))
        .manage(Following::default())
        // The pet's menu closes the main window. An open policy must not
        // keep the tray or background tasks alive after that.
        .on_window_event(|window, event| {
            if window.label() == "main"
                && matches!(event, tauri::WindowEvent::Destroyed)
                && let Some(policy) = window.get_webview_window(POLICY_WINDOW)
            {
                let _ = policy.destroy();
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_privacy_policy,
            playback::playing_music,
            playback::song_details,
            playback::album_art,
            get_idle_duration_ms,
            display_required,
            set_click_through,
            #[cfg(windows)]
            login::login_enabled,
            #[cfg(windows)]
            login::set_login_enabled,
            clear_all_data,
            uninstall,
            foreground_window,
            set_pomodoro_follow,
            pomodoro_link_status,
            quit_app
        ])
        .setup(move |app| {
            #[cfg(target_os = "windows")]
            spawn_following(app.handle(), &app.state::<Following>());

            // The window is created here rather than from tauri.conf.json, so
            // that a pending clear can delete the webview's files first.
            let data = webview_data_dir(&app.path().app_local_data_dir()?);
            let launch = launch_kind(std::env::args_os(), data.join(CLEAR_MARKER).exists());
            let started_by_pomodoro = with_pomodoro(std::env::args_os());
            if started_by_pomodoro {
                app.state::<Following>().follow.set(true);
            }
            let cleared = finish_clearing_data(&data.join(CLEAR_MARKER), &data.join("EBWebView"));
            let generation = consent_generation(&data)
                .filter(|_| cleared)
                .map_or_else(|| "null".to_owned(), |n| n.to_string());
            let window_config = app
                .config()
                .app
                .windows
                .iter()
                .find(|config| config.label == "main")
                .cloned()
                .expect("tauri.conf.json defines the main window");
            tauri::WebviewWindowBuilder::from_config(app.handle(), &window_config)?
                .initialization_script(format!(
                    "window.pomoConsentGeneration = {generation}; window.pomoLaunch = \"{launch}\"; window.pomoStartedByPomodoro = {started_by_pomodoro};"
                ))
                .build()?;

            #[cfg(target_os = "windows")]
            watch_cursor(app.handle(), click_through.clone());
            #[cfg(not(target_os = "windows"))]
            let _ = &click_through;

            let show_item = MenuItem::with_id(app, "show", "顯示小精靈", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "結束程式", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;
            let scale = app
                .primary_monitor()
                .ok()
                .flatten()
                .map_or(1.0, |monitor| monitor.scale_factor());
            let icon = tray_icon(scale)?;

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
        .run(context)
        .expect("error while running PomoChibi");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_uninstaller_is_the_one_next_to_the_app() {
        let dir = scratch("uninstaller");
        let exe = dir.join("pomo-chibi.exe");
        assert_eq!(uninstaller_path(&exe), None);
        std::fs::write(dir.join("uninstall.exe"), b"").unwrap();
        assert_eq!(uninstaller_path(&exe), Some(dir.join("uninstall.exe")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_tray_icon_is_the_drawn_size_nearest_the_display() {
        assert_eq!(tray_icon_size(1.0), 16);
        assert_eq!(tray_icon_size(1.25), 24);
        assert_eq!(tray_icon_size(1.5), 24);
        assert_eq!(tray_icon_size(1.75), 32);
        assert_eq!(tray_icon_size(2.0), 32);
        assert_eq!(tray_icon_size(3.0), 32);
        for scale in [1.0, 1.5, 2.0] {
            let icon = tray_icon(scale).expect("the tray icons decode");
            assert_eq!(icon.width(), tray_icon_size(scale));
        }
    }

    #[test]
    fn only_the_exact_argument_says_the_pomodoro_app_started_the_pet() {
        assert!(with_pomodoro(["pomo-chibi.exe", "--with-pomodoro"]));
        assert!(with_pomodoro(vec![
            "pomo-chibi.exe".to_owned(),
            "--with-pomodoro".to_owned()
        ]));
        assert!(!with_pomodoro(["pomo-chibi.exe"]));
        assert!(!with_pomodoro(["pomo-chibi.exe", "--with-pomodoro=1"]));
        assert!(!with_pomodoro(["pomo-chibi.exe", "--after-update"]));
    }

    #[test]
    fn a_development_build_is_told_apart_from_the_installed_app() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let installed = config["identifier"].as_str().unwrap();
        assert_eq!(installed, "com.pomochibi.desktop");
        assert_ne!(DEV_IDENTIFIER, installed);
    }

    #[test]
    fn the_opening_animation_is_for_starts_by_the_user() {
        let args = |list: &[&str]| {
            list.iter()
                .map(std::ffi::OsString::from)
                .collect::<Vec<_>>()
        };
        assert_eq!(launch_kind(args(&["pomo-chibi.exe"]), false), "launch");
        assert_eq!(
            launch_kind(args(&["pomo-chibi.exe", "--after-update"]), false),
            "update"
        );
        assert_eq!(launch_kind(args(&["pomo-chibi.exe"]), true), "cleared");
        assert_eq!(
            launch_kind(args(&["pomo-chibi.exe", "--after-updates"]), false),
            "launch"
        );
    }

    #[test]
    fn the_cursor_is_checked_often_only_near_the_window() {
        let window = (1000, 500, 1320, 780);
        assert_eq!(cursor_poll_interval((1100, 600), window), CURSOR_POLL_NEAR);
        assert_eq!(cursor_poll_interval((801, 600), window), CURSOR_POLL_NEAR);
        assert_eq!(cursor_poll_interval((1519, 979), window), CURSOR_POLL_NEAR);
        assert_eq!(cursor_poll_interval((799, 600), window), CURSOR_POLL_FAR);
        assert_eq!(cursor_poll_interval((1100, 980), window), CURSOR_POLL_FAR);
        assert_eq!(cursor_poll_interval((0, 0), window), CURSOR_POLL_FAR);
    }

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("pomo-chibi-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn retained_profile_requires_a_valid_positive_generation() {
        let dir = scratch("generation");
        let file = dir.join(CONSENT_GENERATION);
        assert_eq!(consent_generation(&dir), Some(0));
        for value in ["", "0", "abc", "-1"] {
            std::fs::write(&file, value).unwrap();
            assert_eq!(consent_generation(&dir), None);
        }
        std::fs::write(&file, "2").unwrap();
        assert_eq!(consent_generation(&dir), Some(2));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_pending_clear_deletes_the_webview_profile_and_the_marker() {
        let dir = scratch("clear");
        let profile = dir.join("EBWebView");
        std::fs::create_dir_all(profile.join("Default/Local Storage/leveldb")).unwrap();
        std::fs::write(
            profile.join("Default/Local Storage/leveldb/000003.log"),
            b"old sign text",
        )
        .unwrap();
        let marker = dir.join(CLEAR_MARKER);
        std::fs::write(&marker, b"").unwrap();

        std::fs::write(dir.join(CONSENT_GENERATION), "1").unwrap();
        assert!(finish_clearing_data(&marker, &profile));
        assert_eq!(consent_generation(&dir), Some(0));
        assert!(!profile.exists());
        assert!(!marker.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn without_a_marker_nothing_is_deleted() {
        let dir = scratch("keep");
        let profile = dir.join("EBWebView");
        std::fs::create_dir_all(&profile).unwrap();

        assert!(finish_clearing_data(&dir.join(CLEAR_MARKER), &profile));
        assert!(profile.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_clear_with_no_profile_yet_just_removes_the_marker() {
        let dir = scratch("empty");
        let marker = dir.join(CLEAR_MARKER);
        std::fs::write(&marker, b"").unwrap();

        assert!(finish_clearing_data(&marker, &dir.join("EBWebView")));
        assert!(!marker.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
