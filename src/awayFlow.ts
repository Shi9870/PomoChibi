import { AUTOMATIC_AWAY_MESSAGE, normalizeAwayProfile, type AwayProfileId } from "./awayProfile.ts";
import type { createAwayReturn } from "./awayReturn";
import type { AwayScene } from "./awayScenes";
import type { AwayStage } from "./awayStage";
import type { Cycle } from "./cycle";
import type { Reminders } from "./reminders";
import type { DesktopMode, Mode } from "./types";
import type { WindowPosition, createWindowManager } from "./windowManager";

// Going away and coming back. Going away first plays a transition (the
// storyboard, or straight into a built-in scene) across the primary screen,
// then shows the full-screen away screen. While the transition plays it can
// still be cancelled, by new input (when wake on activity is allowed) or a
// right click, which puts the pet back where it was. Coming back plays the
// scene's return across the screen first (a right click or Esc skips it),
// and only then shrinks the window back to the pet.
type WindowManager = ReturnType<typeof createWindowManager>;

export type AwayFlowDeps = {
  scene: HTMLElement;
  hint: HTMLElement;
  speech: Pick<HTMLElement, "textContent">;
  appWindow: Pick<WindowManager, "primaryMonitor" | "outerPosition" | "showAway" | "placeDesktopWindow" | "restoreDesktop">;
  stage: AwayStage;
  returnAnimation: ReturnType<typeof createAwayReturn>;
  cycle: Pick<Cycle, "pause" | "resume">;
  reminders: Pick<Reminders, "pauseVisible" | "showPending">;
  getMode(): Mode;
  renderMode(mode: Mode): void;
  hasWakeConsent(): boolean;
  readIdleMs(): Promise<number>;
  closeContextMenu(): void;
  /** Called after the away animation is cleared (the developer menu restores the saved profile). */
  onPlaybackCleared?(): void;
};

export type AwayFlow = ReturnType<typeof createAwayFlow>;

export function createAwayFlow(deps: AwayFlowDeps) {
  const { scene, stage, cycle, reminders, appWindow } = deps;
  let returnMode: DesktopMode = "rest";
  let savedPosition: WindowPosition | null = null;
  let wakeAfter = Number.POSITIVE_INFINITY;
  let wakeListenersActive = false;
  let keyListenerActive = false;
  let preparing = false;
  let active = false;
  let lastIdleMs: number | null = null;
  let originalPosition: WindowPosition | null = null;
  /** Ends the playing return early; set only while a return plays. */
  let skipReturn: (() => void) | null = null;

  function clearPlayback(): void {
    deps.onPlaybackCleared?.();
    stage.clear();
  }

  /**
   * Starts away. Automatic away (from the idle monitor, with the idle time
   * so far) always uses the default sign with a neutral text; `preview`
   * plays another profile once (developer menu). Either way the saved
   * profile comes back when away ends.
   */
  async function begin(options: { idleMs?: number; automatic?: boolean; preview?: AwayProfileId } = {}): Promise<void> {
    if (deps.getMode() === "away" || active || preparing) return;
    const initialIdleMs = options.idleMs ?? null;
    const preview = options.automatic ? "default" : options.preview;
    const selected = normalizeAwayProfile(stage.profile());
    const profile = preview ?? selected;
    let loaded: AwayScene | null;
    try {
      loaded = await stage.load(profile);
    } catch {
      deps.speech.textContent = "暫離動畫載入失敗，請重新嘗試。";
      return;
    }
    const primary = await appWindow.primaryMonitor();
    if (!primary) return;
    const position = await appWindow.outerPosition();
    if (deps.getMode() === "away" || active || preparing || selected !== stage.profile()) return;
    if (preview) stage.applyProfile(preview, options.automatic ? AUTOMATIC_AWAY_MESSAGE : undefined);
    stage.setScene(loaded);
    // Use the effective scene, including neutral automatic away and one-off previews.
    void deps.returnAnimation.prepare(profile);
    deps.closeContextMenu();
    scene.dataset.awayStoryStatic = "false";
    scene.dataset.awayStorySign = "false";
    reminders.pauseVisible();
    returnMode = deps.getMode() as DesktopMode;
    originalPosition = position;
    cycle.pause();

    preparing = true;
    scene.dataset.transitioning = "true";
    if (stage.hasScene()) stage.showSceneFrame(0);
    let baselineIdleMs = initialIdleMs;
    if (baselineIdleMs === null && deps.hasWakeConsent()) {
      try {
        baselineIdleMs = await deps.readIdleMs();
      } catch {
        baselineIdleMs = null;
      }
    }
    lastIdleMs = baselineIdleMs;

    try {
      await appWindow.showAway(primary, "transition");
    } catch {
      await cancel();
      return;
    }

    preparing = false;
    active = true;
    if (stage.hasScene()) {
      // Built-in scenes are wakeable from the start, even while the curtain moves.
      await finish();
    } else {
      stage.playStoryboard(() => active, () => void finish());
    }
  }

  async function finish(): Promise<void> {
    if (!active) return;
    const primary = await appWindow.primaryMonitor();
    if (!primary) {
      await cancel();
      return;
    }
    const position = originalPosition;
    active = false;
    preparing = true;
    lastIdleMs = null;
    originalPosition = null;
    await enter(position);
    if (deps.getMode() !== "away") {
      await cancel();
      return;
    }
    preparing = false;
    // Without away-hold art the plain sign of the away screen is shown instead.
    scene.dataset.awayStoryStatic = String(stage.hasHold());
    scene.dataset.transitioning = "false";
    scene.dataset.awayStorySign = String(stage.holdShowsSign());
    stage.playHold(() => deps.getMode() === "away");
  }

  async function cancel(): Promise<void> {
    if (!active && !preparing) return;
    active = false;
    preparing = false;
    clearPlayback();
    deps.returnAnimation.stop();
    stage.stopStoryboard();
    lastIdleMs = null;
    scene.dataset.transitioning = "false";
    scene.dataset.awayStorySign = "false";
    scene.dataset.awayStoryStatic = "false";
    const position = originalPosition;
    originalPosition = null;
    await appWindow.placeDesktopWindow(position);
    cycle.resume();
    deps.renderMode(deps.getMode());
    reminders.showPending();
  }

  async function enter(positionBeforeTransition: WindowPosition | null = null): Promise<void> {
    const primary = await appWindow.primaryMonitor();
    if (!primary) return;

    reminders.pauseVisible();
    cycle.pause();
    const mode = deps.getMode();
    returnMode = mode === "away" ? returnMode : mode;
    savedPosition = positionBeforeTransition ?? await appWindow.outerPosition();
    deps.renderMode("away");
    wakeAfter = Date.now() + 700;
    const wakeEnabled = deps.hasWakeConsent();
    deps.hint.textContent = wakeEnabled
      ? "移動滑鼠或按任意鍵回來 · 右鍵結束暫離"
      : "隱私喚回已關閉，請按右鍵或 Esc 結束暫離";
    setKeyListener(true);
    setWakeListeners(wakeEnabled);
    await appWindow.showAway(primary, "away");
  }

  async function leave(nextMode: DesktopMode = returnMode): Promise<void> {
    if (deps.getMode() !== "away") return;
    // Asked again while the return plays (right click, Esc, the tray): skip the rest.
    if (skipReturn) {
      skipReturn();
      return;
    }
    // Only Esc and right click are heard during the return, to skip it.
    setWakeListeners(false);
    wakeAfter = Number.POSITIVE_INFINITY;
    const art = deps.returnAnimation.take();
    if (art) {
      scene.dataset.awayReturning = "true";
      scene.dataset.awayStoryStatic = "true";
      await new Promise<void>((resolve) => {
        skipReturn = resolve;
        stage.playReturn(art, resolve);
      });
      skipReturn = null;
      scene.dataset.awayReturning = "false";
    }
    clearPlayback();
    setKeyListener(false);
    scene.dataset.awayStoryStatic = "false";
    scene.dataset.awayStorySign = "false";
    deps.renderMode(nextMode);
    const restoring = appWindow.restoreDesktop(savedPosition);
    cycle.resume();
    reminders.showPending();
    await restoring;
  }

  function handlePointerMove(): void {
    if (deps.getMode() === "away" && Date.now() >= wakeAfter) void leave();
  }

  // With consent any key wakes the pet; without it only Esc, a deliberate
  // request to come back rather than activity, ends away (as right-click does).
  function handleKeydown(event: KeyboardEvent): void {
    if (deps.getMode() !== "away" || ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
    if (!wakeListenersActive && event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void leave();
  }

  /** Whether any mouse or key input ends away (activity wake consent). */
  function setWakeListeners(enabled: boolean): void {
    if (enabled === wakeListenersActive) return;
    wakeListenersActive = enabled;
    if (enabled) window.addEventListener("pointermove", handlePointerMove);
    else window.removeEventListener("pointermove", handlePointerMove);
  }

  function setKeyListener(enabled: boolean): void {
    if (enabled === keyListenerActive) return;
    keyListenerActive = enabled;
    if (enabled) window.addEventListener("keydown", handleKeydown, true);
    else window.removeEventListener("keydown", handleKeydown, true);
  }

  return {
    /** The transition has started but is not yet playing on screen. */
    isPreparing: (): boolean => preparing,
    /** The transition is playing and can be cancelled by input. */
    isTransitionActive: (): boolean => active,
    isTransitioning: (): boolean => active || preparing,
    /** The return plays on the away screen; the pet is not back on the desktop yet. */
    isReturning: (): boolean => skipReturn !== null,
    begin,
    cancel,
    leave,
    setWakeListeners,

    /** Cancels the playing transition once the idle time drops, i.e. on new input. */
    async noteTransitionIdle(idleMs: number): Promise<void> {
      if (lastIdleMs !== null && idleMs < lastIdleMs) {
        await cancel();
        return;
      }
      lastIdleMs = idleMs;
    },

    /** Forgets the idle time seen so far (after the window was hidden). */
    resetIdleBaseline(): void {
      lastIdleMs = null;
    },
  };
}
