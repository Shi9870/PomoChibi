import type { LinkStatus } from "./follow.ts";

// How this run of the pet goes along with the pomodoro app (lib.rs passes
// what it was started with, and the events below).
//
// Started by the pomodoro app (its 桌面小精靈 switch, `--with-pomodoro`), the
// pet follows it for this run and quits with it: when the link ends for good
// (the app closed, after the link's grace time), when the app refuses the
// link, when it asks plugins to quit, or when no link ever comes.
//
// Started by the user, the pet follows only if the user turned it on, or the
// pomodoro app asked meanwhile (it started the pet while it was running). It
// never quits on its own: asked to quit, it only stops following for this run.

/** A pet started by the pomodoro app that never links by then quits. */
export const NEVER_LINKED_MS = 30_000;

/**
 * started: by the pomodoro app; asked: started by the user, then the pomodoro
 * app asked to be followed; stopped: the pomodoro app asked to stop; own: the
 * user's switch alone decides.
 */
export type RunSituation = "started" | "asked" | "stopped" | "own";

/** What 設定 › 番茄鐘整合 says about this run, under the switch. */
export const SITUATION_NOTES: Record<RunSituation, string> = {
  started: "這次由番茄鐘啟動：會跟著番茄鐘，番茄鐘結束或關掉桌面小精靈時，小精靈也會一起關閉。上面的開關是你自己開啟小精靈時的設定。",
  asked: "番茄鐘要求跟隨：這次會跟著番茄鐘，番茄鐘結束時小精靈不會關閉。上面的開關是你自己開啟小精靈時的設定。",
  stopped: "番茄鐘關掉了桌面小精靈，這次已停止跟隨。改變開關並儲存，或下次開啟小精靈時，再照開關決定。",
  own: "",
};

/** The link's answers that end it for good: following goes no further. */
const REFUSED: readonly LinkStatus[] = ["disabled", "unsupported", "busy"];

export type PomodoroRunDeps = {
  startedByPomodoro: boolean;
  /** Following on or off for this run (the saved switch is the caller's). */
  setFollow(on: boolean): void;
  /** Leave: play the exit and quit the app. Asked at most once. */
  quit(): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
};

export function createPomodoroRun(deps: PomodoroRunDeps) {
  const started = deps.startedByPomodoro;
  // The pomodoro app asked to be followed: it started this pet, or started it again.
  let asked = started;
  // It asked plugins to quit; following waits until it, or the user, asks again.
  let stopped = false;
  let linked = false;
  let quitting = false;
  let neverLinked: unknown = null;

  function quit(): void {
    if (quitting) return;
    quitting = true;
    if (neverLinked !== null) deps.clearTimeout(neverLinked);
    deps.quit();
  }

  if (started) neverLinked = deps.setTimeout(quit, NEVER_LINKED_MS);

  return {
    startedByPomodoro: (): boolean => started,

    /** How this run goes along, for 設定 › 番茄鐘整合. */
    situation(): RunSituation {
      if (started) return "started";
      if (stopped) return "stopped";
      return asked ? "asked" : "own";
    },

    /** Whether to follow now, given the user's saved switch. */
    follows(saved: boolean): boolean {
      return !stopped && (saved || asked);
    },

    /** The link's status (from pomodoro-link, or read at start). */
    link(status: LinkStatus): void {
      if (status === "connected") {
        linked = true;
        if (neverLinked !== null) deps.clearTimeout(neverLinked);
        neverLinked = null;
        return;
      }
      if (!started) return;
      // Not linked yet, it may still come (searching); afterwards, any other
      // status means the link is gone for good (lib.rs waits out its grace).
      if (REFUSED.includes(status) || linked) quit();
    },

    /** pomodoro-quit: the user turned the pomodoro app's desktop sprite off. */
    quitAsked(): void {
      if (started) {
        quit();
        return;
      }
      stopped = true;
      asked = false;
      deps.setFollow(false);
    },

    /** pomodoro-asked: the pomodoro app started the pet again while it runs. */
    followAsked(): void {
      stopped = false;
      asked = true;
      deps.setFollow(true);
    },

    /** The user switched following on or off: their choice from now on. */
    userChose(on: boolean): void {
      stopped = false;
      deps.setFollow(on || asked);
    },
  };
}
