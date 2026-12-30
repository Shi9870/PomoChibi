import test from "node:test";
import assert from "node:assert/strict";
import { createMusicMonitor } from "../src/musicMonitor.ts";
import { createPlaybackConsent } from "../src/playbackConsent.ts";

function setup(t) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let now = 0;
  const state = { options: null, result: "spotify", calls: [], changes: 0 };
  const monitor = createMusicMonitor({
    options: () => state.options,
    query: async browsers => {
      state.calls.push(browsers);
      return state.result;
    },
    changed: () => state.changes++,
    now: () => now,
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  async function enable(browsers = false, pauseSeconds = 30) {
    state.options = { browsers, pauseSeconds };
    monitor.sync();
    await flush();
  }
  async function tick(seconds) {
    for (let i=0; i<seconds; i++) {
      now += 1000;
      t.mock.timers.tick(1000);
      await flush();
    }
  }
  function stop() {
    state.options = null;
    monitor.sync();
  }
  return { monitor, state, enable, stop, tick, flush };
}

test("no query without permission or while suspended, a fresh 3s on resume", async t => {
  const { monitor, state, enable, stop, tick } = setup(t);
  monitor.sync();
  await tick(4);
  assert.deepEqual(state.calls, []);
  await enable();
  await tick(2);
  assert.equal(monitor.active(), false);
  await tick(1);
  assert.equal(monitor.active(), true);
  stop();
  await tick(10);
  assert.equal(monitor.active(), false);
  assert.deepEqual(state.calls, [false,false,false,false]);
  await enable();
  await tick(2);
  assert.equal(monitor.active(), false);
});

test("browser needs its own opt-in, changing sources restarts qualification", async t => {
  const { monitor, state, enable, tick } = setup(t);
  state.result = "browser";
  await enable();
  await tick(5);
  assert.equal(monitor.active(), false);
  await enable(true);
  await tick(2);
  state.result = "spotify";
  await tick(2);
  assert.equal(monitor.active(), false);
  await tick(2);
  assert.equal(monitor.active(), true);
});

test("explicit pause lifts immediately only on a running disc and resume skips entry delay", async t => {
  const { monitor, state, enable, tick, stop } = setup(t);
  state.result = "paused";
  await enable();
  await tick(4);
  assert.equal(monitor.active(), false);
  assert.equal(monitor.paused(), false);
  state.result = "spotify";
  await tick(4);
  state.result = "paused";
  await tick(1);
  assert.equal(monitor.active(), true);
  assert.equal(monitor.paused(), true);
  state.result = "spotify";
  await tick(1);
  assert.equal(monitor.paused(), false);
  assert.equal(monitor.active(), true);
  state.result = "paused";
  await tick(1);
  stop();
  assert.equal(monitor.paused(), false);
  assert.equal(monitor.active(), false);
});

test("a single missing sample between songs does not lift the needle", async t => {
  const { monitor, state, enable, tick } = setup(t);
  await enable();
  await tick(3);
  state.result = null;
  await tick(1);
  state.result = "spotify";
  await tick(1);
  assert.equal(monitor.paused(), false);
  assert.equal(state.changes, 1);
});

test("a short track gap keeps the disc and 30 seconds of silence releases it", async t => {
  const { monitor, state, enable, tick } = setup(t);
  await enable();
  await tick(3);
  state.result = null;
  await tick(30);
  assert.equal(monitor.active(), true);
  assert.equal(monitor.paused(), true);
  state.result = "spotify";
  await tick(1);
  assert.equal(state.changes, 3); // start, lift, drop
  assert.equal(monitor.paused(), false);
  state.result = null;
  await tick(31);
  assert.equal(monitor.active(), false);
});

test("manual rest survives track changes until a full pause", async t => {
  const { monitor, state, enable, tick } = setup(t);
  await enable(false, 3);
  await tick(4);
  monitor.manual(true);
  state.result = null;
  await tick(1);
  state.result = "spotify";
  await tick(5);
  assert.equal(monitor.active(), false);
  state.result = null;
  await tick(4);
  state.result = "spotify";
  await tick(4);
  assert.equal(monitor.active(), true);
});

test("a stale query cannot start the disc after revoke and re-enable", async t => {
  const { monitor, state, enable, stop, tick, flush } = setup(t);
  const old = Promise.withResolvers();
  state.result = old.promise;
  await enable();
  await tick(5);
  assert.equal(state.calls.length, 1);
  stop();
  state.result = null;
  await enable();
  old.resolve("spotify");
  await flush();
  state.result = "spotify";
  await tick(3);
  assert.equal(monitor.active(), false);
});

test("browser opt-in and delay are scoped to this installation and status grant", () => {
  let value;
  const open = n => createPlaybackConsent({
    getItem: () => value, setItem: (_, v) => value = v, removeItem: () => value = null,
  }, n);
  const both = { status: true, details: true };
  const custom = { browsers: true, pauseSeconds: 12 };
  open(0).save(both, custom);
  assert.deepEqual(open(0).options(), custom);
  assert.throws(() => open(0).save(both, { ...custom, pauseSeconds: 301 }));
  assert.deepEqual(open(0).options(), custom);
  open(0).save({ ...both, status: false }, custom);
  assert.equal(open(0).options(), null);
  open(0).save(both);
  assert.deepEqual(open(0).options(), { browsers: false, pauseSeconds: 30 });
  open(0).save(both, custom);
  assert.equal(open(1).options(), null);
});
