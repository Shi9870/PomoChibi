import assert from "node:assert/strict";
import test from "node:test";
import { followDesktopState, present, parseState } from "../src/follow.ts";
import { createFollowController, saveFollow, storedFollow } from "../src/followController.ts";

// Messages as the pomodoro app sends them.
const msg = (state, extra = {}) => ({ type: "state", state, remainingMs: 600_000, totalMs: 600_000, away: null, idlePaused: false, ...extra });

/** A controller whose calls are written down; `clock.now` is the time it reads. */
function setup(t) {
  // A test may set up more than one controller; the mock clock is shared.
  try {
    t.mock.timers.enable({ apis: ["setInterval"] });
  } catch {
    // already enabled
  }
  const clock = { now: 0 };
  const calls = [];
  // The return under way; `back()` ends it as the player or the away screen would.
  const returns = { back: null };
  const returning = (name) => () => new Promise((resolve) => {
    calls.push(name);
    returns.back = resolve;
  });
  const controller = createFollowController({
    now: () => clock.now,
    takeOver: () => calls.push("take-over"),
    render: (p) => calls.push(`render:${p.label}`),
    setCountdown: (text) => calls.push(`countdown:${text}`),
    allowReminders: (allowed) => calls.push(`reminders:${allowed}`),
    showAway: (scene, saved) => calls.push(`show-away:${scene}${saved ? ":saved" : ""}`),
    closeAway: () => calls.push("close-away"),
    returnOnScreen: returning("return-on-screen"),
    returnOnDesk: returning("return-on-desk"),
    release: () => calls.push("release"),
    onStatus: (status) => calls.push(`status:${status}`),
  });
  const take = () => calls.splice(0);
  const back = async () => {
    returns.back();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { controller, clock, calls, take, back, tick: (ms) => { clock.now += ms; t.mock.timers.tick(ms); } };
}

const awayMsg = (reason, timeUp = false, extra = {}) => msg("away", { away: { reason, timeUp }, ...extra });
const desk = (controller) => (controller.returningOnDesk() ? "away-return" : followDesktopState(controller.presentation(), []));

test("states count only once linked; linking takes over and shows the state", (t) => {
  const { controller, take } = setup(t);
  controller.state(msg("focus"));
  assert.deepEqual(take(), [], "not linked yet");
  assert.equal(controller.following(), false);

  controller.link("searching");
  controller.link("connected");
  controller.state(msg("focus"));
  assert.deepEqual(take(), ["status:searching", "status:connected", "take-over", "render:專注中", "reminders:false", "countdown:10:00"]);
  assert.equal(controller.following(), true);
  assert.equal(controller.presentation().label, "專注中");

  controller.state(msg("focus", { remainingMs: 599_000 }));
  assert.deepEqual(take(), ["countdown:09:59"], "the countdown alone restarts nothing");
  controller.link("connected");
  assert.deepEqual(take(), [], "the same status again is no news");
});

test("the countdown runs on between messages and stops with the link", (t) => {
  const { controller, take, tick } = setup(t);
  controller.link("connected");
  controller.state(msg("shortBreak", { remainingMs: 5_000 }));
  take();
  tick(1000);
  tick(1000);
  assert.deepEqual(take(), ["countdown:00:04", "countdown:00:03"]);
  controller.link("searching");
  take();
  tick(3000);
  assert.deepEqual(take(), []);
});

test("a lost link gives the pet back, once", (t) => {
  const { controller, take, tick } = setup(t);
  controller.link("connected");
  controller.state(msg("focus"));
  take();
  controller.link("searching");
  assert.deepEqual(take(), ["countdown:null", "release", "status:searching"]);
  assert.equal(controller.following(), false);
  assert.equal(controller.presentation(), null);
  tick(5000);
  assert.deepEqual(take(), [], "no countdown after the link is gone");
  controller.state(msg("focus"));
  assert.deepEqual(take(), [], "a late state is ignored");
  for (const status of ["disabled", "off", "busy", "unsupported"]) {
    controller.link("connected");
    controller.state(msg("idle", { remainingMs: null }));
    take();
    controller.link(status);
    assert.ok(take().includes("release"), status);
  }
});

test("reminders only in breaks, and never while hidden", (t) => {
  const { controller, take } = setup(t);
  controller.link("connected");
  controller.state(msg("longBreak"));
  assert.ok(take().includes("reminders:true"));
  controller.setHidden(true);
  assert.deepEqual(take(), ["reminders:false"]);
  controller.state(msg("longBreak", { remainingMs: 1_000 }));
  controller.state(msg("shortBreak"));
  assert.deepEqual(take(), [], "nothing shows while hidden");
  controller.setHidden(false);
  assert.deepEqual(take(), ["render:短休息", "reminders:true", "countdown:10:00"]);
  controller.state(msg("idle", { remainingMs: null }));
  assert.deepEqual(take(), ["render:休息中", "reminders:false", "countdown:null"]);
});

/** Linked and focusing, with the calls so far taken. */
function focusing(t) {
  const s = setup(t);
  s.controller.link("connected");
  s.controller.state(msg("focus"));
  s.take();
  return s;
}

test("only explicit other uses the local sign; unknown and missing reasons stay neutral", (t) => {
  for (const [message, sign] of [
    [awayMsg("other"), "default:saved"],
    [awayMsg("unknown"), "default"],
    [msg("away"), "default"],
    [awayMsg("meal"), "eating"],
    [awayMsg("shower"), "bathing"],
    [awayMsg("bathroom"), "toilet"],
  ]) {
    const { controller, take } = focusing(t);
    controller.state(message);
    assert.ok(take().includes("show-away:" + sign));
  }
});

test("away opens the reason's scene full screen; the desktop waits underneath", (t) => {
  const { controller, take, tick } = focusing(t);
  controller.state(awayMsg("meal"));
  assert.deepEqual(take(), ["reminders:false", "countdown:10:00", "show-away:eating"]);
  assert.equal(controller.presentation().label, "暫離中");
  tick(1000);
  controller.state(awayMsg("meal", false, { remainingMs: 599_000 }));
  assert.deepEqual(take(), ["countdown:09:59", "countdown:09:59"], "kept current for the desktop, nothing else");
  // The time is up while still full screen: nothing replays and the desktop does not change.
  controller.state(awayMsg("meal", true, { remainingMs: 0 }));
  const calls = take();
  assert.deepEqual(calls, ["render:時間到了", "reminders:false", "countdown:null"]);
  assert.ok(!calls.some((call) => call.startsWith("show-away")));
});

test("put away after the time is up, the pet checks the time on the desktop", (t) => {
  const { controller, take } = focusing(t);
  controller.state(awayMsg("bathroom"));
  controller.state(awayMsg("bathroom", true, { remainingMs: 0 }));
  take();
  controller.collapse();
  assert.deepEqual(take(), ["close-away", "render:時間到了", "reminders:false", "countdown:null"]);
  assert.equal(desk(controller), "away-desk-overdue");
  controller.collapse();
  assert.deepEqual(take(), [], "put away once");
});

test("put away first, the pet waits, then checks the time once it is up", (t) => {
  const { controller, take } = focusing(t);
  controller.state(awayMsg("shower"));
  controller.collapse();
  take();
  assert.equal(desk(controller), "away-desk");
  controller.state(awayMsg("shower", false, { remainingMs: 599_000 }));
  assert.deepEqual(take(), ["countdown:09:59"], "the countdown alone changes nothing");
  controller.state(awayMsg("shower", true, { remainingMs: 0 }));
  assert.equal(desk(controller), "away-desk-overdue");
  // More time: waiting again at once, not after the loop.
  controller.state(awayMsg("shower", false, { totalMs: 900_000, remainingMs: 300_000 }));
  assert.equal(desk(controller), "away-desk");
  assert.ok(!take().some((call) => call.startsWith("show-away")), "never full screen again");
});

test("hidden and shown again, the desktop shows the latest away", (t) => {
  const { controller, take } = focusing(t);
  controller.state(awayMsg("other"));
  controller.setHidden(true);
  assert.deepEqual(take(), ["reminders:false", "countdown:10:00", "show-away:default:saved", "close-away", "reminders:false"]);
  controller.state(awayMsg("other", true, { remainingMs: 0 }));
  assert.deepEqual(take(), []);
  controller.setHidden(false);
  assert.deepEqual(take(), ["render:時間到了", "reminders:false", "countdown:null"]);
  assert.equal(desk(controller), "away-desk-overdue");
});

test("back while full screen: the scene's return plays there, then what came next", async (t) => {
  const { controller, take, back } = focusing(t);
  controller.state(awayMsg("meal"));
  take();
  controller.state(msg("focus", { remainingMs: 300_000 }));
  assert.deepEqual(take(), ["return-on-screen"], "nothing changes during the return");
  assert.equal(controller.presentation().label, "專注中", "what the desktop shows once the pet is back");
  controller.state(msg("paused", { remainingMs: 300_000 }));
  assert.deepEqual(take(), []);
  await back();
  assert.deepEqual(take(), ["render:暫停中", "reminders:false", "countdown:05:00"], "the latest state");
});

test("back while on the desktop: one wave, then what came next", async (t) => {
  const { controller, take, back, tick } = focusing(t);
  controller.state(awayMsg("meal", true));
  controller.collapse();
  take();
  controller.state(msg("focus", { remainingMs: 300_000 }));
  assert.deepEqual(take(), ["return-on-desk"]);
  assert.equal(desk(controller), "away-return");
  assert.equal(controller.presentation().label, "時間到了", "the desktop still shows away while it waves");
  tick(1000);
  assert.deepEqual(take(), [], "no countdown during the wave");
  await back();
  assert.deepEqual(take(), ["render:專注中", "reminders:false", "countdown:04:59"], "the time kept running");
  assert.equal(desk(controller), "focus");
});

test("hiding, a new away or a lost link drops the wave", async (t) => {
  const backFrom = async (s) => {
    s.controller.state(awayMsg("meal"));
    s.controller.collapse();
    s.controller.state(msg("focus"));
    assert.equal(s.controller.returningOnDesk(), true);
    s.take();
  };

  const hidden = focusing(t);
  await backFrom(hidden);
  hidden.controller.setHidden(true);
  assert.equal(hidden.controller.returningOnDesk(), false);
  await hidden.back();
  assert.deepEqual(hidden.take(), ["reminders:false"], "a late end shows nothing");
  hidden.controller.setHidden(false);
  assert.deepEqual(hidden.take(), ["render:專注中", "reminders:false", "countdown:10:00"]);

  const again = focusing(t);
  await backFrom(again);
  again.controller.state(awayMsg("shower"));
  assert.deepEqual(again.take(), ["reminders:false", "countdown:10:00", "show-away:bathing"]);
  await again.back();
  assert.deepEqual(again.take(), []);

  const lost = focusing(t);
  await backFrom(lost);
  lost.controller.link("searching");
  assert.deepEqual(lost.take(), ["countdown:null", "release", "status:searching"]);
  await lost.back();
  assert.deepEqual(lost.take(), []);
});

test("a lost link closes the away screen first", (t) => {
  const { controller, take } = focusing(t);
  controller.state(awayMsg("meal"));
  take();
  controller.link("searching");
  assert.deepEqual(take(), ["close-away", "countdown:null", "release", "status:searching"]);
});

test("the desktop plays the look, or a reminder during a break", () => {
  const p = (raw) => present(parseState(raw, 0));
  assert.equal(followDesktopState(p(msg("focus")), ["water"]), "focus");
  assert.equal(followDesktopState(p(msg("paused")), []), "paused");
  assert.equal(followDesktopState(p(msg("paused", { idlePaused: true })), []), "paused");
  assert.equal(followDesktopState(p(msg("shortBreak")), []), "rest-short");
  assert.equal(followDesktopState(p(msg("longBreak")), []), "rest-long");
  assert.equal(followDesktopState(p(msg("awaitingStart")), []), "rest-short");
  assert.equal(followDesktopState(p(msg("idle")), ["movement"]), "rest");
  assert.equal(followDesktopState(p(msg("shortBreak")), ["water"]), "water");
  assert.equal(followDesktopState(p(msg("longBreak")), ["movement"]), "movement");
  assert.equal(followDesktopState(p(msg("longBreak")), ["water", "movement"]), "water movement");
});

test("following is off until the user turns it on", (t) => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  t.after(() => { delete globalThis.localStorage; });
  assert.equal(storedFollow(), false);
  saveFollow(true);
  assert.equal(storedFollow(), true);
  saveFollow(false);
  assert.equal(storedFollow(), false);
  assert.equal(store.size, 0);
});
