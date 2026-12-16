import { sceneNotes } from "./awayScenes";
import type { AwayFlow } from "./awayFlow";
import { AWAY_MESSAGE_MAX_LENGTH, limitAwayMessage, normalizeAwayProfile, saveAwayProfile, storedAwayMessage, storedAwayProfile } from "./awayProfile";
import type { AwayStage } from "./awayStage";
import type { Cycle } from "./cycle";
import { hasActivityWakeConsent, type IdleMonitor } from "./idleMonitor";
import type { Reminders } from "./reminders";
import type { Mode, ReminderId } from "./types";
import type { createWindowManager } from "./windowManager";

// The settings dialogs: a home page that opens one of the pages (away, cycle,
// reminders, privacy, clear all data). While a dialog is open the window takes keyboard
// focus; it gives focus back when the dialog closes.
type WindowManager = ReturnType<typeof createWindowManager>;

export type SettingsDeps = {
  appWindow: Pick<WindowManager, "setFocusable">;
  closeContextMenu(): void;
  getMode(): Mode;
  cycle: Cycle;
  reminders: Reminders;
  stage: Pick<AwayStage, "applyProfile">;
  away: Pick<AwayFlow, "setWakeListeners">;
  idle: IdleMonitor;
  /** Deletes every saved setting and restarts the app. */
  clearAllData(): Promise<void>;
};

const query = <T extends Element>(selector: string): T => document.querySelector<T>(selector)!;

export function createSettings(deps: SettingsDeps) {
  const { appWindow, closeContextMenu, cycle, reminders, idle } = deps;
  const releaseFocus = (): void => void appWindow.setFocusable(false);

  function showDialog(dialog: HTMLDialogElement, focus: () => HTMLElement | null): void {
    void appWindow.setFocusable(true).then(() => {
      dialog.showModal();
      focus()?.focus();
    });
  }

  function closeDialog(dialog: HTMLDialogElement): void {
    if (dialog.open) dialog.close();
    releaseFocus();
  }

  // Away profile and sign text.
  const awayDialog = query<HTMLDialogElement>("#away-settings");
  const awayForm = query<HTMLFormElement>("#away-settings-form");
  const awayProfileSelect = query<HTMLSelectElement>("#away-profile-select");
  const awayMessageInput = query<HTMLInputElement>("#away-message-input");
  const awayMessageCount = query<HTMLElement>("#away-message-count");
  const awayMessageEditor = query<HTMLElement>("#away-message-editor");
  const awayProfileNote = query<HTMLElement>("#away-profile-note");

  function updateAwayMessageCount(): void {
    awayMessageInput.value = limitAwayMessage(awayMessageInput.value);
    awayMessageCount.textContent = `${Array.from(awayMessageInput.value).length} / ${AWAY_MESSAGE_MAX_LENGTH}`;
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

  function openAway(): void {
    closeContextMenu();
    awayProfileSelect.value = storedAwayProfile();
    updateAwayProfileEditor();
    showDialog(awayDialog, () => (awayMessageInput.disabled ? awayProfileSelect : awayMessageInput));
  }

  awayMessageInput.addEventListener("input", updateAwayMessageCount);
  awayProfileSelect.addEventListener("change", updateAwayProfileEditor);
  awayForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const profile = normalizeAwayProfile(awayProfileSelect.value);
    saveAwayProfile(profile, awayMessageInput.value);
    deps.stage.applyProfile(profile);
    closeDialog(awayDialog);
  });
  query<HTMLButtonElement>("#away-settings-cancel").addEventListener("click", () => closeDialog(awayDialog));
  awayDialog.addEventListener("close", releaseFocus);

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
  query<HTMLButtonElement>("#privacy-settings-cancel").addEventListener("click", () => closeDialog(privacyDialog));
  privacyDialog.addEventListener("close", releaseFocus);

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
  query<HTMLButtonElement>("#cycle-settings-cancel").addEventListener("click", () => closeDialog(cycleDialog));
  cycleDialog.addEventListener("close", releaseFocus);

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
  query<HTMLButtonElement>("#reminder-settings-cancel").addEventListener("click", () => closeDialog(reminderDialog));
  reminderDialog.addEventListener("close", releaseFocus);

  // Clear all data: a confirmation, then the app restarts with nothing saved.
  const clearDialog = query<HTMLDialogElement>("#clear-data");
  const clearConfirm = query<HTMLButtonElement>("#clear-data-confirm");

  function openClearData(): void {
    closeContextMenu();
    clearConfirm.disabled = false;
    // Cancel is the safe default for the keyboard.
    showDialog(clearDialog, () => query<HTMLButtonElement>("#clear-data-cancel"));
  }

  query<HTMLButtonElement>("#clear-data-cancel").addEventListener("click", () => closeDialog(clearDialog));
  clearConfirm.addEventListener("click", () => {
    clearConfirm.disabled = true;
    void deps.clearAllData();
  });
  clearDialog.addEventListener("close", releaseFocus);

  // The home page. Choosing a page closes it first; the page opens from its
  // close event, so the two modal dialogs never overlap.
  const homeDialog = query<HTMLDialogElement>("#settings-home");
  const pages: Record<string, () => void> = {
    away: openAway,
    cycle: openCycle,
    reminders: openReminders,
    privacy: openPrivacy,
    "clear-data": openClearData,
  };
  let pendingPage: string | null = null;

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
      showDialog(homeDialog, () => document.querySelector<HTMLButtonElement>("[data-settings-page]"));
    },
  };
}
