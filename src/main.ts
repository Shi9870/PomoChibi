/// <reference types="vite/client" />
/// <reference path="./env.d.ts" />
import { createArtReader, decodeCover } from "./albumArt";
import { createSongCard, createSongReader } from "./songInfo";
import { createSounds } from "./sounds";
import { createMusicMonitor } from "./musicMonitor";
import { createPlaybackConsent } from "./playbackConsent";
import { createVinyl } from "./vinyl";
import type { RestActivity } from "./contextMenu";
import { createPetDrag } from "./petDrag";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { check as checkForUpdate } from "@tauri-apps/plugin-updater";
import { createAwayFlow } from "./awayFlow";
import { saveAwayProfile, SCENE_IDS, storedAwayMessage, storedAwayProfile } from "./awayProfile";
import { createAwayReturn } from "./awayReturn";
import { createAwayStage } from "./awayStage";
import { createClickThrough, type Hit, type Point } from "./clickThrough";
import { createContextMenu } from "./contextMenu";
import { createCycle } from "./cycle";
import { createDesktopPlayer, loadDesktopFrames, MIN_REMINDER_MS, reminderTiming, stateLabels, type DesktopPlayer, type DesktopState } from "./desktopPet";
import { createDevMenu } from "./devMenu";
import { FOLLOW_AWAY_HINT, FOLLOW_AWAY_SIGN, FOLLOW_REASON, followDesktopState, type Presentation } from "./follow";
import { createExitOutro } from "./exitOutro";
import { createFollowController, saveFollow, storedFollow } from "./followController";
import { createPomodoroRun } from "./pomodoroRun";
import { storedInfoMode, type InfoMode } from "./infoMode";
import { createIdleMonitor, initializeWakeConsent, hasActivityWakeConsent } from "./idleMonitor";
import { canShowReminder, desktopStateFor, labelFor, modeChange, speechFor } from "./modes";
import { createFrameLoader, loadPack, type Pack } from "./pack";
import { companionRenderer, companionSheet, withPomo } from "./pomo";
import { createPetHover } from "./petHover";
import { storedPetSize, type PetSize } from "./petSize";
import { createPopupFocus } from "./popupFocus";
import { createReminders } from "./reminders";
import { drawSceneThumbnail } from "./sceneThumbnails";
import { createSettings } from "./settings";
import { createStartupIntro, introEnabled, playsAtStart } from "./startupIntro";
import type { DesktopMode, Mode } from "./types";
import { createUpdates, STARTUP_CHECK_DELAY_MS } from "./updates";
import { createWindowManager, type PanelSide } from "./windowManager";

// Entry point: owns the current mode and the desktop pet, and wires the
// feature modules together.
const scene = document.querySelector<HTMLElement>("#scene")!;
const stateName = document.querySelector<HTMLElement>("#state-name")!;
const cycleTimer = document.querySelector<HTMLElement>("#cycle-timer")!;
const speech = document.querySelector<HTMLElement>("#speech")!;
const petCanvas = document.querySelector<HTMLCanvasElement>("#pet-canvas")!;
// Read back to tell the pet's pixels from its transparent surroundings.
const petContext = petCanvas.getContext("2d", { alpha: true, willReadFrequently: true })!;
const contextMenuElement = document.querySelector<HTMLElement>("#context-menu")!;
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
// The opening animation, where the pet stands (startupIntro.ts).
const intro = createStartupIntro({
  scene,
  image: document.querySelector<HTMLImageElement>("#startup-intro")!,
  petRect: () => visiblePet().getBoundingClientRect(),
});

let mode: Mode = "rest";
// A manual rest activity survives away, but not a cycle or following.
let chosenActivity: RestActivity = "rest";
let desktopPlayer: DesktopPlayer | null = null;
// Following: ends the wait for the wave on coming back (desktopPet's away-return).
let deskReturned: (() => void) | null = null;
// Hidden in the tray, the pet stops animating until the tray shows it again.
let companionHidden = false;

// The character pack (built-in Ryder for now). index.html preloads its
// manifest and first frame, so loading it adds no extra round trip.
const PACK_URL = "/packs/ryder/";
let pack: Pack | null = null;
const packReady = loadPack(PACK_URL).then((loaded) => (pack = withPomo(loaded)));

const currentMode = (): Mode => mode;
/** 遊戲中 applies: chosen, resting, and no cycle. */
const gaming = (): boolean => chosenActivity === "game" && mode === "rest" && !cycle.isActive();
const musicSpeech = () => reducedMotionQuery.matches ? "一起聽音樂吧。" : "沿著唱片外圈撥一撥。";
const FOCUS_END_SPEECH = "專注時間到，休息一下。";

// How much shows around the pet (infoMode.ts). Some text shows for a while
// whatever the mode: a notice in the speech bubble (the end of a focus
// period, an error), and in the minimal mode a peek at the state after it
// changes. Reminders show through data-reminding (reminders.ts).
const NOTICE_MS = 8000;
const PEEK_MS = 5000;
let noticeTimer = 0;
let peekTimer = 0;

function applyInfoMode(info: InfoMode): void {
  scene.dataset.info = info;
}

/** Shows the speech bubble in every mode, for `ms` or until the page reloads. */
function showNotice(text: string, ms: number | null = NOTICE_MS): void {
  speech.textContent = text;
  scene.dataset.notice = "true";
  window.clearTimeout(noticeTimer);
  if (ms !== null) noticeTimer = window.setTimeout(() => { scene.dataset.notice = "false"; }, ms);
}

function peekAtState(): void {
  scene.dataset.peek = "true";
  window.clearTimeout(peekTimer);
  peekTimer = window.setTimeout(() => { scene.dataset.peek = "false"; }, PEEK_MS);
}

// The away flow reports a failure through the speech bubble.
const speechNotices = {
  get textContent(): string { return speech.textContent; },
  set textContent(text: string | null) { showNotice(text ?? ""); },
};
const readIdleMs = (): Promise<number> => invoke<number>("get_idle_duration_ms");
const readDisplayRequired = (): Promise<boolean> => invoke<boolean>("display_required");

const appWindow = createWindowManager(() => {
  if (mode === "away") return "away";
  return away.isTransitioning() ? "transition" : "desktop";
}, () => visiblePet().getBoundingClientRect());

const sounds = createSounds();
const cycle = createCycle({
  timer: cycleTimer,
  getMode: currentMode,
  renderMode,
  primeAudio: sounds.prime,
  cue: id => sounds.cue(id, follow.following(), false),
  showPendingReminders: () => {
    if (!cycle.isActive()) reminders.holdForBreak(0);
    reminders.showPending();
  },
  pauseVisibleReminder: () => reminders.pauseVisible(),
  announceFocusEnd: () => {
    if (!reminders.activeText()) showNotice(FOCUS_END_SPEECH);
    reminders.holdForBreak(NOTICE_MS);
  },
});

const reminders = createReminders({
  scene,
  speech,
  // While following, only the pomodoro app's breaks, and never while hidden
  // or on the away screen.
  canShow: () => follow.following()
    ? (follow.presentation()?.reminders ?? false) && !companionHidden && mode !== "away"
    : canShowReminder(mode, away.isTransitioning(), cycle.isActive()),
  idleSpeech: () => follow.presentation()?.speech ?? (restActivity() === "music" ? musicSpeech() : speechFor(mode, null, gaming())),
  onChange: updateDesktopAnimation,
  leadMs: () => desktopPlayer?.delayMs() ?? 0,
  playCue(id) {
    if (!companionHidden) sounds.cue(id, follow.following(), restActivity() === "music");
  },
  stopCue: sounds.stopReminder,
  // Asked right after the reminder starts playing: any props the pet is
  // still putting away delay its action.
  durationMs: () => (pack ? reminderTiming(pack, desktopStateNow(), desktopPlayer?.delayMs() ?? 0).totalMs : MIN_REMINDER_MS),
  doneAfterMs: (id) => (pack ? reminderTiming(pack, desktopStateNow(), desktopPlayer?.delayMs() ?? 0).doneAfterMs[id] ?? Infinity : Infinity),
});

const petHover = createPetHover(scene);

const stage = createAwayStage({
  scene,
  message: document.querySelector<HTMLElement>("#away-message")!,
  art: document.querySelector<SVGElement>(".away-art")!,
  sprite: document.querySelector<HTMLElement>("#away-story-sprite")!,
  canvas: document.querySelector<HTMLCanvasElement>("#away-story-frame")!,
  signMessage: document.querySelector<HTMLElement>("#away-story-message")!,
}, () => packReady, () => reducedMotionQuery.matches);

const returnAnimation = createAwayReturn(() => packReady, () => reducedMotionQuery.matches);

const away = createAwayFlow({
  returnAnimation,
  scene,
  hint: document.querySelector<HTMLElement>(".away-hint")!,
  speech: speechNotices,
  appWindow,
  stage,
  cycle,
  reminders,
  getMode: currentMode,
  renderMode,
  hasWakeConsent: hasActivityWakeConsent,
  readIdleMs,
  closeContextMenu: () => menu.close(),
  // Automatic away and the developer menu show another profile or sign for
  // one away; put the saved one back.
  onPlaybackCleared: () => stage.applyProfile(storedAwayProfile()),
});

const idle = createIdleMonitor({
  isWindowVisible: () => appWindow.isVisible(),
  readIdleMs,
  readDisplayRequired,
  getMode: currentMode,
  away,
  suspended: () => follow.following(),
});

// Following the pomodoro app (follow.ts, followController.ts; the link is in
// lib.rs). While it is followed the pomodoro app decides what the pet shows;
// the pet's own cycle, away and automatic away wait, with their settings kept.
const follow = createFollowController({
  now: () => Date.now(),
  takeOver() {
    sounds.stop();
    menu.close();
    // The pet's own away ends at once, without its return.
    void away.close();
    chosenActivity = "rest";
    // Stopped for good: following ends with the pet resting, not counting on.
    cycle.stop();
  },
  render: renderFollow,
  setCountdown(text) {
    cycleTimer.hidden = text === null;
    cycleTimer.textContent = text ?? "";
  },
  allowReminders(allowed) {
    if (allowed) reminders.showPending();
    else reminders.pauseVisible();
  },
  showAway(profile, useSavedSign) {
    void away.beginFollowed({
      profile,
      sign: useSavedSign ? storedAwayMessage() : FOLLOW_AWAY_SIGN,
      hint: FOLLOW_AWAY_HINT,
      onDismiss: () => follow.collapse(),
    });
  },
  closeAway: () => void away.close(),
  returnOnScreen: () => away.returnFollowed(),
  returnOnDesk: () => new Promise<void>((resolve) => {
    if (!desktopPlayer || companionHidden) {
      resolve();
      return;
    }
    deskReturned = resolve;
    updateDesktopAnimation();
  }),
  release() {
    // A return still on the away screen is cut short.
    void away.close();
    renderMode("rest");
    reminders.holdForBreak(0);
    reminders.showPending();
  },
  // 設定 › 番茄鐘整合 shows the link while it is open.
  onStatus: () => pomodoroChanged(),
});
function pomodoroChanged(): void {
  settings.pomodoroChanged();
}
function sendFollow(on: boolean): void {
  invoke("set_pomodoro_follow", { enabled: on }).catch((error: unknown) => console.error("Could not switch following", error));
}

// Started by the pomodoro app (pomodoroRun.ts), the pet follows it for this
// run and quits with it, after its exit animation (exitOutro.ts).
const outro = createExitOutro({
  scene,
  image: document.querySelector<HTMLImageElement>("#exit-outro")!,
  petRect: () => visiblePet().getBoundingClientRect(),
  fetch: (url) => fetch(url),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
});
const pomodoroRun = createPomodoroRun({
  startedByPomodoro: (window as Window & { pomoStartedByPomodoro?: unknown }).pomoStartedByPomodoro === true,
  setFollow: sendFollow,
  quit: () => void quitWithPomodoro(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (timer) => window.clearTimeout(timer as number),
});

async function quitWithPomodoro(): Promise<void> {
  menu.close();
  intro.skip();
  // Hidden, still, or on the away screen: nothing to watch, so quit at once.
  const watched = !companionHidden && !reducedMotionQuery.matches && mode !== "away" && !away.isTransitioning();
  if (watched) {
    // The pet is leaving: it does not come back to rest while the animation loads.
    scene.dataset.outro = "loading";
    await outro.play();
  }
  await invoke("quit_app").catch((error: unknown) => console.error("Could not quit", error));
}

const followEvents = Promise.all([
  listen("pomodoro-link", ({ payload }) => {
    follow.link(payload);
    pomodoroRun.link(follow.status());
  }),
  listen("pomodoro-state", ({ payload }) => follow.state(payload)),
  listen("pomodoro-quit", () => {
    pomodoroRun.quitAsked();
    pomodoroChanged();
  }),
  listen("pomodoro-asked", () => {
    pomodoroRun.followAsked();
    pomodoroChanged();
  }),
]);

// The pet's size (設定 › 外觀), and room above or below it for that page's
// panel. The window follows both, keeping the pet's feet in place.
async function layoutPet(size: PetSize, panel?: { height: number; side: PanelSide }): Promise<void> {
  const above = panel?.side === "above" ? panel.height : 0;
  const below = panel?.side === "below" ? panel.height : 0;
  scene.style.setProperty("--pet-size", `${size}px`);
  scene.style.setProperty("--room-above", `${above}px`);
  scene.style.setProperty("--room-below", `${below}px`);
  scene.dataset.panelSide = panel?.side ?? "";
  await appWindow.setPetSize(size, above, below);
  // Fit the open dialog to the part of the screen the window now covers.
  if (document.querySelector("dialog[open]")) await menu.refitDialogs();
  clickThrough.refresh();
}

const popupFocus = createPopupFocus(appWindow, () => invoke<[number, boolean]>("foreground_window"));

// 設定's home page names the version (and a developer build), for bug reports.
document.querySelector<HTMLElement>("#app-version")!.textContent =
  `PomoChibi ${import.meta.env.APP_VERSION}${import.meta.env.DEV ? "（開發版）" : ""}`;

// 設定 › 更新 (updates.ts). The plugin fetches the signed latest.json named
// in tauri.conf.json, and checks the installer's signature before running it.
const updates = createUpdates({
  currentVersion: import.meta.env.APP_VERSION,
  development: import.meta.env.DEV,
  async check() {
    const update = await checkForUpdate({ timeout: 15_000 });
    if (!update) return null;
    return {
      version: update.version,
      notes: update.body ?? "",
      async install(onProgress) {
        let total = 0;
        let received = 0;
        await update.downloadAndInstall((event) => {
          if (event.event === "Started") total = event.data.contentLength ?? 0;
          else if (event.event === "Progress") received += event.data.chunkLength;
          onProgress(total > 0 ? Math.min(1, received / total) : null);
        });
      },
    };
  },
  notify: (text) => showNotice(text),
});

const generation = (window as Window & { pomoConsentGeneration?: number | null }).pomoConsentGeneration ?? null;
const playbackConsent = createPlaybackConsent(localStorage, generation);
let monitoringReady = false;
const musicMonitor = createMusicMonitor({
  options: () => monitoringReady && !companionHidden && !follow.following() && !cycle.isActive()
    && mode === "rest" && chosenActivity === "rest" ? playbackConsent.options() : null,
  query: (browsers) => invoke("playing_music", { browsers }),
  now: () => performance.now(),
  changed: () => {
    if (restActivity() !== null) renderMode(mode);
  },
});
const settings = createSettings({
  sounds,
  syncMusic() {
    if (!playbackConsent.read().status) musicMonitor.clearOverride();
    musicMonitor.sync();
    syncSong();
  },
  playbackConsent,
  popupFocus,
  closeContextMenu: () => menu.close(),
  getMode: currentMode,
  cycle,
  reminders,
  stage,
  away,
  idle,
  updates,
  intro,
  clearAllData,
  // A release build quits here; the uninstaller takes over.
  uninstall: () => invoke("uninstall"),
  development: import.meta.env.DEV,
  layoutPet,
  panelSide: (height) => appWindow.panelSide(height),
  applyInfoMode,
  applyCover(choice, scene) {
    vinyl.setCover(choice, scene);
    syncArtwork();
  },
  noticeDefaults: () => Object.fromEntries(SCENE_IDS.flatMap((id) => {
    const text = pack?.actions[`away-hold@${id}`]?.notice?.text;
    return text ? [[id, text]] : [];
  })),
  pomodoro: {
    saved: storedFollow,
    save(on) {
      saveFollow(on);
      pomodoroRun.userChose(on);
    },
    status: () => follow.status(),
    situation: () => pomodoroRun.situation(),
  },
});

const menu = createContextMenu({
  element: contextMenuElement,
  popupFocus,
  scene,
  appWindow: {
    ...appWindow,
    async hide() {
      petDrag.cancel();
      await appWindow.hide();
      companionHidden = true;
      sounds.stopReminder();
      follow.setHidden(true);
      updateDesktopAnimation();
    },
  },
  blockedReason: () => (follow.following() ? FOLLOW_REASON : null),
  away,
  getMode: currentMode,
  setMode,
  cycleItem,
  toggleCycle,
  restActivity,
  chooseRestActivity,
  awayProfile: storedAwayProfile,
  chooseAway: (profile) => {
    if (follow.following()) return;
    saveAwayProfile(profile, storedAwayMessage());
    stage.applyProfile(profile);
    void setMode("away");
  },
  editAwaySign: () => settings.openAwaySign(),
  drawAwayThumbnail: (profile, canvas) => {
    if (pack) drawSceneThumbnail(pack, profile, canvas).catch((error: unknown) => console.error("Scene picture failed to load", error));
  },
  hasWakeConsent: hasActivityWakeConsent,
  openMusic: settings.openMusic,
  openSettings: () => settings.openHome(),
  devMenu: import.meta.env.DEV
    ? createDevMenu({
      reminders,
      cycle,
      away,
      getMode: currentMode,
      setMode,
      canSkipRest: () => desktopStateNow() === "rest" && restActivity() !== "music" && desktopPlayer !== null && !reducedMotionQuery.matches,
      skipRest: () => desktopPlayer?.nextRest?.(),
      previewRest: (id) => desktopPlayer?.previewRest?.(id),
      canVaryGame: () => desktopStateNow() === "game" && desktopPlayer !== null && !reducedMotionQuery.matches,
      varyGame: () => desktopPlayer?.nextGameVariation?.(),
      following: () => follow.following(),
    })
    : undefined,
});

// 設定 › 清除所有資料. Empty the page's storage at once, then let the native
// side delete WebView2's files (which can keep old values on disk) and restart.
async function clearAllData(): Promise<void> {
  playbackConsent.save({ status: false, details: false, artwork: false });
  musicMonitor.manual(false);
  musicMonitor.sync();
  syncSong();
  // A release restarts here. Only clear the live webview after a
  // successful development reset; errors must remain visible for retry.
  await invoke("clear_all_data");
  await sounds.clear();
  localStorage.clear();
  window.location.reload();
}

function renderMode(nextMode: Mode): void {
  // While following, what shows is the pomodoro app's (a late call from the
  // pet's own cycle or away must not paint over it).
  const followed = follow.presentation();
  if (followed) {
    renderFollow(followed, nextMode === "away");
    return;
  }
  if (nextMode !== mode) {
    // A new mode brings its own line; an old notice no longer applies.
    window.clearTimeout(noticeTimer);
    scene.dataset.notice = "false";
    if (nextMode !== "away") peekAtState();
  }
  mode = nextMode;
  scene.dataset.mode = nextMode;
  const music = restActivity() === "music";
  stateName.textContent = music ? "聽音樂中" : labelFor(nextMode, gaming());
  speech.textContent = music ? reminders.activeText() ?? musicSpeech() : speechFor(nextMode, reminders.activeText(), gaming());
  updateDesktopAnimation();
}

/**
 * What the pomodoro app's state looks like (see follow.ts). `toAway`: the
 * followed away screen is coming up (awayFlow.ts).
 */
function renderFollow(p: Presentation, toAway = false): void {
  // The followed away screen keeps the away mode until it is put away. Focus
  // and the pause count as focus for the rest of the app, the rest (away on
  // the desktop included) as rest.
  if (p.reminders && mode === "focus") reminders.holdForBreak(NOTICE_MS);
  const onScreen = p.pet === "away" && away.holdsFollowed() && (toAway || mode === "away");
  const nextMode: Mode = onScreen ? "away" : p.pet === "focus" || p.pet === "paused" ? "focus" : "rest";
  if (!onScreen && stateName.textContent !== p.label) {
    window.clearTimeout(noticeTimer);
    scene.dataset.notice = "false";
    peekAtState();
  }
  mode = nextMode;
  scene.dataset.mode = nextMode;
  stateName.textContent = p.label;
  speech.textContent = reminders.activeText() ?? p.speech;
  updateDesktopAnimation();
}

async function setMode(nextMode: Mode): Promise<void> {
  if (follow.following()) return;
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

/** The menu's first item: 開始循環, or 停止循環 with the phase and the minutes left. */
function cycleItem(): { label: string; detail?: string } {
  const left = cycle.remainingMs();
  if (left === null) return { label: "開始循環" };
  const minutes = Math.max(1, Math.ceil(left / 60_000));
  return { label: "停止循環", detail: `${mode === "focus" ? "專注" : "休息"}剩 ${minutes} 分` };
}

function toggleCycle(): void {
  if (follow.following()) return;
  if (cycle.isActive()) {
    cycle.stop();
  } else {
    chosenActivity = "rest";
    cycle.start();
  }
}

/** 狀態 ›: what the pet does while resting outside a cycle; null during one. */
function restActivity(): RestActivity | null {
  if (follow.following() || cycle.isActive() || mode !== "rest") return null;
  return musicMonitor.active() ? "music" : chosenActivity;
}

function chooseRestActivity(activity: RestActivity): void {
  if (restActivity() === null) return;
  musicMonitor.manual(activity === "rest");
  chosenActivity = activity;
  renderMode(mode);
}

// desktop-v5 frames, see desktopPet.ts.
function desktopStateNow(): DesktopState {
  if (mode === "away") return "hidden";
  if (follow.returningOnDesk()) return "away-return";
  const followed = follow.presentation();
  if (followed) return followDesktopState(followed, reminders.activeIds());
  return desktopStateFor(mode, reminders.activeIds(), gaming());
}

function updateDesktopAnimation(): void {
  musicMonitor.sync();
  if (restActivity() === "music") sounds.stopReminder();
  const state = desktopStateNow();
  syncSong();
  if (!companionHidden && state === "rest" && restActivity() === "music") {
    petDrag.cancel();
    desktopPlayer?.stop();
    vinyl.show(musicMonitor.paused());
    return;
  }
  // Manual changes can wait for the disc to slide back. Reminders, focus,
  // away, hiding and following must take over immediately.
  const tidy = !companionHidden && restActivity() !== null && (state === "rest" || state === "game");
  if (vinyl.stop(tidy)) return;
  if (state !== "hidden") petCanvas.setAttribute("aria-label", stateLabels[state]);
  if (companionHidden) desktopPlayer?.stop();
  else desktopPlayer?.play(state);
}

// Windows' reduce-motion setting changed while running: start the animation
// over, so it stops or moves again at once instead of at the next state change.
reducedMotionQuery.addEventListener("change", () => {
  if (mode === "away") {
    // A return under way ends at once, as reduced motion would have had it.
    if (away.isReturning()) void away.leave();
    else if (!away.isTransitioning()) stage.replayHold(() => mode === "away");
    return;
  }
  desktopPlayer?.stop();
  if (restActivity() === "music" && !reminders.activeText()) speech.textContent = musicSpeech();
  updateDesktopAnimation();
});

// The tray's 顯示小精靈 (lib.rs): resume the animation, and from the away
// screen or its entrance come back, as a right-click would.
void listen("companion-shown", () => {
  if (companionHidden) {
    companionHidden = false;
    follow.setHidden(false);
    updateDesktopAnimation();
  }
  if (mode === "away") void away.leave();
  else if (away.isTransitioning()) void away.cancel();
});

function drawPetFrame(frame: ImageBitmap): void {
  petContext.clearRect(0, 0, petCanvas.width, petCanvas.height);
  petContext.drawImage(frame, 0, 0);
}

void packReady
  .then(async (loaded) => {
    // The app opens in rest, so its pose is the one to show first.
    const sheet = companionSheet(loaded).catch(() => null);
    const frames = await loadDesktopFrames(loaded, createFrameLoader(loaded), (frame) => {
      if (desktopStateNow() === "rest" && !away.isTransitioning()) {
        drawPetFrame(frame);
      }
    }, "rest");
    if (loaded.name === "Ryder OC" && loaded.frameSize === 128) {
      petDrag.ready(frames.idle[0]);
      vinyl.setPoses(frames.rest);
      // The regular focus clip already includes Pomo. Use the solo reference
      // for reactions so the sleeping companion can roll independently.
      if (frames.rest?.[0]) void createFrameLoader(loaded)("focus/00.png")
        .then((study) => petDrag.clickReady(frames.rest[0], study))
        .catch(() => console.warn("Click poses unavailable"));
    }
    const buddy = companionRenderer(loaded, frames, await sheet, petContext, drawPetFrame, () => reducedMotionQuery.matches);
    desktopPlayer = createDesktopPlayer(loaded, frames, buddy.show, {
      onStop: buddy.stop,
      reducedMotion: () => reducedMotionQuery.matches,
      onAwayReturned() {
        const done = deskReturned;
        deskReturned = null;
        done?.();
      },
    });
    petCanvas.dataset.framesReady = "true";
    updateDesktopAnimation();
  })
  .catch((error: unknown) => {
    console.error("Character pack failed to load", error);
    showNotice("角色素材載入失敗，請重新啟動。", null);
  });

// Visible parts of the desktop window that take the mouse; everything else
// lets clicks through to the programs underneath (see clickThrough.ts).
// The opening animation takes a click anywhere on it: the click skips it.
const SOLID_ELEMENTS = "#song-info, #song-privacy, .status-label, .speech, .context-menu, dialog, .startup-intro";
// Count pixels this close to the pet as the pet, so gaps in its outline
// (between hair spikes, say) do not let a click slip through.
const PET_MARGIN_PX = 2;

function petPixelAt(x: number, y: number): boolean {
  const canvas = petDrag.canvas.hidden ? visiblePet() : petDrag.canvas;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  const px = Math.floor((x - rect.left) * canvas.width / rect.width);
  const py = Math.floor((y - rect.top) * canvas.height / rect.height);
  const left = Math.max(0, px - PET_MARGIN_PX);
  const top = Math.max(0, py - PET_MARGIN_PX);
  const right = Math.min(canvas.width, px + PET_MARGIN_PX + 1);
  const bottom = Math.min(canvas.height, py + PET_MARGIN_PX + 1);
  if (right <= left || bottom <= top) return false;
  const { data } = canvas.getContext("2d")!.getImageData(left, top, right - left, bottom - top);
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) return true;
  return false;
}

function hitTest({ x, y }: Point): Hit {
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return null;
  const element = document.elementFromPoint(x, y);
  if (!element) return null;
  if (element === visiblePet() || element === petDrag.canvas) return petPixelAt(x, y) ? "pet" : null;
  return element.closest(SOLID_ELEMENTS) ? "ui" : null;
}

const clickThrough = createClickThrough({
  capturesAll: () => vinyl.holding() || petDrag.holding() || mode === "away" || away.isTransitioning() || !contextMenuElement.hidden ||
    document.querySelector("dialog[open]") !== null,
  hitTest,
  setClickThrough: (enabled) => invoke("set_click_through", { enabled }),
  onPetHover: (over) => petHover.petHover(over),
});
// Physical pixels from the window's top left (see set_click_through in lib.rs).
void listen<[number, number]>("cursor-over-window", ({ payload: [x, y] }) => {
  const scale = window.devicePixelRatio || 1;
  clickThrough.cursor({ x: x / scale, y: y / scale });
});

const petDrag = createPetDrag(
  scene, petCanvas, petContext, appWindow.beginPetMove, () => clickThrough.refresh(),
  () => companionHidden || mode === "away" || away.isTransitioning() || reducedMotionQuery.matches ||
    !contextMenuElement.hidden || scene.hasAttribute("data-outro") || !!document.querySelector("dialog[open]"),
  () => {
    const state = desktopStateNow();
    if (state === "focus") return "focus";
    return state === "rest" || state === "rest-short" || state === "rest-long" ? "rest" : null;
  },
);

// While the pet is dragged, Windows moves the window and the page may see the
// pointer leave; keep taking input until the pointer moves again.
let dragging = false;
function moveWindow() {
  dragging = true;
  void appWindow.startDragging();
}
const vinyl = createVinyl(petCanvas, () => clickThrough.refresh(), moveWindow, () => reducedMotionQuery.matches, updateDesktopAnimation);
const songCard = document.querySelector<HTMLElement>("#song-info")!;
const songPrivacy = document.querySelector<HTMLButtonElement>("#song-privacy")!;
function songAvailable() {
  return !companionHidden && restActivity() === "music" && desktopStateNow() === "rest"
    && !scene.hasAttribute("data-intro") && scene.dataset.notice !== "true";
}
function mediaScope() {
  if (!musicMonitor.active()) return "manual";
  const options = playbackConsent.options();
  return options ? options.browsers ? "both" : "spotify" : null;
}
const syncArtwork = createArtReader({
  access() {
    if (!vinyl.wantsAlbum() || !songAvailable() || !playbackConsent.read().artwork) return null;
    const scope = mediaScope();
    return scope ? { scope, paused: musicMonitor.active() && musicMonitor.paused() } : null;
  },
  query: (scope, known) => invoke<ArrayBuffer>("album_art", {
    automatic: scope !== "manual", browsers: scope === "both", known,
  }),
  decode: decodeCover,
  show(image) {
    vinyl.showAlbum(image);
    settings.updateAlbumSample(image);
  },
});
const syncSongReader = createSongReader({
  ...createSongCard(vinyl.canvas, reducedMotionQuery),
  hovered: () => scene.dataset.hover === "true" || songCard.matches(":hover"),
  scope() {
    if (!songAvailable() || !playbackConsent.read().details) return null;
    return mediaScope();
  },
  query: scope => invoke("song_details", { automatic: scope !== "manual", browsers: scope === "both" }),
});
function syncSong() {
  syncSongReader();
  syncArtwork();
  const prompt = songAvailable() && !musicMonitor.active() && !playbackConsent.read().details
    && (scene.dataset.hover === "true" || songPrivacy.matches(":hover"))
    && contextMenuElement.hidden && !document.querySelector("dialog[open]");
  if (songPrivacy.hidden === prompt) songPrivacy.hidden = !prompt;
}
songPrivacy.addEventListener("pointerleave", () => queueMicrotask(syncSong));
songPrivacy.addEventListener("click", () => settings.openPlaybackPrivacy());
songCard.addEventListener("pointerenter", () => syncSong());
songCard.addEventListener("pointerleave", () => queueMicrotask(syncSong));
function visiblePet() {
  return vinyl.canvas.hidden ? petCanvas : vinyl.canvas;
}
window.addEventListener("pointermove", (event) => {
  if (event.buttons === 0) dragging = false;
  clickThrough.pointer({ x: event.clientX, y: event.clientY });
}, { passive: true });
window.addEventListener("pointerout", (event) => {
  if (!event.relatedTarget && !dragging) clickThrough.pointer(null);
});
// Opening or closing the menu, a dialog or the away screen changes what takes input.
// Going away ends the opening animation: the away screen needs the window.
new MutationObserver(() => {
  syncSong();
  if (intro.isActive() && (mode === "away" || away.isTransitioning())) intro.skip();
  clickThrough.refresh();
}).observe(scene, {
  attributes: true,
  subtree: true,
  attributeFilter: ["data-mode", "data-transitioning", "hidden", "open",
    "data-info", "data-notice", "data-peek", "data-reminding", "data-hover", "data-intro"],
});
// Hidden text lets clicks through once it has faded out.
scene.addEventListener("transitionend", () => clickThrough.refresh());

function startPetDrag(event: PointerEvent) {
  if (event.button !== 0 || mode === "away") return;
  // A click on the transparent surroundings of the pet would have gone through.
  if (!petPixelAt(event.clientX, event.clientY)) return;
  event.preventDefault();
  if (petDrag.begin(event)) return;
  moveWindow();
}
petCanvas.addEventListener("pointerdown", startPetDrag);
petDrag.canvas.addEventListener("pointerdown", startPetDrag);

async function start(): Promise<void> {
  // Started by hand, at sign-in or after clearing all data: open with the
  // animation, unless it is turned off or the system asks for less motion.
  // It loads meanwhile, and the pet stays hidden until it plays (or it fails
  // and the pet shows).
  const launch = (window as Window & { pomoLaunch?: unknown }).pomoLaunch;
  const opening = playsAtStart(launch, introEnabled(), reducedMotionQuery.matches);
  if (opening) {
    scene.dataset.intro = "loading";
    intro.preload();
  }
  initializeWakeConsent(generation);
  idle.loadThreshold();
  renderMode("rest");
  cycle.loadSettings();
  sounds.load(cycle.settings());
  reminders.loadSettings();
  stage.applyProfile(storedAwayProfile());
  // Before the window is placed, this only sets the size it is placed at.
  applyInfoMode(storedInfoMode());
  await layoutPet(storedPetSize());
  await appWindow.initialize();
  // Shown now: the rest of the app starts while it plays.
  if (opening) void intro.play();
  clickThrough.refresh();
  if (hasActivityWakeConsent()) idle.start();
  // Listening first, then the link's status so far, then the switch: no
  // change in between is missed.
  await followEvents;
  follow.link(await invoke<string>("pomodoro_link_status").catch(() => "off"));
  pomodoroRun.link(follow.status());
  sendFollow(pomodoroRun.follows(storedFollow()));
  monitoringReady = true;
  musicMonitor.sync();
  window.setTimeout(() => void updates.checkAtStartup(), STARTUP_CHECK_DELAY_MS);
  await appWindow.watchMonitors();
}

void start();
