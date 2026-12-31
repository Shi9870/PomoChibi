import assert from "node:assert/strict";
import test from "node:test";
import { createPopupFocus } from "../src/popupFocus.ts";

const flush = () => new Promise(resolve => setImmediate(resolve));
const other = [42, false], pet = [1, true];

function fixture(t) {
  const timers = new Map();
  let next = 0;
  globalThis.window = Object.assign(new EventTarget(), {
    setTimeout(fn, ms) { assert.equal(ms, 250); timers.set(++next, fn); return next; },
    clearTimeout(id) { timers.delete(id); },
  });
  t.after(() => { delete globalThis.window; });
  const state = { front: other, attempts: 0, focusable: [], closed: [], timers };
  const focus = createPopupFocus({
    async setFocusable(enabled) { state.focusable.push(enabled); },
    async focus() { state.attempts++; state.activate?.(); },
  }, async () => state.front);
  const menu = () => { state.closed.push("menu"); focus.close(menu); };
  const settings = () => { state.closed.push("settings"); focus.close(settings); };
  const poll = async () => {
    assert.equal(timers.size, 1);
    const [id, fn] = timers.entries().next().value;
    timers.delete(id);
    fn();
    await flush();
  };
  return { focus, state, menu, settings, poll };
}

test("a missed right-click activation gets one retry, then clicking back into the original app dismisses the menu", async t => {
  const { focus, state, menu, poll } = fixture(t);
  state.activate = () => { if (state.attempts === 2) state.front = pet; };
  focus.open(menu);
  await flush();
  assert.equal(state.attempts, 2);
  assert.deepEqual(state.closed, []);
  state.front = other;
  await poll();
  assert.deepEqual(state.closed, ["menu"]);
  assert.deepEqual(state.focusable, [true, false]);
  assert.equal(state.timers.size, 0);
});

test("never fight another window for focus or treat a null handle as a click", async t => {
  const { focus, state, menu, poll } = fixture(t);
  focus.open(menu);
  await flush();
  await poll();
  state.front = [0, false];
  await poll();
  state.front = other;
  await poll();
  assert.equal(state.attempts, 2);
  assert.deepEqual(state.closed, []);
  state.front = [43, false];
  await poll();
  assert.deepEqual(state.closed, ["menu"]);
});

test("an early switch during activation closes immediately without retrying", async t => {
  const { focus, state, menu } = fixture(t);
  state.activate = () => { state.front = [77, false]; };
  focus.open(menu);
  await flush();
  assert.deepEqual(state.closed, ["menu"]);
  assert.equal(state.attempts, 1);
  assert.equal(state.timers.size, 0);
});

test("a stale foreground reply cannot close the next dialog", async t => {
  const { focus, state, menu, settings, poll } = fixture(t);
  state.front = pet;
  focus.open(menu);
  await flush();
  const late = Promise.withResolvers();
  state.front = late.promise;
  const waiting = poll();
  focus.close(menu);
  state.front = pet;
  focus.open(settings);
  late.resolve(other);
  await waiting;
  assert.equal(state.timers.size, 1);
  assert.deepEqual(state.closed, []);
  assert.ok(!state.focusable.includes(false));
  window.dispatchEvent(new Event("blur"));
  await flush();
  assert.deepEqual(state.closed, ["settings"]);
  assert.equal(state.timers.size, 0);
  assert.equal(state.focusable.at(-1), false);
});

test("closing before activation finishes cannot refocus the pet", async t => {
  const { focus, state, menu } = fixture(t);
  focus.open(menu);
  focus.close(menu);
  await flush();
  assert.equal(state.attempts, 0);
  assert.equal(state.timers.size, 0);
  assert.equal(state.focusable.at(-1), false);
});

test("the file picker may take foreground without dismissing sound settings", async t => {
  const { focus, state, settings, poll } = fixture(t);
  state.front = pet;
  focus.open(settings);
  await flush();
  focus.pickingFile(true);
  state.front = other;
  window.dispatchEvent(new Event("blur"));
  await poll();
  assert.deepEqual(state.closed, []);
  focus.pickingFile(false);
  state.front = pet;
  await poll();
  state.front = other;
  await poll();
  assert.deepEqual(state.closed, ["settings"]);
});
