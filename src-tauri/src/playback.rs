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

// Separate from song_details: the artwork grant does not permit reading titles.
// A manual request needs only the current player, not playback status.
#[cfg(windows)]
async fn read_art(automatic: bool, browsers: bool, known: Option<String>) -> Option<Vec<u8>> {
    use windows::core::Interface;

    let manager = Manager::RequestAsync().ok()?.await.ok()?;
    let session = if automatic {
        select_music(&manager, browsers, false).ok()??.1
    } else {
        let current = manager.GetCurrentSession().ok()?;
        source(
            &current.SourceAppUserModelId().ok()?.to_string_lossy(),
            true,
        )?;
        current
    };
    let props = session.TryGetMediaPropertiesAsync().ok()?.await.ok()?;
    let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.await.ok()?;
    read_thumbnail(&stream.cast().ok()?, known.as_deref()).await
}

#[cfg(windows)]
async fn read_thumbnail(
    stream: &windows::Storage::Streams::IRandomAccessStream,
    known: Option<&str>,
) -> Option<Vec<u8>> {
    use windows::Graphics::Imaging::BitmapDecoder;
    use windows::Storage::Streams::DataReader;

    let size = stream.Size().ok()?;
    if !(1..=4 * 1024 * 1024).contains(&size) {
        return None;
    }
    let input = stream.GetInputStreamAt(0).ok()?;
    let reader = DataReader::CreateDataReader(&input).ok()?;
    if reader.LoadAsync(size as u32).ok()?.await.ok()? != size as u32 {
        return None;
    }
    let mut bytes = vec![0; size as usize];
    reader.ReadBytes(&mut bytes).ok()?;
    let packet = artwork_packet(bytes, known)?;
    if packet.is_empty() {
        return Some(packet);
    }
    stream.Seek(0).ok()?;
    let decoder = BitmapDecoder::CreateAsync(stream).ok()?.await.ok()?;
    let (w, h) = (decoder.PixelWidth().ok()?, decoder.PixelHeight().ok()?);
    (w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 8_388_608).then_some(packet)
}

// Empty = unchanged. Otherwise an 8-byte in-memory comparison tag precedes the
// encoded image. Never persist cover bytes, identifiers, or a listening history.
#[cfg(any(windows, test))]
fn artwork_packet(mut bytes: Vec<u8>, known: Option<&str>) -> Option<Vec<u8>> {
    use std::hash::{DefaultHasher, Hasher};
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") && !bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return None;
    }
    let mut tag = DefaultHasher::new();
    tag.write(&bytes);
    let id = tag.finish();
    if known == Some(&format!("{id:016x}")) {
        return Some(Vec::new());
    }
    bytes.splice(..0, id.to_be_bytes());
    Some(bytes)
}

#[tauri::command]
pub async fn album_art(
    automatic: bool,
    browsers: bool,
    known: Option<String>,
) -> tauri::ipc::Response {
    #[cfg(windows)]
    // WinRT streams are thread-affine. Keep creation, reads and release
    // on one worker, without blocking the UI or the async executor.
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        tauri::async_runtime::block_on(read_art(automatic, browsers, known))
    })
    .await
    .ok()
    .flatten();
    #[cfg(not(windows))]
    let bytes = {
        let _ = (automatic, browsers, known);
        None::<Vec<u8>>
    };
    // Single-byte sentinel distinguishes unavailable artwork from unchanged.
    tauri::ipc::Response::new(bytes.unwrap_or_else(|| vec![0]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn winrt_reads_an_in_memory_cover_and_skips_a_repeat() {
        use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};
        use windows::core::Interface;

        tauri::async_runtime::block_on(async {
            let png = include_bytes!("../icons/32x32.png");
            let stream = InMemoryRandomAccessStream::new().unwrap();
            let writer = DataWriter::CreateDataWriter(&stream).unwrap();
            writer.WriteBytes(png).unwrap();
            writer.StoreAsync().unwrap().await.unwrap();
            writer.DetachStream().unwrap();
            let stream = stream.cast().unwrap();
            let first = read_thumbnail(&stream, None).await.unwrap();
            assert_eq!(&first[8..], png);
            let tag = u64::from_be_bytes(first[..8].try_into().unwrap());
            assert_eq!(
                read_thumbnail(&stream, Some(&format!("{tag:016x}"))).await,
                Some(vec![])
            );
        });
    }

    #[test]
    fn artwork_does_not_send_duplicate_images_or_arbitrary_files() {
        let png = b"\x89PNG\r\n\x1a\nexample";
        let packet = artwork_packet(png.to_vec(), None).unwrap();
        assert_eq!(&packet[8..], png);
        let id = u64::from_be_bytes(packet[..8].try_into().unwrap());
        let known = format!("{id:016x}");
        assert_eq!(artwork_packet(png.to_vec(), Some(&known)), Some(vec![]));
        assert!(
            artwork_packet(vec![255, 216, 255, 1], Some(&known))
                .unwrap()
                .len()
                > 8
        );
        assert!(artwork_packet(b"<svg/>".to_vec(), None).is_none());
    }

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
