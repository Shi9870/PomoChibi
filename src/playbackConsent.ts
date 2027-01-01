import type { MusicOptions } from "./musicMonitor";

const defaults: MusicOptions = { browsers: false, pauseSeconds: 30 };

// All grants share one atomic write. The master checkbox is derived, never stored.
// Bump the key if the data or purposes described to the user change.
const KEY = "pomo-chibi.playback-consent.v1";
export type PlaybackConsent = { status: boolean; details: boolean; artwork: boolean };

export function createPlaybackConsent(storage: Storage, generation: number | null) {
  const persistent = generation !== null && Number.isSafeInteger(generation) && generation >= 0;
  let session: PlaybackConsent = { status: false, details: false, artwork: false };

  let sessionOptions = defaults;

  function stored() {
    const [grant, source, delay, ...extra] = (storage.getItem(KEY) ?? "").split("|");
    if (source === undefined) return { grant, options: defaults };
    if (extra.length || !["browser", "spotify"].includes(source) || !/^[1-9]\d{0,2}$/.test(delay ?? "") || Number(delay) > 300)
      return { grant: "", options: defaults };
    return { grant, options: { browsers: source === "browser", pauseSeconds: Number(delay) } };
  }

  function options(): MusicOptions | null {
    if (!read().status) return null;
    return persistent ? stored().options : sessionOptions;
  }

  function read(): PlaybackConsent {
    if (!persistent) return { ...session };
    // Older "both" grants cover only status and text. Artwork is a new opt-in.
    const match = /^(0|[1-9]\d*):(status|details|both|none)(\+art1)?$/.exec(stored().grant);
    const valid = match?.[1] === String(generation);
    const grant = valid ? match?.[2] : null;
    return {
      status: grant === "status" || grant === "both",
      details: grant === "details" || grant === "both",
      artwork: valid && !!match?.[3],
    };
  }

  // Never revive an old grant after reinstall, even if ordinary settings survived.
  const current = read();
  if (!current.status && !current.details && !current.artwork) storage.removeItem(KEY);

  function save({ status, details, artwork }: PlaybackConsent, settings: MusicOptions = defaults): void {
    const { browsers, pauseSeconds } = settings;
    if (status && (!Number.isInteger(pauseSeconds) || pauseSeconds < 1 || pauseSeconds > 300)) throw new RangeError();
    const suffix = status && (browsers || pauseSeconds !== 30) ? "|" + (browsers ? "browser" : "spotify") + "|" + pauseSeconds : "";
    const base = status ? (details ? "both" : "status") : (details ? "details" : "none");
    if (!persistent || (!status && !details && !artwork)) storage.removeItem(KEY);
    else storage.setItem(KEY, generation + ":" + base + (artwork ? "+art1" : "") + suffix);
    if (!persistent) {
      session = { status, details, artwork };
      sessionOptions = status ? { browsers, pauseSeconds } : defaults;
    }
  }

  return { read, save, options, persistent };
}
