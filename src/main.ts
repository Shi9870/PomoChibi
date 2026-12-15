/// <reference types="vite/client" />
import { invoke } from "@tauri-apps/api/core";
import { createWindowManager, type WindowPosition } from "./windowManager";

import { drawScene, frameSize, loadScene, playScene, sceneNotes, type AwayScene, type SceneId } from "./awayScenes";
import { createDesktopPlayer, loadDesktopFrame, loadDesktopFrames, reminderDurationMs, stateLabels, type DesktopPlayer, type DesktopState } from "./desktopPet";
import { createCycle } from "./cycle";
import { createReminders } from "./reminders";
import { createStateControls } from "./stateControls";
import type { DesktopMode, Mode, ReminderId } from "./types";

type AwayProfileId = "default" | SceneId;
type AwayStoryAnchor = "left" | "right" | "bottom";
type AwayStoryStep = { frame: number; anchor: AwayStoryAnchor; durationMs: number; scale?: number; showSign?: boolean; visible?: boolean };

const AWAY_MESSAGE_STORAGE_KEY = "pomo-chibi.away-message.v1";
const AWAY_PROFILE_STORAGE_KEY = "pomo-chibi.away-profile.v1";
const ACTIVITY_WAKE_CONSENT_KEY = "pomo-chibi.activity-wake-consent.v2";
const LEGACY_ACTIVITY_WAKE_CONSENT_KEY = "pomo-chibi.activity-wake-consent.v1";
const IDLE_THRESHOLD_STORAGE_KEY = "pomo-chibi.idle-threshold-minutes.v1";
const IDLE_CHECK_INTERVAL_MS = 1000;
const AWAY_STORY_COLUMNS = 8;
const AWAY_STORY_ROWS = 3;
const AWAY_STORY_FRAME_COUNT = AWAY_STORY_COLUMNS * AWAY_STORY_ROWS;
const AWAY_STORY_SEQUENCE: AwayStoryStep[] = [
  { frame: 0, anchor: "left", durationMs: 260, scale: 1 },
  { frame: 1, anchor: "left", durationMs: 300, scale: 1 },
  { frame: 2, anchor: "left", durationMs: 300, scale: 1 },
  { frame: 3, anchor: "left", durationMs: 250, scale: 1 },
  { frame: 4, anchor: "left", durationMs: 180, scale: 1 },
  { frame: 5, anchor: "left", durationMs: 180, scale: 1 },
  { frame: 6, anchor: "left", durationMs: 320, scale: 1 },
  { frame: 6, anchor: "left", durationMs: 160, visible: false },
  { frame: 9, anchor: "right", durationMs: 260, scale: 1 },
  { frame: 10, anchor: "right", durationMs: 300, scale: 1 },
  { frame: 11, anchor: "right", durationMs: 300, scale: 1 },
  { frame: 12, anchor: "right", durationMs: 250, scale: 1 },
  { frame: 13, anchor: "right", durationMs: 360, scale: 1 },
  { frame: 14, anchor: "right", durationMs: 320, scale: 1 },
  { frame: 15, anchor: "right", durationMs: 240, scale: 1 },
  { frame: 15, anchor: "right", durationMs: 160, visible: false },
  { frame: 16, anchor: "bottom", durationMs: 260, scale: 1 },
  { frame: 17, anchor: "bottom", durationMs: 300, scale: 1 },
  { frame: 18, anchor: "bottom", durationMs: 360, scale: 1 },
  { frame: 19, anchor: "bottom", durationMs: 380, scale: 1 },
  { frame: 20, anchor: "bottom", durationMs: 420, scale: 1, showSign: true },
  { frame: 21, anchor: "bottom", durationMs: 2220, scale: 1, showSign: true },
];
const DEFAULT_AWAY_MESSAGE = "主人暫離中";
const scene = document.querySelector<HTMLElement>("#scene")!;
const stateName = document.querySelector<HTMLElement>("#state-name")!;
const stateControls = document.querySelector<HTMLElement>(".state-controls")!;
const cycleTimer = document.querySelector<HTMLElement>("#cycle-timer")!;
const speech = document.querySelector<HTMLElement>("#speech")!;
const contextMenu = document.querySelector<HTMLElement>("#context-menu")!;
const awayMessage = document.querySelector<HTMLElement>("#away-message")!;
const awayHint = document.querySelector<HTMLElement>(".away-hint")!;
const awayArt = document.querySelector<SVGElement>(".away-art")!;
const awayStorySprite = document.querySelector<HTMLElement>("#away-story-sprite")!;
const awayStoryCanvas = document.querySelector<HTMLCanvasElement>("#away-story-frame")!;
const awayStoryContext = awayStoryCanvas.getContext("2d", { alpha: true })!;
const awayStoryMessage = document.querySelector<HTMLElement>("#away-story-message")!;
// Each storyboard frame is cut into its own bitmap once, so drawing and scaling a
// frame can never sample pixels from the neighbouring cell of the sheet.
let activeScene: AwayScene | null = null;
let stopScene: (() => void) | null = null;
let awayStoryFrames: ImageBitmap[] = [];
let awayStoryCurrentStep: AwayStoryStep | null = null;
let awayStoryImageReady: Promise<void> | undefined;

async function loadAwayStory(): Promise<void> {
  const image = new Image();
  image.src = "/assets/away/default.png";
  await image.decode();
  const width = Math.floor(image.naturalWidth / AWAY_STORY_COLUMNS);
  const height = Math.floor(image.naturalHeight / AWAY_STORY_ROWS);
  awayStoryFrames = await Promise.all(
    Array.from({ length: AWAY_STORY_FRAME_COUNT }, (_, frame) =>
      createImageBitmap(image, (frame % AWAY_STORY_COLUMNS) * width,
        Math.floor(frame / AWAY_STORY_COLUMNS) * height, width, height),
    ),
  );
}

window.addEventListener("resize", () => {
  if (awayStoryCurrentStep && awayStorySprite.getClientRects().length > 0) showAwayStoryStep(awayStoryCurrentStep);
});
const petCanvas = document.querySelector<HTMLCanvasElement>("#pet-canvas")!;
const petContext = petCanvas.getContext("2d", { alpha: true })!;
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
let desktopPlayer: DesktopPlayer | null = null;
const awaySettings = document.querySelector<HTMLDialogElement>("#away-settings")!;
const awaySettingsForm = document.querySelector<HTMLFormElement>("#away-settings-form")!;
const awayProfileSelect = document.querySelector<HTMLSelectElement>("#away-profile-select")!;
const awayMessageInput = document.querySelector<HTMLInputElement>("#away-message-input")!;
const awayMessageCount = document.querySelector<HTMLElement>("#away-message-count")!;
const awayMessageEditor = document.querySelector<HTMLElement>("#away-message-editor")!;
const awayProfileNote = document.querySelector<HTMLElement>("#away-profile-note")!;
const privacySettings = document.querySelector<HTMLDialogElement>("#privacy-settings")!;
const privacySettingsForm = document.querySelector<HTMLFormElement>("#privacy-settings-form")!;
const activityWakeConsent = document.querySelector<HTMLInputElement>("#activity-wake-consent")!;
const idleThresholdInput = document.querySelector<HTMLInputElement>("#activity-idle-threshold")!;
const settingsHomeDialog = document.querySelector<HTMLDialogElement>("#settings-home")!;
const cycleSettings = document.querySelector<HTMLDialogElement>("#cycle-settings")!;
const cycleSettingsForm = document.querySelector<HTMLFormElement>("#cycle-settings-form")!;
const focusDurationInput = document.querySelector<HTMLInputElement>("#focus-duration")!;
const restDurationInput = document.querySelector<HTMLInputElement>("#rest-duration")!;
const cycleToggle = document.querySelector<HTMLButtonElement>("#cycle-toggle")!;
const cycleSoundEnabledInput = document.querySelector<HTMLInputElement>("#cycle-sound-enabled")!;
const cycleSoundVolumeInput = document.querySelector<HTMLInputElement>("#cycle-sound-volume")!;
const cycleSoundVolumeLabel = document.querySelector<HTMLOutputElement>("#cycle-sound-volume-label")!;
const cycleSoundPreview = document.querySelector<HTMLButtonElement>("#cycle-sound-preview")!;
const reminderSettingsDialog = document.querySelector<HTMLDialogElement>("#reminder-settings")!;
const reminderSettingsForm = document.querySelector<HTMLFormElement>("#reminder-settings-form")!;
const waterReminderEnabled = document.querySelector<HTMLInputElement>("#water-reminder-enabled")!;
const waterReminderInterval = document.querySelector<HTMLInputElement>("#water-reminder-interval")!;
const movementReminderEnabled = document.querySelector<HTMLInputElement>("#movement-reminder-enabled")!;
const movementReminderInterval = document.querySelector<HTMLInputElement>("#movement-reminder-interval")!;

let mode: Mode = "focus";
let returnMode: DesktopMode = "focus";
let savedPosition: WindowPosition | null = null;
let wakeAfter = Number.POSITIVE_INFINITY;
let awayWakeListenersActive = false;
let idleThresholdMinutes: number | null = null;
let idleMonitorInterval = 0;
let idleMonitoringStartedAt = 0;
let idleMonitorWasVisible = true;
let idleCheckInFlight = false;
let awayTransitionPreparing = false;
let awayTransitionActive = false;
let awayTransitionTimer = 0;
let transitionLastIdleMs: number | null = null;
let transitionOriginalPosition: WindowPosition | null = null;
let pendingSettingsPage: string | null = null;

const appWindow = createWindowManager(() => {
  if (mode === "away") return "away";
  return awayTransitionPreparing || awayTransitionActive ? "transition" : "desktop";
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
  canShow: () => mode !== "away" && !awayTransitionActive && !awayTransitionPreparing && (!cycle.isActive() || mode === "rest"),
  idleSpeech: () => (mode === "away" ? "" : copy[mode].speech),
  onChange: updateDesktopAnimation,
  durationMs: () => reminderDurationMs(desktopStateNow()),
});

const stateControlsUi = createStateControls(scene, stateControls, petCanvas);

const copy: Record<Mode, { label: string; speech: string }> = {
  focus: { label: "專注中", speech: "一起安靜專注吧。" },
  rest: { label: "休息中", speech: "喝口水，伸展一下。" },
  away: { label: "暫離中", speech: "主人暫離中" },
};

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

function currentMode(): Mode {
  return mode;
}

function openCycleSettings(): void {
  closeContextMenu();
  const settings = cycle.settings();
  focusDurationInput.value = String(settings.focusMinutes);
  restDurationInput.value = String(settings.restMinutes);
  cycleSoundEnabledInput.checked = settings.soundEnabled;
  cycleSoundVolumeInput.value = String(settings.soundVolumePercent);
  updateCycleSoundVolumeLabel();
  cycleToggle.textContent = cycle.isActive() ? "停止循環" : "開始循環";
  void appWindow.setFocusable(true).then(() => {
    cycleSettings.showModal();
    focusDurationInput.focus();
  });
}

function saveCycleSettings(): boolean {
  if (!cycleSettingsForm.reportValidity()) return false;
  cycle.saveSettings({
    focusMinutes: Number(focusDurationInput.value),
    restMinutes: Number(restDurationInput.value),
    soundEnabled: cycleSoundEnabledInput.checked,
    soundVolumePercent: Number(cycleSoundVolumeInput.value),
  });
  return true;
}

function closeCycleSettings(): void {
  if (cycleSettings.open) cycleSettings.close();
  void appWindow.setFocusable(false);
}

function reminderInputPair(id: ReminderId): { enabled: HTMLInputElement; interval: HTMLInputElement } {
  return id === "water"
    ? { enabled: waterReminderEnabled, interval: waterReminderInterval }
    : { enabled: movementReminderEnabled, interval: movementReminderInterval };
}

function updateReminderInputs(id: ReminderId): void {
  const inputs = reminderInputPair(id);
  inputs.interval.disabled = !inputs.enabled.checked;
}

function openReminderSettings(): void {
  closeContextMenu();
  const settings = reminders.settings();
  waterReminderEnabled.checked = settings.water.enabled;
  waterReminderInterval.value = String(settings.water.intervalMinutes);
  movementReminderEnabled.checked = settings.movement.enabled;
  movementReminderInterval.value = String(settings.movement.intervalMinutes);
  updateReminderInputs("water");
  updateReminderInputs("movement");
  void appWindow.setFocusable(true).then(() => {
    reminderSettingsDialog.showModal();
    waterReminderEnabled.focus();
  });
}

function closeReminderSettings(): void {
  if (reminderSettingsDialog.open) reminderSettingsDialog.close();
  void appWindow.setFocusable(false);
}

function saveReminderSettings(): boolean {
  if (!reminderSettingsForm.reportValidity()) return false;
  reminders.saveSettings({
    water: { enabled: waterReminderEnabled.checked, intervalMinutes: Number(waterReminderInterval.value) },
    movement: { enabled: movementReminderEnabled.checked, intervalMinutes: Number(movementReminderInterval.value) },
  });
  return true;
}

function updateCycleSoundVolumeLabel(): void {
  cycleSoundVolumeLabel.textContent = `${Number(cycleSoundVolumeInput.value)}%`;
}

function updateAwayMessageCount(): void {
  const characters = Array.from(awayMessageInput.value).slice(0, 20);
  awayMessageInput.value = characters.join("");
  awayMessageCount.textContent = `${characters.length} / 20`;
}

function normalizeAwayProfile(profile: string | null): AwayProfileId {
  return profile === "bathing" || profile === "eating" || profile === "cooking" ? profile : "default";
}

function getDefaultAwayMessage(): string {
  return Array.from(localStorage.getItem(AWAY_MESSAGE_STORAGE_KEY) ?? DEFAULT_AWAY_MESSAGE)
    .slice(0, 20)
    .join("");
}

function updateAwayProfileEditor(): void {
  const profile = normalizeAwayProfile(awayProfileSelect.value);
  const isDefault = profile === "default";
  awayMessageEditor.hidden = !isDefault;
  awayMessageInput.disabled = !isDefault;
  awayProfileNote.hidden = isDefault;
  awayProfileNote.textContent = isDefault ? "" : sceneNotes[profile];
  if (isDefault) {
    awayMessageInput.value = getDefaultAwayMessage();
    updateAwayMessageCount();
  }
}

function applyAwayProfile(profile: AwayProfileId): void {
  scene.dataset.awayProfile = profile;
  awayMessage.textContent = profile === "default" ? getDefaultAwayMessage() : "";
  const description = profile === "default" ? awayMessage.textContent : sceneNotes[profile];
  awayArt.setAttribute("aria-label", description);
  awayStorySprite.setAttribute("aria-label", description);
}

function openAwaySettings(): void {
  closeContextMenu();
  awayProfileSelect.value = normalizeAwayProfile(localStorage.getItem(AWAY_PROFILE_STORAGE_KEY));
  updateAwayProfileEditor();
  void appWindow.setFocusable(true).then(() => {
    awaySettings.showModal();
    (awayMessageInput.disabled ? awayProfileSelect : awayMessageInput).focus();
  });
}

function closeAwaySettings(): void {
  if (awaySettings.open) awaySettings.close();
  void appWindow.setFocusable(false);
}

function hasActivityWakeConsent(): boolean {
  return localStorage.getItem(ACTIVITY_WAKE_CONSENT_KEY) === "true";
}

function updateIdleThresholdInput(): void {
  idleThresholdInput.disabled = !activityWakeConsent.checked;
}

function loadPrivacySettings(): void {
  activityWakeConsent.checked = hasActivityWakeConsent();
  const savedThreshold = Number(localStorage.getItem(IDLE_THRESHOLD_STORAGE_KEY));
  idleThresholdMinutes = Number.isInteger(savedThreshold) && savedThreshold >= 1 && savedThreshold <= 240
    ? savedThreshold
    : null;
  idleThresholdInput.value = idleThresholdMinutes === null ? "" : String(idleThresholdMinutes);
  updateIdleThresholdInput();
}

function startIdleMonitoring(): void {
  window.clearInterval(idleMonitorInterval);
  idleMonitorInterval = 0;
  if (!hasActivityWakeConsent() || idleThresholdMinutes === null) return;
  idleMonitoringStartedAt = Date.now();
  idleMonitorWasVisible = true;
  idleMonitorInterval = window.setInterval(() => void pollIdleActivity(), IDLE_CHECK_INTERVAL_MS);
}

function stopIdleMonitoring(): void {
  window.clearInterval(idleMonitorInterval);
  idleMonitorInterval = 0;
  idleMonitoringStartedAt = 0;
  if (awayTransitionActive || awayTransitionPreparing) void cancelAwayTransition();
}

async function pollIdleActivity(): Promise<void> {
  if (idleCheckInFlight || !hasActivityWakeConsent() || idleThresholdMinutes === null) return;
  idleCheckInFlight = true;
  try {
    const visible = await appWindow.isVisible();
    if (!visible) {
      idleMonitorWasVisible = false;
      idleMonitoringStartedAt = Date.now();
      return;
    }
    if (!idleMonitorWasVisible) {
      idleMonitorWasVisible = true;
      idleMonitoringStartedAt = Date.now();
      transitionLastIdleMs = null;
      return;
    }
    if (mode === "away" && !awayTransitionActive && !awayTransitionPreparing) return;
    if (awayTransitionPreparing) return;

    const idleDurationMs = await invoke<number>("get_idle_duration_ms");
    if (!Number.isFinite(idleDurationMs) || idleDurationMs < 0) return;

    if (awayTransitionActive) {
      if (transitionLastIdleMs !== null && idleDurationMs < transitionLastIdleMs) {
        await cancelAwayTransition();
        return;
      }
      transitionLastIdleMs = idleDurationMs;
      return;
    }

    if (mode === "away" || Date.now() - idleMonitoringStartedAt < idleThresholdMinutes * 60_000) return;
    if (idleDurationMs >= idleThresholdMinutes * 60_000) await beginAwayTransition(idleDurationMs);
  } catch {
    // Fail closed: API errors never trigger automatic away.
  } finally {
    idleCheckInFlight = false;
  }
}

async function beginAwayTransition(initialIdleMs: number | null = null, preview?: AwayProfileId): Promise<void> {
  if (mode === "away" || awayTransitionActive || awayTransitionPreparing) return;
  const selected = normalizeAwayProfile(scene.dataset.awayProfile ?? null);
  const profile = import.meta.env.DEV && preview ? preview : selected;
  let loaded: AwayScene | null = null;
  try {
    if (profile === "default") {
      awayStoryImageReady ??= loadAwayStory();
      await awayStoryImageReady;
    } else {
      loaded = await loadScene(profile);
    }
  } catch {
    if (profile === "default") awayStoryImageReady = undefined;
    speech.textContent = "暫離動畫載入失敗，請重新嘗試。";
    return;
  }
  const primary = await appWindow.primaryMonitor();
  if (!primary) return;
  const position = await appWindow.outerPosition();
  if (currentMode() === "away" || awayTransitionActive || awayTransitionPreparing ||
      selected !== scene.dataset.awayProfile) return;
  if (import.meta.env.DEV && preview) applyAwayProfile(preview);
  activeScene = loaded;
  closeContextMenu();
  scene.dataset.awayStoryStatic = "false";
  scene.dataset.awayStorySign = "false";
  reminders.pauseVisible();
  returnMode = mode;
  transitionOriginalPosition = position;
  cycle.pause();

  awayTransitionPreparing = true;
  scene.dataset.transitioning = "true";
  if (activeScene) showSceneFrame(0);
  let baselineIdleMs = initialIdleMs;
  if (baselineIdleMs === null && hasActivityWakeConsent()) {
    try {
      baselineIdleMs = await invoke<number>("get_idle_duration_ms");
    } catch {
      baselineIdleMs = null;
    }
  }
  transitionLastIdleMs = baselineIdleMs;

  try {
    await appWindow.showAway(primary, "transition");
  } catch {
    await cancelAwayTransition();
    return;
  }

  awayTransitionPreparing = false;
  awayTransitionActive = true;
  if (activeScene) {
    // Built-in scenes are wakeable from the start, even while the curtain moves.
    await finishAwayTransition();
  } else {
    playAwayStoryboard();
  }
}

// Pixel-art rendering (spec v0.2, section 5): the frame is enlarged by the
// largest whole-number factor that fits the screen, with nearest-neighbour
// sampling, so every source pixel becomes an equal square block. The frame is
// pinned to the bottom edge (and to the left/right edge for side peeks) so the
// cut edges of the art sit on the screen edge; spare space stays transparent at
// the top.
function showAwayStoryStep(step: AwayStoryStep): void {
  awayStoryCurrentStep = step;
  const bitmap = awayStoryFrames[step.frame];
  const pixelRatio = window.devicePixelRatio || 1;
  const viewportWidth = Math.round(window.innerWidth * pixelRatio);
  const viewportHeight = Math.round(window.innerHeight * pixelRatio);
  const frameWidth = activeScene ? frameSize : bitmap?.width ?? 1;
  const frameHeight = activeScene ? frameSize : bitmap?.height ?? 1;
  const integerScale = Math.max(1, Math.floor(Math.min(viewportWidth / frameWidth, viewportHeight / frameHeight)));
  const width = frameWidth * integerScale;
  const height = frameHeight * integerScale;
  if (awayStoryCanvas.width !== width || awayStoryCanvas.height !== height) {
    awayStoryCanvas.width = width;
    awayStoryCanvas.height = height;
  }
  awayStoryContext.clearRect(0, 0, width, height);
  if (activeScene) {
    drawScene(awayStoryContext, activeScene, step.frame);
  } else if (bitmap) {
    awayStoryContext.imageSmoothingEnabled = false;
    awayStoryContext.drawImage(bitmap, 0, 0, width, height);
  }

  awayStorySprite.style.opacity = String(step.visible === false ? 0 : 1);
  awayStorySprite.style.width = `${width / pixelRatio}px`;
  awayStorySprite.style.height = `${height / pixelRatio}px`;
  awayStorySprite.style.top = "auto";
  awayStorySprite.style.bottom = "0";
  const scale = step.scale ?? 1;
  awayStorySprite.style.transform = scale === 1 ? "none" : `scale(${scale})`;
  if (step.anchor === "left") {
    awayStorySprite.style.left = "0";
    awayStorySprite.style.right = "auto";
    awayStorySprite.style.transformOrigin = "left bottom";
  } else if (step.anchor === "right") {
    awayStorySprite.style.left = "auto";
    awayStorySprite.style.right = "0";
    awayStorySprite.style.transformOrigin = "right bottom";
  } else {
    awayStorySprite.style.left = `${Math.round((viewportWidth - width) / 2) / pixelRatio}px`;
    awayStorySprite.style.right = "auto";
    awayStorySprite.style.transformOrigin = "center bottom";
  }
  scene.dataset.awayStorySign = String(step.showSign ?? false);
  if (step.showSign) {
    // Fit the custom text (up to 20 characters) inside the blank sign area,
    // which is 53.125% x 15.625% of the frame (see .away-story-message).
    const text = awayMessage.textContent ?? "";
    awayStoryMessage.textContent = text;
    const signWidth = (width / pixelRatio) * 0.53125;
    const signHeight = (height / pixelRatio) * 0.15625;
    const fontSize = Math.min(signHeight * 0.5, (signWidth * 0.9) / Math.max(1, Array.from(text).length));
    awayStoryMessage.style.fontSize = `${Math.floor(fontSize)}px`;
  }
}

function showSceneFrame(frame: number): void {
  showAwayStoryStep({ frame, anchor: "bottom", durationMs: 0 });
}

function clearAwayPlayback(): void {
  if (import.meta.env.DEV) applyAwayProfile(normalizeAwayProfile(localStorage.getItem(AWAY_PROFILE_STORAGE_KEY)));
  stopScene?.();
  stopScene = null;
  activeScene = null;
  awayStoryCurrentStep = null;
  awayStoryContext.clearRect(0, 0, awayStoryCanvas.width, awayStoryCanvas.height);
}

function playAwayStoryboard(): void {
  let stepIndex = 0;
  const advance = (): void => {
    if (!awayTransitionActive) return;
    const step = AWAY_STORY_SEQUENCE[stepIndex];
    if (!step) {
      awayTransitionTimer = 0;
      void finishAwayTransition();
      return;
    }
    stepIndex += 1;
    showAwayStoryStep(step);
    awayTransitionTimer = window.setTimeout(advance, step.durationMs);
  };
  advance();
}

async function finishAwayTransition(): Promise<void> {
  if (!awayTransitionActive) return;
  const primary = await appWindow.primaryMonitor();
  if (!primary) {
    await cancelAwayTransition();
    return;
  }
  const originalPosition = transitionOriginalPosition;
  awayTransitionActive = false;
  awayTransitionPreparing = true;
  awayTransitionTimer = 0;
  transitionLastIdleMs = null;
  transitionOriginalPosition = null;
  await enterAway(originalPosition);
  if (mode !== "away") {
    await cancelAwayTransition();
    return;
  }
  awayTransitionPreparing = false;
  scene.dataset.awayStoryStatic = "true";
  scene.dataset.transitioning = "false";
  scene.dataset.awayStorySign = String(!activeScene);
  if (activeScene) stopScene = playScene(activeScene.id, showSceneFrame);
}

async function cancelAwayTransition(): Promise<void> {
  if (!awayTransitionActive && !awayTransitionPreparing) return;
  awayTransitionActive = false;
  awayTransitionPreparing = false;
  clearAwayPlayback();
  window.clearTimeout(awayTransitionTimer);
  awayTransitionTimer = 0;
  transitionLastIdleMs = null;
  scene.dataset.transitioning = "false";
  scene.dataset.awayStorySign = "false";
  scene.dataset.awayStoryStatic = "false";
  const originalPosition = transitionOriginalPosition;
  transitionOriginalPosition = null;
  await appWindow.placeDesktopWindow(originalPosition);
  cycle.resume();
  renderMode(mode);
  reminders.showPending();
}

function handleAwayPointerMove(): void {
  if (mode === "away" && Date.now() >= wakeAfter) void leaveAway();
}

function handleAwayKeydown(event: KeyboardEvent): void {
  if (mode !== "away" || ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  void leaveAway();
}

function setAwayWakeListeners(enabled: boolean): void {
  if (enabled === awayWakeListenersActive) return;
  awayWakeListenersActive = enabled;
  if (enabled) {
    window.addEventListener("pointermove", handleAwayPointerMove);
    window.addEventListener("keydown", handleAwayKeydown, true);
  } else {
    window.removeEventListener("pointermove", handleAwayPointerMove);
    window.removeEventListener("keydown", handleAwayKeydown, true);
  }
}

function openPrivacySettings(): void {
  closeContextMenu();
  activityWakeConsent.checked = hasActivityWakeConsent();
  idleThresholdInput.value = idleThresholdMinutes === null ? "" : String(idleThresholdMinutes);
  updateIdleThresholdInput();
  void appWindow.setFocusable(true).then(() => {
    privacySettings.showModal();
    activityWakeConsent.focus();
  });
}

function openSettingsHome(): void {
  closeContextMenu();
  void appWindow.setFocusable(true).then(() => {
    settingsHomeDialog.showModal();
    document.querySelector<HTMLButtonElement>("[data-settings-page]")?.focus();
  });
}

function getSettingsPageOpener(page: string): (() => void) | undefined {
  return {
    away: openAwaySettings,
    cycle: openCycleSettings,
    reminders: openReminderSettings,
    privacy: openPrivacySettings,
  }[page];
}

function closeSettingsHome(): void {
  if (settingsHomeDialog.open) settingsHomeDialog.close();
}

function openSettingsPage(page: string): void {
  const open = getSettingsPageOpener(page);
  if (!open) return;
  if (settingsHomeDialog.open) {
    pendingSettingsPage = page;
    settingsHomeDialog.close();
    return;
  }
  open();
}

function closePrivacySettings(): void {
  if (privacySettings.open) privacySettings.close();
  void appWindow.setFocusable(false);
}

async function enterAway(positionBeforeTransition: WindowPosition | null = null): Promise<void> {
  const primary = await appWindow.primaryMonitor();
  if (!primary) return;

  reminders.pauseVisible();
  cycle.pause();
  returnMode = mode === "away" ? returnMode : mode;
  savedPosition = positionBeforeTransition ?? await appWindow.outerPosition();
  renderMode("away");
  wakeAfter = Date.now() + 700;
  const wakeEnabled = hasActivityWakeConsent();
  awayHint.textContent = wakeEnabled
    ? "移動滑鼠或按任意鍵回來 · 右鍵結束暫離"
    : "隱私喚回已關閉，請按右鍵結束暫離";
  setAwayWakeListeners(wakeEnabled);
  await appWindow.showAway(primary, "away");
}

async function leaveAway(nextMode: DesktopMode = returnMode): Promise<void> {
  clearAwayPlayback();
  setAwayWakeListeners(false);
  scene.dataset.awayStoryStatic = "false";
  scene.dataset.awayStorySign = "false";
  renderMode(nextMode);
  await appWindow.restoreDesktop(savedPosition);
  cycle.resume();
  reminders.showPending();
  wakeAfter = Number.POSITIVE_INFINITY;
}

async function setMode(nextMode: Mode): Promise<void> {
  if (awayTransitionActive || awayTransitionPreparing) return;
  if (cycle.isActive() && nextMode !== "away") return;
  closeContextMenu();
  if (nextMode === "away") {
    if (mode !== "away") await beginAwayTransition();
    return;
  }
  if (mode === "away") {
    await leaveAway(nextMode);
    return;
  }
  renderMode(nextMode);
  reminders.showPending();
}

function closeContextMenu(): void {
  contextMenu.hidden = true;
  contextMenu.replaceChildren();
}

function addMenuButton(label: string, action: () => void, disabled = false, parent = contextMenu): void {
  const button = document.createElement("button");
  button.type = "button";
  button.role = "menuitem";
  button.textContent = label;
  button.disabled = disabled;
  button.addEventListener("click", () => void action());
  parent.append(button);
}

type MenuArea = Awaited<ReturnType<typeof appWindow.visibleDesktop>>;

function openQuickMenu(event: MouseEvent, area: MenuArea): void {
  closeContextMenu();
  addMenuButton("‹ 返回主選單", () => openContextMenu(event));
  const grid = document.createElement("div");
  grid.style.display = "grid";
  grid.style.gridTemplateColumns = area.width < 264 ? "1fr" : "repeat(2, minmax(0, 1fr))";
  contextMenu.append(grid);

  function item(label: string, run: () => void, disabled = false): void {
    addMenuButton(label, () => {
      closeContextMenu();
      run();
    }, disabled, grid);
  }

  function previewReminder(...ids: ReminderId[]): void {
    reminders.preview(ids);
  }

  function switchMode(next: DesktopMode): void {
    if (reminders.isPreviewing()) reminders.pauseVisible();
    if (!cycle.isActive()) {
      void setMode(next);
    } else if (mode !== next) {
      // Expire the current phase so the actual cycle settings and cue apply.
      cycle.expire();
    } else {
      reminders.showPending();
    }
  }

  item("喝水提醒", () => previewReminder("water"));
  item("走動提醒", () => previewReminder("movement"));
  item("同時提醒", () => previewReminder("water", "movement"));
  item("下一個休息動作", () => desktopPlayer?.nextRest?.(),
    desktopStateNow() !== "rest" || !desktopPlayer || reducedMotionQuery.matches);
  item("暫離 · 預設", () => void beginAwayTransition(null, "default"));
  item("暫離 · 洗澡", () => void beginAwayTransition(null, "bathing"));
  item("暫離 · 吃飯", () => void beginAwayTransition(null, "eating"));
  item("暫離 · 煮飯", () => void beginAwayTransition(null, "cooking"));
  item("強制專注", () => switchMode("focus"));
  item("強制休息", () => switchMode("rest"));
  placeContextMenu(event, 296, area);
}

async function openContextMenu(event: MouseEvent): Promise<void> {
  event.preventDefault();
  event.stopPropagation();
  if (awayTransitionActive || awayTransitionPreparing) {
    if (awayTransitionActive && hasActivityWakeConsent()) void cancelAwayTransition();
    return;
  }
  if (mode === "away") {
    void leaveAway();
    return;
  }
  // If the monitor query fails, still open the menu over the whole window.
  const area = await appWindow.visibleDesktop()
    .catch(() => ({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }));
  if (currentMode() === "away" || awayTransitionActive || awayTransitionPreparing) return;
  closeContextMenu();
  scene.style.setProperty("--dialog-inset",
    `${area.top}px ${window.innerWidth - area.left - area.width}px ${window.innerHeight - area.top - area.height}px ${area.left}px`);
  scene.style.setProperty("--visible-width", area.width + "px");
  scene.style.setProperty("--visible-height", area.height + "px");
  addMenuButton("切換到專注", () => void setMode("focus"), cycle.isActive());
  addMenuButton("切換到休息", () => void setMode("rest"), cycle.isActive());
  addMenuButton("切換到暫離", () => void setMode("away"));
  addMenuButton("設定", openSettingsHome);
  if (import.meta.env.DEV) addMenuButton("開發測試 ›", () => openQuickMenu(event, area));
  addMenuButton("隱藏小精靈", () => void hideCompanion());
  addMenuButton("結束程式", () => void appWindow.close());

  placeContextMenu(event, 190, area);
}

function placeContextMenu(event: MouseEvent, width: number, area: MenuArea): void {
  const menuWidth = Math.min(width, area.width - 16);
  const x = Math.max(area.left + 8, Math.min(event.clientX, area.left + area.width - menuWidth - 8));
  contextMenu.style.width = menuWidth + "px";
  contextMenu.scrollTop = 0;
  contextMenu.style.maxHeight = (area.height - 16) + "px";
  contextMenu.style.left = x + "px";
  contextMenu.style.top = "8px";
  contextMenu.hidden = false;
  const menuHeight = contextMenu.getBoundingClientRect().height;
  const y = Math.max(area.top + 8, Math.min(event.clientY, area.top + area.height - menuHeight - 8));
  contextMenu.style.top = y + "px";
}
async function hideCompanion(): Promise<void> {
  closeContextMenu();
  await appWindow.hide();
}

window.addEventListener("contextmenu", openContextMenu);

awayMessageInput.addEventListener("input", updateAwayMessageCount);
awayProfileSelect.addEventListener("change", updateAwayProfileEditor);
awaySettingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const profile = normalizeAwayProfile(awayProfileSelect.value);
  localStorage.setItem(AWAY_PROFILE_STORAGE_KEY, profile);
  if (profile === "default") {
    const message = Array.from(awayMessageInput.value).slice(0, 20).join("").trim() || DEFAULT_AWAY_MESSAGE;
    localStorage.setItem(AWAY_MESSAGE_STORAGE_KEY, message);
  }
  applyAwayProfile(profile);
  closeAwaySettings();
});
document.querySelector<HTMLButtonElement>("#away-settings-cancel")!.addEventListener("click", closeAwaySettings);
awaySettings.addEventListener("close", () => void appWindow.setFocusable(false));

activityWakeConsent.addEventListener("change", updateIdleThresholdInput);
privacySettingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!privacySettingsForm.reportValidity()) return;
  const enabled = activityWakeConsent.checked;
  localStorage.setItem(ACTIVITY_WAKE_CONSENT_KEY, String(enabled));
  if (enabled) {
    idleThresholdMinutes = Number(idleThresholdInput.value);
    localStorage.setItem(IDLE_THRESHOLD_STORAGE_KEY, String(idleThresholdMinutes));
    startIdleMonitoring();
  } else {
    stopIdleMonitoring();
  }
  if (mode === "away") setAwayWakeListeners(activityWakeConsent.checked);
  closePrivacySettings();
});
document.querySelector<HTMLButtonElement>("#privacy-settings-cancel")!.addEventListener("click", closePrivacySettings);
privacySettings.addEventListener("close", () => void appWindow.setFocusable(false));
document.querySelector<HTMLButtonElement>("#settings-home-close")!.addEventListener("click", closeSettingsHome);
settingsHomeDialog.addEventListener("close", () => {
  const page = pendingSettingsPage;
  pendingSettingsPage = null;
  if (page !== null) {
    getSettingsPageOpener(page)?.();
    return;
  }
  void appWindow.setFocusable(false);
});
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-settings-page]")) {
  button.addEventListener("click", () => openSettingsPage(button.dataset.settingsPage ?? ""));
}

cycleSettingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (saveCycleSettings()) closeCycleSettings();
});
cycleToggle.addEventListener("click", () => {
  if (!saveCycleSettings()) return;
  if (cycle.isActive()) {
    cycle.stop();
  } else {
    cycle.start();
    if (cycle.isActive()) cycleToggle.textContent = "停止循環";
  }
  closeCycleSettings();
});
cycleSoundVolumeInput.addEventListener("input", updateCycleSoundVolumeLabel);
cycleSoundPreview.addEventListener("click", () => {
  cycle.playCue("rest", Number(cycleSoundVolumeInput.value), true);
});
document.querySelector<HTMLButtonElement>("#cycle-settings-cancel")!.addEventListener("click", closeCycleSettings);
cycleSettings.addEventListener("close", () => void appWindow.setFocusable(false));

waterReminderEnabled.addEventListener("change", () => updateReminderInputs("water"));
movementReminderEnabled.addEventListener("change", () => updateReminderInputs("movement"));
reminderSettingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (saveReminderSettings()) closeReminderSettings();
});
document.querySelector<HTMLButtonElement>("#reminder-settings-cancel")!.addEventListener("click", closeReminderSettings);
reminderSettingsDialog.addEventListener("close", () => void appWindow.setFocusable(false));

void loadDesktopFrames(loadDesktopFrame, (frame) => {
  if (desktopStateNow() === "focus" && !awayTransitionPreparing && !awayTransitionActive) {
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

const petArt = petCanvas;
petArt.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || mode === "away") return;
  event.preventDefault();
  void appWindow.startDragging();
});

window.addEventListener("click", (event) => {
  if (!contextMenu.hidden && !event.composedPath().includes(contextMenu)) closeContextMenu();
});
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-state]")) {
  button.addEventListener("click", () => {
    const nextMode = button.dataset.state as Mode | undefined;
    if (nextMode) void setMode(nextMode);
  });
}

async function start(): Promise<void> {
  localStorage.removeItem(LEGACY_ACTIVITY_WAKE_CONSENT_KEY);
  loadPrivacySettings();
  renderMode("focus");
  cycle.loadSettings();
  reminders.loadSettings();
  applyAwayProfile(normalizeAwayProfile(localStorage.getItem(AWAY_PROFILE_STORAGE_KEY)));
  await appWindow.initialize();
  stateControlsUi.startAutoHide();
  if (hasActivityWakeConsent()) startIdleMonitoring();
  await appWindow.watchMonitors();
}

void start();
