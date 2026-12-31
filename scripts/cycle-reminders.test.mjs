import assert from "node:assert/strict";
import test from "node:test";
import { createCycle, DEFAULT_CYCLE_SETTINGS, parseCycleSettings } from "../src/cycle.ts";
import { createReminders, parseReminderSettings } from "../src/reminders.ts";

// The modules call window.setInterval etc.; point window at the (mockable) globals.
globalThis.window = globalThis;

function storage(values = {}) {
  const map = new Map(Object.entries(values));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
  };
}

function cycleFixture(t, mode = "focus") {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 0 });
  globalThis.localStorage = storage();
  const state = { mode, rendered: [], shown: 0, paused: 0, announced: 0 };
  const timer = { hidden: true, textContent: "" };
  const cycle = createCycle({
    timer,
    getMode: () => state.mode,
    renderMode: (next) => { state.mode = next; state.rendered.push(next); },
    showPendingReminders: () => { state.shown += 1; },
    pauseVisibleReminder: () => { state.paused += 1; },
    announceFocusEnd: () => { state.announced += 1; },
  });
  cycle.saveSettings({ ...DEFAULT_CYCLE_SETTINGS, focusMinutes: 2, restMinutes: 1, soundEnabled: false });
  return { cycle, state, timer };
}

test("cycle settings keep defaults for missing or invalid values", () => {
  assert.deepEqual(parseCycleSettings(null), DEFAULT_CYCLE_SETTINGS);
  assert.deepEqual(parseCycleSettings("not json"), DEFAULT_CYCLE_SETTINGS);
  assert.deepEqual(
    parseCycleSettings(JSON.stringify({ focusMinutes: 25, restMinutes: 0, soundEnabled: false, soundVolumePercent: 101 })),
    { ...DEFAULT_CYCLE_SETTINGS, focusMinutes: 25, soundEnabled: false },
  );
});

test("the cycle counts down, switches phase and shows waiting reminders on rest", (t) => {
  const { cycle, state, timer } = cycleFixture(t);
  cycle.start();
  assert.equal(timer.textContent, "02:00");
  t.mock.timers.tick(60_000);
  assert.equal(timer.textContent, "01:00");
  t.mock.timers.tick(60_000);
  assert.equal(state.mode, "rest");
  assert.equal(timer.textContent, "01:00");
  assert.equal(state.shown, 1);
  t.mock.timers.tick(60_000);
  assert.equal(state.mode, "focus");
  assert.equal(state.paused, 1);
  cycle.stop();
  assert.equal(state.mode, "rest");
  assert.equal(timer.hidden, true);
});

test("pausing the cycle keeps the remaining time for when it resumes", (t) => {
  const { cycle, state, timer } = cycleFixture(t);
  cycle.start();
  t.mock.timers.tick(30_000);
  cycle.pause();
  state.mode = "away";
  t.mock.timers.tick(10 * 60_000);
  assert.equal(state.rendered.at(-1), "focus", "no phase switch while paused");
  state.mode = "focus";
  cycle.resume();
  assert.equal(timer.textContent, "01:30");
});

test("the cycle always starts with focus, even from rest", (t) => {
  const { cycle, state, timer } = cycleFixture(t, "rest");
  cycle.start();
  assert.equal(state.mode, "focus");
  assert.equal(timer.textContent, "02:00");
  assert.equal(state.paused, 1, "a reminder shown in rest waits for the next rest");
});

test("stopping the cycle during focus goes back to rest, with no countdown", (t) => {
  const { cycle, state, timer } = cycleFixture(t);
  cycle.start();
  t.mock.timers.tick(30_000);
  assert.equal(cycle.remainingMs(), 90_000);
  cycle.stop();
  assert.equal(cycle.isActive(), false);
  assert.equal(cycle.remainingMs(), null);
  assert.equal(state.mode, "rest");
  assert.equal(timer.hidden, true);
  assert.equal(state.shown, 1, "reminders held for the rest phase can show now");
  t.mock.timers.tick(60 * 60_000);
  assert.deepEqual(state.rendered, ["focus", "rest"], "rest has no limit");
  assert.equal(state.announced, 0, "stopping by hand is not a focus end");
});

test("stopping the cycle during rest leaves rest without a limit", (t) => {
  const { cycle, state, timer } = cycleFixture(t);
  cycle.start();
  t.mock.timers.tick(2 * 60_000);
  assert.equal(state.mode, "rest");
  cycle.stop();
  assert.equal(timer.hidden, true);
  t.mock.timers.tick(10 * 60_000);
  assert.equal(state.mode, "rest");
});

test("the end of each focus phase is announced", (t) => {
  const { cycle, state } = cycleFixture(t);
  cycle.start();
  t.mock.timers.tick(2 * 60_000);
  assert.equal(state.announced, 1);
  t.mock.timers.tick(60_000);
  assert.equal(state.announced, 1, "the end of rest is not");
  t.mock.timers.tick(2 * 60_000);
  assert.equal(state.announced, 2);
});

test("the time left survives a pause, for the menu", (t) => {
  const { cycle, state } = cycleFixture(t);
  cycle.start();
  t.mock.timers.tick(20_000);
  cycle.pause();
  state.mode = "away";
  t.mock.timers.tick(5 * 60_000);
  assert.equal(cycle.remainingMs(), 100_000);
});

function reminderFixture(t, settings, extra = {}) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 0 });
  globalThis.localStorage = storage({ "pomo-chibi.reminder-settings.v1": JSON.stringify(settings) });
  const state = { canShow: true, changes: 0 };
  const scene = { dataset: {} };
  const speech = { textContent: "" };
  const reminders = createReminders({
    scene, speech,
    canShow: () => state.canShow,
    idleSpeech: () => "idle",
    onChange: () => { state.changes += 1; },
    durationMs: () => 8000,
    ...extra,
  });
  reminders.loadSettings();
  return { reminders, state, scene, speech };
}

test("reminder settings keep defaults for missing or invalid values", () => {
  assert.deepEqual(parseReminderSettings(JSON.stringify({ water: { enabled: true, intervalMinutes: 999 } })), {
    water: { enabled: true, intervalMinutes: 30 },
    movement: { enabled: false, intervalMinutes: 50 },
  });
});

test("a due reminder shows for its duration, then the idle speech returns", (t) => {
  const { reminders, scene, speech } = reminderFixture(t, { water: { enabled: true, intervalMinutes: 1 } });
  t.mock.timers.tick(60_000);
  assert.deepEqual(reminders.activeIds(), ["water"]);
  assert.equal(speech.textContent, "喝口水吧！");
  assert.equal(scene.dataset.reminding, "true");
  t.mock.timers.tick(8000);
  assert.deepEqual(reminders.activeIds(), []);
  assert.equal(speech.textContent, "idle");
});

test("reminders that come due while hidden wait and are shown together", (t) => {
  const { reminders, state, speech } = reminderFixture(t, {
    water: { enabled: true, intervalMinutes: 1 },
    movement: { enabled: true, intervalMinutes: 2 },
  });
  state.canShow = false;
  t.mock.timers.tick(2 * 60_000);
  assert.deepEqual(reminders.activeIds(), []);
  state.canShow = true;
  reminders.showPending();
  assert.deepEqual(reminders.activeIds(), ["water", "movement"]);
  assert.equal(speech.textContent, "喝口水吧！　起來走動一下！");
});

test("an interrupted reminder queues again only the part not yet played through", (t) => {
  // Water + movement: the drink is done at 4.8 s, the walk at 12.8 s.
  const done = { water: 4800, movement: 12800 };
  const { reminders } = reminderFixture(t, {
    water: { enabled: true, intervalMinutes: 1 },
    movement: { enabled: true, intervalMinutes: 1 },
  }, { durationMs: () => 12800, doneAfterMs: (id) => done[id] });
  t.mock.timers.tick(60_000);
  assert.deepEqual(reminders.activeIds(), ["water", "movement"], "due in the same second, shown together");
  // Cut short halfway through the drink: both come back.
  t.mock.timers.tick(3000);
  reminders.pauseVisible();
  reminders.showPending();
  assert.deepEqual(reminders.activeIds(), ["water", "movement"]);
  // Cut short after the drink, about to walk: only the walk comes back.
  t.mock.timers.tick(5000);
  reminders.pauseVisible();
  reminders.showPending();
  assert.deepEqual(reminders.activeIds(), ["movement"]);
  // Once everything has played, nothing comes back.
  t.mock.timers.tick(12800);
  reminders.pauseVisible();
  reminders.showPending();
  assert.deepEqual(reminders.activeIds(), []);
});

test("a reminder due again and again while it cannot show is shown once", (t) => {
  const { reminders, state } = reminderFixture(t, { water: { enabled: true, intervalMinutes: 1 } });
  state.canShow = false;
  t.mock.timers.tick(5 * 60_000);
  state.canShow = true;
  reminders.showPending();
  assert.deepEqual(reminders.activeIds(), ["water"]);
  t.mock.timers.tick(8000);
  assert.deepEqual(reminders.activeIds(), [], "and no second time after it");
});

test("an interrupted reminder is queued again, but an interrupted preview is not", (t) => {
  const { reminders, state } = reminderFixture(t, { water: { enabled: true, intervalMinutes: 1 } });
  t.mock.timers.tick(60_000);
  reminders.pauseVisible();
  assert.deepEqual(reminders.activeIds(), []);
  reminders.showPending();
  assert.deepEqual(reminders.activeIds(), ["water"]);

  reminders.preview(["movement"]);
  assert.equal(reminders.isPreviewing(), true);
  reminders.pauseVisible();
  state.canShow = true;
  reminders.showPending();
  // The water reminder interrupted by the preview comes back; the preview does not.
  assert.deepEqual(reminders.activeIds(), ["water"]);
});

test("break grace gates the poll and manual flush, including newly due reminders", t => {
  const { reminders } = reminderFixture(t, {water:{enabled:true,intervalMinutes:1}});
  t.mock.timers.tick(57_000);
  reminders.holdForBreak(8_000);
  t.mock.timers.tick(7999);
  reminders.showPending();
  assert.deepEqual(reminders.activeIds(), []);
  t.mock.timers.tick(1);
  assert.deepEqual(reminders.activeIds(), ["water"]);
});

test("cancelled break cannot fire a queued cue over a new focus phase", t => {
  const calls = [];
  const { reminders, state } = reminderFixture(t, {water:{enabled:true,intervalMinutes:1}},
    {playCue: id => calls.push(id)});
  state.canShow = false;
  t.mock.timers.tick(60_000);
  state.canShow = true;
  reminders.holdForBreak(8000);
  state.canShow = false;
  t.mock.timers.tick(9000);
  assert.deepEqual(calls, []);
  state.canShow = true;
  reminders.showPending();
  assert.deepEqual(calls, ["water"]);
});

test("cues follow prop cleanup and the two actions, interrupted second cue is cancelled", t => {
  const calls = [];
  const {reminders} = reminderFixture(t, {}, {
    leadMs: () => 400, playCue: id => calls.push(id),
    doneAfterMs: id => id === "water" ? 5200 : 8000,
  });
  reminders.preview(["water","movement"]);
  t.mock.timers.tick(399);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(4800);
  assert.deepEqual(calls, ["water"]);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, ["water","movement"]);
  reminders.preview(["water","movement"]);
  t.mock.timers.tick(500);
  reminders.pauseVisible();
  t.mock.timers.tick(8000);
  assert.deepEqual(calls, ["water","movement","water"]);
});
