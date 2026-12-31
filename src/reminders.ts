import type { ReminderId } from "./types";

// Water and movement reminders run on their own timers, independent of the
// focus/rest cycle. A reminder that comes due while it cannot be shown (away,
// or focus during a cycle) waits and is shown together with any others later.
// One that is cut short waits again, unless its action had played through:
// after the drink, only the walk is still to come.
export type ReminderConfig = { enabled: boolean; intervalMinutes: number };
export type ReminderSettings = Record<ReminderId, ReminderConfig>;

const STORAGE_KEY = "pomo-chibi.reminder-settings.v1";
const REMINDER_IDS = ["water", "movement"] as const;
const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  water: { enabled: false, intervalMinutes: 30 },
  movement: { enabled: false, intervalMinutes: 50 },
};
const REMINDER_COPY: Record<ReminderId, string> = {
  water: "喝口水吧！",
  movement: "起來走動一下！",
};

const defaults = (): ReminderSettings => ({
  water: { ...DEFAULT_REMINDER_SETTINGS.water },
  movement: { ...DEFAULT_REMINDER_SETTINGS.movement },
});

/** Reads saved settings; any missing or invalid value keeps its default. */
export function parseReminderSettings(raw: string | null): ReminderSettings {
  const settings = defaults();
  try {
    const saved: unknown = JSON.parse(raw ?? "null");
    if (typeof saved === "object" && saved !== null) {
      for (const id of REMINDER_IDS) {
        if (!(id in saved)) continue;
        const config = (saved as Record<string, unknown>)[id];
        if (typeof config !== "object" || config === null) continue;
        const { enabled, intervalMinutes } = config as { enabled: unknown; intervalMinutes: unknown };
        if (typeof enabled === "boolean") settings[id].enabled = enabled;
        if (typeof intervalMinutes === "number" && Number.isInteger(intervalMinutes) && intervalMinutes >= 1 && intervalMinutes <= 240) {
          settings[id].intervalMinutes = intervalMinutes;
        }
      }
    }
  } catch {
    return defaults();
  }
  return settings;
}

export type ReminderDeps = {
  /** Gets data-reminding and data-reminder-kind while a reminder is shown. */
  scene: Pick<HTMLElement, "dataset">;
  speech: Pick<HTMLElement, "textContent">;
  /** Whether a due reminder may be shown right now. */
  canShow(): boolean;
  /** The speech text to restore when a reminder ends. */
  idleSpeech(): string;
  /** Called whenever the visible reminders change (to update the animation). */
  onChange(): void;
  playCue?(id: ReminderId): void;
  leadMs?(): number;
  stopCue?(): void;
  /** How long the reminder that was just made visible stays on screen. */
  durationMs(): number;
  /** For the reminder just made visible: when this one's action will have played through. */
  doneAfterMs?(id: ReminderId): number;
};

export type Reminders = ReturnType<typeof createReminders>;

export function createReminders(deps: ReminderDeps) {
  let settings = defaults();
  const nextAt: Record<ReminderId, number> = { water: 0, movement: 0 };
  const pending = new Set<ReminderId>();
  let activeIds: ReminderId[] = [];
  let activeText: string | null = null;
  let activeTimeout = 0;
  let shownAt = 0;
  let hold = 0;
  const cueTimers: number[] = [];

  // Gate every path (including the regular 1s poll) during the break notice.
  function holdForBreak(ms: number): void {
    window.clearTimeout(hold);
    hold = ms > 0 ? window.setTimeout(() => {
      hold = 0;
      showPending();
    }, ms) : 0;
  }
  let doneAfter: Partial<Record<ReminderId, number>> = {};
  // A preview (developer menu) is not put back in the queue when it is interrupted.
  let previewing = false;
  let interval = 0;

  function resetTimers(): void {
    window.clearInterval(interval);
    interval = 0;
    pending.clear();
    const now = Date.now();
    for (const id of REMINDER_IDS) {
      nextAt[id] = settings[id].enabled ? now + settings[id].intervalMinutes * 60_000 : 0;
    }
    if (Object.values(settings).some((config) => config.enabled)) {
      interval = window.setInterval(tick, 1000);
    }
  }

  function tick(): void {
    const now = Date.now();
    for (const id of REMINDER_IDS) {
      if (!settings[id].enabled || now < nextAt[id]) continue;
      nextAt[id] = now + settings[id].intervalMinutes * 60_000;
      pending.add(id);
    }
    showPending();
  }

  function showPending(): void {
    if (hold || activeTimeout !== 0 || pending.size === 0 || !deps.canShow()) return;
    const ids = REMINDER_IDS.filter(id => pending.has(id));
    pending.clear();
    show(ids);
  }

  function show(ids: ReminderId[]): void {
    activeIds = ids;
    activeText = activeIds.map((id) => REMINDER_COPY[id]).join("　");
    deps.scene.dataset.reminding = "true";
    deps.scene.dataset.reminderKind = activeIds.join(" ");
    deps.speech.textContent = activeText;
    deps.onChange();
    shownAt = Date.now();
    doneAfter = Object.fromEntries(activeIds.map((id) => [id, deps.doneAfterMs?.(id) ?? Infinity]));
    // The animation plays drink before walk, even if walk was due first.
    if (deps.playCue) {
      for (const id of activeIds) {
        const delay = id === "movement" && activeIds.includes("water")
          ? doneAfter.water : deps.leadMs?.() ?? 0;
        if (delay === 0) deps.playCue(id);
        else if (delay && Number.isFinite(delay)) cueTimers.push(window.setTimeout(() => {
          if (deps.canShow()) deps.playCue?.(id);
        }, delay));
      }
    }
    activeTimeout = window.setTimeout(() => {
      clearVisible();
      showPending();
    }, deps.durationMs());
  }

  function clearVisible(): void {
    for (const timer of cueTimers.splice(0)) window.clearTimeout(timer);
    deps.stopCue?.();
    window.clearTimeout(activeTimeout);
    activeTimeout = 0;
    previewing = false;
    activeIds = [];
    activeText = null;
    deps.scene.dataset.reminding = "false";
    deps.scene.dataset.reminderKind = "";
    deps.speech.textContent = deps.idleSpeech();
    deps.onChange();
  }

  /** Hides the visible reminder and queues again the part not yet played through. */
  function pauseVisible(): void {
    if (activeTimeout === 0) return;
    const elapsed = Date.now() - shownAt;
    if (!previewing) {
      for (const id of activeIds) if (elapsed < (doneAfter[id] ?? Infinity)) pending.add(id);
    }
    clearVisible();
  }

  return {
    settings: (): ReminderSettings => settings,
    activeIds: (): readonly ReminderId[] => activeIds,
    activeText: (): string | null => activeText,
    isPreviewing: (): boolean => previewing,

    loadSettings(): void {
      settings = parseReminderSettings(localStorage.getItem(STORAGE_KEY));
      resetTimers();
    },

    saveSettings(next: ReminderSettings): void {
      settings = next;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      resetTimers();
    },

    holdForBreak,
    showPending,
    pauseVisible,

    /** Shows the given reminders now, without touching their timers. */
    preview(ids: ReminderId[]): void {
      pauseVisible();
      previewing = true;
      show(ids);
    },
  };
}
