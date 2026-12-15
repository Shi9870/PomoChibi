/// <reference types="vite/client" />
import { invoke } from "@tauri-apps/api/core";
import { createWindowManager } from "./windowManager";

import { sceneNotes } from "./awayScenes";
import { createAwayFlow } from "./awayFlow";
import { normalizeAwayProfile, saveAwayProfile, storedAwayMessage, storedAwayProfile } from "./awayProfile";
import { createAwayStage } from "./awayStage";
import { createDesktopPlayer, loadDesktopFrame, loadDesktopFrames, reminderDurationMs, stateLabels, type DesktopPlayer, type DesktopState } from "./desktopPet";
import { createCycle } from "./cycle";
import { createReminders } from "./reminders";
import { createIdleMonitor, forgetLegacyConsent, hasActivityWakeConsent } from "./idleMonitor";
import { createStateControls } from "./stateControls";
import type { DesktopMode, Mode, ReminderId } from "./types";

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
const awayStoryMessage = document.querySelector<HTMLElement>("#away-story-message")!;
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
let pendingSettingsPage: string | null = null;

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

const readIdleMs = (): Promise<number> => invoke<number>("get_idle_duration_ms");

const stage = createAwayStage({
  scene,
  message: awayMessage,
  art: awayArt,
  sprite: awayStorySprite,
  canvas: awayStoryCanvas,
  signMessage: awayStoryMessage,
});

const away = createAwayFlow({
  scene,
  hint: awayHint,
  speech,
  appWindow,
  stage,
  cycle,
  reminders,
  getMode: currentMode,
  renderMode,
  hasWakeConsent: hasActivityWakeConsent,
  readIdleMs,
  closeContextMenu,
  // The developer menu can preview another profile; put the saved one back.
  onPlaybackCleared: import.meta.env.DEV ? () => stage.applyProfile(storedAwayProfile()) : undefined,
});

const idle = createIdleMonitor({
  isWindowVisible: () => appWindow.isVisible(),
  readIdleMs,
  getMode: currentMode,
  away,
});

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

function updateAwayProfileEditor(): void {
  const profile = normalizeAwayProfile(awayProfileSelect.value);
  const isDefault = profile === "default";
  awayMessageEditor.hidden = !isDefault;
  awayMessageInput.disabled = !isDefault;
  awayProfileNote.hidden = isDefault;
  awayProfileNote.textContent = isDefault ? "" : sceneNotes[profile];
  if (isDefault) {
    awayMessageInput.value = storedAwayMessage();
    updateAwayMessageCount();
  }
}

function openAwaySettings(): void {
  closeContextMenu();
  awayProfileSelect.value = storedAwayProfile();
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

function updateIdleThresholdInput(): void {
  idleThresholdInput.disabled = !activityWakeConsent.checked;
}

function loadPrivacySettings(): void {
  activityWakeConsent.checked = hasActivityWakeConsent();
  idle.loadThreshold();
  const thresholdMinutes = idle.thresholdMinutes();
  idleThresholdInput.value = thresholdMinutes === null ? "" : String(thresholdMinutes);
  updateIdleThresholdInput();
}

function openPrivacySettings(): void {
  closeContextMenu();
  activityWakeConsent.checked = hasActivityWakeConsent();
  const thresholdMinutes = idle.thresholdMinutes();
  idleThresholdInput.value = thresholdMinutes === null ? "" : String(thresholdMinutes);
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

async function setMode(nextMode: Mode): Promise<void> {
  if (away.isTransitioning()) return;
  if (cycle.isActive() && nextMode !== "away") return;
  closeContextMenu();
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
  item("暫離 · 預設", () => void away.begin(null, "default"));
  item("暫離 · 洗澡", () => void away.begin(null, "bathing"));
  item("暫離 · 吃飯", () => void away.begin(null, "eating"));
  item("暫離 · 煮飯", () => void away.begin(null, "cooking"));
  item("強制專注", () => switchMode("focus"));
  item("強制休息", () => switchMode("rest"));
  placeContextMenu(event, 296, area);
}

async function openContextMenu(event: MouseEvent): Promise<void> {
  event.preventDefault();
  event.stopPropagation();
  if (away.isTransitioning()) {
    if (away.isTransitionActive() && hasActivityWakeConsent()) void away.cancel();
    return;
  }
  if (mode === "away") {
    void away.leave();
    return;
  }
  // If the monitor query fails, still open the menu over the whole window.
  const area = await appWindow.visibleDesktop()
    .catch(() => ({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }));
  if (currentMode() === "away" || away.isTransitioning()) return;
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
  saveAwayProfile(profile, awayMessageInput.value);
  stage.applyProfile(profile);
  closeAwaySettings();
});
document.querySelector<HTMLButtonElement>("#away-settings-cancel")!.addEventListener("click", closeAwaySettings);
awaySettings.addEventListener("close", () => void appWindow.setFocusable(false));

activityWakeConsent.addEventListener("change", updateIdleThresholdInput);
privacySettingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!privacySettingsForm.reportValidity()) return;
  idle.saveSettings(activityWakeConsent.checked, Number(idleThresholdInput.value));
  if (mode === "away") away.setWakeListeners(activityWakeConsent.checked);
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
  forgetLegacyConsent();
  loadPrivacySettings();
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
