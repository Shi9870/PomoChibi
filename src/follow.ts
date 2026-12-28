import { DEFAULT_AWAY_MESSAGE, type AwayProfileId } from "./awayProfile.ts";
import type { DesktopState } from "./desktopPet";
import type { RestPlayback } from "./pack";
import type { ReminderId } from "./types";

// Following the pomodoro app (Study Assistant). The pomodoro app decides what
// the user is doing; the pet decides how to show it; the user always decides
// whether the pet is shown. These are the rules, kept free of DOM, timers and
// the pack so they can be tested on their own; main.ts applies them.
//
// lib.rs (pomodoro.rs) passes each state message on as it came, so the page
// checks every field here: a value this build does not know falls back to
// something neutral instead of being trusted.

// ---- the link -------------------------------------------------------------------

export type LinkStatus = "off" | "searching" | "connected" | "disabled" | "unsupported" | "busy";

export const LINK_STATUS_TEXT: Record<LinkStatus, string> = {
  off: "已關閉",
  searching: "等待番茄鐘啟動",
  connected: "已連線，正在跟隨",
  disabled: "請在番茄鐘允許外掛讀取狀態",
  unsupported: "請更新番茄鐘或小精靈",
  busy: "番茄鐘目前無法接受更多連線",
};

export function parseLinkStatus(raw: unknown): LinkStatus {
  return typeof raw === "string" && Object.prototype.hasOwnProperty.call(LINK_STATUS_TEXT, raw) ? (raw as LinkStatus) : "off";
}

// ---- the pomodoro app's state -------------------------------------------------------

export type Phase = "idle" | "focus" | "shortBreak" | "longBreak" | "paused" | "awaitingStart" | "away";
export type AwayReason = "bathroom" | "shower" | "meal" | "other";

export type PomodoroState = {
  phase: Phase;
  /** Time left when the message came; null when nothing counts down. */
  remainingMs: number | null;
  totalMs: number;
  /** Set exactly when the phase is away. */
  away: { reason: AwayReason | null; timeUp: boolean } | null;
  idlePaused: boolean;
  /** When the message came (Date.now()), to count down between messages. */
  receivedAt: number;
};

const PHASES: readonly Phase[] = ["idle", "focus", "shortBreak", "longBreak", "paused", "awaitingStart", "away"];
const REASONS: readonly AwayReason[] = ["bathroom", "shower", "meal", "other"];

const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/**
 * Reads a state message. Not a state message at all: null (ignored). A state
 * this build does not know (a newer pomodoro app) counts as idle, so the pet
 * rests rather than keep showing something that has ended; an unknown away
 * reason must stay distinct from an explicit "other" (the custom sign).
 */
export function parseState(raw: unknown, receivedAt: number): PomodoroState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (m.type !== "state") return null;
  const phase = PHASES.includes(m.state as Phase) ? (m.state as Phase) : "idle";
  let away: PomodoroState["away"] = null;
  if (phase === "away") {
    const a = typeof m.away === "object" && m.away !== null ? (m.away as Record<string, unknown>) : {};
    away = {
      reason: REASONS.includes(a.reason as AwayReason) ? (a.reason as AwayReason) : null,
      timeUp: a.timeUp === true,
    };
  }
  return {
    phase,
    remainingMs: isTime(m.remainingMs) ? m.remainingMs : null,
    totalMs: isTime(m.totalMs) ? m.totalMs : 0,
    away,
    idlePaused: phase === "paused" && m.idlePaused === true,
    receivedAt,
  };
}

/** Time left now: running phases count down from the message, a pause holds. */
export function remainingAt(state: PomodoroState, now: number): number | null {
  if (state.remainingMs === null) return null;
  if (state.phase === "paused") return state.remainingMs;
  return Math.max(0, state.remainingMs - Math.max(0, now - state.receivedAt));
}

/** mm:ss, rounding up like the pomodoro app (59.2 s left shows 01:00 → 00:59 … 00:00). */
export function formatCountdown(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const minutes = Math.floor(total / 60).toString().padStart(2, "0");
  const seconds = (total % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

// ---- how the pet shows it -------------------------------------------------------------

/** short: rest and stretch. long: rest, the paper plane and stretch. free: everything, the game included. */
export type RestFlavor = "short" | "long" | "free";
export type Pet = "focus" | "paused" | "rest" | "away";

export type Presentation = {
  pet: Pet;
  /** Set exactly when pet is rest. */
  rest: RestFlavor | null;
  label: string;
  speech: string;
  /** Whether the countdown shows. */
  countdown: boolean;
  /** Whether water and movement reminders may show. */
  reminders: boolean;
  /** Set exactly when away: the scene to play. */
  scene: AwayProfileId | null;
  /** Away and the pomodoro app says the time is up (the user is not back yet). */
  timeUp: boolean;
};

const rest = (flavor: RestFlavor, label: string, speech: string, timed: boolean): Presentation => ({
  pet: "rest",
  rest: flavor,
  label,
  speech,
  countdown: timed,
  // Reminders wait for a break: not while idle or waiting to start.
  reminders: timed,
  scene: null,
  timeUp: false,
});

const atDesk = (pet: "focus" | "paused", label: string, speech: string): Presentation =>
  ({ pet, rest: null, label, speech, countdown: true, reminders: false, scene: null, timeUp: false });

export function present(state: PomodoroState): Presentation {
  switch (state.phase) {
    case "focus":
      return atDesk("focus", "專注中", "一起安靜專注吧。");
    case "paused":
      return state.idlePaused
        ? atDesk("paused", "閒置暫停中", "好一陣子沒動靜，先幫你暫停了。")
        : atDesk("paused", "暫停中", "先停一下，準備好再繼續。");
    case "shortBreak":
      return rest("short", "短休息", "伸個懶腰，放空一下。", true);
    case "longBreak":
      return rest("long", "長休息", "好好休息，起來走走吧。", true);
    case "awaitingStart":
      // Rests without the game; the hint is said once (it only changes on a switch).
      return rest("short", "休息結束", "休息結束了，回番茄鐘按開始。", false);
    case "away": {
      const away = state.away ?? { reason: null, timeUp: false };
      return {
        pet: "away",
        rest: null,
        label: away.timeUp ? "時間到了" : "暫離中",
        speech: "",
        countdown: !away.timeUp,
        reminders: false,
        scene: sceneFor(away.reason),
        timeUp: away.timeUp,
      };
    }
    default:
      return rest("free", "休息中", "喝口水，伸展一下。", false);
  }
}

/**
 * What the desktop pet plays: a reminder's action while one shows (only
 * breaks allow them), otherwise the presentation's look. Away on the desktop
 * waits, or checks the time once the pomodoro app says it is up.
 */
export function followDesktopState(p: Presentation, activeReminders: readonly ReminderId[]): DesktopState {
  if (p.pet === "away") return p.timeUp ? "away-desk-overdue" : "away-desk";
  if (p.reminders) {
    const water = activeReminders.includes("water");
    const movement = activeReminders.includes("movement");
    if (water && movement) return "water movement";
    if (water) return "water";
    if (movement) return "movement";
  }
  if (p.pet === "focus") return "focus";
  if (p.pet === "paused") return "paused";
  return p.rest === "short" ? "rest-short" : p.rest === "long" ? "rest-long" : "rest";
}

/** Cooking is only available in standalone mode. */
export function sceneFor(reason: AwayReason | null): AwayProfileId {
  if (reason === null) return "default";
  const scenes: Record<AwayReason, AwayProfileId> = { bathroom: "toilet", shower: "bathing", meal: "eating", other: "default" };
  return scenes[reason] ?? "default";
}

/** Missing or unknown reasons never reveal the user's sign. */
export const FOLLOW_AWAY_SIGN = DEFAULT_AWAY_MESSAGE;
/** Under the full-screen scene while following. */
export const FOLLOW_AWAY_HINT = "按右鍵或 Esc 收起畫面，再到番茄鐘按「我回來了」";

const SHORT_BREAK_ONCE = ["rest-stretch"];
const LONG_BREAK_ONCE = ["rest-plane", "rest-stretch"];

/**
 * The rest rotation for a flavor, from the pack's. Breaks leave the game out;
 * a pack without the flavor's play-once actions keeps its other ones, and one
 * whose only looping rest is the game rests on "rest" (which falls back to
 * idle when the pack lacks it).
 */
export function restPlaybackFor(base: RestPlayback, flavor: RestFlavor, gameAction: string): RestPlayback {
  if (flavor === "free") return base;
  const notGame = (id: string): boolean => id !== gameAction;
  const repeat = base.repeat.filter(notGame);
  const wanted = flavor === "short" ? SHORT_BREAK_ONCE : LONG_BREAK_ONCE;
  const chosen = base.playOnce.filter((id) => wanted.includes(id));
  return {
    ...base,
    repeat: repeat.length > 0 ? repeat : ["rest"],
    playOnce: chosen.length > 0 ? chosen : base.playOnce.filter(notGame),
  };
}

// ---- what changed --------------------------------------------------------------------------

/**
 * countdown: only the time moved; nothing restarts.
 * switch: the presentation changed (focus to rest, a pause, …).
 * away-begin / away-end: going away and coming back (the return plays once).
 * away-extend: more time away; the scene keeps playing.
 * away-time-up: the time is up; the user is not back yet.
 */
export type Change = "countdown" | "switch" | "away-begin" | "away-end" | "away-extend" | "away-time-up";

const samePresentation = (a: Presentation, b: Presentation): boolean =>
  (Object.keys(a) as (keyof Presentation)[]).every((key) => a[key] === b[key]);

export function changeOf(previous: PomodoroState | null, next: PomodoroState): Change {
  const wasAway = previous?.phase === "away";
  const isAway = next.phase === "away";
  if (!wasAway && isAway) return "away-begin";
  if (wasAway && !isAway) return "away-end";
  if (previous === null) return "switch";
  if (wasAway && isAway) {
    if (next.totalMs > previous.totalMs) return "away-extend";
    if (!previous.away?.timeUp && next.away?.timeUp) return "away-time-up";
  }
  return samePresentation(present(previous), present(next)) ? "countdown" : "switch";
}

// ---- following, step by step -------------------------------------------------------------------

/** none: not away. full: the scene covers the primary screen. desk: away, shown on the desktop. */
export type AwayView = "none" | "full" | "desk";

export type View = {
  /** The latest state; null while not following. */
  state: PomodoroState | null;
  away: AwayView;
  /** The user hid the pet. */
  hidden: boolean;
};

export const NOT_FOLLOWING: View = { state: null, away: "none", hidden: false };

export type FollowEvent =
  | { type: "state"; state: PomodoroState }
  /** Right click or Esc on the full-screen scene. */
  | { type: "collapse" }
  | { type: "hidden"; hidden: boolean }
  /** The link is no longer connected (after its grace time), or following was turned off. */
  | { type: "lost" };

export type Effect =
  /** Following starts: stop the pet's own cycle (for good) and anything away of its own. */
  | { do: "take-over" }
  /** Show this (the player ignores a state it is already playing). */
  | { do: "present"; presentation: Presentation }
  /** Only the countdown text. */
  | { do: "countdown" }
  /** The full-screen scene starts; it shows this away (nothing on the desktop changes). */
  | { do: "away-full"; scene: AwayProfileId; presentation: Presentation }
  | { do: "away-collapse" }
  /** Plays the scene's return once, where the user sees it; the next effect follows when it ends. */
  | { do: "return"; where: "full" | "desk"; scene: AwayProfileId }
  /** Closes the full-screen scene without a return (the link is gone). */
  | { do: "close-away" }
  /** Back to the pet on its own, resting. */
  | { do: "release" };

export function step(view: View, event: FollowEvent): { view: View; effects: Effect[] } {
  switch (event.type) {
    case "state": {
      const next = event.state;
      const effects: Effect[] = view.state === null ? [{ do: "take-over" }] : [];
      const change = changeOf(view.state, next);
      const presentation = present(next);
      let away = view.away;
      if (change === "away-begin") {
        // Hidden: the user has the last word; the pet shows nothing now and
        // never jumps to full screen later in the same away.
        away = view.hidden ? "desk" : "full";
        if (!view.hidden) effects.push({ do: "away-full", scene: presentation.scene ?? "default", presentation });
      } else if (change === "away-end") {
        const where = view.away;
        away = "none";
        if (!view.hidden && where !== "none") {
          effects.push({ do: "return", where, scene: present(view.state!).scene ?? "default" });
        }
      }
      if (!view.hidden && change !== "away-begin") {
        effects.push(change === "countdown" ? { do: "countdown" } : { do: "present", presentation });
      }
      return { view: { ...view, state: next, away }, effects };
    }
    case "collapse":
      if (view.away !== "full") return { view, effects: [] };
      return {
        view: { ...view, away: "desk" },
        effects: [{ do: "away-collapse" }, { do: "present", presentation: present(view.state!) }],
      };
    case "hidden": {
      if (event.hidden === view.hidden) return { view, effects: [] };
      if (event.hidden) {
        // Hiding during the full-screen scene leaves it for good this time.
        const effects: Effect[] = view.away === "full" ? [{ do: "away-collapse" }] : [];
        return { view: { ...view, hidden: true, away: view.away === "full" ? "desk" : view.away }, effects };
      }
      const effects: Effect[] = view.state ? [{ do: "present", presentation: present(view.state) }] : [];
      return { view: { ...view, hidden: false }, effects };
    }
    case "lost": {
      if (view.state === null) return { view, effects: [] };
      const effects: Effect[] = view.away === "full" ? [{ do: "close-away" }, { do: "release" }] : [{ do: "release" }];
      return { view: { ...NOT_FOLLOWING, hidden: view.hidden }, effects };
    }
  }
}

// ---- the pet's own features while following --------------------------------------------------------

export const FOLLOW_REASON = "正在跟著番茄鐘";

/**
 * While following, the pomodoro app runs the timer, the cues and away: the
 * pet's own cycle, cue, automatic away, wake on input, state menu and away
 * menu are off. Dragging, size, looks, hiding, settings and quitting stay.
 * These are overrides at run time; saved settings are never changed.
 */
export function ownFeatures(following: boolean) {
  return {
    cycle: !following,
    cue: !following,
    autoAway: !following,
    wakeOnInput: !following,
    stateMenu: !following,
    awayMenu: !following,
    reason: following ? FOLLOW_REASON : null,
  };
}

/** The cue settings in effect: muted while following, the saved ones otherwise (never changed). */
export function cueInEffect<T extends { soundEnabled: boolean }>(saved: T, following: boolean): T {
  return following ? { ...saved, soundEnabled: false } : saved;
}
