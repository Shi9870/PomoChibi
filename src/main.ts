/// <reference types="vite/client" />
import { invoke } from "@tauri-apps/api/core";
import { createAwayFlow } from "./awayFlow";
import { storedAwayProfile } from "./awayProfile";
import { createAwayStage } from "./awayStage";
import { createContextMenu } from "./contextMenu";
import { createCycle } from "./cycle";
import { createDesktopPlayer, loadDesktopFrames, MIN_REMINDER_MS, reminderDurationMs, stateLabels, type DesktopPlayer, type DesktopState } from "./desktopPet";
import { createDevMenu } from "./devMenu";
import { createIdleMonitor, forgetLegacyConsent, hasActivityWakeConsent } from "./idleMonitor";
import { canShowReminder, desktopStateFor, modeChange, modeCopy, speechFor } from "./modes";
import { createFrameLoader, loadPack, type Pack } from "./pack";
import { createReminders } from "./reminders";
import { createSettings } from "./settings";
import { createStateControls } from "./stateControls";
import type { DesktopMode, Mode } from "./types";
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

let mode: Mode = "focus";
let desktopPlayer: DesktopPlayer | null = null;

// The character pack (built-in Ryder for now). index.html preloads its
// manifest and first frame, so loading it adds no extra round trip.
const PACK_URL = "/packs/ryder/";
let pack: Pack | null = null;
const packReady = loadPack(PACK_URL).then((loaded) => (pack = loaded));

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
  canShow: () => canShowReminder(mode, away.isTransitioning(), cycle.isActive()),
  idleSpeech: () => speechFor(mode, null),
  onChange: updateDesktopAnimation,
  durationMs: () => (pack ? reminderDurationMs(pack, desktopStateNow()) : MIN_REMINDER_MS),
});

const stateControlsUi = createStateControls(scene, stateControls, petCanvas);

const stage = createAwayStage({
  scene,
  message: document.querySelector<HTMLElement>("#away-message")!,
  art: document.querySelector<SVGElement>(".away-art")!,
  sprite: document.querySelector<HTMLElement>("#away-story-sprite")!,
  canvas: document.querySelector<HTMLCanvasElement>("#away-story-frame")!,
  signMessage: document.querySelector<HTMLElement>("#away-story-message")!,
}, () => packReady);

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
  stateName.textContent = modeCopy[nextMode].label;
  speech.textContent = speechFor(nextMode, reminders.activeText());
  document.querySelectorAll<HTMLButtonElement>("[data-state]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.state === nextMode));
    // Disabled exactly when setMode would refuse it: during a cycle that is
    // focus and rest (the cycle switches those), but going away still works.
    const target = button.dataset.state as Mode;
    button.disabled = modeChange(nextMode, target, false, cycle.isActive()) === "ignore";
  });
  updateDesktopAnimation();
}

async function setMode(nextMode: Mode): Promise<void> {
  const change = modeChange(mode, nextMode, away.isTransitioning(), cycle.isActive());
  if (change === "ignore") return;
  menu.close();
  if (change === "begin-away") {
    await away.begin();
  } else if (change === "leave-away") {
    await away.leave(nextMode as DesktopMode);
  } else if (change === "switch") {
    renderMode(nextMode);
    reminders.showPending();
  }
}

// desktop-v5 frames, see desktopPet.ts.
function desktopStateNow(): DesktopState {
  return desktopStateFor(mode, reminders.activeIds());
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

void packReady
  .then(async (loaded) => {
    const frames = await loadDesktopFrames(loaded, createFrameLoader(loaded), (frame) => {
      if (desktopStateNow() === "focus" && !away.isTransitioning()) {
        drawPetFrame(frame);
      }
    });
    desktopPlayer = createDesktopPlayer(loaded, frames, drawPetFrame, { reducedMotion: () => reducedMotionQuery.matches });
    updateDesktopAnimation();
  })
  .catch((error: unknown) => {
    console.error("Character pack failed to load", error);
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
