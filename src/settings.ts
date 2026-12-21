import { sceneNotes } from "./awayScenes";
import type { AwayFlow } from "./awayFlow";
import { AWAY_MESSAGE_MAX_LENGTH, limitAwayMessage, normalizeAwayProfile, saveAwayProfile, storedAwayMessage, storedAwayProfile } from "./awayProfile";
import type { AwayStage } from "./awayStage";
import type { Cycle } from "./cycle";
import { hasActivityWakeConsent, type IdleMonitor } from "./idleMonitor";
import { infoModeNotes, parseInfoMode, saveInfoMode, storedInfoMode, type InfoMode } from "./infoMode";
import type { Pack } from "./pack";
import { parsePetSize, savePetSize, storedPetSize, type PetSize } from "./petSize";
import type { Reminders } from "./reminders";
import { drawSceneThumbnail } from "./sceneThumbnails";
import type { Mode, ReminderId } from "./types";
import type { createWindowManager, PanelSide } from "./windowManager";

// The settings dialogs: a home page that opens one of the pages (away, cycle,
// reminders, appearance, privacy, clear all data). Leaving a page without saving (‹ 返回,
// 取消 or Esc) goes back to the home page; saving closes the settings. While a
// dialog is open the window takes keyboard focus; it gives focus back when the
// settings close.
type WindowManager = ReturnType<typeof createWindowManager>;

export type SettingsDeps = {
  appWindow: Pick<WindowManager, "setFocusable">;
  closeContextMenu(): void;
  getMode(): Mode;
  cycle: Cycle;
  reminders: Reminders;
  stage: Pick<AwayStage, "applyProfile">;
  /** The character pack, for the pictures on the away scene cards. */
  getPack(): Promise<Pack>;
  away: Pick<AwayFlow, "setWakeListeners">;
  idle: IdleMonitor;
  /** Deletes every saved setting and restarts the app. */
  clearAllData(): Promise<void>;
  /** Shows the pet at a size, with room in the window above or below it for the 外觀 panel. */
  layoutPet(size: PetSize, panel?: { height: number; side: PanelSide }): Promise<void>;
  /** Where a panel this tall fits on screen: above the pet, or below it. */
  panelSide(height: number): Promise<PanelSide>;
  /** Shows as much around the pet as an info mode does. */
  applyInfoMode(mode: InfoMode): void;
};

const query = <T extends Element>(selector: string): T => document.querySelector<T>(selector)!;

export function createSettings(deps: SettingsDeps) {
  const { appWindow, closeContextMenu, cycle, reminders, idle } = deps;
  const releaseFocus = (): void => void appWindow.setFocusable(false);

  function showDialog(dialog: HTMLDialogElement, focus: () => HTMLElement | null): Promise<void> {
    return appWindow.setFocusable(true).then(() => {
      dialog.showModal();
      focus()?.focus();
    });
  }

  // Closes the settings; the page's close event gives the focus back.
  function closeDialog(dialog: HTMLDialogElement): void {
    if (dialog.open) dialog.close();
  }

  // Away profile and sign text.
  const awayDialog = query<HTMLDialogElement>("#away-settings");
  const awayForm = query<HTMLFormElement>("#away-settings-form");
  const awayProfileInputs = [...awayForm.querySelectorAll<HTMLInputElement>("input[name=away-profile]")];
  const selectedAwayProfile = () => normalizeAwayProfile(awayProfileInputs.find((input) => input.checked)?.value);
  let thumbnailsDrawn = false;
  const awayMessageInput = query<HTMLInputElement>("#away-message-input");
  const awayMessageCount = query<HTMLElement>("#away-message-count");
  const awayMessageEditor = query<HTMLElement>("#away-message-editor");
  const awayProfileNote = query<HTMLElement>("#away-profile-note");

  function updateAwayMessageCount(): void {
    awayMessageInput.value = limitAwayMessage(awayMessageInput.value);
    awayMessageCount.textContent = `${Array.from(awayMessageInput.value).length} / ${AWAY_MESSAGE_MAX_LENGTH}`;
  }

  function updateAwayProfileEditor(): void {
    const profile = selectedAwayProfile();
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

  // Drawn the first time the page opens; the sheets are not needed before.
  function drawThumbnails(): void {
    if (thumbnailsDrawn) return;
    thumbnailsDrawn = true;
    void deps.getPack().then((pack) => {
      for (const canvas of awayForm.querySelectorAll<HTMLCanvasElement>("[data-scene-thumbnail]")) {
        const profile = normalizeAwayProfile(canvas.dataset.sceneThumbnail);
        drawSceneThumbnail(pack, profile, canvas).catch((error: unknown) => console.error("Scene picture failed to load", error));
      }
    }, () => undefined);
  }

  function openAway(): void {
    closeContextMenu();
    const stored = storedAwayProfile();
    for (const input of awayProfileInputs) input.checked = input.value === stored;
    updateAwayProfileEditor();
    drawThumbnails();
    showDialog(awayDialog, () => (awayMessageInput.disabled ? awayProfileInputs.find((input) => input.checked) ?? null : awayMessageInput));
  }

  awayMessageInput.addEventListener("input", updateAwayMessageCount);
  for (const input of awayProfileInputs) input.addEventListener("change", updateAwayProfileEditor);
  awayForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const profile = selectedAwayProfile();
    saveAwayProfile(profile, awayMessageInput.value);
    deps.stage.applyProfile(profile);
    closeDialog(awayDialog);
  });

  // Privacy: consent to read the system idle time, and the automatic away threshold.
  const privacyDialog = query<HTMLDialogElement>("#privacy-settings");
  const privacyForm = query<HTMLFormElement>("#privacy-settings-form");
  const consentInput = query<HTMLInputElement>("#activity-wake-consent");
  const thresholdInput = query<HTMLInputElement>("#activity-idle-threshold");

  function updateThresholdInput(): void {
    thresholdInput.disabled = !consentInput.checked;
  }

  function openPrivacy(): void {
    closeContextMenu();
    consentInput.checked = hasActivityWakeConsent();
    const thresholdMinutes = idle.thresholdMinutes();
    thresholdInput.value = thresholdMinutes === null ? "" : String(thresholdMinutes);
    updateThresholdInput();
    showDialog(privacyDialog, () => consentInput);
  }

  consentInput.addEventListener("change", updateThresholdInput);
  privacyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!privacyForm.reportValidity()) return;
    idle.saveSettings(consentInput.checked, Number(thresholdInput.value));
    if (deps.getMode() === "away") deps.away.setWakeListeners(consentInput.checked);
    closeDialog(privacyDialog);
  });

  // Focus/rest cycle.
  const cycleDialog = query<HTMLDialogElement>("#cycle-settings");
  const cycleForm = query<HTMLFormElement>("#cycle-settings-form");
  const focusInput = query<HTMLInputElement>("#focus-duration");
  const restInput = query<HTMLInputElement>("#rest-duration");
  const cycleToggle = query<HTMLButtonElement>("#cycle-toggle");
  const soundEnabledInput = query<HTMLInputElement>("#cycle-sound-enabled");
  const soundVolumeInput = query<HTMLInputElement>("#cycle-sound-volume");
  const soundVolumeLabel = query<HTMLOutputElement>("#cycle-sound-volume-label");

  function updateSoundVolumeLabel(): void {
    soundVolumeLabel.textContent = `${Number(soundVolumeInput.value)}%`;
  }

  function openCycle(): void {
    closeContextMenu();
    const settings = cycle.settings();
    focusInput.value = String(settings.focusMinutes);
    restInput.value = String(settings.restMinutes);
    soundEnabledInput.checked = settings.soundEnabled;
    soundVolumeInput.value = String(settings.soundVolumePercent);
    updateSoundVolumeLabel();
    cycleToggle.textContent = cycle.isActive() ? "停止循環" : "開始循環";
    showDialog(cycleDialog, () => focusInput);
  }

  function saveCycle(): boolean {
    if (!cycleForm.reportValidity()) return false;
    cycle.saveSettings({
      focusMinutes: Number(focusInput.value),
      restMinutes: Number(restInput.value),
      soundEnabled: soundEnabledInput.checked,
      soundVolumePercent: Number(soundVolumeInput.value),
    });
    return true;
  }

  cycleForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (saveCycle()) closeDialog(cycleDialog);
  });
  cycleToggle.addEventListener("click", () => {
    if (!saveCycle()) return;
    if (cycle.isActive()) {
      cycle.stop();
    } else {
      cycle.start();
      if (cycle.isActive()) cycleToggle.textContent = "停止循環";
    }
    closeDialog(cycleDialog);
  });
  soundVolumeInput.addEventListener("input", updateSoundVolumeLabel);
  query<HTMLButtonElement>("#cycle-sound-preview").addEventListener("click", () => {
    cycle.playCue("rest", Number(soundVolumeInput.value), true);
  });

  // Water and movement reminders.
  const reminderDialog = query<HTMLDialogElement>("#reminder-settings");
  const reminderForm = query<HTMLFormElement>("#reminder-settings-form");
  const reminderInputs: Record<ReminderId, { enabled: HTMLInputElement; interval: HTMLInputElement }> = {
    water: { enabled: query("#water-reminder-enabled"), interval: query("#water-reminder-interval") },
    movement: { enabled: query("#movement-reminder-enabled"), interval: query("#movement-reminder-interval") },
  };

  function updateReminderInputs(id: ReminderId): void {
    reminderInputs[id].interval.disabled = !reminderInputs[id].enabled.checked;
  }

  function openReminders(): void {
    closeContextMenu();
    const settings = reminders.settings();
    for (const id of ["water", "movement"] as const) {
      reminderInputs[id].enabled.checked = settings[id].enabled;
      reminderInputs[id].interval.value = String(settings[id].intervalMinutes);
      updateReminderInputs(id);
    }
    showDialog(reminderDialog, () => reminderInputs.water.enabled);
  }

  for (const id of ["water", "movement"] as const) {
    reminderInputs[id].enabled.addEventListener("change", () => updateReminderInputs(id));
  }
  reminderForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!reminderForm.reportValidity()) return;
    const config = (id: ReminderId) => ({
      enabled: reminderInputs[id].enabled.checked,
      intervalMinutes: Number(reminderInputs[id].interval.value),
    });
    reminders.saveSettings({ water: config("water"), movement: config("movement") });
    closeDialog(reminderDialog);
  });

  // Appearance: the pet's size, tried on the pet itself. While the page is
  // open the window grows to hold the panel above the pet (below it near the
  // top of the screen); choosing a size resizes the pet at once. Saving keeps
  // it; leaving puts it back.
  const appearanceDialog = query<HTMLDialogElement>("#appearance-settings");
  const appearanceForm = query<HTMLFormElement>("#appearance-settings-form");
  const sizeInputs = [...appearanceForm.querySelectorAll<HTMLInputElement>("input[name=pet-size]")];
  const selectedSize = () => parsePetSize(sizeInputs.find((input) => input.checked)?.value ?? null);
  const infoInputs = [...appearanceForm.querySelectorAll<HTMLInputElement>("input[name=info-mode]")];
  const selectedInfo = () => parseInfoMode(infoInputs.find((input) => input.checked)?.value);
  const infoNote = query<HTMLElement>("#info-mode-note");

  function updateInfoNote(): void {
    infoNote.textContent = infoModeNotes[selectedInfo()];
  }
  const PANEL_GAP = 8;
  let panel: { height: number; side: PanelSide } | undefined;

  function openAppearance(): void {
    closeContextMenu();
    const stored = storedPetSize();
    for (const input of sizeInputs) input.checked = Number(input.value) === stored;
    const info = storedInfoMode();
    for (const input of infoInputs) input.checked = input.value === info;
    updateInfoNote();
    void showDialog(appearanceDialog, () => sizeInputs.find((input) => input.checked) ?? null).then(async () => {
      if (!appearanceDialog.open) return;
      // The panel's full height: while the window is still small, part of it
      // may be off screen and the dialog squeezed to a scrolling box.
      const borders = appearanceDialog.offsetHeight - appearanceDialog.clientHeight;
      const height = appearanceDialog.scrollHeight + borders + 2 * PANEL_GAP;
      const side = await deps.panelSide(height);
      if (!appearanceDialog.open) return;
      panel = { height, side };
      await deps.layoutPet(selectedSize(), panel);
    });
  }

  for (const input of sizeInputs) {
    input.addEventListener("change", () => void deps.layoutPet(selectedSize(), panel));
  }
  for (const input of infoInputs) {
    input.addEventListener("change", () => {
      updateInfoNote();
      deps.applyInfoMode(selectedInfo());
    });
  }
  // Saved or not, show what is saved and give the room back.
  appearanceDialog.addEventListener("close", () => {
    panel = undefined;
    deps.applyInfoMode(storedInfoMode());
    void deps.layoutPet(storedPetSize());
  });
  appearanceForm.addEventListener("submit", (event) => {
    event.preventDefault();
    savePetSize(selectedSize());
    saveInfoMode(selectedInfo());
    closeDialog(appearanceDialog);
  });

  // Clear all data: a confirmation, then the app restarts with nothing saved.
  const clearDialog = query<HTMLDialogElement>("#clear-data");
  const clearConfirm = query<HTMLButtonElement>("#clear-data-confirm");

  function openClearData(): void {
    closeContextMenu();
    clearConfirm.disabled = false;
    // Cancel is the safe default for the keyboard.
    showDialog(clearDialog, () => query<HTMLButtonElement>("#clear-data-cancel"));
  }

  clearConfirm.addEventListener("click", () => {
    clearConfirm.disabled = true;
    void deps.clearAllData();
  });

  // The home page. Choosing a page closes it first; the page opens from its
  // close event, so the two modal dialogs never overlap.
  const homeDialog = query<HTMLDialogElement>("#settings-home");
  const pages: Record<string, () => void> = {
    away: openAway,
    cycle: openCycle,
    reminders: openReminders,
    appearance: openAppearance,
    privacy: openPrivacy,
    "clear-data": openClearData,
  };
  let pendingPage: string | null = null;

  function showHome(focusPage?: string): void {
    showDialog(homeDialog, () =>
      document.querySelector<HTMLButtonElement>(`[data-settings-page="${focusPage ?? "away"}"]`));
  }

  // Back to the home page from a page, with nothing saved. The home page
  // opens from the page's close event, after the page has really closed.
  const pageDialogs: Record<string, { dialog: HTMLDialogElement; cancel: string }> = {
    away: { dialog: awayDialog, cancel: "#away-settings-cancel" },
    cycle: { dialog: cycleDialog, cancel: "#cycle-settings-cancel" },
    reminders: { dialog: reminderDialog, cancel: "#reminder-settings-cancel" },
    appearance: { dialog: appearanceDialog, cancel: "#appearance-settings-cancel" },
    privacy: { dialog: privacyDialog, cancel: "#privacy-settings-cancel" },
    "clear-data": { dialog: clearDialog, cancel: "#clear-data-cancel" },
  };
  let returningFrom: string | null = null;

  for (const [page, { dialog, cancel }] of Object.entries(pageDialogs)) {
    const back = (): void => {
      returningFrom = page;
      if (dialog.open) dialog.close();
    };
    for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-settings-back]")) {
      button.addEventListener("click", back);
    }
    query<HTMLButtonElement>(cancel).addEventListener("click", back);
    // Esc. The dialog still closes by itself (Chromium may not let it be
    // stopped); the close event below then shows the home page.
    dialog.addEventListener("cancel", () => {
      returningFrom = page;
    });
    dialog.addEventListener("close", () => {
      const from = returningFrom;
      returningFrom = null;
      if (from === page) showHome(page);
      else releaseFocus();
    });
  }

  function openPage(page: string): void {
    const open = pages[page];
    if (!open) return;
    if (homeDialog.open) {
      pendingPage = page;
      homeDialog.close();
      return;
    }
    open();
  }

  query<HTMLButtonElement>("#settings-home-close").addEventListener("click", () => {
    if (homeDialog.open) homeDialog.close();
  });
  homeDialog.addEventListener("close", () => {
    const page = pendingPage;
    pendingPage = null;
    if (page !== null) {
      pages[page]?.();
      return;
    }
    releaseFocus();
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-settings-page]")) {
    button.addEventListener("click", () => openPage(button.dataset.settingsPage ?? ""));
  }

  return {
    openHome(): void {
      closeContextMenu();
      showHome();
    },
    /** Opens one page straight from the menu; ‹ 返回 then leads to the home page. */
    openPage(page: string): void {
      closeContextMenu();
      openPage(page);
    },
  };
}
