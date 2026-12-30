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

// Tests that build a second fixture (e.g. to simulate a restart) replace the
// first one, so clean up once per test instead of once per fixture.
const cleanupRegistered = new WeakSet();

function fixture(t, saved = null, monitors = [screen()]) {
  if (globalThis.window) clearMocks();
  if (!cleanupRegistered.has(t)) {
    cleanupRegistered.add(t);
    t.after(() => {
      if (globalThis.window) clearMocks();
      delete globalThis.window;
    });
  }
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
  mockWindows("main");
  mockIPC((command, args) => {
    const name = command.split("|")[1];
    const value = args.value?.toJSON?.() ?? args.value;
    state.calls.push([name, value]);
    switch (name) {
      case "primary_monitor": return state.monitors[0] ?? null;
      case "available_monitors":
        if (state.failMonitors) throw new Error("monitor query failed");
        return state.monitors;
      case "outer_position": return state.position;
      case "outer_size": return state.size;
      case "scale_factor": return state.scale ?? 1;
      case "set_position": state.moves.push(value.Physical); state.position = value.Physical; break;
      case "set_size": state.size = value.Physical ?? value.Logical; break;
    }
  }, { shouldMockEvents: true });
  state.pet = { x: 96, y: 48, width: 128, height: 128 };
  state.manager = createWindowManager(() => state.mode, () => state.pet);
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

test("a pet size chosen before start-up sets the first window size", async (t) => {
  const win = fixture(t, null, [screen(0, 1.25)]);
  await win.manager.setPetSize(160);
  assert.equal(win.calls.length, 0);
  await win.manager.initialize();
  assert.deepEqual(win.calls.find(([name]) => name === "set_size")[1], { Logical: { width: 320, height: 312 } });
  assert.deepEqual(win.moves, [{ x: 1495, y: 625 }]);
});

test("changing the pet size keeps the window's bottom edge, so the feet stay put", async (t) => {
  const win = fixture(t, JSON.stringify({ x: 500, y: 400 }), [screen(0, 1.5)]);
  win.scale = 1.5;
  await win.manager.initialize();
  win.moves.length = 0;
  await win.manager.setPetSize(96);
  assert.deepEqual(win.size, { width: 320, height: 248 });
  assert.deepEqual(win.moves, [{ x: 500, y: 448 }]);
  await win.manager.setPetSize(160);
  assert.deepEqual(win.size, { width: 320, height: 312 });
  assert.deepEqual(win.moves.at(-1), { x: 500, y: 352 });
  const calls = win.calls.length;
  await win.manager.setPetSize(160);
  assert.equal(win.calls.length, calls, "the same size does nothing");
});

test("room for the 外觀 panel grows the window upward and is never saved as the position", async (t) => {
  const win = fixture(t, JSON.stringify({ x: 500, y: 400 }));
  await win.manager.initialize();
  win.moves.length = 0;
  await Promise.all([win.manager.setPetSize(128, 150), win.manager.setPetSize(160, 150)]);
  assert.deepEqual(win.size, { width: 320, height: 462 });
  assert.deepEqual(win.moves, [{ x: 500, y: 250 }, { x: 500, y: 218 }], "the calls run one after another");
  await emit("tauri://move", { x: 500, y: 218 });
  assert.equal(win.pendingSaves(), 0);
  await win.manager.setPetSize(160);
  assert.deepEqual(win.size, { width: 320, height: 312 });
  assert.deepEqual(win.moves.at(-1), { x: 500, y: 368 });
  await emit("tauri://move", { x: 500, y: 368 });
  win.save();
  assert.deepEqual(JSON.parse(win.stored), { x: 500, y: 368 });
});

test("near the top of the screen the panel goes below the pet, which stays put", async (t) => {
  const win = fixture(t, JSON.stringify({ x: 500, y: 100 }), [screen(0, 1.5)]);
  win.scale = 1.5;
  await win.manager.initialize();
  win.moves.length = 0;
  assert.equal(await win.manager.panelSide(200), "below", "300 px do not fit above y=100");
  await win.manager.setPetSize(128, 0, 200);
  assert.deepEqual(win.size, { width: 320, height: 480 });
  assert.deepEqual(win.moves, [{ x: 500, y: 100 }], "the top edge, and so the pet, stays");
  await win.manager.setPetSize(160, 0, 200);
  assert.deepEqual(win.moves.at(-1), { x: 500, y: 52 }, "a larger pet still grows from its feet");
  await win.manager.setPetSize(160);
  assert.deepEqual(win.size, { width: 320, height: 312 });
  assert.deepEqual(win.moves.at(-1), { x: 500, y: 52 });
  const calls = win.calls.filter(([name]) => name === "set_position" || name === "set_size").map(([name]) => name);
  assert.deepEqual(calls.slice(-2), ["set_position", "set_size"], "moved first, so the page's resize sees the final place");
});

test("the panel goes above when it fits there, and above again when it fits nowhere", async (t) => {
  const tall = fixture(t, JSON.stringify({ x: 500, y: 600 }));
  await tall.manager.initialize();
  assert.equal(await tall.manager.panelSide(272), "above");
  const short = fixture(t, JSON.stringify({ x: 500, y: 100 }), [{ ...screen(), workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 500 } } }]);
  await short.manager.initialize();
  assert.equal(await short.manager.panelSide(272), "above");
});

test("while away, a new pet size waits for the desktop window", async (t) => {
  const win = fixture(t);
  await win.manager.initialize();
  win.mode = "away";
  win.calls.length = 0;
  await win.manager.setPetSize(96);
  assert.deepEqual(win.calls, []);
  win.mode = "desktop";
  await win.manager.restoreDesktop({ x: 100, y: 100 });
  assert.deepEqual(win.calls.find(([name]) => name === "set_size")[1], { Logical: { width: 320, height: 248 } });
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
  const win = fixture(t, JSON.stringify({ x: 1800, y: 0 }), [screen(0, 1.5)]);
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

test("transparent margins may cross any edge or corner without snapping to center", async (t) => {
  const win = fixture(t);
  await win.manager.initialize();
  await win.manager.watchMonitors();
  win.moves.length = 0;
  // Canvas spans x=96..224, y=48..176; the work area ends at y=1040.
  for (const x of [-96, 800, 1601, 1696]) {
    for (const y of [-48, 400, 864]) {
      win.position = { x, y };
      for (const check of [
        win.poll,
        win.resize,
        () => emit("tauri://resize", win.size),
        () => emit("tauri://scale-change", { size: win.size, scaleFactor: 1 }),
      ]) {
        await check();
        await flush();
        assert.deepEqual(win.position, { x, y });
      }
    }
  }
  assert.deepEqual(win.moves, []);
});

test("dragging to an edge survives saving, restart and return from full-screen away", async (t) => {
  const win = fixture(t);
  await win.manager.initialize();
  const edge = { x: -96, y: 864 };
  win.position = edge;
  await emit("tauri://move", edge);
  win.save();
  assert.deepEqual(JSON.parse(win.stored), edge);
  const reopened = fixture(t, win.stored);
  await reopened.manager.initialize();
  assert.deepEqual(reopened.moves, [edge]);
  const saved = await reopened.manager.outerPosition();
  await reopened.manager.showAway(await reopened.manager.primaryMonitor(), "away");
  // During restore the webview can still have the dimensions of the away screen.
  reopened.pet = { x: 896, y: 440, width: 128, height: 128 };
  await reopened.manager.restoreDesktop(saved);
  assert.deepEqual(reopened.position, edge);
});

test("a partly visible pet is fully recovered at 125% and 150% scaling", async (t) => {
  for (const scale of [1.25, 1.5]) {
    const saved = { x: 1920 - 144 * scale, y: -96 * scale };
    const win = fixture(t, JSON.stringify(saved), [screen(0, scale)]);
    await win.manager.initialize();
    assert.deepEqual(win.moves, [{ x: 1920 - 224 * scale, y: -48 * scale }]);
  }
});

test("a transparent sliver is corrected to the entire canvas, including above the taskbar", async (t) => {
  const win = fixture(t, JSON.stringify({ x: -220, y: 1000 }));
  await win.manager.initialize();
  assert.deepEqual(win.position, { x: -96, y: 864 });
  await win.manager.watchMonitors();
  win.moves.length = 0;
  win.poll();
  await flush();
  assert.deepEqual(win.moves, []);
});

test("a pet straddling a monitor seam stays put, but a disconnected display is recovered", async (t) => {
  const saved = { x: -160, y: 250 };
  const win = fixture(t, JSON.stringify(saved), [screen(), screen(-1920)]);
  await win.manager.initialize();
  await win.manager.watchMonitors();
  assert.deepEqual(win.moves, [saved]);
  win.position = { x: -1500, y: 120 };
  win.monitors.pop();
  win.poll();
  await flush();
  assert.deepEqual(win.position, { x: 800, y: 400 });
});

test("a real resolution change recovers the pet even if a transparent margin still overlaps", async (t) => {
  const win = fixture(t);
  await win.manager.initialize();
  await win.manager.watchMonitors();
  win.position = { x: 1250, y: 200 };
  win.monitors[0].size = { width: 1280, height: 720 };
  win.monitors[0].workArea.size = { width: 1280, height: 680 };
  win.resize();
  await flush();
  assert.deepEqual(win.position, { x: 480, y: 220 });
});

test("desktop recovery never interrupts an away entrance or an unsettled drag", async (t) => {
  const win = fixture(t);
  await win.manager.initialize();
  await win.manager.watchMonitors();
  win.moves.length = 0;
  win.position = { x: -500, y: -400 };
  await emit("tauri://move", win.position);
  win.poll();
  await flush();
  assert.deepEqual(win.moves, []);
  win.mode = "transition";
  win.save();
  win.resize();
  await flush();
  assert.deepEqual(win.moves, []);
  win.mode = "desktop";
  win.poll();
  await flush();
  assert.deepEqual(win.position, { x: 800, y: 400 });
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

test("menu and dialog limits exclude clipped margins and the taskbar at 150% DPI", async (t) => {
  const win = fixture(t, null, [screen(0, 1.5)]);
  window.devicePixelRatio = 1.5;
  win.position = { x: -144, y: -72 };
  assert.deepEqual(await win.manager.visibleDesktop(), { left: 96, top: 48, width: 224, height: 232, windowWidth: 320, windowHeight: 280 });
  win.position = { x: 1584, y: 776 };
  assert.deepEqual(await win.manager.visibleDesktop(), { left: 0, top: 0, width: 224, height: 176, windowWidth: 320, windowHeight: 280 });
});

test("live DPI changes use the rendered canvas, not just the saved monitor scale", async (t) => {
  const win = fixture(t);
  await win.manager.initialize();
  await win.manager.watchMonitors();
  window.devicePixelRatio = 1.5;
  win.position = { x: -240, y: 10 };
  await emit("tauri://scale-change", { size: { width: 480, height: 420 }, scaleFactor: 1.5 });
  await flush();
  assert.deepEqual(win.position, { x: -144, y: 10 });
  win.position = { x: -240, y: 10 };
  window.devicePixelRatio = 1;
  await emit("tauri://scale-change", { size: win.size, scaleFactor: 1 });
  await flush();
  assert.deepEqual(win.position, { x: 800, y: 400 });
});

test("the hidden startup window is still shown if placement fails", async (t) => {
  const win = fixture(t);
  win.failMonitors = true;
  await assert.rejects(win.manager.initialize(), /monitor query failed/);
  assert.equal(win.calls.at(-1)[0], "show");
  assert.deepEqual(win.moves, []);
});

test("drag deltas scale from the original position and stop on away transition", async (t) => {
  const win = fixture(t);
  window.devicePixelRatio = 1.5;
  win.position = { x: 200, y: 200 };
  const drag = await win.manager.beginPetMove();
  await drag(30, 50);
  await drag(40, 60);
  assert.deepEqual(win.position, { x: 260, y: 290 });
  win.mode = "transition";
  await drag(80, 90);
  assert.equal(win.moves.length, 2);
});

test("dragging near an edge keeps a grip without jumping to the center", async (t) => {
  const win = fixture(t);
  const drag = await win.manager.beginPetMove();
  await drag(-210, 230);
  assert.deepEqual(win.position, { x: -96, y: 230 });
});

test("throws stop at all four corners, including overshoot and inertia", async (t) => {
  for (const size of [96, 128, 160]) for (const scale of [1, 1.25, 1.5]) {
    const win = fixture(t, null, [screen(0, scale)]);
    window.devicePixelRatio = scale;
    win.pet = { x: 160 - size / 2, y: 48, width: size, height: size };
    win.position = { x: 500, y: 300 };
    const drag = await win.manager.beginPetMove();
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      for (const distance of [3000, 3040]) {
        assert.deepEqual(await drag(x * distance, y * distance), { x: -x, y: -y });
        assert.deepEqual(win.position, {
          x: x < 0 ? -win.pet.x * scale : 1920 - (win.pet.x + size) * scale,
          y: y < 0 ? -48 * scale : 1040 - (48 + size) * scale,
        });
      }
      const back = await win.manager.beginPetMove();
      await back(-x * 10, -y * 10);
      assert.ok(win.position.x + win.pet.x * scale > 0);
      assert.ok(win.position.y + (48 + size) * scale < 1040);
    }
  }
});

test("taskbars at the top and left, missing monitors and a wide record", async (t) => {
  const win = fixture(t);
  win.monitors[0].workArea = { position: { x: 40, y: 24 }, size: { width: 1880, height: 1056 } };
  win.pet = { x: 48, y: 48, width: 224, height: 128 };
  const drag = await win.manager.beginPetMove();
  await drag(-9000, -9000);
  assert.deepEqual(win.position, { x: -8, y: -24 });
  win.monitors = [];
  const blocked = await win.manager.beginPetMove();
  await blocked(-9000, -9000);
  assert.deepEqual(win.position, { x: -8, y: -24 });
});
