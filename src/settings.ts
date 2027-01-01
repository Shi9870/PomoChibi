import { createSoundPanel } from "./soundPanel";
import type { Sounds } from "./sounds";
import { invoke } from "@tauri-apps/api/core";
import { fallbackScene, parseCoverScene, storedCoverScene, saveCoverScene, type CoverScene, coverPhase, parseCover, saveCover, storedCover, type Cover } from "./cityCover";
import { createSleeve } from "./vinylArt.js";
import type { AwayFlow } from "./awayFlow";
import { AWAY_MESSAGE_MAX_LENGTH, limitAwayMessage, saveAwayMessage, saveNoticeTexts, SCENE_IDS, storedAwayMessage, storedAwayProfile, storedNoticeTexts } from "./awayProfile";
import type { SceneId } from "./awayScenes";
import type { AwayStage } from "./awayStage";
import type { Cycle } from "./cycle";
import { LINK_STATUS_TEXT, type LinkStatus } from "./follow";
import { SITUATION_NOTES, type RunSituation } from "./pomodoroRun";
import { hasActivityWakeConsent, type IdleMonitor } from "./idleMonitor";
import { infoModeNotes, parseInfoMode, saveInfoMode, storedInfoMode, type InfoMode } from "./infoMode";
import { parsePetSize, savePetSize, storedPetSize, type PetSize } from "./petSize";
import { introEnabled, saveIntroEnabled } from "./startupIntro";
import type { createPlaybackConsent } from "./playbackConsent";
import type { PopupFocus } from "./popupFocus";
import type { Reminders } from "./reminders";
import type { Mode, ReminderId } from "./types";
import { autoCheckEnabled, saveAutoCheck, statusText, type Updates, type UpdateState } from "./updates";
import type { PanelSide } from "./windowManager";

// Leaving a settings page without saving returns to the home page. Opening
// the same notice editor directly from 暫離 › skips the home page both ways.
// While a dialog is open the window takes keyboard focus; it gives focus back
// when the settings close. Clicking another window, or outside the panel,
// closes the settings without saving.

export type SettingsDeps = {
  popupFocus: PopupFocus;
  closeContextMenu(): void;
  getMode(): Mode;
  cycle: Cycle;
  sounds: Sounds;
  reminders: Reminders;
  stage: Pick<AwayStage, "applyProfile">;
  away: Pick<AwayFlow, "setWakeListeners">;
  idle: IdleMonitor;
  syncMusic(): void;
  playbackConsent: ReturnType<typeof createPlaybackConsent>;
  updates: Updates;
  /** The opening animation: 預覽 plays it where the pet is. */
  intro: { play(): Promise<void> };
  /** Deletes every saved setting and restarts the app. */
  clearAllData(): Promise<void>;
  /** Opens the uninstaller and quits; rejects with the reason if it cannot. */
  uninstall(): Promise<void>;
  /** A development build has no uninstaller. */
  development: boolean;
  /** Shows the pet at a size, with room in the window above or below it for the 外觀 panel. */
  layoutPet(size: PetSize, panel?: { height: number; side: PanelSide }): Promise<void>;
  /** Where a panel this tall fits on screen: above the pet, or below it. */
  panelSide(height: number): Promise<PanelSide>;
  /** Shows as much around the pet as an info mode does. */
  applyInfoMode(mode: InfoMode): void;
  applyCover(choice: Cover, scene: CoverScene): void;
  /** The pack's own notice text of each scene, shown when the user has none. */
  noticeDefaults(): Partial<Record<SceneId, string>>;
  /** 番茄鐘整合: the saved switch, the link now, and how this run goes along. */
  pomodoro: {
    saved(): boolean;
    /** Saves the switch; following changes at once (pomodoroRun.ts decides for this run). */
    save(on: boolean): void;
    status(): LinkStatus;
    situation(): RunSituation;
  };
};

const query = <T extends Element>(selector: string): T => document.querySelector<T>(selector)!;

export function createSettings(deps: SettingsDeps) {
  const { popupFocus, closeContextMenu, cycle, reminders, idle } = deps;
  const releaseFocus = (): void => popupFocus.close(closeAll);

  function showDialog(dialog: HTMLDialogElement, focus: () => HTMLElement | null): void {
    dialog.showModal();
    focus()?.focus();
    popupFocus.open(closeAll);
  }

  // Closes the settings; the page's close event gives the focus back.
  function closeDialog(dialog: HTMLDialogElement): void {
    if (dialog.open) dialog.close();
  }

  // The default sign's text and the other scenes' notices. The scene itself is
  // chosen from 暫離 › in the right-click menu, whose 修改告示文字… opens this
  // page on its own, at the chosen scene's text.
  const awayDialog = query<HTMLDialogElement>("#away-settings");
  const awayBack = awayDialog.querySelector<HTMLButtonElement>("[data-settings-back]")!;
  const awayForm = query<HTMLFormElement>("#away-settings-form");
  const awayMessageInput = query<HTMLInputElement>("#away-message-input");
  const awayMessageCount = query<HTMLElement>("#away-message-count");
  const noticeInputs = new Map(SCENE_IDS.map((id) => [id, query<HTMLInputElement>(`#notice-input-${id}`)]));

  function updateCount(input: HTMLInputElement, count: HTMLElement): void {
    input.value = limitAwayMessage(input.value);
    count.textContent = `${Array.from(input.value).length} / ${AWAY_MESSAGE_MAX_LENGTH}`;
  }
  const countOf = (input: HTMLInputElement): HTMLElement =>
    input === awayMessageInput ? awayMessageCount : input.parentElement!.querySelector<HTMLElement>(".notice-count")!;

  function openAwaySign(fromSettings = false): void {
    closeContextMenu();
    awayBack.hidden = !fromSettings;
    awayMessageInput.value = storedAwayMessage();
    const texts = storedNoticeTexts();
    const defaults = deps.noticeDefaults();
    for (const [id, input] of noticeInputs) {
      input.value = texts[id] ?? "";
      input.placeholder = defaults[id] ?? "";
    }
    for (const input of [awayMessageInput, ...noticeInputs.values()]) updateCount(input, countOf(input));
    const profile = storedAwayProfile();
    showDialog(awayDialog, () => (profile === "default" ? awayMessageInput : noticeInputs.get(profile)!));
  }

  for (const input of [awayMessageInput, ...noticeInputs.values()]) {
    input.addEventListener("input", () => updateCount(input, countOf(input)));
  }
  awayForm.addEventListener("submit", (event) => {
    event.preventDefault();
    saveAwayMessage(awayMessageInput.value);
    saveNoticeTexts(Object.fromEntries([...noticeInputs].map(([id, input]) => [id, input.value])));
    deps.stage.applyProfile(storedAwayProfile());
    closeDialog(awayDialog);
  });

  // Privacy: consent to read the system idle time, and the automatic away threshold.
  const privacyDialog = query<HTMLDialogElement>("#privacy-settings");
  const privacyForm = query<HTMLFormElement>("#privacy-settings-form");
  const consentInput = query<HTMLInputElement>("#activity-wake-consent");
  const thresholdInput = query<HTMLInputElement>("#activity-idle-threshold");

  const playbackAll = query<HTMLInputElement>("#playback-all");
  const playbackStatus = query<HTMLInputElement>("#playback-status");
  const artwork = query<HTMLInputElement>("#playback-art");
  const playbackDetails = query<HTMLInputElement>("#playback-details");
  const browsers = query<HTMLInputElement>("#playback-browsers");
  const delay = query<HTMLInputElement>("#playback-delay");
  const privacyError = query<HTMLElement>("#privacy-error");
  query<HTMLElement>("#playback-session-only").hidden = deps.playbackConsent.persistent;

  function syncPlaybackAll(): void {
    query<HTMLElement>("#playback-options").hidden = delay.disabled = !playbackStatus.checked;
    const checks = [playbackStatus, playbackDetails, artwork];
    playbackAll.checked = checks.every(input => input.checked);
    playbackAll.indeterminate = !playbackAll.checked && checks.some(input => input.checked);
  }

  playbackAll.addEventListener("change", () => {
    playbackStatus.checked = playbackDetails.checked = artwork.checked = playbackAll.checked;
    syncPlaybackAll();
  });
  playbackStatus.addEventListener("change", syncPlaybackAll);
  playbackDetails.addEventListener("change", syncPlaybackAll);
  artwork.addEventListener("change", syncPlaybackAll);
  function jumpPlayback(): void {
    query<HTMLElement>("#playback-group").scrollIntoView({ block: "start" });
    playbackAll.focus({ preventScroll: true });
  }
  query<HTMLButtonElement>("#jump-playback").addEventListener("click", jumpPlayback);

  function updateThresholdInput(): void {
    thresholdInput.disabled = !consentInput.checked;
  }

  function openPrivacy(): void {
    closeContextMenu();
    privacyError.hidden = true;
    const saved = deps.playbackConsent.read();
    const options = deps.playbackConsent.options();
    browsers.checked = options?.browsers ?? false;
    delay.value = String(options?.pauseSeconds ?? 30);
    playbackStatus.checked = saved.status;
    playbackDetails.checked = saved.details;
    artwork.checked = saved.artwork;
    syncPlaybackAll();
    consentInput.checked = hasActivityWakeConsent();
    const thresholdMinutes = idle.thresholdMinutes();
    thresholdInput.value = thresholdMinutes === null ? "" : String(thresholdMinutes);
    updateThresholdInput();
    showDialog(privacyDialog, () => consentInput);
    privacyDialog.scrollTop = 0;
  }

  consentInput.addEventListener("change", updateThresholdInput);
  privacyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!privacyForm.reportValidity()) return;
    try {
      idle.saveSettings(consentInput.checked, Number(thresholdInput.value));
      deps.playbackConsent.save({ status: playbackStatus.checked, details: playbackDetails.checked, artwork: artwork.checked },
        { browsers: browsers.checked, pauseSeconds: Number(delay.value) });
      deps.syncMusic();
    } catch {
      privacyError.hidden = false;
      privacyError.scrollIntoView({ block: "nearest" });
      return;
    }
    if (deps.getMode() === "away") deps.away.setWakeListeners(consentInput.checked);
    closeDialog(privacyDialog);
  });

  // Update: the automatic check at startup, a check now, and installing what
  // it found. The page follows the check while open (updates.ts).
  const updateDialog = query<HTMLDialogElement>("#update-settings");
  const updateForm = query<HTMLFormElement>("#update-settings-form");
  const autoCheckInput = query<HTMLInputElement>("#update-auto-check");
  const checkButton = query<HTMLButtonElement>("#update-check");
  const updateStatus = query<HTMLElement>("#update-status");
  const updateFound = query<HTMLElement>("#update-found");
  const updateNotes = query<HTMLElement>("#update-notes");
  const installButton = query<HTMLButtonElement>("#update-install");
  query<HTMLElement>("#update-current").textContent = `目前版本：${deps.updates.currentVersion}`;

  function renderUpdate(state: UpdateState): void {
    updateStatus.textContent = statusText(state);
    checkButton.disabled = state.kind === "checking" || state.kind === "installing";
    const update = "update" in state ? state.update : null;
    updateFound.hidden = update === null;
    updateNotes.textContent = update?.notes ?? "";
    installButton.disabled = state.kind === "installing" || deps.updates.development;
    installButton.textContent = deps.updates.development ? "開發版不能安裝更新" : "下載並安裝";
  }
  deps.updates.onChange(renderUpdate);

  function openUpdate(): void {
    closeContextMenu();
    autoCheckInput.checked = autoCheckEnabled();
    renderUpdate(deps.updates.state);
    showDialog(updateDialog, () => (installButton.disabled || updateFound.hidden ? checkButton : installButton));
  }

  checkButton.addEventListener("click", () => void deps.updates.checkNow());
  installButton.addEventListener("click", () => void deps.updates.install());
  updateForm.addEventListener("submit", (event) => {
    event.preventDefault();
    saveAutoCheck(autoCheckInput.checked);
    closeDialog(updateDialog);
  });

  // 番茄鐘整合: following the pomodoro app. The status follows the link while
  // the page is open; the note says when this run is not the switch's to decide.
  const pomodoroDialog = query<HTMLDialogElement>("#pomodoro-settings");
  const pomodoroForm = query<HTMLFormElement>("#pomodoro-settings-form");
  const followInput = query<HTMLInputElement>("#pomodoro-follow");
  const pomodoroStatus = query<HTMLElement>("#pomodoro-status");
  const pomodoroNote = query<HTMLElement>("#pomodoro-note");

  function renderPomodoro(): void {
    pomodoroStatus.textContent = LINK_STATUS_TEXT[deps.pomodoro.status()];
    const note = SITUATION_NOTES[deps.pomodoro.situation()];
    pomodoroNote.textContent = note;
    pomodoroNote.hidden = note === "";
  }

  function openPomodoro(): void {
    closeContextMenu();
    followInput.checked = deps.pomodoro.saved();
    renderPomodoro();
    showDialog(pomodoroDialog, () => followInput);
  }

  pomodoroForm.addEventListener("submit", (event) => {
    event.preventDefault();
    // Saving without a change leaves this run as it is (for example stopped).
    if (followInput.checked !== deps.pomodoro.saved()) deps.pomodoro.save(followInput.checked);
    closeDialog(pomodoroDialog);
  });

  // Focus/rest cycle.
  const cycleDialog = query<HTMLDialogElement>("#cycle-settings");
  const cycleForm = query<HTMLFormElement>("#cycle-settings-form");
  const focusInput = query<HTMLInputElement>("#focus-duration");
  const restInput = query<HTMLInputElement>("#rest-duration");
  const cycleToggle = query<HTMLButtonElement>("#cycle-toggle");
  const soundDialog = query<HTMLDialogElement>("#sound-settings");
  const loadSounds = createSoundPanel(deps.sounds, popupFocus);
  function openSound(): void {
    closeContextMenu();
    showDialog(soundDialog, () => query<HTMLButtonElement>("#sound-settings .settings-back"));
    void loadSounds();
  }

  function openCycle(): void {
    closeContextMenu();
    const settings = cycle.settings();
    focusInput.value = String(settings.focusMinutes);
    restInput.value = String(settings.restMinutes);
    cycleToggle.textContent = cycle.isActive() ? "停止循環" : "開始循環";
    showDialog(cycleDialog, () => focusInput);
  }

  function saveCycle(): boolean {
    if (!cycleForm.reportValidity()) return false;
    cycle.saveSettings({
      ...cycle.settings(),
      focusMinutes: Number(focusInput.value),
      restMinutes: Number(restInput.value),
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
    deps.sounds.prime();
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
  const introInput = query<HTMLInputElement>("#startup-intro-enabled");
  // 預覽 plays it whatever the checkbox says, and changes nothing.
  query<HTMLButtonElement>("#startup-intro-preview").addEventListener("click", () => void deps.intro.play());

  function updateInfoNote(): void {
    infoNote.textContent = infoModeNotes[selectedInfo()];
  }
  const PANEL_GAP = 8;
  let panel: { height: number; side: PanelSide } | undefined;

  const musicDialog = query<HTMLDialogElement>("#music-settings");
  const musicForm = query<HTMLFormElement>("#music-settings-form");
  const coverScene = query<HTMLSelectElement>("#cover-scene");
  const cover = query<HTMLSelectElement>("#city-cover");
  const sample = query<HTMLCanvasElement>("#city-sample").getContext("2d")!;
  const timeControl = query<HTMLElement>("#cover-time");
  const tip = query<HTMLElement>("#cover-tip");
  const artPrivacy = query<HTMLButtonElement>("#album-privacy");
  const coverNote = query<HTMLElement>("#cover-note");
  const defaultNote = coverNote.textContent;
  let albumDraft: Cover | null = null;
  let albumSample: HTMLCanvasElement | null = null;
  function showTip() { tip.hidden = !cover.disabled; }
  timeControl.onpointerenter = timeControl.onfocus = showTip;
  timeControl.onblur = () => { tip.hidden = true; };
  timeControl.onpointerleave = () => {
    if (document.activeElement !== timeControl) tip.hidden = true;
  };
  musicDialog.addEventListener("keydown", event => {
    if (event.key === "Escape" && !tip.hidden) {
      event.preventDefault();
      tip.hidden = true;
    }
  });
  artPrivacy.onclick = () => {
    albumDraft = parseCover(cover.value);
    closeDialog(musicDialog);
  };
  let sampleClock = 0;
  let samplePhase = -1;
  let sampleScene: CoverScene | undefined;
  function refreshSample() {
    const phase = coverPhase(parseCover(cover.value), new Date().getHours());
    const scene = parseCoverScene(coverScene.value);
    if (samplePhase === phase && sampleScene === scene) return;
    sampleScene = scene;
    samplePhase = phase;
    sample.clearRect(0, 0, 120, 120);
    const album = scene === "album";
    const photo = album && albumSample;
    sample.canvas.classList.toggle("photo", !!photo);
    sample.drawImage(createSleeve(phase, album ? fallbackScene() : scene).art, 40, 36, 120, 120, 0, 0, 120, 120);
    if (photo) sample.drawImage(photo, 6, 5, 108, 108);
  }
  function previewCover() {
    const choice = parseCover(cover.value);
    const album = coverScene.value === "album";
    tip.hidden = true;
    cover.disabled = album;
    if (album) {
      timeControl.tabIndex = 0;
      timeControl.setAttribute("aria-describedby", "cover-tip");
    } else {
      timeControl.removeAttribute("tabindex");
      timeControl.removeAttribute("aria-describedby");
    }
    artPrivacy.hidden = !album || deps.playbackConsent.read().artwork;
    coverNote.textContent = !album ? defaultNote : artPrivacy.hidden
      ? "聽音樂時顯示封面。沒有圖片時沿用原本的風景。"
      : "請先同意讀取媒體封面。未同意時沿用原本的風景。";
    if (musicDialog.open) void fitPreviewPanel(musicDialog);
    refreshSample();
    window.clearInterval(sampleClock);
    if (choice === "auto") sampleClock = window.setInterval(refreshSample, 10000);
    deps.applyCover(choice, parseCoverScene(coverScene.value));
  }
  cover.addEventListener("change", previewCover);
  coverScene.addEventListener("change", previewCover);

  function openMusic(): void {
    closeContextMenu();
    coverScene.value = albumDraft ? "album" : storedCoverScene();
    cover.value = albumDraft ?? storedCover();
    albumDraft = null;
    previewCover();
    showDialog(musicDialog, () => coverScene);
    void fitPreviewPanel(musicDialog);
  }

  musicDialog.addEventListener("close", () => {
    window.clearInterval(sampleClock);
    tip.hidden = true;
    samplePhase = -1;
    sample.clearRect(0, 0, 120, 120);
    deps.applyCover(storedCover(), storedCoverScene());
    void deps.layoutPet(storedPetSize());
  });
  musicForm.addEventListener("submit", (event) => {
    event.preventDefault();
    saveCoverScene(parseCoverScene(coverScene.value));
    saveCover(parseCover(cover.value));
    returningFrom = "music";
    closeDialog(musicDialog);
  });

  const loginInput = query<HTMLInputElement>("#login-start");
  const loginError = query<HTMLElement>("#login-error");
  query<HTMLElement>("#login-preview").hidden = !import.meta.env.DEV;
  let loginSaved = false;
  let appearanceRun = 0;

  function openAppearance(): void {
    const run = ++appearanceRun;
    loginInput.disabled = true;
    loginInput.checked = false;
    loginError.hidden = true;
    void invoke<boolean>("login_enabled").then(enabled => {
      if (run !== appearanceRun) return;
      loginSaved = loginInput.checked = enabled;
      loginInput.disabled = false;
    }).catch(() => {
      if (run !== appearanceRun) return;
      loginError.textContent = "無法讀取登入啟動設定，其他選項仍可調整。";
      loginError.hidden = false;
    });
    closeContextMenu();
    const stored = storedPetSize();
    for (const input of sizeInputs) input.checked = Number(input.value) === stored;
    const info = storedInfoMode();
    for (const input of infoInputs) input.checked = input.value === info;
    introInput.checked = introEnabled();
    updateInfoNote();
    showDialog(appearanceDialog, () => sizeInputs.find((input) => input.checked) ?? null);
    void fitPreviewPanel(appearanceDialog);
  }

  async function fitPreviewPanel(dialog: HTMLDialogElement): Promise<void> {
    // The panel may initially be squeezed to a scrolling box.
    const borders = dialog.offsetHeight - dialog.clientHeight;
    const height = dialog.scrollHeight + borders + 2 * PANEL_GAP;
    const side = await deps.panelSide(height);
    if (!dialog.open) return;
    const placement = { height, side };
    if (dialog === appearanceDialog) panel = placement;
    await deps.layoutPet(dialog === appearanceDialog ? selectedSize() : storedPetSize(), placement);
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
    appearanceRun++;
    panel = undefined;
    deps.applyInfoMode(storedInfoMode());
    void deps.layoutPet(storedPetSize());
  });
  let savingLogin = false;
  appearanceForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (savingLogin) return;
    if (!loginInput.disabled && loginInput.checked !== loginSaved) {
      const run = appearanceRun;
      savingLogin = loginInput.disabled = true;
      try {
        const saved = await invoke<boolean>("set_login_enabled", { enabled: loginInput.checked });
        if (run !== appearanceRun) return;
        if (saved !== loginInput.checked) throw new Error();
        loginSaved = saved;
      } catch {
        if (run !== appearanceRun) return;
        loginError.textContent = "無法儲存登入啟動設定，請確認使用的是已安裝的版本。";
        loginError.hidden = false;
        loginInput.checked = loginSaved;
        return;
      } finally {
        savingLogin = false;
        if (run === appearanceRun) loginInput.disabled = false;
      }
    }
    savePetSize(selectedSize());
    saveInfoMode(selectedInfo());
    saveIntroEnabled(introInput.checked);
    closeDialog(appearanceDialog);
  });

  // Clear all data: a confirmation, then the app restarts with nothing saved.
  const clearDialog = query<HTMLDialogElement>("#clear-data");
  const clearConfirm = query<HTMLButtonElement>("#clear-data-confirm");

  function openClearData(): void {
    closeContextMenu();
    query("#clear-error").setAttribute("hidden", "");
    clearConfirm.disabled = false;
    // Cancel is the safe default for the keyboard.
    showDialog(clearDialog, () => query<HTMLButtonElement>("#clear-data-cancel"));
  }

  clearConfirm.addEventListener("click", () => {
    clearConfirm.disabled = true;
    void deps.clearAllData().catch(() => {
      clearConfirm.disabled = false;
      query("#clear-error").removeAttribute("hidden");
    });
  });

  // Uninstall: a confirmation, then the app opens its uninstaller and quits.
  // The uninstaller asks whether to keep the settings.
  const uninstallDialog = query<HTMLDialogElement>("#uninstall");
  const uninstallConfirm = query<HTMLButtonElement>("#uninstall-confirm");
  const uninstallError = query<HTMLElement>("#uninstall-error");

  function openUninstall(): void {
    closeContextMenu();
    uninstallError.hidden = true;
    uninstallConfirm.disabled = deps.development;
    uninstallConfirm.textContent = deps.development ? "開發版不能解除安裝" : "關閉並解除安裝";
    showDialog(uninstallDialog, () => query<HTMLButtonElement>("#uninstall-cancel"));
  }

  uninstallConfirm.addEventListener("click", () => {
    uninstallConfirm.disabled = true;
    deps.uninstall().catch((error: unknown) => {
      uninstallError.textContent = typeof error === "string"
        ? error
        : "無法開啟解除安裝程式，請從 Windows 設定的「已安裝的應用程式」移除小精靈。";
      uninstallError.hidden = false;
      uninstallConfirm.disabled = false;
    });
  });

  // The home page. Choosing a page closes it first; the page opens from its
  // close event, so the two modal dialogs never overlap.
  const homeDialog = query<HTMLDialogElement>("#settings-home");
  const pages: Record<string, () => void> = {
    cycle: openCycle,
    sound: openSound,
    reminders: openReminders,
    notices: () => openAwaySign(true),
    appearance: openAppearance,
    music: openMusic,
    pomodoro: openPomodoro,
    privacy: openPrivacy,
    update: openUpdate,
    "clear-data": openClearData,
    uninstall: openUninstall,
  };
  let pendingPage: string | null = null;

  function showHome(focusPage?: string): void {
    showDialog(homeDialog, () =>
      document.querySelector<HTMLButtonElement>(`[data-settings-page="${focusPage ?? "cycle"}"]`));
  }

  // Back to the home page from a page, with nothing saved. The home page
  // opens from the page's close event, after the page has really closed.
  const pageDialogs: Record<string, { dialog: HTMLDialogElement; cancel: string }> = {
    sound: { dialog: soundDialog, cancel: "#sound-cancel" },
    cycle: { dialog: cycleDialog, cancel: "#cycle-settings-cancel" },
    notices: { dialog: awayDialog, cancel: "#away-settings-cancel" },
    reminders: { dialog: reminderDialog, cancel: "#reminder-settings-cancel" },
    appearance: { dialog: appearanceDialog, cancel: "#appearance-settings-cancel" },
    music: { dialog: musicDialog, cancel: "#music-settings-cancel" },
    pomodoro: { dialog: pomodoroDialog, cancel: "#pomodoro-settings-cancel" },
    privacy: { dialog: privacyDialog, cancel: "#privacy-settings-cancel" },
    update: { dialog: updateDialog, cancel: "#update-settings-cancel" },
    "clear-data": { dialog: clearDialog, cancel: "#clear-data-cancel" },
    uninstall: { dialog: uninstallDialog, cancel: "#uninstall-cancel" },
  };
  let returningFrom: string | null = null;

  for (const [page, { dialog, cancel }] of Object.entries(pageDialogs)) {
    const rememberOrigin = (): void => {
      returningFrom = dialog === awayDialog && awayBack.hidden ? null : page;
    };
    const back = (): void => {
      rememberOrigin();
      if (dialog.open) dialog.close();
    };
    for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-settings-back]")) {
      button.addEventListener("click", back);
    }
    query<HTMLButtonElement>(cancel).addEventListener("click", back);
    // Esc. The dialog still closes by itself (Chromium may not let it be
    // stopped); the close event below then shows the home page.
    dialog.addEventListener("cancel", rememberOrigin);
    dialog.addEventListener("close", () => {
      const from = returningFrom;
      returningFrom = null;
      if (albumDraft && page === "music") {
        openPrivacy();
        artwork.focus();
        artwork.scrollIntoView({ block: "center" });
      } else if (albumDraft && page === "privacy") openMusic();
      else if (from === page) showHome(page);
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

  // Closing without saving, as 取消 would but without going back to the home
  // page: when another window takes the focus, or on a click outside the panel
  // (the modal's backdrop, which covers the transparent rest of the window).
  const allDialogs = [...document.querySelectorAll<HTMLDialogElement>("dialog.settings-dialog")];
  function closeAll(): void {
    pendingPage = null;
    albumDraft = null;
    returningFrom = null;
    for (const dialog of allDialogs) closeDialog(dialog);
  }
  for (const dialog of allDialogs) {
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      if (!inside) closeAll();
    });
  }

  return {
    openMusic,
    updateAlbumSample(image: HTMLCanvasElement | null) {
      albumSample = image;
      samplePhase = -1;
      if (musicDialog.open) refreshSample();
    },
    openPlaybackPrivacy(): void {
      openPrivacy();
      jumpPlayback();
    },
    openHome(): void {
      closeContextMenu();
      showHome();
    },
    /** Direct shortcut in 暫離 › 修改告示文字… */
    openAwaySign: () => openAwaySign(),
    /** The link or this run changed: an open 番茄鐘整合 page shows it. */
    pomodoroChanged(): void {
      if (pomodoroDialog.open) renderPomodoro();
    },
  };
}
