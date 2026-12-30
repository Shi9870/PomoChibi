// Status and title requests are separate. Never return raw application IDs.
#[cfg(windows)]
use windows::Media::{
    Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    },
    MediaPlaybackType,
};

#[cfg(any(windows, test))]
fn source(id: &str, browsers: bool) -> Option<&'static str> {
    match id.to_ascii_lowercase().as_str() {
        "spotifyab.spotifymusic_zpdnekdrzrea0!spotify" | "spotify.exe" | "spotify" => {
            Some("spotify")
        }
        // Firefox's default Windows install uses a path hash as its AUMID.
        "308046b0af4a39cb" | "firefox" | "firefox.exe" | "chrome" | "chrome.exe" | "msedge"
        | "msedge.exe"
            if browsers =>
        {
            Some("browser")
        }
        _ => None,
    }
}

#[cfg(windows)]
// A paused player is a fallback for the animation only. Never let a paused
// Spotify session hide an opted-in browser that is still playing.
fn select_music(
    manager: &Manager,
    browsers: bool,
    include_paused: bool,
) -> Result<Option<(&'static str, Session)>, ()> {
    let mut selected = None;
    for session in manager.GetSessions().map_err(|_| ())? {
        let Ok(id) = session.SourceAppUserModelId() else {
            continue;
        };
        let Some(kind) = source(&id.to_string_lossy(), browsers) else {
            continue;
        };
        let Ok(info) = session.GetPlaybackInfo() else {
            continue;
        };
        if info.PlaybackType().and_then(|kind| kind.Value()).ok() != Some(MediaPlaybackType::Music)
        {
            continue;
        }
        match info.PlaybackStatus().ok() {
            Some(Status::Playing) => {
                selected = Some((kind, session));
                if kind == "spotify" {
                    break;
                }
            }
            Some(Status::Paused) if include_paused && selected.is_none() => {
                selected = Some(("paused", session));
            }
            _ => {}
        }
    }
    Ok(selected)
}

#[tauri::command]
pub async fn song_details(automatic: bool, browsers: bool) -> Option<(String, String)> {
    #[cfg(not(windows))]
    {
        let _ = (automatic, browsers);
        None
    }
    #[cfg(windows)]
    {
        let manager = Manager::RequestAsync().ok()?.await.ok()?;
        let session = if automatic {
            select_music(&manager, browsers, false).ok()??.1
        } else {
            // Details-only consent: no enumeration or playback status lookup.
            let current = manager.GetCurrentSession().ok()?;
            source(
                &current.SourceAppUserModelId().ok()?.to_string_lossy(),
                true,
            )?;
            current
        };
        let props = session.TryGetMediaPropertiesAsync().ok()?.await.ok()?;
        let title = props.Title().ok()?.to_string_lossy();
        let artist = props.Artist().unwrap_or_default().to_string_lossy();
        if title.trim().is_empty() {
            return None;
        }
        Some((
            title.trim().chars().take(512).collect(),
            artist.trim().chars().take(256).collect(),
        ))
    }
}

#[tauri::command]
pub async fn playing_music(browsers: bool) -> Result<Option<&'static str>, ()> {
    #[cfg(not(windows))]
    {
        let _ = browsers;
        Ok(None)
    }
    #[cfg(windows)]
    {
        let manager = Manager::RequestAsync()
            .map_err(|_| ())?
            .await
            .map_err(|_| ())?;
        Ok(select_music(&manager, browsers, true)?.map(|(kind, _)| kind))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_known_apps_and_opted_in_browsers() {
        assert_eq!(
            source("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify", false),
            Some("spotify")
        );
        for id in ["308046B0AF4A39CB", "Chrome", "MSEdge", "firefox.exe"] {
            assert_eq!(source(id, false), None);
            assert_eq!(source(id, true), Some("browser"));
        }
        for id in [
            "SpotifyHelper.exe",
            "308046B0AF4A39CB;PrivateBrowsingAUMID",
            "",
            "Unknown",
        ] {
            assert_eq!(source(id, true), None);
        }
    }
}
