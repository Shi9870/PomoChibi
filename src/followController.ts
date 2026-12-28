import {
  formatCountdown,
  NOT_FOLLOWING,
  parseLinkStatus,
  parseState,
  remainingAt,
  step,
  type Effect,
  type FollowEvent,
  type LinkStatus,
  type Presentation,
  type View,
} from "./follow.ts";
import type { AwayProfileId } from "./awayProfile";

// Applies the rules of follow.ts: takes the link's events from lib.rs
// (pomodoro-link, pomodoro-state) and the user's hiding, and turns the
// effects into calls on the rest of the app, given as deps.
//
// Coming back from away plays a return first, on the away screen or on the
// desktop; what the pomodoro app says meanwhile is kept and shown when the
// return ends. Hiding the pet, a new away or a lost link drops the return.

const STORAGE_KEY = "pomo-chibi.follow-pomodoro.v1";

/** Whether the user turned following on; off unless they did. */
export function storedFollow(): boolean {
  return localStorage.getItem(STORAGE_KEY) === "on";
}

export function saveFollow(on: boolean): void {
  if (on) localStorage.setItem(STORAGE_KEY, "on");
  else localStorage.removeItem(STORAGE_KEY);
}

export type FollowControllerDeps = {
  /** Following starts: stop the pet's own cycle (for good) and its own away. */
  takeOver(): void;
  render(presentation: Presentation): void;
  /** The countdown text, or null to hide it. */
  setCountdown(text: string | null): void;
  /** Reminders may show now (a break), or must wait (anything else, or hidden). */
  allowReminders(allowed: boolean): void;
  /** The full-screen scene of this away. */
  showAway(scene: AwayProfileId, useSavedSign: boolean): void;
  /** Puts the full-screen scene away, without a return (the pet stays away on the desktop). */
  closeAway(): void;
  /** Plays the return on the full-screen scene, then puts it away; resolves when the pet is back. */
  returnOnScreen(): Promise<void>;
  /** Plays the return on the desktop; resolves when it ends (never, if it is cut short). */
  returnOnDesk(): Promise<void>;
  /** Back to the pet on its own, resting. */
  release(): void;
  onStatus?(status: LinkStatus): void;
  now(): number;
};

export type FollowController = ReturnType<typeof createFollowController>;

export function createFollowController(deps: FollowControllerDeps) {
  let view: View = NOT_FOLLOWING;
  // What shows, and the newest presentation: they differ only while a return plays.
  let shown: Presentation | null = null;
  let latest: Presentation | null = null;
  let status: LinkStatus = "off";
  let returning: { where: "full" | "desk" } | null = null;
  // Counts down between messages (the pomodoro app sends about once a second,
  // but not during a link's grace time).
  let ticker: ReturnType<typeof setInterval> | null = null;

  function stopTicking(): void {
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
  }

  function countdown(): void {
    if (returning) return;
    if (!view.state || !shown?.countdown) {
      deps.setCountdown(null);
      return;
    }
    const left = remainingAt(view.state, deps.now());
    deps.setCountdown(left === null ? null : formatCountdown(left));
  }

  function show(presentation: Presentation): void {
    shown = presentation;
    deps.render(presentation);
    deps.allowReminders(presentation.reminders && !view.hidden);
    countdown();
  }

  /** Drops a return under way; what it held back is what shows now. */
  function dropReturn(): void {
    if (!returning) return;
    returning = null;
    shown = latest;
  }

  function startReturn(where: "full" | "desk"): void {
    const current = { where };
    returning = current;
    const done = where === "full" ? deps.returnOnScreen() : deps.returnOnDesk();
    void done.then(() => {
      if (returning !== current) return;
      returning = null;
      if (latest) show(latest);
    });
  }

  function run(effect: Effect): void {
    switch (effect.do) {
      case "take-over":
        deps.takeOver();
        stopTicking();
        ticker = setInterval(countdown, 1000);
        break;
      case "present":
        latest = effect.presentation;
        if (!returning) show(latest);
        break;
      case "countdown":
        countdown();
        break;
      case "away-full":
        dropReturn();
        latest = shown = effect.presentation;
        deps.allowReminders(false);
        // Kept current under the away screen, for the desktop once it is put away.
        countdown();
        deps.showAway(effect.scene, view.state?.away?.reason === "other");
        break;
      case "away-collapse":
      case "close-away":
        deps.closeAway();
        break;
      case "return":
        startReturn(effect.where);
        break;
      case "release":
        dropReturn();
        stopTicking();
        shown = latest = null;
        deps.setCountdown(null);
        deps.release();
        break;
    }
  }

  function dispatch(event: FollowEvent): void {
    const result = step(view, event);
    view = result.view;
    for (const effect of result.effects) run(effect);
  }

  return {
    following: (): boolean => view.state !== null,
    /**
     * What is shown while following; null when the pet is on its own. During
     * the return on the away screen it is what comes next, which the desktop
     * shows as soon as the pet is back on it.
     */
    presentation: (): Presentation | null => (view.state ? (returning?.where === "full" ? latest : shown) : null),
    /** The desktop is playing the return (desktopPet's away-return). */
    returningOnDesk: (): boolean => returning?.where === "desk",
    status: (): LinkStatus => status,

    /** A pomodoro-link event, or the status read at start. */
    link(raw: unknown): void {
      const next = parseLinkStatus(raw);
      if (next === status) return;
      status = next;
      if (next !== "connected") dispatch({ type: "lost" });
      deps.onStatus?.(next);
    },

    /** A pomodoro-state event; ignored unless linked. */
    state(raw: unknown): void {
      if (status !== "connected") return;
      const state = parseState(raw, deps.now());
      if (state) dispatch({ type: "state", state });
    },

    /** Esc, a right click or the tray on the full-screen scene: put it away. */
    collapse(): void {
      dispatch({ type: "collapse" });
    },

    /** The user hid the pet, or showed it again. */
    setHidden(hidden: boolean): void {
      // Hidden, the desktop return stops; showing again shows the latest.
      if (hidden && returning?.where === "desk") dropReturn();
      dispatch({ type: "hidden", hidden });
      if (hidden && view.state) deps.allowReminders(false);
    },
  };
}
