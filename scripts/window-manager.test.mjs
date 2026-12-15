import assert from "node:assert/strict";
import test from "node:test";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { createWindowManager } from "../src/windowManager.ts";

const key = "pomo-chibi.desktop-position.v1";
const flush = () => new Promise((resolve) => setImmediate(resolve));

function screen(x = 0, scaleFactor = 1) {
  const position = { x, y: 0 };
  return {
    position, scaleFactor, size: { width: 1920, height: 1080 },
    workArea: { position, size: { width: 1920, height: 1040 } },
  };
}

function fixture(t, saved = null, monitors = [screen()]) {
  const state = {
    mode: "desktop", monitors, moves: [], calls: [], stored: saved,
    position: { x: 0, y: 0 }, size: { width: 320, height: 280 },
  };
  const timeouts = new Map();
  let next = 0;
  globalThis.window = {
    crypto: globalThis.crypto,
    localStorage: {
      getItem(name) { assert.equal(name, key); return state.stored; },
      setItem(name, value) { assert.equal(name, key); state.stored = value; },
    },
    setTimeout(fn, ms) { assert.equal(ms, 300); timeouts.set(++next, fn); return next; },
    clearTimeout(id) { timeouts.delete(id); },
    setInterval(fn, ms) { assert.equal(ms, 2000); state.poll = fn; },
    addEventListener(event, fn) { assert.equal(event, "resize"); state.resize = fn; },
  };
  t.after(() => { clearMocks(); delete globalThis.window; });
  mockWindows("main");
  mockIPC((command, args) => {
    const name = command.split("|")[1];
    const value = args.value?.toJSON?.() ?? args.value;
    state.calls.push([name, value]);
    switch (name) {
      case "primary_monitor": return state.monitors[0] ?? null;
      case "available_monitors": return state.monitors;
      case "outer_position": return state.position;
      case "outer_size": return state.size;
      case "set_position": state.moves.push(value.Physical); state.position = value.Physical; break;
      case "set_size": state.size = value.Physical ?? value.Logical; break;
    }
  }, { shouldMockEvents: true });
  state.manager = createWindowManager(() => state.mode);
  state.pendingSaves = () => timeouts.size;
  state.save = () => {
    assert.equal(timeouts.size, 1);
    for (const fn of timeouts.values()) fn();
    timeouts.clear();
  };
  return state;
}

test("first launch uses the work area, scaled margin and logical window size", async (t) => {
  const win = fixture(t, null, [screen(0, 1.25)]);
  await win.manager.initialize();
  assert.deepEqual(win.moves, [{ x: 1495, y: 665 }]);
  assert.deepEqual(win.calls.find(([name]) => name === "set_size")[1], { Logical: { width: 320, height: 280 } });
  assert.equal(win.calls.at(-1)[0], "show");
});

test("malformed coordinates use the first-run position", async (t) => {
  const win = fixture(t, "{broken");
  await win.manager.initialize();
  assert.deepEqual(win.moves, [{ x: 1580, y: 740 }]);
});

test("a saved position uses the containing monitor's DPI and can have negative coordinates", async (t) => {
  const saved = { x: -480, y: 660 };
  const win = fixture(t, JSON.stringify(saved), [screen(), screen(-1920, 1.5)]);
  await win.manager.initialize();
  assert.deepEqual(win.moves, [saved]);
  const position = await win.manager.outerPosition();
  await win.manager.restoreDesktop(position);
  assert.deepEqual(win.moves.at(-1), saved);
  win.monitors.pop();
  await win.manager.restoreDesktop(position);
  assert.deepEqual(win.moves.at(-1), { x: 800, y: 400 });
});

test("off-screen saved positions move to the scaled center of the primary screen", async (t) => {
  const win = fixture(t, JSON.stringify({ x: 1500, y: 0 }), [screen(0, 1.5)]);
  await win.manager.initialize();
  assert.deepEqual(win.moves, [{ x: 720, y: 330 }]);
});

test("only the last desktop move is saved and away coordinates never replace it", async (t) => {
  const win = fixture(t);
  await win.manager.initialize();
  await emit("tauri://move", { x: 10, y: 20 });
  await emit("tauri://move", { x: 30, y: 40 });
  assert.equal(win.stored, null);
  win.save();
  assert.deepEqual(JSON.parse(win.stored), { x: 30, y: 40 });
  await emit("tauri://move", { x: 50, y: 60 });
  win.mode = "transition";
  win.save();
  await emit("tauri://move", { x: 0, y: 0 });
  win.mode = "away";
  await emit("tauri://move", { x: 0, y: 0 });
  win.mode = "desktop";
  assert.equal(win.pendingSaves(), 0);
  assert.deepEqual(JSON.parse(win.stored), { x: 30, y: 40 });
});

test("the entrance stays unfocused, then away mode takes focus on the primary screen", async (t) => {
  const win = fixture(t, null, [screen(-1920)]);
  const primary = await win.manager.primaryMonitor();
  const cover = [
    ["set_position", { Physical: { x: -1920, y: 0 } }],
    ["set_size", { Physical: { width: 1920, height: 1080 } }],
    ["set_always_on_top", true], ["show", undefined],
  ];
  win.calls.length = 0;
  await win.manager.showAway(primary, "transition");
  assert.deepEqual(win.calls, [["set_fullscreen", false], ["set_focusable", false], ...cover]);
  win.calls.length = 0;
  await win.manager.showAway(primary, "away");
  assert.deepEqual(win.calls, [["set_focusable", true], ...cover, ["set_focus", undefined]]);
});

test("resize, DPI changes and polling recheck the full window bounds", async (t) => {
  const win = fixture(t);
  await win.manager.initialize();
  await win.manager.watchMonitors();
  win.moves.length = 0;
  win.position = { x: 1600, y: 800 };
  win.poll();
  await flush();
  assert.deepEqual(win.moves, []);
  // Characterize the existing edge behavior until the separate drag fix.
  for (const check of [
    win.poll,
    win.resize,
    () => emit("tauri://resize", win.size),
    () => emit("tauri://scale-change", { size: win.size, scaleFactor: 1 }),
  ]) {
    win.position = { x: 1601, y: 800 };
    await check();
    await flush();
    assert.deepEqual(win.position, { x: 800, y: 400 });
  }
});

test("away mode resizes only on monitor changes, ignoring enumeration order", async (t) => {
  const win = fixture(t, null, [screen(), screen(-1920), screen(1920)]);
  await win.manager.initialize();
  await win.manager.watchMonitors();
  win.moves.length = 0;
  win.mode = "away";
  const [primary, left, right] = win.monitors;
  win.monitors = [primary, right, left];
  win.poll();
  await flush();
  assert.deepEqual(win.moves, []);
  primary.size = { width: 2560, height: 1440 };
  win.poll();
  await flush();
  assert.deepEqual(win.moves, [primary.position]);
  assert.deepEqual(win.size, primary.size);
  win.monitors = [];
  win.poll();
  await flush();
  assert.equal(win.moves.length, 1);
});

test("canceling the entrance restores desktop geometry without taking focus", async (t) => {
  const win = fixture(t);
  const position = await win.manager.outerPosition();
  await win.manager.showAway(await win.manager.primaryMonitor(), "transition");
  win.calls.length = 0;
  await win.manager.placeDesktopWindow(position);
  assert.deepEqual(win.calls.slice(-5), [
    ["set_fullscreen", false],
    ["set_size", { Logical: { width: 320, height: 280 } }],
    ["set_position", { Physical: { x: 0, y: 0 } }],
    ["set_always_on_top", true],
    ["set_focusable", false],
  ]);
});

test("dragging and hiding use the same window and release focus before hiding", async (t) => {
  const win = fixture(t);
  await win.manager.startDragging();
  await win.manager.hide();
  assert.deepEqual(win.calls, [
    ["start_dragging", undefined],
    ["set_focusable", false],
    ["hide", undefined],
  ]);
});
