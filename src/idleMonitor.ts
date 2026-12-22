import type { AwayFlow } from "./awayFlow";
import type { Mode } from "./types";

// Automatic away (privacy settings). Only with the user's consent, the app asks
// Windows once a second how long the system has had no input, and whether any
// program asks to keep the display on (a video playing where it can be seen;
// not music, nor a minimized video). Time with the display kept on counts as
// use, so the idle time runs from the later of the last input and the last time
// that was seen. After the chosen threshold it goes away, and new input during
// the transition cancels it.
const CONSENT_STORAGE_KEY = "pomo-chibi.activity-wake-consent.v2";
const LEGACY_CONSENT_STORAGE_KEY = "pomo-chibi.activity-wake-consent.v1";
const THRESHOLD_STORAGE_KEY = "pomo-chibi.idle-threshold-minutes.v1";
const CHECK_INTERVAL_MS = 1000;

let consentValue: string | null = null;
let sessionConsent = false;

export function hasActivityWakeConsent(): boolean {
  return consentValue === null ? sessionConsent : localStorage.getItem(CONSENT_STORAGE_KEY) === consentValue;
}

// Legacy installs used "true". After an uninstall only a new, explicit opt-in
// counts, even when the same profile is later opened under a different origin.
export function initializeWakeConsent(generation: number | null): void {
  sessionConsent = false;
  consentValue = generation === null ? null : generation === 0 ? "true" : "true:" + generation;
  localStorage.removeItem(LEGACY_CONSENT_STORAGE_KEY);
  if (!hasActivityWakeConsent()) localStorage.removeItem(CONSENT_STORAGE_KEY);
}

export type IdleMonitorDeps = {
  isWindowVisible(): Promise<boolean>;
  readIdleMs(): Promise<number>;
  /** Whether a program asks Windows to keep the display on now. */
  readDisplayRequired(): Promise<boolean>;
  getMode(): Mode;
  away: Pick<AwayFlow, "isPreparing" | "isTransitionActive" | "isTransitioning" | "begin" | "cancel" | "noteTransitionIdle" | "resetIdleBaseline">;
  /**
   * While following the pomodoro app it decides away: no checks at all (the
   * consent and threshold stay as saved). Watching starts over afterwards.
   */
  suspended?(): boolean;
};

export type IdleMonitor = ReturnType<typeof createIdleMonitor>;

export function createIdleMonitor(deps: IdleMonitorDeps) {
  const { away } = deps;
  let thresholdMinutes: number | null = null;
  let interval = 0;
  let startedAt = 0;
  let wasVisible = true;
  let checkInFlight = false;
  // When a program last asked to keep the display on (0: not since watching started).
  let displayKeptOnAt = 0;

  /** Input idle time, cut short by a display kept on since; an unreadable flag is ignored. */
  async function idleWithDisplay(idleMs: number): Promise<number> {
    try {
      if (await deps.readDisplayRequired()) displayKeptOnAt = Date.now();
    } catch {
      // Without the flag, input alone decides, as before.
    }
    return displayKeptOnAt === 0 ? idleMs : Math.min(idleMs, Date.now() - displayKeptOnAt);
  }

  async function poll(): Promise<void> {
    if (checkInFlight || !hasActivityWakeConsent() || thresholdMinutes === null) return;
    if (deps.suspended?.()) {
      // Count from when following ends, not from before it.
      startedAt = Date.now();
      return;
    }
    checkInFlight = true;
    try {
      const visible = await deps.isWindowVisible();
      if (!visible) {
        wasVisible = false;
        startedAt = Date.now();
        return;
      }
      if (!wasVisible) {
        // Shown again from the tray: start counting from now.
        wasVisible = true;
        startedAt = Date.now();
        away.resetIdleBaseline();
        return;
      }
      const mode = deps.getMode();
      if (mode === "away" && !away.isTransitionActive() && !away.isPreparing()) return;
      if (away.isPreparing()) return;

      const idleDurationMs = await deps.readIdleMs();
      if (!Number.isFinite(idleDurationMs) || idleDurationMs < 0) return;

      if (away.isTransitionActive()) {
        await away.noteTransitionIdle(idleDurationMs);
        return;
      }

      if (deps.getMode() === "away") return;
      const idleOrWatchingMs = await idleWithDisplay(idleDurationMs);
      if (Date.now() - startedAt < thresholdMinutes * 60_000) return;
      // The entrance is cancelled by new input, so it gets the input idle time.
      if (idleOrWatchingMs >= thresholdMinutes * 60_000) await away.begin({ idleMs: idleDurationMs, automatic: true });
    } catch {
      // Fail closed: API errors never trigger automatic away.
    } finally {
      checkInFlight = false;
    }
  }

  function start(): void {
    window.clearInterval(interval);
    interval = 0;
    if (!hasActivityWakeConsent() || thresholdMinutes === null) return;
    startedAt = Date.now();
    wasVisible = true;
    displayKeptOnAt = 0;
    interval = window.setInterval(() => void poll(), CHECK_INTERVAL_MS);
  }

  function stop(): void {
    window.clearInterval(interval);
    interval = 0;
    startedAt = 0;
    if (away.isTransitioning()) void away.cancel();
  }

  return {
    thresholdMinutes: (): number | null => thresholdMinutes,

    loadThreshold(): void {
      const saved = Number(localStorage.getItem(THRESHOLD_STORAGE_KEY));
      thresholdMinutes = Number.isInteger(saved) && saved >= 1 && saved <= 240 ? saved : null;
    },

    /** Saves the consent and threshold, then starts or stops watching. */
    saveSettings(enabled: boolean, minutes: number): void {
      // If the generation could not be read, never persist a grant.
      sessionConsent = enabled;
      if (enabled && consentValue !== null) localStorage.setItem(CONSENT_STORAGE_KEY, consentValue);
      else localStorage.removeItem(CONSENT_STORAGE_KEY);
      if (enabled) {
        thresholdMinutes = minutes;
        localStorage.setItem(THRESHOLD_STORAGE_KEY, String(minutes));
        start();
      } else {
        stop();
      }
    },

    start,
  };
}
