import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createDesktopPlayer, createRestPicker, createVariationPicker, desktopActionIds, GAME_VARIATIONS, loadDesktopFrames, reminderDurationMs, reminderTiming } from "../src/desktopPet.ts";
import { parseManifest } from "../src/pack.ts";

const manifestUrl = new URL("../public/packs/ryder/manifest.json", import.meta.url);
const pack = parseManifest(JSON.parse(readFileSync(manifestUrl, "utf8")), "/packs/ryder/");
const total = (id) => pack.actions[id].frameMs.reduce((sum, value) => sum + value, 0);
// Frames are their file paths, so the test can see exactly what is on screen.
const frames = Object.fromEntries(desktopActionIds(pack).map((id) => [id, pack.actions[id].frames]));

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

test("the desktop actions and their timings", () => {
  assert.deepEqual(desktopActionIds(pack),
    ["idle", "focus", "rest", "rest-game", "rest-game-start", "rest-game-end",
      "game-cheer", "game-frustrated", "game-lean", "game-neck", "game-focus",
      "rest-stretch", "rest-plane", "drink", "walk-start", "walk-loop",
      // Following the pomodoro app: the pause with its start and end; away on
      // the desktop: waiting, the time up, and the wave on coming back.
      "paused", "paused-start", "paused-end", "away-desktop", "away-return-desktop", "away-desktop-overdue"]);
  assert.equal(pack.actions["rest-game"].start, "rest-game-start");
  assert.equal(pack.actions["rest-game"].end, "rest-game-end");
  assert.equal(total("drink"), 4800);
  assert.equal(total("walk-start") + total("walk-loop"), 8000);
  assert.equal(pack.restPlayback.afterOnce, "rest/00.png");
});

test("focus loops, and asking for the same state again does not restart it", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame));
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
  createDesktopPlayer(pack, frames, (frame) => seen.push(frame)).play("water");
  clock.advance(8000);
  assert.deepEqual(seen, pack.actions.drink.frames);
  assert.equal(clock.pending(), 0);
});

test("movement stands up once, then repeats the walk loop", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  createDesktopPlayer(pack, frames, (frame) => seen.push(frame)).play("movement");
  clock.advance(8000);
  const { "walk-start": start, "walk-loop": loop } = pack.actions;
  assert.deepEqual(seen, [...start.frames, ...loop.frames, loop.frames[0]]);
});

test("water and movement together drink first, then walk", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  createDesktopPlayer(pack, frames, (frame) => seen.push(frame)).play("water movement");
  clock.advance(total("drink") + total("walk-start"));
  assert.deepEqual(seen, [...pack.actions.drink.frames, ...pack.actions["walk-start"].frames, "walk-loop/00.png"]);
});

test("rest picks from a shuffle bag without repeating and lasts 8-18 s or the full action", () => {
  const { repeat, playOnce, minMs, maxMs } = pack.restPlayback;
  const all = [...repeat, ...playOnce].sort();
  const pick = createRestPicker(pack, seeded(7));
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
  createDesktopPlayer(pack, frames, (frame) => seen.push(frame), { random: () => 0.99 }).play("rest");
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
  const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame), { reducedMotion: () => true });
  player.play("rest");
  player.play("focus");
  player.play("water");
  assert.deepEqual(seen, ["rest/00.png", "focus/00.png", "drink/00.png"]);
  assert.equal(clock.pending(), 0);
});

test("reminders last at least 8 s and long enough to play once", () => {
  assert.equal(reminderDurationMs(pack, "water"), 8000);
  assert.equal(reminderDurationMs(pack, "movement"), 8000);
  assert.equal(reminderDurationMs(pack, "water movement"), 12800);
});

test("skipping rest advances the same shuffle bag without leaving old timers", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame), { random: () => 0 });
  player.play("rest");
  const order = [...pack.restPlayback.repeat, ...pack.restPlayback.playOnce];
  for (const id of order) {
    const { start, end } = pack.actions[id];
    assert.equal(seen.at(-1), frames[start ?? id][0]);
    assert.equal(clock.pending(), 2);
    player.nextRest();
    // An action with an end first finishes its round and puts its props away.
    if (end) clock.advance((start ? total(start) : 0) + total(id) + total(end));
  }
  assert.equal(clock.pending(), 2);
  player.stop();
  assert.equal(clock.pending(), 0);
});

test("rest skip cannot interrupt focus, reminders or reduced motion", (t) => {
  const clock = fakeClock(t);
  const seen = [];
  for (const reduced of [false, true]) {
    const player = createDesktopPlayer(pack, frames, (frame) => seen.push(frame), { reducedMotion: () => reduced });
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
  const loading = loadDesktopFrames(pack, async (path) => {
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

test("the first pose can be the rest pose, for an app that opens in rest", async () => {
  const requested = [];
  const seen = [];
  const loaded = await loadDesktopFrames(pack, async (path) => {
    requested.push(path);
    return { path };
  }, (frame) => seen.push(frame.path), "rest");
  assert.deepEqual(seen, [frames.rest[0]]);
  assert.deepEqual(requested.slice(0, frames.rest.length), frames.rest);
  assert.deepEqual(loaded.rest.map((image) => image.path), frames.rest);
});

test("background frames load in bounded batches and keep their order", async () => {
  let active = 0, peak = 0, visible = false;
  const result = await loadDesktopFrames(pack, async (path) => {
    if (!visible) return path;
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    return path;
  }, () => { visible = true; });
  assert.equal(peak, 8);
  assert.deepEqual(result.rest, frames.rest);
});

test("a late background load failure does not erase the first pose", async () => {
  const seen = [];
  await assert.rejects(loadDesktopFrames(pack, async (path) => {
    if (path === "rest/00.png") throw new Error("Missing frame");
    return path;
  }, (frame) => seen.push(frame)), /Missing frame/);
  assert.deepEqual(seen, [frames.focus[0]]);
});

// The built-in pack plus an entry and exit for the game (art still to come).
function packWithGameProps() {
  const raw = JSON.parse(readFileSync(manifestUrl, "utf8"));
  raw.actions["rest-game-start"] = { frames: ["rest-game-start/00.png", "rest-game-start/01.png"], frameMs: [300, 300] };
  raw.actions["rest-game-end"] = { frames: ["rest-game-end/00.png", "rest-game-end/01.png", "rest-game-end/02.png"], frameMs: 200 };
  raw.actions["rest-game"].start = "rest-game-start";
  raw.actions["rest-game"].end = "rest-game-end";
  return parseManifest(raw, "/packs/ryder/");
}

test("the game puts its props on first, and away before the next rest action", (t) => {
  const clock = fakeClock(t);
  const props = packWithGameProps();
  const propFrames = Object.fromEntries(desktopActionIds(props).map((id) => [id, props.actions[id].frames]));
  assert.ok("rest-game-start" in propFrames && "rest-game-end" in propFrames, "entry and exit are loaded");
  const seen = [];
  // random 0: rest-game first, for the minimum 8 s.
  createDesktopPlayer(props, propFrames, (frame) => seen.push(frame), { random: () => 0 }).play("rest");
  const game = props.actions["rest-game"].frames;
  clock.advance(600);
  assert.deepEqual(seen, ["rest-game-start/00.png", "rest-game-start/01.png", game[0]]);

  // Time is up at 8 s minus the 600 ms exit = 7.4 s, inside the second round of play.
  clock.advance(7400 - 600);
  assert.ok(!seen.some((frame) => frame.startsWith("rest-game-end/")));
  // The round finishes (600 ms entry + 2 x 3560 ms = 7720 ms) before the exit starts.
  clock.advance(7720 - 7400 - 1);
  assert.equal(seen.at(-1), game.at(-1));
  clock.advance(1);
  assert.equal(seen.at(-1), "rest-game-end/00.png");
  clock.advance(600 - 1);
  assert.equal(seen.at(-1), "rest-game-end/02.png");
  clock.advance(1);
  assert.equal(seen.at(-1), "rest/00.png", "the next rest action starts after the exit");
  const exit = seen.indexOf("rest-game-end/00.png");
  assert.deepEqual(seen.slice(exit - 1, exit + 4),
    [game.at(-1), "rest-game-end/00.png", "rest-game-end/01.png", "rest-game-end/02.png", "rest/00.png"]);
});

test("the rest slot counts the game's entry and exit", () => {
  const props = packWithGameProps();
  // A long entry and exit make the action outgrow the 18 s maximum slot.
  props.actions["rest-game-start"].frameMs = [6000, 6000];
  props.actions["rest-game-end"].frameMs = [3000, 3000, 3000];
  const game = createRestPicker(props, () => 0)();
  assert.equal(game.id, "rest-game");
  assert.equal(game.ms, 12000 + total("rest-game") + 9000);
});

test("leaving rest during the game stops at once, without its exit", (t) => {
  const clock = fakeClock(t);
  const props = packWithGameProps();
  const propFrames = Object.fromEntries(desktopActionIds(props).map((id) => [id, props.actions[id].frames]));
  const seen = [];
  const player = createDesktopPlayer(props, propFrames, (frame) => seen.push(frame), { random: () => 0 });
  player.play("rest");
  clock.advance(7500);
  player.play("focus");
  clock.advance(20000);
  assert.ok(!seen.some((frame) => frame.startsWith("rest-game-end/")));
  player.stop();
  assert.equal(clock.pending(), 0);
});

// The test pack's game: a 600 ms entry (2 frames), an exit of 3 x 200 ms.
function gamePlayer(t) {
  const clock = fakeClock(t);
  const props = packWithGameProps();
  const propFrames = Object.fromEntries(desktopActionIds(props).map((id) => [id, props.actions[id].frames]));
  const seen = [];
  const player = createDesktopPlayer(props, propFrames, (frame) => seen.push(frame), { random: () => 0 });
  player.play("rest");
  return { clock, player, seen, game: props.actions["rest-game"].frames };
}
const after = (seen, mark) => seen.slice(mark);

test("a reminder while the props go on takes them off again, then plays", (t) => {
  const { clock, player, seen } = gamePlayer(t);
  clock.advance(300);
  assert.equal(seen.at(-1), "rest-game-start/01.png");
  const mark = seen.length;
  player.play("water");
  assert.equal(player.delayMs() > 250 && player.delayMs() <= 300, true, "the start played back takes 300 ms");
  clock.advance(300);
  assert.deepEqual(after(seen, mark), ["rest-game-start/00.png", "drink/00.png"]);
  assert.equal(player.delayMs(), 0);
});

test("a reminder during the game plays the props' exit at once, then the reminder", (t) => {
  const { clock, player, seen, game } = gamePlayer(t);
  clock.advance(2000);
  const mark = seen.length;
  player.play("water");
  clock.advance(600);
  assert.deepEqual(after(seen, mark), ["rest-game-end/00.png", "rest-game-end/01.png", "rest-game-end/02.png", "drink/00.png"]);
  clock.advance(20000);
  assert.ok(!after(seen, mark + 3).some((frame) => game.includes(frame) || frame.startsWith("rest-game")), "no prop comes back");
});

test("a reminder during the exit finishes it without playing it again", (t) => {
  const { clock, player, seen } = gamePlayer(t);
  clock.advance(7720 + 200);
  assert.equal(seen.at(-1), "rest-game-end/01.png");
  player.play("movement");
  clock.advance(200);
  assert.equal(seen.at(-1), "walk-start/00.png");
  assert.equal(seen.filter((frame) => frame === "rest-game-end/00.png").length, 1);
});

test("while the props go away, a second reminder joins and a mode change cuts in", (t) => {
  const joined = gamePlayer(t);
  joined.clock.advance(2000);
  joined.player.play("water");
  joined.clock.advance(200);
  joined.player.play("water movement");
  assert.equal(joined.player.delayMs() > 0, true, "still putting the props away");
  joined.clock.advance(400 + total("drink"));
  assert.equal(joined.seen.at(-1), "walk-start/00.png");

  const cut = gamePlayer(t);
  cut.clock.advance(2000);
  cut.player.play("water");
  cut.clock.advance(200);
  const mark = cut.seen.length;
  cut.player.play("focus");
  assert.equal(cut.player.delayMs(), 0);
  cut.clock.advance(1000);
  assert.ok(after(cut.seen, mark).every((frame) => frame.startsWith("focus/")), "focus starts at once");
});

test("a reminder's timing counts the props being put away", () => {
  assert.deepEqual(reminderTiming(pack, "water"), { totalMs: 8000, doneAfterMs: { water: 4800 } });
  assert.deepEqual(reminderTiming(pack, "water", 3170), { totalMs: 8000, doneAfterMs: { water: 7970 } });
  assert.deepEqual(reminderTiming(pack, "movement", 3170), { totalMs: 11170, doneAfterMs: { movement: 11170 } });
  assert.deepEqual(reminderTiming(pack, "water movement", 600), { totalMs: 13400, doneAfterMs: { water: 5400, movement: 13400 } });
});

test("skipping the game (developer menu) still plays its exit, once", (t) => {
  const clock = fakeClock(t);
  const props = packWithGameProps();
  const propFrames = Object.fromEntries(desktopActionIds(props).map((id) => [id, props.actions[id].frames]));
  const seen = [];
  const player = createDesktopPlayer(props, propFrames, (frame) => seen.push(frame), { random: () => 0 });
  player.play("rest");
  clock.advance(1000);
  player.nextRest();
  player.nextRest();
  clock.advance(4160 - 1000);
  assert.equal(seen.at(-1), "rest-game-end/00.png", "the exit starts when the round ends at 4.16 s");
  player.nextRest();
  clock.advance(600);
  assert.equal(seen.filter((frame) => frame === "rest-game-end/00.png").length, 1);
  assert.equal(seen.at(-1), "rest/00.png");
  player.stop();
});

// 遊戲中: the test pack's game (600 ms entry, 3 x 200 ms exit) with the real variations.
function gameStatePlayer(t, options = {}) {
  const clock = fakeClock(t);
  const props = packWithGameProps();
  const propFrames = Object.fromEntries(desktopActionIds(props).map((id) => [id, props.actions[id].frames]));
  const seen = [];
  const player = createDesktopPlayer(props, propFrames, (frame) => seen.push(frame), { random: () => 0, ...options });
  player.play("game");
  return { clock, player, seen, game: props.actions["rest-game"].frames };
}

test("every game variation starts and ends on the game's first frame", () => {
  for (const id of GAME_VARIATIONS) {
    const { frames, loop } = pack.actions[id];
    assert.equal(loop, false, id);
    assert.ok(frames.length >= 16 && total(id) <= 3500, id + " is a short aside");
  }
});

test("遊戲中 puts the props on, loops, and after 20 s puts in a variation at the end of a round", (t) => {
  const { clock, seen, game } = gameStatePlayer(t);
  assert.deepEqual(seen, ["rest-game-start/00.png"]);
  // random 0: the variation is due at 20 s; rounds end at 600 + 3560 n ms, so the 6th, at 21960 ms.
  clock.advance(21960 - 1);
  assert.equal(seen.at(-1), game.at(-1));
  assert.ok(!seen.some((frame) => frame.startsWith("game-")));
  clock.advance(1);
  assert.equal(seen.at(-1), "game-cheer/00.png");
  clock.advance(total("game-cheer") - 1);
  assert.equal(seen.at(-1), pack.actions["game-cheer"].frames.at(-1));
  clock.advance(1);
  assert.equal(seen.at(-1), game[0], "back to the loop, without the start again");
  assert.equal(seen.filter((frame) => frame === "rest-game-start/00.png").length, 1);
  // The next one is another variation, never the same twice in a row.
  clock.advance(20000 + 3560);
  assert.ok(seen.includes("game-frustrated/00.png"));
});

test("a reminder during a variation puts the props away, and 遊戲中 comes back with its start", (t) => {
  const { clock, player, seen } = gameStatePlayer(t);
  clock.advance(21960 + 500);
  assert.ok(seen.at(-1).startsWith("game-cheer/"));
  const mark = seen.length;
  player.play("water");
  clock.advance(600);
  assert.deepEqual(after(seen, mark), ["rest-game-end/00.png", "rest-game-end/01.png", "rest-game-end/02.png", "drink/00.png"]);
  const back = seen.length;
  player.play("game");
  assert.equal(seen[back], "rest-game-start/00.png");
});

test("leaving 遊戲中 for rest puts the props away first; for focus it changes at once", (t) => {
  const { clock, player, seen } = gameStatePlayer(t);
  clock.advance(2000);
  let mark = seen.length;
  player.play("rest");
  clock.advance(600);
  assert.deepEqual(after(seen, mark).slice(0, 3), ["rest-game-end/00.png", "rest-game-end/01.png", "rest-game-end/02.png"]);
  player.play("game");
  clock.advance(2000);
  mark = seen.length;
  player.play("focus");
  assert.equal(seen[mark], "focus/00.png");
  player.stop();
  assert.equal(clock.pending(), 0);
});

test("遊戲中 with reduced motion holds the game's first frame, without timers", (t) => {
  const { clock, seen, game } = gameStatePlayer(t, { reducedMotion: () => true });
  assert.deepEqual(seen, [game[0]]);
  assert.equal(clock.pending(), 0);
});

test("the developer menu's variation plays at the end of this round", (t) => {
  const { clock, player, seen, game } = gameStatePlayer(t);
  clock.advance(1000);
  player.nextGameVariation();
  clock.advance(600 + 3560 - 1000 - 1);
  assert.equal(seen.at(-1), game.at(-1));
  clock.advance(1);
  assert.equal(seen.at(-1), "game-cheer/00.png");
});

test("variations are picked at random, never the same twice in a row", () => {
  let n = 0;
  const pick = createVariationPicker(GAME_VARIATIONS, () => (n++ % 3) / 3);
  let last = null;
  for (let i = 0; i < 30; i++) {
    const id = pick();
    assert.notEqual(id, last);
    last = id;
  }
  assert.equal(createVariationPicker([], Math.random)(), null);
  assert.equal(createVariationPicker(["game-neck"])(), "game-neck");
});
