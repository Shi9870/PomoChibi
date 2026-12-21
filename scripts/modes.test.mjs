import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createCycle, DEFAULT_CYCLE_SETTINGS } from "../src/cycle.ts";
import { reminderDurationMs, reminderTiming } from "../src/desktopPet.ts";
import { canShowReminder, desktopStateFor, gameCopy, labelFor, modeChange, modeCopy, speechFor } from "../src/modes.ts";
import { parseManifest } from "../src/pack.ts";
import { createReminders } from "../src/reminders.ts";

const pack = parseManifest(JSON.parse(readFileSync(new URL("../public/packs/ryder/manifest.json", import.meta.url), "utf8")), "/packs/ryder/");

test("mode changes from the menu", () => {
  const cases = [
    // current, next, transitioning, cycle → result
    // Without a cycle the pet rests: focus only comes with the cycle.
    ["rest", "focus", false, false, "ignore"],
    ["away", "focus", false, false, "ignore"],
    ["rest", "rest", false, false, "switch"],
    ["rest", "away", false, false, "begin-away"],
    ["rest", "away", false, true, "begin-away"],
    ["away", "away", false, false, "none"],
    ["away", "rest", false, false, "leave-away"],
    // During a cycle only going away is allowed.
    ["focus", "rest", false, true, "ignore"],
    ["away", "focus", false, true, "ignore"],
    ["focus", "focus", false, true, "ignore"],
    ["focus", "away", false, true, "begin-away"],
    // While the away transition plays, everything waits.
    ["focus", "away", true, false, "ignore"],
    ["focus", "rest", true, false, "ignore"],
  ];
  for (const [current, next, transitioning, cycle, expected] of cases) {
    assert.equal(modeChange(current, next, transitioning, cycle), expected, `${current} → ${next} (transition ${transitioning}, cycle ${cycle})`);
  }
});

test("the desktop pet plays the reminder action while one is visible", () => {
  assert.equal(desktopStateFor("focus", []), "focus");
  assert.equal(desktopStateFor("rest", []), "rest");
  assert.equal(desktopStateFor("rest", ["water"]), "water");
  assert.equal(desktopStateFor("focus", ["movement"]), "movement");
  assert.equal(desktopStateFor("rest", ["water", "movement"]), "water movement");
  assert.equal(desktopStateFor("rest", ["movement", "water"]), "water movement");
  assert.equal(desktopStateFor("away", ["water"]), "hidden");
});

test("the speech bubble shows the reminder, else the mode's line, and nothing when away", () => {
  assert.equal(speechFor("focus", null), modeCopy.focus.speech);
  assert.equal(speechFor("rest", "喝口水吧！"), "喝口水吧！");
  assert.equal(speechFor("away", "喝口水吧！"), "");
});

test("reminders show only on the desktop and, during a cycle, only in rest", () => {
  assert.equal(canShowReminder("focus", false, false), true);
  assert.equal(canShowReminder("rest", false, false), true);
  assert.equal(canShowReminder("away", false, false), false);
  assert.equal(canShowReminder("focus", true, false), false);
  assert.equal(canShowReminder("focus", false, true), false);
  assert.equal(canShowReminder("rest", false, true), true);
});

// The cycle and reminder modules wired as main.ts wires them, with fake time.
function app(t, reminderSettings) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 0 });
  globalThis.window = globalThis;
  const store = new Map([["pomo-chibi.reminder-settings.v1", JSON.stringify(reminderSettings)]]);
  globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  const state = { mode: "focus", pet: "focus" };
  const scene = { dataset: {} };
  const speech = { textContent: "" };
  const updatePet = () => { state.pet = desktopStateFor(state.mode, reminders.activeIds()); };
  const renderMode = (next) => {
    state.mode = next;
    speech.textContent = speechFor(next, reminders.activeText());
    updatePet();
  };
  const cycle = createCycle({
    timer: { hidden: true, textContent: "" },
    getMode: () => state.mode,
    renderMode,
    showPendingReminders: () => reminders.showPending(),
    pauseVisibleReminder: () => reminders.pauseVisible(),
    announceFocusEnd: () => {},
  });
  const reminders = createReminders({
    scene, speech,
    canShow: () => canShowReminder(state.mode, false, cycle.isActive()),
    idleSpeech: () => speechFor(state.mode, null),
    onChange: updatePet,
    durationMs: () => reminderDurationMs(pack, desktopStateFor(state.mode, reminders.activeIds())),
    doneAfterMs: (id) => reminderTiming(pack, desktopStateFor(state.mode, reminders.activeIds())).doneAfterMs[id] ?? Infinity,
  });
  cycle.saveSettings({ ...DEFAULT_CYCLE_SETTINGS, focusMinutes: 3, restMinutes: 2, soundEnabled: false });
  reminders.loadSettings();
  return { cycle, reminders, state, speech };
}

test("a reminder due in a focus phase waits for the rest phase", (t) => {
  const { cycle, state, speech } = app(t, { water: { enabled: true, intervalMinutes: 1 } });
  cycle.start();
  t.mock.timers.tick(2 * 60_000);
  assert.equal(state.mode, "focus");
  assert.equal(state.pet, "focus", "no reminder during focus");
  t.mock.timers.tick(60_000);
  assert.equal(state.mode, "rest");
  assert.equal(state.pet, "water");
  assert.equal(speech.textContent, "喝口水吧！");
  t.mock.timers.tick(8000);
  assert.equal(state.pet, "rest");
  assert.equal(speech.textContent, modeCopy.rest.speech);
});

test("a reminder cut short by the end of rest comes back in the next rest", (t) => {
  const { cycle, reminders, state } = app(t, { water: { enabled: true, intervalMinutes: 1 } });
  cycle.start();
  t.mock.timers.tick(3 * 60_000);
  assert.equal(state.mode, "rest");
  assert.equal(state.pet, "water");
  t.mock.timers.tick(4000);
  cycle.expire(); // rest ends while the reminder is still on screen
  assert.equal(state.mode, "focus");
  assert.equal(state.pet, "focus");
  assert.deepEqual(reminders.activeIds(), []);
  t.mock.timers.tick(3 * 60_000);
  assert.equal(state.mode, "rest");
  assert.equal(state.pet, "water");
});

test("a reminder shown with 3 s of rest left waits for the next rest, and the countdown keeps time", (t) => {
  const { cycle, state } = app(t, { water: { enabled: true, intervalMinutes: 5 } });
  // One second at a time, so the cycle reads the clock as it would.
  const until = (seconds) => { while (Date.now() < seconds * 1000) t.mock.timers.tick(1000); };
  // Focus 0:03-3:03, rest 3:03-5:03; the water comes due at 5:00.
  until(3);
  cycle.start();
  until(300);
  assert.equal(state.mode, "rest");
  assert.equal(state.pet, "water", "due with 3 s of rest left");
  until(303);
  assert.equal(state.mode, "focus", "the rest still ends on time");
  until(483);
  assert.equal(state.mode, "rest");
  assert.equal(state.pet, "water", "and the water comes back in full");
});

test("cut short after the drink, only the walk comes back in the next rest", (t) => {
  const { cycle, state } = app(t, {
    water: { enabled: true, intervalMinutes: 4 },
    movement: { enabled: true, intervalMinutes: 4 },
  });
  cycle.start();
  // Focus 0-3 min, rest 3-5 min: both come due at 4:00, in the same second.
  t.mock.timers.tick(4 * 60_000);
  assert.equal(state.pet, "water movement");
  t.mock.timers.tick(6000); // the drink (4.8 s) is done, the walk under way
  cycle.expire();
  assert.equal(state.mode, "focus");
  t.mock.timers.tick(3 * 60_000);
  assert.equal(state.mode, "rest");
  assert.equal(state.pet, "movement", "no second drink");
});

test("two reminders that meet are shown together for the longer combined time", (t) => {
  const { state } = app(t, {
    water: { enabled: true, intervalMinutes: 1 },
    movement: { enabled: true, intervalMinutes: 1 },
  });
  t.mock.timers.tick(60_000);
  assert.equal(state.pet, "water movement");
  t.mock.timers.tick(8000);
  assert.equal(state.pet, "water movement", "still showing after 8 s");
  t.mock.timers.tick(4800);
  assert.equal(state.pet, "focus", "ends at 12.8 s");
});

test("遊戲中 is a way of resting: its own name, line and animation, and reminders still win", () => {
  assert.equal(desktopStateFor("rest", [], true), "game");
  assert.equal(desktopStateFor("rest", ["water"], true), "water");
  assert.equal(desktopStateFor("focus", [], true), "focus", "only while resting");
  assert.equal(desktopStateFor("away", [], true), "hidden");
  assert.equal(labelFor("rest", true), "遊戲中");
  assert.equal(labelFor("rest"), "休息中");
  assert.equal(labelFor("focus", true), "專注中");
  assert.equal(speechFor("rest", null, true), gameCopy.speech);
  assert.equal(speechFor("rest", "喝口水吧！", true), "喝口水吧！");
  assert.equal(speechFor("away", null, true), "");
});
