import assert from "node:assert/strict";
import test from "node:test";
import { createAwayFlow } from "../src/awayFlow.ts";
import { createIdleMonitor, initializeWakeConsent } from "../src/idleMonitor.ts";

const flush = () => new Promise((resolve) => setImmediate(resolve));
const CONSENT_KEY = "pomo-chibi.activity-wake-consent.v2";
const THRESHOLD_KEY = "pomo-chibi.idle-threshold-minutes.v1";

function storage(values = {}) {
  const map = new Map(Object.entries(values));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

function flowFixture({ consent = true, profile = "default", loadFails = false, hold = true, returns = false } = {}) {
  const listeners = new Map();
  globalThis.window = {
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type) => listeners.delete(type),
  };
  const state = { mode: "focus", calls: [], story: null, sceneActive: false };
  const scene = { dataset: { awayProfile: profile } };
  const hint = { textContent: "" };
  const speech = { textContent: "" };
  const log = (...entry) => state.calls.push(entry.length === 1 ? entry[0] : entry);
  const stage = {
    profile: () => scene.dataset.awayProfile,
    hasScene: () => state.sceneActive,
    hasHold: () => state.sceneActive || hold,
    holdShowsSign: () => !state.sceneActive && hold,
    applyProfile: (next, sign) => { scene.dataset.awayProfile = next; state.sign = sign; },
    async load(id) {
      if (loadFails) throw new Error("missing art");
      return id === "default" ? null : { id };
    },
    setScene: (loaded, ownText = true) => { state.sceneActive = loaded !== null; state.ownText = ownText; },
    showSceneFrame: () => {},
    playStoryboard: (isPlaying, onDone) => { state.story = { isPlaying, onDone }; },
    stopStoryboard: () => log("stopStoryboard"),
    playHold: () => log("playHold"),
    playReturn: (art, onDone) => { state.returning = { id: art.id, onDone }; log("playReturn", art.id); },
    clear: () => { state.sceneActive = false; log("clear"); },
  };
  const away = createAwayFlow({
    scene, hint, speech, stage,
    // With `returns` the prepared return plays and waits for the test to end it.
    returnAnimation: {
      prepare(id) { state.prepared = id; },
      take() {
        state.taken = state.prepared;
        state.prepared = undefined;
        return returns && state.taken ? { id: state.taken } : null;
      },
      stop() { state.prepared = undefined; },
    },
    appWindow: {
      primaryMonitor: async () => ({ name: "primary" }),
      outerPosition: async () => ({ x: 10, y: 20 }),
      showAway: async (_monitor, kind) => log("showAway", kind),
      placeDesktopWindow: async (position) => log("place", position),
      restoreDesktop: async (position) => log("restore", position),
    },
    cycle: { pause: () => log("cycle.pause"), resume: () => log("cycle.resume") },
    reminders: { pauseVisible: () => log("reminders.pause"), showPending: () => log("reminders.show") },
    getMode: () => state.mode,
    renderMode: (next) => { state.mode = next; },
    hasWakeConsent: () => consent,
    readIdleMs: async () => 5000,
    closeContextMenu: () => {},
    // As main.ts does: the saved profile comes back after a one-off one.
    onPlaybackCleared: () => { scene.dataset.awayProfile = profile; state.sign = undefined; },
  });
  return { away, state, scene, hint, speech, listeners };
}

test("a one-off restroom preview plays its whole return full screen, then the pet comes back", async () => {
  const { away, state, scene, listeners } = flowFixture({ profile: "eating", returns: true });
  await away.begin({ preview: "toilet" });
  state.calls.length = 0;
  let restored = false;
  const restoring = away.leave().then(() => { restored = true; });
  await flush();
  assert.equal(state.returning.id, "toilet");
  assert.equal(away.isReturning(), true);
  assert.equal(scene.dataset.awayReturning, "true");
  assert.equal(scene.dataset.awayStoryStatic, "true", "the return shows on the away screen");
  assert.equal(state.mode, "away", "still away while it plays");
  assert.deepEqual(state.calls, [["playReturn", "toilet"]], "no shrinking, countdown or reminders yet");
  assert.deepEqual([...listeners.keys()], ["keydown"], "only Esc is heard, to skip");
  assert.equal(restored, false);

  state.returning.onDone();
  await restoring;
  assert.equal(away.isReturning(), false);
  assert.equal(scene.dataset.awayReturning, "false");
  assert.equal(state.mode, "focus");
  assert.deepEqual(state.calls.slice(1).map((call) => Array.isArray(call) ? call[0] : call),
    ["clear", "restore", "cycle.resume", "reminders.show"]);
  assert.equal(scene.dataset.awayProfile, "eating", "the preview does not replace the saved scene");
  assert.equal(listeners.size, 0);
});

test("Esc, a right click or the tray during the return skips the rest of it", async () => {
  const { away, state, listeners } = flowFixture({ profile: "cooking", returns: true });
  await away.begin();
  const restoring = away.leave();
  await flush();
  const key = (name) => {
    const event = { key: name, prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} };
    listeners.get("keydown")(event);
    return event;
  };
  assert.equal(key("a").prevented, false, "other keys do not cut it short");
  await flush();
  assert.equal(state.mode, "away");
  assert.equal(key("Escape").prevented, true);
  await restoring;
  assert.equal(state.mode, "focus");
  assert.ok(state.calls.includes("cycle.resume"));

  // A right click or the tray calls leave() again: the same skip.
  await away.begin();
  const again = away.leave();
  await flush();
  await away.leave();
  await again;
  assert.equal(state.mode, "focus");
});

test("without a ready return (none, or reduced motion) the pet comes back at once", async () => {
  const { away, state } = flowFixture({ profile: "bathing" });
  await away.begin();
  await away.leave();
  assert.equal(state.taken, "bathing");
  assert.equal(state.returning, undefined);
  assert.equal(state.mode, "focus");
});

test("the default storyboard plays, then the away screen shows and waking restores the pet", async () => {
  const { away, state, scene, listeners } = flowFixture();
  await away.begin();
  assert.equal(away.isTransitionActive(), true);
  assert.equal(scene.dataset.transitioning, "true");
  assert.ok(state.calls.some((call) => call[0] === "showAway" && call[1] === "transition"));

  state.story.onDone();
  await flush();
  assert.equal(state.mode, "away");
  assert.equal(away.isTransitioning(), false);
  assert.equal(scene.dataset.awayStoryStatic, "true");
  assert.equal(scene.dataset.awayStorySign, "true", "the storyboard ends holding the sign");
  assert.ok(listeners.has("pointermove") && listeners.has("keydown"));

  state.calls.length = 0;
  await away.leave();
  assert.equal(state.mode, "focus");
  assert.deepEqual(state.calls.filter((call) => call[0] === "restore"), [["restore", { x: 10, y: 20 }]]);
  assert.ok(state.calls.includes("cycle.resume"));
  assert.equal(listeners.size, 0);
});

test("automatic away shows the neutral sign, not the chosen scene, and keeps the choice", async () => {
  const { away, state, scene } = flowFixture({ profile: "bathing" });
  await away.begin({ idleMs: 60_000, automatic: true });
  assert.equal(scene.dataset.awayProfile, "default", "the default storyboard plays instead of bathing");
  assert.equal(state.sign, "我也不知道我家主人去哪了 QAQ");
  state.story.onDone();
  await flush();
  assert.equal(state.mode, "away");
  assert.equal(scene.dataset.awayStorySign, "true");
  await away.leave();
  assert.equal(state.taken, "default", "automatic return reveals no saved scene");
  assert.equal(scene.dataset.awayProfile, "bathing", "manual away still uses bathing");
  assert.equal(state.sign, undefined);
  await away.begin();
  assert.equal(scene.dataset.awayProfile, "bathing");
  assert.equal(state.mode, "away");
});

test("a built-in scene goes straight to the away screen and loops", async () => {
  const { away, state, scene } = flowFixture({ profile: "eating" });
  state.mode = "rest";
  await away.begin();
  assert.equal(state.mode, "away");
  assert.equal(scene.dataset.awayStorySign, "false");
  assert.ok(state.calls.includes("playHold"));
  await away.leave();
  assert.equal(state.mode, "rest", "returns to the mode it left from");
});

test("a pack without away-hold art shows the plain away sign instead", async () => {
  const { away, state, scene } = flowFixture({ hold: false });
  await away.begin();
  state.story.onDone();
  await flush();
  assert.equal(state.mode, "away");
  assert.equal(scene.dataset.awayStoryStatic, "false");
  assert.equal(scene.dataset.awayStorySign, "false");
});

test("new input during the transition cancels it and puts the pet back", async () => {
  const { away, state, scene } = flowFixture();
  await away.begin();
  await away.noteTransitionIdle(6000);
  assert.equal(away.isTransitionActive(), true, "idle time still growing");
  await away.noteTransitionIdle(200);
  assert.equal(away.isTransitioning(), false);
  assert.equal(state.mode, "focus");
  assert.equal(scene.dataset.transitioning, "false");
  assert.deepEqual(state.calls.filter((call) => call[0] === "place"), [["place", { x: 10, y: 20 }]]);
  assert.ok(state.calls.includes("cycle.resume"));
  assert.equal(state.story.isPlaying(), false, "the storyboard stops");
});

test("without consent input does not wake the pet, but right-click or Esc ends away", async () => {
  const { away, state, hint, listeners } = flowFixture({ consent: false, profile: "cooking" });
  await away.begin();
  assert.equal(state.mode, "away");
  assert.deepEqual([...listeners.keys()], ["keydown"], "no pointer wake");
  assert.match(hint.textContent, /右鍵或 Esc/);

  const key = (name) => {
    const event = { key: name, prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} };
    listeners.get("keydown")(event);
    return event;
  };
  assert.equal(key("a").prevented, false);
  await flush();
  assert.equal(state.mode, "away", "an ordinary key is not activity wake");
  assert.equal(key("Escape").prevented, true);
  await flush();
  assert.equal(state.mode, "focus", "back to the mode it left from");
  assert.equal(listeners.size, 0);
});

test("art that fails to load leaves the pet on the desktop", async () => {
  const { away, state, speech } = flowFixture({ loadFails: true });
  await away.begin();
  assert.equal(state.mode, "focus");
  assert.equal(away.isTransitioning(), false);
  assert.match(speech.textContent, /載入失敗/);
});

function idleFixture(t, { visible = () => true, suspended } = {}) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  globalThis.window = globalThis;
  globalThis.localStorage = storage({ [CONSENT_KEY]: "true", [THRESHOLD_KEY]: "1" });
  initializeWakeConsent(0);
  const state = { idleMs: 0, begun: [], resets: 0, display: false };
  const idle = createIdleMonitor({
    isWindowVisible: async () => visible(),
    readIdleMs: async () => state.idleMs,
    readDisplayRequired: async () => {
      if (state.display === "error") throw new Error("unreadable");
      return state.display;
    },
    getMode: () => "focus",
    away: {
      isPreparing: () => false,
      isTransitionActive: () => false,
      isTransitioning: () => false,
      begin: async (options) => { state.begun.push(options); },
      cancel: async () => {},
      noteTransitionIdle: async () => {},
      resetIdleBaseline: () => { state.resets += 1; },
    },
    suspended,
  });
  idle.loadThreshold();
  return { idle, state };
}

test("while following the pomodoro app automatic away waits, and counts afresh afterwards", async (t) => {
  let following = true;
  const { idle, state } = idleFixture(t, { suspended: () => following });
  idle.start();
  await idleFor(t, state, 600);
  assert.deepEqual(state.begun, [], "ten minutes with no input, but the pomodoro app decides away");
  following = false;
  await idleFor(t, state, 59);
  assert.deepEqual(state.begun, [], "the time while following does not count");
  await idleFor(t, state, 1);
  assert.equal(state.begun.length, 1);
});

async function idleFor(t, state, seconds) {
  for (let i = 0; i < seconds; i += 1) {
    state.idleMs += 1000;
    t.mock.timers.tick(1000);
    await flush();
  }
}

test("automatic away starts once the threshold passes with no input", async (t) => {
  const { idle, state } = idleFixture(t);
  idle.start();
  await idleFor(t, state, 59);
  assert.deepEqual(state.begun, []);
  await idleFor(t, state, 1);
  assert.deepEqual(state.begun, [{ idleMs: 60_000, automatic: true }]);
});

test("time while the window is hidden does not count toward automatic away", async (t) => {
  let visible = true;
  const { idle, state } = idleFixture(t, { visible: () => visible });
  idle.start();
  visible = false;
  await idleFor(t, state, 90);
  visible = true;
  await idleFor(t, state, 1);
  assert.equal(state.resets, 1);
  await idleFor(t, state, 59);
  assert.deepEqual(state.begun, [], "the count restarts when the window is shown");
  await idleFor(t, state, 1);
  assert.equal(state.begun.length, 1);
});

test("a video kept on screen counts as use: the idle time starts again when it stops", async (t) => {
  const { idle, state } = idleFixture(t);
  idle.start();
  state.display = true;
  await idleFor(t, state, 600);
  assert.deepEqual(state.begun, [], "ten minutes of a video, no input, no away");
  state.display = false;
  await idleFor(t, state, 59);
  assert.deepEqual(state.begun, [], "the threshold counts from the end of the video");
  await idleFor(t, state, 1);
  assert.equal(state.begun.length, 1);
  assert.equal(state.begun[0].idleMs, 660_000, "the entrance still gets the input idle time, to cancel on new input");
});

test("music or a minimized video (no display kept on) does not hold automatic away back", async (t) => {
  const { idle, state } = idleFixture(t);
  idle.start();
  await idleFor(t, state, 60);
  assert.equal(state.begun.length, 1);
});

test("an unreadable display flag falls back to input alone", async (t) => {
  const { idle, state } = idleFixture(t);
  idle.start();
  state.display = "error";
  await idleFor(t, state, 60);
  assert.equal(state.begun.length, 1);
});

test("without a saved threshold the monitor does not start", async (t) => {
  const { idle, state } = idleFixture(t);
  globalThis.localStorage.removeItem(THRESHOLD_KEY);
  idle.loadThreshold();
  idle.start();
  await idleFor(t, state, 120);
  assert.deepEqual(state.begun, []);
});

// ---- away shown for the pomodoro app ------------------------------------------------------------

function followedFixture(options) {
  const fixture = flowFixture({ consent: true, ...options });
  fixture.dismissed = 0;
  fixture.followed = (profile) => ({ profile, sign: "主人暫離中", hint: "按右鍵或 Esc 收起畫面", onDismiss: () => fixture.dismissed++ });
  return fixture;
}
const keydown = (listeners, key) => {
  const event = { key, prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} };
  listeners.get("keydown")?.(event);
  return event;
};

test("followed away: the reason's scene with its own notice, the fixed sign and hint, no wake on input", async () => {
  const { away, state, hint, listeners, followed } = followedFixture({ profile: "cooking" });
  await away.beginFollowed(followed("eating"));
  assert.equal(state.mode, "away");
  assert.equal(away.holdsFollowed(), true);
  assert.equal(state.ownText, false, "the pack's notice, not the user's own");
  assert.equal(hint.textContent, "按右鍵或 Esc 收起畫面");
  assert.deepEqual([...listeners.keys()], ["keydown"], "input does not bring the user back");
  assert.equal(state.prepared, "eating");

  const sign = followedFixture({ profile: "eating" });
  await sign.away.beginFollowed(sign.followed("default"));
  assert.equal(sign.state.sign, "主人暫離中", "never the user's own sign");
  await sign.away.close();
  assert.equal(sign.scene.dataset.awayProfile, "eating", "the saved scene comes back");
});

test("followed away: Esc, a right click or the tray only ask to put the screen away", async () => {
  const fixture = followedFixture({ profile: "toilet", returns: true });
  const { away, state, listeners, followed } = fixture;
  await away.beginFollowed(followed("toilet"));
  assert.equal(keydown(listeners, "a").prevented, false);
  assert.equal(keydown(listeners, "Escape").prevented, true);
  await away.leave();
  await away.cancel();
  assert.equal(fixture.dismissed, 3);
  assert.equal(state.mode, "away", "only the follow rules put it away");
  assert.equal(state.returning, undefined);

  // Put away: back on the desktop at once, without the return.
  await away.close();
  assert.equal(state.mode, "focus");
  assert.equal(away.holdsFollowed(), false);
  assert.equal(state.returning, undefined);
  assert.equal(state.prepared, undefined, "the return is let go");
  assert.ok(state.calls.some((call) => call[0] === "restore"));
  assert.equal(listeners.size, 0);
});

test("followed away ends: the scene's return plays full screen, and Esc skips it", async () => {
  const { away, state, listeners, followed } = followedFixture({ profile: "bathing", returns: true });
  await away.beginFollowed(followed("bathing"));
  let back = false;
  const returning = away.returnFollowed().then(() => { back = true; });
  await flush();
  assert.equal(state.returning.id, "bathing");
  assert.equal(away.holdsFollowed(), false);
  assert.equal(state.mode, "away");
  keydown(listeners, "Escape");
  await returning;
  assert.equal(back, true);
  assert.equal(state.mode, "focus");

  // Ended before the screen came up: no return.
  const early = followedFixture({ profile: "bathing", returns: true });
  const coming = early.away.beginFollowed(early.followed("bathing"));
  await early.away.returnFollowed();
  await coming;
  assert.equal(early.state.mode, "focus");
  assert.equal(early.state.returning, undefined);
  assert.equal(early.away.holdsFollowed(), false);
});

test("followed away that cannot show stays away on the desktop", async () => {
  const fixture = followedFixture({ loadFails: true });
  await fixture.away.beginFollowed(fixture.followed("eating"));
  assert.equal(fixture.dismissed, 1);
  assert.equal(fixture.state.mode, "focus");
  assert.equal(fixture.away.holdsFollowed(), false);
});