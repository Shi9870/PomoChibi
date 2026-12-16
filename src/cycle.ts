import type { DesktopMode, Mode } from "./types";

// The focus/rest cycle: a countdown that switches between focus and rest,
// pauses while away and plays a short cue on each switch. Without a cycle,
// focus chosen by hand is limited to one focus length and then ends in rest,
// which has no limit.
export type CycleSettings = {
  focusMinutes: number;
  restMinutes: number;
  soundEnabled: boolean;
  soundVolumePercent: number;
};

const STORAGE_KEY = "pomo-chibi.cycle-settings.v1";
export const DEFAULT_CYCLE_SETTINGS: CycleSettings = {
  focusMinutes: 50,
  restMinutes: 10,
  soundEnabled: true,
  soundVolumePercent: 70,
};

const isWholeNumber = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** Reads saved settings; any missing or invalid value keeps its default. */
export function parseCycleSettings(raw: string | null): CycleSettings {
  const settings = { ...DEFAULT_CYCLE_SETTINGS };
  try {
    const saved: unknown = JSON.parse(raw ?? "null");
    if (typeof saved === "object" && saved !== null && "focusMinutes" in saved && "restMinutes" in saved) {
      const { focusMinutes, restMinutes, soundEnabled, soundVolumePercent } = saved as Record<string, unknown>;
      if (isWholeNumber(focusMinutes, 1, 180)) settings.focusMinutes = focusMinutes;
      if (isWholeNumber(restMinutes, 1, 180)) settings.restMinutes = restMinutes;
      if (typeof soundEnabled === "boolean") settings.soundEnabled = soundEnabled;
      if (isWholeNumber(soundVolumePercent, 0, 100)) settings.soundVolumePercent = soundVolumePercent;
    }
  } catch {
    return { ...DEFAULT_CYCLE_SETTINGS };
  }
  return settings;
}

export type CycleDeps = {
  /** The countdown next to the state name. */
  timer: Pick<HTMLElement, "hidden" | "textContent">;
  getMode(): Mode;
  renderMode(mode: Mode): void;
  showPendingReminders(): void;
  pauseVisibleReminder(): void;
  /** Says that a focus chosen by hand has ended (it is rest now). */
  announceFocusEnd(): void;
};

export type Cycle = ReturnType<typeof createCycle>;

export function createCycle(deps: CycleDeps) {
  let settings = { ...DEFAULT_CYCLE_SETTINGS };
  let active = false;
  // A focus chosen by hand without a cycle; it ends in rest.
  let limited = false;
  let endsAt = 0;
  let pausedRemainingMs = 0;
  let interval = 0;
  let audioContext: AudioContext | null = null;

  const counting = (): boolean => active || limited;

  function stopTicking(): void {
    window.clearInterval(interval);
    interval = 0;
  }

  function startTicking(): void {
    window.clearInterval(interval);
    interval = window.setInterval(tick, 1000);
  }

  function endLimit(): void {
    limited = false;
    endsAt = 0;
    pausedRemainingMs = 0;
    stopTicking();
  }

  function updateTimer(): void {
    if (!counting() || deps.getMode() === "away" || endsAt === 0) {
      deps.timer.hidden = true;
      deps.timer.textContent = "";
      return;
    }
    const totalSeconds = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
    const seconds = (totalSeconds % 60).toString().padStart(2, "0");
    deps.timer.textContent = `${minutes}:${seconds}`;
    deps.timer.hidden = false;
  }

  function tick(): void {
    const mode = deps.getMode();
    if (limited && mode === "rest") {
      // Rest was chosen some other way (e.g. coming back from away in rest).
      endLimit();
      updateTimer();
      return;
    }
    if (!counting() || mode === "away" || endsAt === 0) return;
    const now = Date.now();
    if (limited && now >= endsAt) {
      endLimit();
      deps.renderMode("rest");
      playCue("rest");
      deps.announceFocusEnd();
      deps.showPendingReminders();
    } else if (now >= endsAt) {
      const nextMode: DesktopMode = mode === "focus" ? "rest" : "focus";
      deps.renderMode(nextMode);
      playCue(nextMode);
      endsAt = now + settings[`${nextMode}Minutes`] * 60_000;
      if (nextMode === "rest") deps.showPendingReminders();
      else deps.pauseVisibleReminder();
    }
    updateTimer();
  }

  function prepareAudio(force = false): void {
    if (!force && !settings.soundEnabled) return;
    try {
      audioContext ??= new AudioContext();
      if (audioContext.state === "suspended") void audioContext.resume();
    } catch {
      audioContext = null;
    }
  }

  function playCue(nextMode: DesktopMode, volumePercent = settings.soundVolumePercent, force = false): void {
    if ((!settings.soundEnabled && !force) || volumePercent <= 0) return;
    prepareAudio(force);
    const context = audioContext;
    if (!context) return;

    const play = (): void => {
      const startAt = context.currentTime;
      const notes = nextMode === "rest" ? [523.25] : [659.25, 880];
      notes.forEach((frequency, index) => {
        const start = startAt + index * 0.16;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.4 * (volumePercent / 100), start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(start);
        oscillator.stop(start + 0.25);
      });
    };

    if (context.state === "running") play();
    else void context.resume().then(play).catch(() => undefined);
  }

  return {
    isActive: (): boolean => active,
    settings: (): CycleSettings => settings,

    loadSettings(): void {
      settings = parseCycleSettings(localStorage.getItem(STORAGE_KEY));
    },

    saveSettings(next: CycleSettings): void {
      settings = next;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      if (settings.soundEnabled) prepareAudio();
    },

    /** Starts the cycle, always with a focus phase. */
    start(): void {
      if (deps.getMode() === "away") return;
      limited = false;
      active = true;
      pausedRemainingMs = 0;
      endsAt = Date.now() + settings.focusMinutes * 60_000;
      const wasFocus = deps.getMode() === "focus";
      deps.renderMode("focus");
      if (!wasFocus) deps.pauseVisibleReminder();
      prepareAudio();
      startTicking();
      updateTimer();
    },

    /** Stops the cycle; a focus phase in progress keeps its remaining time as a limited focus. */
    stop(): void {
      active = false;
      if (deps.getMode() === "focus" && endsAt > 0) {
        limited = true;
      } else {
        endLimit();
      }
      deps.renderMode(deps.getMode());
      updateTimer();
      deps.showPendingReminders();
    },

    /** Focus chosen by hand (no cycle): it lasts one focus length, then turns to rest. */
    startFocusLimit(): void {
      if (active || limited || deps.getMode() !== "focus") return;
      limited = true;
      pausedRemainingMs = 0;
      endsAt = Date.now() + settings.focusMinutes * 60_000;
      prepareAudio();
      startTicking();
      updateTimer();
    },

    /** Rest chosen by hand ends a limited focus. */
    endFocusLimit(): void {
      if (!limited) return;
      endLimit();
      updateTimer();
    },

    /** Freezes the countdown (when leaving the desktop for away). */
    pause(): void {
      if (!counting() || endsAt <= 0) return;
      pausedRemainingMs = Math.max(0, endsAt - Date.now());
      endsAt = 0;
      updateTimer();
    },

    /** Continues the countdown from where it was paused. */
    resume(): void {
      if (!counting() || endsAt > 0) return;
      endsAt = Date.now() + pausedRemainingMs;
      pausedRemainingMs = 0;
      tick();
      updateTimer();
    },

    /** Ends the current phase now, so the next one starts with its cue. */
    expire(): void {
      if (!counting()) return;
      endsAt = Date.now();
      tick();
    },

    playCue,
  };
}
