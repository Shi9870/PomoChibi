import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createDesktopPlayer, desktopActionIds } from "../src/desktopPet.ts";
import { parseManifest } from "../src/pack.ts";

// The desktop player's states for following the pomodoro app: the pause,
// breaks without the game, and away on the desktop.
const manifest = JSON.parse(readFileSync(new URL("../public/packs/ryder/manifest.json", import.meta.url), "utf8"));
const pack = parseManifest(manifest, "/packs/ryder/");
const framesOf = (p) => Object.fromEntries(desktopActionIds(p).map((id) => [id, p.actions[id].frames]));
const frames = framesOf(pack);
const total = (id) => pack.actions[id].frameMs.reduce((sum, ms) => sum + ms, 0);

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

test("the pause puts the chin in hand once, then loops without starting again", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame));
  player.play("paused");
  const start = pack.actions["paused-start"].frames;
  const body = pack.actions.paused.frames;
  clock.advance(total("paused-start") + total("paused") * 2 - 1);
  assert.deepEqual(seen, [...start, ...body, ...body]);
  player.play("paused");
  clock.advance(1);
  assert.equal(seen.length, start.length + body.length * 2 + 1, "asking again does not restart it");
  assert.equal(seen.at(-1), body[0]);
});

test("leaving the pause plays its end, then what comes next", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame));
  player.play("paused");
  clock.advance(total("paused-start") + 100);
  seen.length = 0;
  player.play("focus");
  clock.advance(total("paused-end") + 1);
  const end = pack.actions["paused-end"].frames;
  assert.deepEqual(seen.slice(0, end.length), end);
  assert.equal(seen[end.length], pack.actions.focus.frames[0]);
  assert.ok(player.delayMs() === 0);
});

test("leaving while the chin is still going to the hand plays that part back", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame));
  player.play("paused");
  const ms = pack.actions["paused-start"].frameMs;
  clock.advance(ms[0] + ms[1] + ms[2] + 1); // the fourth frame is up
  seen.length = 0;
  player.play("focus");
  clock.advance(1000);
  const start = pack.actions["paused-start"].frames;
  assert.deepEqual(seen.slice(0, 3), [start[2], start[1], start[0]]);
  assert.equal(seen[3], pack.actions.focus.frames[0]);
});

test("a pack without the pause holds the first focus frame", (t) => {
  const clock = fakeClock(t);
  const actions = { ...manifest.actions };
  delete actions.paused;
  delete actions["paused-start"];
  delete actions["paused-end"];
  const plain = parseManifest({ ...manifest, actions }, "/packs/ryder/");
  const seen = [];
  const player = createDesktopPlayer(plain, framesOf(plain), (frame) => seen.push(frame));
  player.play("paused");
  clock.advance(60_000);
  assert.deepEqual(seen, [plain.actions.focus.frames[0]]);
  player.play("focus");
  assert.equal(seen[1], plain.actions.focus.frames[0], "nothing to put away");
});

test("with reduced motion the pause is one still frame", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame), { reducedMotion: () => true });
  player.play("paused");
  clock.advance(60_000);
  assert.deepEqual(seen, [pack.actions.paused.frames[0]]);
  player.play("focus");
  assert.equal(seen.at(-1), pack.actions.focus.frames[0], "no end played");
});

function restFor(t, state, minutes, seed) {
  const clock = fakeClock(t);
  const seen = new Set();
  createDesktopPlayer(pack, frames, (frame) => seen.add(frame), { random: seeded(seed) }).play(state);
  clock.advance(minutes * 60_000);
  return seen;
}
const anyOf = (seen, id) => pack.actions[id].frames.some((frame) => seen.has(frame) && !pack.actions.rest.frames.includes(frame));

test("breaks rest without the game; a long one has the paper plane, a short one does not", (t) => {
  const game = ["rest-game", "rest-game-start", "rest-game-end", "game-cheer", "game-frustrated", "game-lean", "game-neck", "game-focus"];
  for (const seed of [1, 7, 42]) {
    const short = restFor(t, "rest-short", 10, seed);
    for (const id of game) assert.ok(!anyOf(short, id), `short break, seed ${seed}: no ${id}`);
    assert.ok(anyOf(short, "rest-stretch"), `short break, seed ${seed}: stretches`);
    assert.ok(!anyOf(short, "rest-plane"), `short break, seed ${seed}: no plane`);

    const long = restFor(t, "rest-long", 15, seed);
    for (const id of game) assert.ok(!anyOf(long, id), `long break, seed ${seed}: no ${id}`);
    assert.ok(anyOf(long, "rest-plane"), `long break, seed ${seed}: the plane`);
  }
  // Idle keeps the whole rotation, the game included.
  assert.ok([1, 7, 42].some((seed) => anyOf(restFor(t, "rest", 15, seed), "rest-game")));
});

test("away on the desktop holds its standing frame", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  createDesktopPlayer(pack, frames, (frame) => seen.push(frame)).play("away-desk");
  clock.advance(60_000);
  assert.deepEqual(seen, [pack.actions["away-desktop"].frames[0]]);
  assert.equal(clock.pending(), 0);
});

const without = (...ids) => {
  const actions = { ...manifest.actions };
  for (const id of ids) delete actions[id];
  return parseManifest({ ...manifest, actions }, "/packs/ryder/");
};
const waiting = pack.actions["away-desktop"].frames[0];

test("time up on the desktop: the time check loops, and more time goes back to waiting at once", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame));
  player.play("away-desk");
  player.play("away-desk-overdue");
  const overdue = pack.actions["away-desktop-overdue"].frames;
  clock.advance(total("away-desktop-overdue") * 2 - 1);
  assert.deepEqual(seen, [waiting, ...overdue, ...overdue]);
  player.play("away-desk-overdue");
  assert.equal(seen.length, 1 + overdue.length * 2, "the countdown asking again does not restart it");
  clock.advance(total("away-desktop-overdue") / 3);
  seen.length = 0;
  player.play("away-desk");
  assert.deepEqual(seen, [waiting], "not after the loop");
  clock.advance(60_000);
  assert.deepEqual(seen, [waiting]);
});

test("still, or without the art, time up keeps the waiting pose, then idle", (t) => {
  const clock = fakeClock(t);
  const still = [];
  createDesktopPlayer(pack, frames, (frame) => still.push(frame), { reducedMotion: () => true }).play("away-desk-overdue");
  const missing = [];
  const plain = without("away-desktop-overdue");
  createDesktopPlayer(plain, framesOf(plain), (frame) => missing.push(frame)).play("away-desk-overdue");
  const bare = [];
  const none = without("away-desktop-overdue", "away-desktop");
  createDesktopPlayer(none, framesOf(none), (frame) => bare.push(frame)).play("away-desk-overdue");
  // Ryder's time check starts on the waiting pose; a pack's need not.
  const own = structuredClone(manifest);
  own.actions["away-desktop-overdue"].frames = own.actions["away-desktop-overdue"].frames.slice(1);
  own.actions["away-desktop-overdue"].frameMs = own.actions["away-desktop-overdue"].frameMs.slice(1);
  const other = parseManifest(own, "/packs/ryder/");
  const stillOther = [];
  createDesktopPlayer(other, framesOf(other), (frame) => stillOther.push(frame), { reducedMotion: () => true }).play("away-desk-overdue");
  clock.advance(60_000);
  assert.deepEqual(still, [waiting]);
  assert.deepEqual(stillOther, [waiting]);
  assert.deepEqual(missing, [waiting]);
  assert.deepEqual(bare, [none.actions.idle.frames[0]]);
});

test("coming back waves once, then says so", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  let returned = 0;
  const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame), { onAwayReturned: () => returned++ });
  player.play("away-desk-overdue");
  clock.advance(500);
  seen.length = 0;
  player.play("away-return");
  clock.advance(total("away-return-desktop") - 1);
  assert.equal(returned, 0);
  clock.advance(1);
  assert.equal(returned, 1);
  assert.deepEqual(seen, pack.actions["away-return-desktop"].frames);
  clock.advance(60_000);
  assert.equal(returned, 1, "once");
});

test("a wave cut short never says it ended; without it, or still, it ends at once", (t) => {
  const clock = fakeClock(t);
  let returned = 0;
  const player = createDesktopPlayer(pack, frames, () => {}, { onAwayReturned: () => returned++ });
  player.play("away-return");
  clock.advance(100);
  player.play("hidden");
  clock.advance(60_000);
  assert.equal(returned, 0);

  const plain = without("away-return-desktop");
  const seen = [];
  createDesktopPlayer(plain, framesOf(plain), (frame) => seen.push(frame), { onAwayReturned: () => returned++ }).play("away-return");
  assert.equal(returned, 1);
  assert.deepEqual(seen, [], "nothing is drawn: what comes next is");
  createDesktopPlayer(pack, frames, () => {}, { reducedMotion: () => true, onAwayReturned: () => returned++ }).play("away-return");
  assert.equal(returned, 2);
});
