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

// Applies the rules of follow.ts: takes the link's events from lib.rs
// (pomodoro-link, pomodoro-state) and the user's hiding, and turns the
// effects into calls on the rest of the app, given as deps.
//
// Away is shown on the desktop for now: the full-screen scene is collapsed as
// soon as it would start.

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
  /** Back to the pet on its own, resting. */
  release(): void;
  onStatus?(status: LinkStatus): void;
  now(): number;
};

export type FollowController = ReturnType<typeof createFollowController>;

export function createFollowController(deps: FollowControllerDeps) {
  let view: View = NOT_FOLLOWING;
  let presentation: Presentation | null = null;
  let status: LinkStatus = "off";
  // Counts down between messages (the pomodoro app sends about once a second,
  // but not during a link's grace time).
  let ticker: ReturnType<typeof setInterval> | null = null;

  function stopTicking(): void {
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
  }

  function countdown(): void {
    if (!view.state || !presentation?.countdown) {
      deps.setCountdown(null);
      return;
    }
    const left = remainingAt(view.state, deps.now());
    deps.setCountdown(left === null ? null : formatCountdown(left));
  }

  function run(effect: Effect): void {
    switch (effect.do) {
      case "take-over":
        deps.takeOver();
        stopTicking();
        ticker = setInterval(countdown, 1000);
        break;
      case "present":
        presentation = effect.presentation;
        deps.render(presentation);
        deps.allowReminders(presentation.reminders && !view.hidden);
        countdown();
        break;
      case "countdown":
        countdown();
        break;
      case "away-full":
        // Until the full-screen scene is wired in: straight to the desktop.
        dispatch({ type: "collapse" });
        break;
      case "away-collapse":
      case "return":
      case "close-away":
        break;
      case "release":
        stopTicking();
        presentation = null;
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
    /** What is shown while following; null when the pet is on its own. */
    presentation: (): Presentation | null => (view.state ? presentation : null),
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

    /** The user hid the pet, or showed it again. */
    setHidden(hidden: boolean): void {
      dispatch({ type: "hidden", hidden });
      if (hidden && view.state) deps.allowReminders(false);
    },
  };
}
