// Only return the matching source, never a title, URL, or raw application ID.
#[cfg(windows)]
use windows::Media::{
    Control::{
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
        let sessions = manager.GetSessions().map_err(|_| ())?;
        let mut playing = None;
        for session in sessions {
            let Ok(id) = session.SourceAppUserModelId() else {
                continue;
            };
            let Some(kind) = source(&id.to_string_lossy(), browsers) else {
                continue;
            };
            let Ok(info) = session.GetPlaybackInfo() else {
                continue;
            };
            if info.PlaybackStatus().ok() == Some(Status::Playing)
                && info.PlaybackType().and_then(|kind| kind.Value()).ok()
                    == Some(MediaPlaybackType::Music)
            {
                playing = Some(kind);
                if kind == "spotify" {
                    break;
                }
            }
        }
        Ok(playing)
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
