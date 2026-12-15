import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createDesktopPlayer, createRestPicker, frameSize, loadDesktopFrames, reminderDurationMs } from "../src/desktopPet.ts";
import pack from "../src/desktopPet.json" with { type: "json" };

const ms = (id) => pack.actions[id].frames.map((_, i) => {
  const value = pack.actions[id].frameMs;
  return Array.isArray(value) ? value[i] : value;
});
const total = (id) => ms(id).reduce((sum, value) => sum + value, 0);
// Frames are their file paths, so the test can see exactly what is on screen.
const frames = Object.fromEntries(Object.entries(pack.actions).map(([id, action]) => [id, action.frames]));

// Virtual clock: runs due timers in time order.
function fakeClock(t) {
  let now = 0;
  let nextId = 0;
  const timers = new Map();
  globalThis.window = {
    setTimeout(fn, delay) { timers.set(++nextId, { fn, at: now + delay }); return nextId; },
    clearTimeout(id) { timers.delete(id); },
  };
  t.after(() => { delete globalThis.window; });
  return {
    advance(duration) {
      const end = now + duration;
      for (;;) {
        let due = null;
        for (const entry of timers) if (entry[1].at <= end && (!due || entry[1].at < due[1].at)) due = entry;
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    pending: () => timers.size,
  };
}

function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

test("every frame file exists at 128 x 128 and timings line up", () => {
  for (const [id, action] of Object.entries(pack.actions)) {
    assert.ok(action.frames.length > 0, id);
    if (Array.isArray(action.frameMs)) assert.equal(action.frameMs.length, action.frames.length, id);
    for (const path of action.frames) {
      const png = readFileSync(new URL("../public/assets/desktop/" + path, import.meta.url));
      assert.equal(png.readUInt32BE(16), frameSize, path);
      assert.equal(png.readUInt32BE(20), frameSize, path);
    }
  }
  assert.equal(total("drink"), 4800);
  assert.equal(total("walk-start") + total("walk-loop"), 8000);
  assert.equal(pack.restPlayback.afterOnce, "rest/00.png");
});

test("default away sheet is 8 x 3 cells of 128 px", () => {
  const png = readFileSync(new URL("../public/assets/away/default.png", import.meta.url));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1024, 384]);
});

test("focus loops, and asking for the same state again does not restart it", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(frames, (frame) => seen.push(frame));
  player.play("focus");
  clock.advance(total("focus") - 1);
  player.play("focus");
  assert.deepEqual(seen, pack.actions.focus.frames);
  clock.advance(1);
  assert.equal(seen.at(-1), "focus/00.png");
  player.stop();
  assert.equal(clock.pending(), 0);
});

test("water plays the drink once and holds its last frame", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  createDesktopPlayer(frames, (frame) => seen.push(frame)).play("water");
  clock.advance(8000);
  assert.deepEqual(seen, pack.actions.drink.frames);
  assert.equal(clock.pending(), 0);
});

test("movement stands up once, then repeats the walk loop", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  createDesktopPlayer(frames, (frame) => seen.push(frame)).play("movement");
  clock.advance(8000);
  const { "walk-start": start, "walk-loop": loop } = pack.actions;
  assert.deepEqual(seen, [...start.frames, ...loop.frames, loop.frames[0]]);
});

test("water and movement together drink first, then walk", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  createDesktopPlayer(frames, (frame) => seen.push(frame)).play("water movement");
  clock.advance(total("drink") + total("walk-start"));
  assert.deepEqual(seen, [...pack.actions.drink.frames, ...pack.actions["walk-start"].frames, "walk-loop/00.png"]);
});

test("rest picks from a shuffle bag without repeating and lasts 8-18 s or the full action", () => {
  const { repeat, playOnce, minMs, maxMs } = pack.restPlayback;
  const all = [...repeat, ...playOnce].sort();
  const pick = createRestPicker(seeded(7));
  const choices = Array.from({ length: 400 }, pick);
  for (let i = 0; i < choices.length; i++) {
    const { id, once, ms: duration } = choices[i];
    if (i > 0) assert.notEqual(id, choices[i - 1].id);
    assert.equal(once, playOnce.includes(id));
    assert.ok(duration >= Math.max(total(id), minMs) && duration <= Math.max(total(id), maxMs), `${id} ${duration}`);
  }
  for (let i = 0; i + 4 <= choices.length; i += 4) {
    assert.deepEqual(choices.slice(i, i + 4).map((choice) => choice.id).sort(), all);
  }
});

test("rest: a play-once action ends on rest/00 until the next action starts", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  // random 0.99 picks the last bag entry (rest-stretch, play-once) and a 17.9 s slot.
  createDesktopPlayer(frames, (frame) => seen.push(frame), { random: () => 0.99 }).play("rest");
  assert.equal(pack.restPlayback.playOnce.at(-1), "rest-stretch");
  clock.advance(total("rest-stretch"));
  assert.deepEqual(seen, [...pack.actions["rest-stretch"].frames, "rest/00.png"]);
  const count = seen.length;
  clock.advance(17900 - total("rest-stretch") - 1);
  assert.equal(seen.length, count);
  clock.advance(1);
  assert.notEqual(seen.at(-1), "rest/00.png");
});

test("reduced motion shows a still frame without timers", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(frames, (frame) => seen.push(frame), { reducedMotion: () => true });
  player.play("rest");
  player.play("focus");
  player.play("water");
  assert.deepEqual(seen, ["rest/00.png", "focus/00.png", "drink/00.png"]);
  assert.equal(clock.pending(), 0);
});

test("reminders last at least 8 s and long enough to play once", () => {
  assert.equal(reminderDurationMs("water"), 8000);
  assert.equal(reminderDurationMs("movement"), 8000);
  assert.equal(reminderDurationMs("water movement"), 12800);
});

test("skipping rest advances the same shuffle bag without leaving old timers", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(frames, (frame) => seen.push(frame), { random: () => 0 });
  player.play("rest");
  const order = [...pack.restPlayback.repeat, ...pack.restPlayback.playOnce];
  for (const id of order) {
    assert.equal(seen.at(-1), frames[id][0]);
    assert.equal(clock.pending(), 2);
    player.nextRest();
  }
  assert.equal(clock.pending(), 2);
  player.stop();
  assert.equal(clock.pending(), 0);
});

test("rest skip cannot interrupt focus, reminders or reduced motion", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  for (const reduced of [false, true]) {
    const player = createDesktopPlayer(frames, (frame) => seen.push(frame), { reducedMotion: () => reduced });
    for (const state of ["focus", "movement", "water", "water movement", "hidden", "rest"]) {
      if (state === "rest" && !reduced) continue;
      player.play(state);
      const count = seen.length;
      const timers = clock.pending();
      player.nextRest();
      assert.equal(seen.length, count, state);
      assert.equal(clock.pending(), timers, state);
    }
    player.stop();
  }
});

test("first focus pose renders before the rest of the pack and is reused", async () => {
  const slowFocus = Promise.withResolvers();
  const slowBackground = Promise.withResolvers();
  const backgroundStarted = Promise.withResolvers();
  const visible = Promise.withResolvers();
  const requested = [];
  const first = { path: "focus/00.png" };
  const loading = loadDesktopFrames(async (path) => {
    requested.push(path);
    if (path === first.path) return first;
    if (path === "focus/01.png") await slowFocus.promise;
    if (path === "rest/00.png") {
      backgroundStarted.resolve();
      await slowBackground.promise;
    }
    return { path };
  }, visible.resolve);
  assert.equal(await visible.promise, first);
  assert.deepEqual(requested, frames.focus);
  slowFocus.resolve();
  await backgroundStarted.promise;
  slowBackground.resolve();
  const loaded = await loading;
  assert.equal(loaded.focus[0], first);
  assert.deepEqual(requested.sort(), Object.values(frames).flat().sort());
  for (const [id, images] of Object.entries(loaded)) {
    assert.deepEqual(images.map((image) => image.path), frames[id]);
  }
});

test("a late background load failure does not erase the first pose", async () => {
  const seen = [];
  await assert.rejects(loadDesktopFrames(async (path) => {
    if (path === "rest/00.png") throw new Error("Missing frame");
    return path;
  }, (frame) => seen.push(frame)), /Missing frame/);
  assert.deepEqual(seen, [frames.focus[0]]);
});
