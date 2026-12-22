import assert from "node:assert/strict";
import test from "node:test";
import { followDesktopState, present, parseState } from "../src/follow.ts";
import { createFollowController, saveFollow, storedFollow } from "../src/followController.ts";

// Messages as the pomodoro app sends them.
const msg = (state, extra = {}) => ({ type: "state", state, remainingMs: 600_000, totalMs: 600_000, away: null, idlePaused: false, ...extra });

/** A controller whose calls are written down; `clock.now` is the time it reads. */
function setup(t) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const clock = { now: 0 };
  const calls = [];
  const controller = createFollowController({
    now: () => clock.now,
    takeOver: () => calls.push("take-over"),
    render: (p) => calls.push(`render:${p.label}`),
    setCountdown: (text) => calls.push(`countdown:${text}`),
    allowReminders: (allowed) => calls.push(`reminders:${allowed}`),
    release: () => calls.push("release"),
    onStatus: (status) => calls.push(`status:${status}`),
  });
  const take = () => calls.splice(0);
  return { controller, clock, calls, take, tick: (ms) => { clock.now += ms; t.mock.timers.tick(ms); } };
}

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

test("away shows on the desktop for now", (t) => {
  const { controller, take } = setup(t);
  controller.link("connected");
  controller.state(msg("focus"));
  take();
  controller.state(msg("away", { away: { reason: "meal", timeUp: false } }));
  assert.deepEqual(take(), ["render:暫離中", "reminders:false", "countdown:10:00"]);
  assert.equal(followDesktopState(controller.presentation(), []), "away-desk");
  controller.state(msg("focus"));
  assert.deepEqual(take(), ["render:專注中", "reminders:false", "countdown:10:00"]);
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
