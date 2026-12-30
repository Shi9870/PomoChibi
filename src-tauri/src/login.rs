//! Per-user sign-in. Only an explicit save can add a launch entry.
use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use winreg::{RegKey, enums::*};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
static PREVIEW: AtomicBool = AtomicBool::new(false);

fn command(exe: &str) -> io::Result<String> {
    let line = format!("\"{exe}\"");
    if exe.contains('"') || line.encode_utf16().count() > 260 {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(line)
}

fn entry(key: &RegKey, name: &str, line: &str, change: Option<bool>) -> io::Result<bool> {
    let enabled = match key.get_value::<String, _>(name) {
        Ok(value) if value == line => true,
        Ok(_) => return Err(io::ErrorKind::AlreadyExists.into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => false,
        Err(e) => return Err(e),
    };
    match change {
        Some(true) if !enabled => key.set_value(name, &line)?,
        Some(false) if enabled => key.delete_value(name)?,
        _ => return Ok(enabled),
    }
    Ok(!enabled)
}

fn setting(app: &tauri::AppHandle, change: Option<bool>) -> io::Result<bool> {
    if cfg!(debug_assertions) {
        if let Some(value) = change {
            PREVIEW.store(value, Ordering::Relaxed);
        }
        return Ok(PREVIEW.load(Ordering::Relaxed));
    }
    let name = app
        .config()
        .product_name
        .as_deref()
        .ok_or(io::ErrorKind::InvalidInput)?;
    let exe = std::env::current_exe()?;
    let user = RegKey::predef(HKEY_CURRENT_USER);
    if change == Some(true) {
        // Never register a temporary build, or accept a path from the webview.
        let install = user.open_subkey_with_flags(
            format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{name}"),
            KEY_READ | KEY_WOW64_64KEY,
        )?;
        let icon: String = install.get_value("DisplayIcon")?;
        if std::path::Path::new(&icon) != exe {
            return Err(io::ErrorKind::InvalidInput.into());
        }
    }
    let flags =
        KEY_QUERY_VALUE | KEY_WOW64_64KEY | if change.is_some() { KEY_SET_VALUE } else { 0 };
    let key = match user.open_subkey_with_flags(RUN, flags) {
        Ok(key) => key,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if change != Some(true) {
                return Ok(false);
            }
            user.create_subkey_with_flags(RUN, flags)?.0
        }
        Err(e) => return Err(e),
    };
    let line = command(exe.to_str().ok_or(io::ErrorKind::InvalidInput)?)?;
    entry(&key, name, &line, change)
}

#[tauri::command]
pub fn login_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    setting(&app, None).map_err(|_| "無法讀取登入啟動設定。".into())
}

#[tauri::command]
pub fn set_login_enabled(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    setting(&app, Some(enabled))
        .map_err(|_| "無法變更登入啟動設定，請確認使用的是已安裝的版本。".into())
}

pub fn clear(app: &tauri::AppHandle) -> Result<(), String> {
    match setting(app, Some(false)) {
        Ok(_) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(_) => Err("無法清除登入啟動設定。".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn path_is_quoted_without_arguments() {
        assert_eq!(
            command(r"C:\測試 資料夾\pomo-chibi.exe").unwrap(),
            "\"C:\\測試 資料夾\\pomo-chibi.exe\""
        );
        assert!(command("bad\"path").is_err());
        assert!(command(&"x".repeat(259)).is_err());
    }
    #[test]
    fn isolated_entry_round_trip_and_foreign_value() -> io::Result<()> {
        // A private test key, never the Windows startup list.
        let parent = RegKey::predef(HKEY_CURRENT_USER);
        let path = format!(r"Software\PomoChibiLoginTest-{}", std::process::id());
        let (key, _) = parent.create_subkey(&path)?;
        let line = command(r"C:\Test Folder\pomo-chibi.exe")?;
        let check = |value| entry(&key, "Test", &line, value);
        assert!(!check(None)?);
        assert!(check(Some(true))?);
        assert!(check(None)?);
        assert!(check(Some(true))?);
        assert!(!check(Some(false))?);
        assert!(!check(None)?);
        key.set_value("Test", &"other")?;
        assert!(check(Some(false)).is_err());
        assert!(check(Some(true)).is_err());
        assert_eq!(key.get_value::<String, _>("Test")?, "other");
        drop(key);
        parent.delete_subkey(path)
    }
}
