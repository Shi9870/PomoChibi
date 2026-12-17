import assert from "node:assert/strict";
import test from "node:test";
import { createClickThrough } from "../src/clickThrough.ts";

const PET = { left: 96, top: 60, right: 224, bottom: 188 };
const BUTTONS = { left: 12, top: 230, right: 308, bottom: 268 };
const inside = (r, { x, y }) => x >= r.left && x < r.right && y >= r.top && y < r.bottom;
const ON_PET = { x: 150, y: 120 };
const EMPTY = { x: 20, y: 20 };

// Let pending promise callbacks (the setClickThrough calls) run.
async function settle() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

function fixture(overrides = {}) {
  const world = { capturesAll: false, calls: [], hover: [] };
  const clickThrough = createClickThrough({
    capturesAll: () => world.capturesAll,
    hitTest: (point) => (inside(PET, point) ? "pet" : inside(BUTTONS, point) ? "ui" : null),
    setClickThrough: async (enabled) => { world.calls.push(enabled); },
    onPetHover: (over) => world.hover.push(over),
    ...overrides,
  });
  return { clickThrough, world };
}

test("clicks go through once the pointer is known not to be on the pet", async () => {
  const { clickThrough, world } = fixture();
  assert.equal(clickThrough.isCapturing(), true, "it starts out taking input, like the window");
  clickThrough.refresh();
  await settle();
  assert.equal(clickThrough.isCapturing(), false);
  assert.deepEqual(world.calls, [true]);
});

test("the cursor reaching the pet takes input again; leaving it lets clicks through", async () => {
  const { clickThrough, world } = fixture();
  clickThrough.refresh();
  clickThrough.cursor(EMPTY);
  await settle();
  assert.equal(clickThrough.isCapturing(), false, "the empty part of the window lets clicks through");

  clickThrough.cursor(ON_PET);
  await settle();
  assert.equal(clickThrough.isCapturing(), true);
  assert.deepEqual(world.calls, [true, false]);
  assert.deepEqual(world.hover, [true]);

  // While the window takes input, the page's own pointer events decide.
  clickThrough.cursor(EMPTY);
  assert.equal(clickThrough.isCapturing(), true, "native reports are stale once the page has the pointer");
  clickThrough.pointer(EMPTY);
  await settle();
  assert.equal(clickThrough.isCapturing(), false);
  assert.deepEqual(world.calls, [true, false, true]);
  assert.deepEqual(world.hover, [true, false]);
});

test("a refresh keeps taking input where the native cursor report found the pet", async () => {
  const { clickThrough, world } = fixture();
  clickThrough.refresh();
  clickThrough.cursor(ON_PET);
  await settle();
  assert.equal(clickThrough.isCapturing(), true);
  // The buttons appear, say, before the page has seen any pointer event.
  clickThrough.refresh();
  await settle();
  assert.equal(clickThrough.isCapturing(), true);
  assert.deepEqual(world.hover, [true]);
});

test("visible controls take input but do not count as the pet", async () => {
  const { clickThrough, world } = fixture();
  clickThrough.pointer({ x: 100, y: 250 });
  await settle();
  assert.equal(clickThrough.isCapturing(), true);
  assert.deepEqual(world.calls, []);
  assert.deepEqual(world.hover, []);
});

test("leaving the window lets clicks through", async () => {
  const { clickThrough, world } = fixture();
  clickThrough.pointer(ON_PET);
  clickThrough.pointer(null);
  await settle();
  assert.equal(clickThrough.isCapturing(), false);
  assert.deepEqual(world.hover, [true, false]);
});

test("an open menu, dialog or away screen takes all input until it closes", async () => {
  const { clickThrough, world } = fixture();
  clickThrough.refresh();
  await settle();

  world.capturesAll = true;
  clickThrough.refresh();
  await settle();
  assert.equal(clickThrough.isCapturing(), true);
  clickThrough.pointer(EMPTY);
  await settle();
  assert.equal(clickThrough.isCapturing(), true, "a click outside the menu must reach the page to close it");

  world.capturesAll = false;
  clickThrough.refresh();
  await settle();
  assert.equal(clickThrough.isCapturing(), false, "the last pointer position was empty");
  assert.deepEqual(world.calls, [true, false, true]);
});

test("closing the menu over the pet keeps taking input", async () => {
  const { clickThrough, world } = fixture();
  world.capturesAll = true;
  clickThrough.pointer(ON_PET);
  world.capturesAll = false;
  clickThrough.refresh();
  await settle();
  assert.equal(clickThrough.isCapturing(), true);
  assert.deepEqual(world.calls, []);
});

test("quick changes reach the window one at a time and end in the latest state", async () => {
  const pending = [];
  const calls = [];
  const { clickThrough } = fixture({
    setClickThrough: (enabled) => {
      calls.push(enabled);
      return new Promise((resolve) => pending.push(resolve));
    },
  });
  clickThrough.pointer(null);
  assert.deepEqual(calls, [true]);

  // The cursor reaches the pet while the first call is still on its way.
  clickThrough.cursor(ON_PET);
  assert.equal(clickThrough.isCapturing(), true);
  assert.deepEqual(calls, [true], "waits for the first call");
  pending.shift()();
  await settle();
  assert.deepEqual(calls, [true, false]);

  // Off and back on again before that call finishes: nothing more to send.
  clickThrough.pointer(EMPTY);
  clickThrough.cursor(ON_PET);
  assert.equal(clickThrough.isCapturing(), true);
  pending.shift()();
  await settle();
  assert.deepEqual(calls, [true, false]);
});

test("if click-through fails the window keeps taking all input", async (t) => {
  const calls = [];
  const errors = t.mock.method(console, "error", () => undefined);
  const { clickThrough } = fixture({
    setClickThrough: async (enabled) => {
      calls.push(enabled);
      if (enabled) throw new Error("only on Windows");
    },
  });
  clickThrough.refresh();
  await settle();
  assert.equal(clickThrough.isCapturing(), true);
  assert.deepEqual(calls, [true, false]);
  assert.equal(errors.mock.callCount(), 1);

  clickThrough.pointer(EMPTY);
  clickThrough.refresh();
  await settle();
  assert.equal(clickThrough.isCapturing(), true);
  assert.deepEqual(calls, [true, false], "it does not try again");
});
