// Both grants share one atomic write. The master checkbox is derived, never stored.
// Bump the key if the data or purposes described to the user change.
const KEY = "pomo-chibi.playback-consent.v1";
export type PlaybackConsent = { status: boolean; details: boolean };

export function createPlaybackConsent(storage: Storage, generation: number | null) {
  const persistent = generation !== null && Number.isSafeInteger(generation) && generation >= 0;
  let session: PlaybackConsent = { status: false, details: false };

  function read(): PlaybackConsent {
    if (!persistent) return { ...session };
    const value = storage.getItem(KEY);
    return {
      status: value === generation + ":status" || value === generation + ":both",
      details: value === generation + ":details" || value === generation + ":both",
    };
  }

  // Never revive an old grant after reinstall, even if ordinary settings survived.
  const current = read();
  if (!current.status && !current.details) storage.removeItem(KEY);

  function save({ status, details }: PlaybackConsent): void {
    if (!persistent || (!status && !details)) storage.removeItem(KEY);
    else storage.setItem(KEY, generation + ":" + (status && details ? "both" : status ? "status" : "details"));
    if (!persistent) session = { status, details };
  }

  return { read, save, persistent };
}
