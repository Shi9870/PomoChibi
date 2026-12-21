import type { DesktopState } from "./desktopPet";
import type { Mode, ReminderId } from "./types";

// The rules that tie the modes together, kept free of DOM and timers so they
// can be tested on their own. main.ts applies them.
export const modeCopy: Record<Mode, { label: string; speech: string }> = {
  focus: { label: "專注中", speech: "一起安靜專注吧。" },
  rest: { label: "休息中", speech: "喝口水，伸展一下。" },
  away: { label: "暫離中", speech: "主人暫離中" },
};

/**
 * 遊戲中 (狀態 › in the right-click menu): a way of resting, chosen only
 * outside a cycle. `gaming` below means it is chosen and applies now.
 */
export const gameCopy = { label: "遊戲中", speech: "打一場放鬆一下。" };

/** The state name above the pet. */
export function labelFor(mode: Mode, gaming = false): string {
  return gaming && mode === "rest" ? gameCopy.label : modeCopy[mode].label;
}

/** The speech bubble: a visible reminder wins; the away screen has none. */
export function speechFor(mode: Mode, reminderText: string | null, gaming = false): string {
  if (mode === "away") return "";
  return reminderText ?? (gaming && mode === "rest" ? gameCopy.speech : modeCopy[mode].speech);
}

/** What the desktop pet plays: the reminder action while one is visible, otherwise the mode's animation. */
export function desktopStateFor(mode: Mode, activeReminders: readonly ReminderId[], gaming = false): DesktopState {
  if (mode === "away") return "hidden";
  const water = activeReminders.includes("water");
  const movement = activeReminders.includes("movement");
  if (water && movement) return "water movement";
  if (water) return "water";
  if (movement) return "movement";
  if (mode === "rest") return gaming ? "game" : "rest";
  return "focus";
}

/** Reminders wait while away (or going away) and, during a cycle, until the rest phase. */
export function canShowReminder(mode: Mode, transitioning: boolean, cycleActive: boolean): boolean {
  return mode !== "away" && !transitioning && (!cycleActive || mode === "rest");
}

export type ModeChange =
  /** Refused: the request is dropped and nothing changes. */
  | "ignore"
  /** Accepted but already there (away while away). */
  | "none"
  | "begin-away"
  | "leave-away"
  /** Switch between focus and rest on the desktop. */
  | "switch";

/**
 * What a request to change mode (right-click menu, developer menu) does. While
 * the away transition plays, every request is ignored. Focus and rest belong
 * to the cycle: without one the pet rests, and during one the cycle decides,
 * so on the desktop only going away is left.
 */
export function modeChange(current: Mode, next: Mode, transitioning: boolean, cycleActive: boolean): ModeChange {
  if (transitioning) return "ignore";
  if (cycleActive && next !== "away") return "ignore";
  if (next === "focus") return "ignore";
  if (next === "away") return current === "away" ? "none" : "begin-away";
  if (current === "away") return "leave-away";
  return "switch";
}
