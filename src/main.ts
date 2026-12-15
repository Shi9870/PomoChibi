/// <reference types="vite/client" />
import { invoke } from "@tauri-apps/api/core";
import { createAwayFlow } from "./awayFlow";
import { storedAwayProfile } from "./awayProfile";
import { createAwayStage } from "./awayStage";
import { createContextMenu } from "./contextMenu";
import { createCycle } from "./cycle";
import { createDesktopPlayer, loadDesktopFrame, loadDesktopFrames, reminderDurationMs, stateLabels, type DesktopPlayer, type DesktopState } from "./desktopPet";
import { createDevMenu } from "./devMenu";
import { createIdleMonitor, forgetLegacyConsent, hasActivityWakeConsent } from "./idleMonitor";
import { createReminders } from "./reminders";
import { createSettings } from "./settings";
import { createStateControls } from "./stateControls";
import type { Mode } from "./types";
import { createWindowManager } from "./windowManager";

// Entry point: owns the current mode and the desktop pet, and wires the
// feature modules together.
const scene = document.querySelector<HTMLElement>("#scene")!;
const stateName = document.querySelector<HTMLElement>("#state-name")!;
const stateControls = document.querySelector<HTMLElement>(".state-controls")!;
const cycleTimer = document.querySelector<HTMLElement>("#cycle-timer")!;
const speech = document.querySelector<HTMLElement>("#speech")!;
const petCanvas = document.querySelector<HTMLCanvasElement>("#pet-canvas")!;
const petContext = petCanvas.getContext("2d", { alpha: true })!;
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

const copy: Record<Mode, { label: string; speech: string }> = {
  focus: { label: "專注中", speech: "一起安靜專注吧。" },
  rest: { label: "休息中", speech: "喝口水，伸展一下。" },
  away: { label: "暫離中", speech: "主人暫離中" },
};

let mode: Mode = "focus";
let desktopPlayer: DesktopPlayer | null = null;

const currentMode = (): Mode => mode;
const readIdleMs = (): Promise<number> => invoke<number>("get_idle_duration_ms");

const appWindow = createWindowManager(() => {
  if (mode === "away") return "away";
  return away.isTransitioning() ? "transition" : "desktop";
}, () => petCanvas.getBoundingClientRect());

const cycle = createCycle({
  timer: cycleTimer,
  getMode: currentMode,
  renderMode,
  showPendingReminders: () => reminders.showPending(),
  pauseVisibleReminder: () => reminders.pauseVisible(),
});

const reminders = createReminders({
  scene,
  speech,
  // Reminders wait while away and, during a cycle, until the rest phase.
  canShow: () => mode !== "away" && !away.isTransitioning() && (!cycle.isActive() || mode === "rest"),
  idleSpeech: () => (mode === "away" ? "" : copy[mode].speech),
  onChange: updateDesktopAnimation,
  durationMs: () => reminderDurationMs(desktopStateNow()),
});

const stateControlsUi = createStateControls(scene, stateControls, petCanvas);

const stage = createAwayStage({
  scene,
  message: document.querySelector<HTMLElement>("#away-message")!,
  art: document.querySelector<SVGElement>(".away-art")!,
  sprite: document.querySelector<HTMLElement>("#away-story-sprite")!,
  canvas: document.querySelector<HTMLCanvasElement>("#away-story-frame")!,
  signMessage: document.querySelector<HTMLElement>("#away-story-message")!,
});

const away = createAwayFlow({
  scene,
  hint: document.querySelector<HTMLElement>(".away-hint")!,
  speech,
  appWindow,
  stage,
  cycle,
  reminders,
  getMode: currentMode,
  renderMode,
  hasWakeConsent: hasActivityWakeConsent,
  readIdleMs,
  closeContextMenu: () => menu.close(),
  // The developer menu can preview another profile; put the saved one back.
  onPlaybackCleared: import.meta.env.DEV ? () => stage.applyProfile(storedAwayProfile()) : undefined,
});

const idle = createIdleMonitor({
  isWindowVisible: () => appWindow.isVisible(),
  readIdleMs,
  getMode: currentMode,
  away,
});

const settings = createSettings({
  appWindow,
  closeContextMenu: () => menu.close(),
  getMode: currentMode,
  cycle,
  reminders,
  stage,
  away,
  idle,
});

const menu = createContextMenu({
  element: document.querySelector<HTMLElement>("#context-menu")!,
  scene,
  appWindow,
  away,
  getMode: currentMode,
  setMode,
  isCycleActive: () => cycle.isActive(),
  hasWakeConsent: hasActivityWakeConsent,
  openSettings: () => settings.openHome(),
  devMenu: import.meta.env.DEV
    ? createDevMenu({
      reminders,
      cycle,
      away,
      getMode: currentMode,
      setMode,
      canSkipRest: () => desktopStateNow() === "rest" && desktopPlayer !== null && !reducedMotionQuery.matches,
      skipRest: () => desktopPlayer?.nextRest?.(),
    })
    : undefined,
});

function renderMode(nextMode: Mode): void {
  mode = nextMode;
  scene.dataset.mode = nextMode;
  stateName.textContent = copy[nextMode].label;
  speech.textContent = nextMode === "away" ? "" : reminders.activeText() ?? copy[nextMode].speech;
  document.querySelectorAll<HTMLButtonElement>("[data-state]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.state === nextMode));
    button.disabled = cycle.isActive();
  });
  updateDesktopAnimation();
}

async function setMode(nextMode: Mode): Promise<void> {
  if (away.isTransitioning()) return;
  if (cycle.isActive() && nextMode !== "away") return;
  menu.close();
  if (nextMode === "away") {
    if (mode !== "away") await away.begin();
    return;
  }
  if (mode === "away") {
    await away.leave(nextMode);
    return;
  }
  renderMode(nextMode);
  reminders.showPending();
}

// The desktop pet shows the reminder action while a reminder is visible,
// otherwise the current mode's animation (desktop-v5 frames, see desktopPet.ts).
function desktopStateNow(): DesktopState {
  if (mode === "away") return "hidden";
  const activeIds = reminders.activeIds();
  const water = activeIds.includes("water");
  const movement = activeIds.includes("movement");
  if (water && movement) return "water movement";
  if (water) return "water";
  if (movement) return "movement";
  return mode === "rest" ? "rest" : "focus";
}

function updateDesktopAnimation(): void {
  const state = desktopStateNow();
  if (state !== "hidden") petCanvas.setAttribute("aria-label", stateLabels[state]);
  desktopPlayer?.play(state);
}

function drawPetFrame(frame: ImageBitmap): void {
  petContext.clearRect(0, 0, petCanvas.width, petCanvas.height);
  petContext.drawImage(frame, 0, 0);
}

void loadDesktopFrames(loadDesktopFrame, (frame) => {
  if (desktopStateNow() === "focus" && !away.isTransitioning()) {
    drawPetFrame(frame);
  }
})
  .then((frames) => {
    desktopPlayer = createDesktopPlayer(frames, drawPetFrame, { reducedMotion: () => reducedMotionQuery.matches });
    updateDesktopAnimation();
  })
  .catch((error: unknown) => {
    console.error("Desktop pet frames failed to load", error);
    speech.textContent = "角色素材載入失敗，請重新啟動。";
  });

petCanvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || mode === "away") return;
  event.preventDefault();
  void appWindow.startDragging();
});

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-state]")) {
  button.addEventListener("click", () => {
    const nextMode = button.dataset.state as Mode | undefined;
    if (nextMode) void setMode(nextMode);
  });
}

async function start(): Promise<void> {
  forgetLegacyConsent();
  idle.loadThreshold();
  renderMode("focus");
  cycle.loadSettings();
  reminders.loadSettings();
  stage.applyProfile(storedAwayProfile());
  await appWindow.initialize();
  stateControlsUi.startAutoHide();
  if (hasActivityWakeConsent()) idle.start();
  await appWindow.watchMonitors();
}

void start();
