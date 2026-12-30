import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { companionPose, companionRenderer, cookingRounds, withPomo } from "../src/pomo.ts";
import { buildStory, buildHold, createAwayStage } from "../src/awayStage.ts";
import { createDesktopPlayer, createRestPicker, desktopActionIds, reminderTiming } from "../src/desktopPet.ts";
import { parseManifest } from "../src/pack.ts";
import { thumbnailSource } from "../src/sceneThumbnails.ts";

const manifest = new URL("../public/packs/ryder/manifest.json", import.meta.url);
const solo = parseManifest(JSON.parse(readFileSync(manifest, "utf8")), "/packs/ryder/");
const pack = withPomo(solo);
const frames = Object.fromEntries(desktopActionIds(pack).map((id) =>
  [id, pack.actions[id].frames.map((ref) => ({ ref }))]));

test("Pomo uses the existing state names, rest bag, thumbnails and notices", () => {
  assert.equal(pack.restPlayback, solo.restPlayback);
  assert.equal(pack.actions.focus.frames.length, 30);
  assert.equal(pack.actions.focus.sheet.path, "pomo/desk.png");
  assert.equal(pack.actions["rest-plane"].frames.length, 125);
  assert.equal(solo.actions["rest-plane"].frames.length, 103);
  const draws = [0.6, 0];
  assert.deepEqual(createRestPicker(pack, () => draws.shift())(), { id: "rest-plane", once: true, ms: 12740 });
  for (const id of ["cooking", "eating", "bathing", "toilet"]) {
    const key = "away-hold@" + id;
    assert.equal(thumbnailSource(pack, id).action.sheet.path, "pomo/" + id + "-pomo.png");
    assert.equal(pack.actions[key].notice, solo.actions[key].notice);
    assert.deepEqual(pack.actions[key].frameMs, solo.actions[key].frameMs);
  }
  assert.deepEqual(pack.actions["cooking-pomo-burn"].frameMs, pack.actions["away-hold@cooking"].frameMs);
  const partial = { ...solo, actions: { ...solo.actions } };
  delete partial.actions["return-eating-pomo"];
  delete partial.actions["cooking-pomo"];
  for (const id of ["eating", "cooking"]) {
    const key = "away-return@" + id;
    assert.equal(withPomo(partial).actions[key], solo.actions[key]);
  }
  const fallback = { ...solo, actions: { idle: solo.actions.idle } };
  assert.equal(withPomo(fallback), fallback);
});

test("paired peeks share Ryder's clock; the last rise is also the static sign and thumbnail", () => {
  const duo = buildStory(pack);
  const original = buildStory(solo);
  assert.equal(duo.length, original.length);
  let paired = 0;
  for (const [i, step] of duo.entries()) {
    assert.equal(step.durationMs, original[i].durationMs);
    assert.deepEqual(step.sign, original[i].sign);
    if (step.anchor === "bottom" || step.visible === false) {
      assert.equal(step.oppositeFrame, undefined);
    } else {
      assert.equal(step.frame, original[i].frame);
      assert.equal(step.oppositeFrame, "pomo/story-pomo.png#" + paired++);
    }
  }
  assert.equal(paired, 56);
  assert.equal(duo.at(-1).frame, "pomo/story-pomo.png#78");
  assert.equal(buildHold(pack)[0].frame, duo.at(-1).frame);
  assert.equal(thumbnailSource(pack, "default").action.frames[0], duo.at(-1).frame);
});

test("paired peeks anchor on opposite sides across DPI changes, then restore a square canvas", async (t) => {
  let resize, next, reduced = false;
  const calls = [];
  globalThis.window = {
    devicePixelRatio: 1.25, innerWidth: 1536, innerHeight: 864,
    addEventListener(event, fn) { if (event === "resize") resize = fn; },
    setTimeout(fn) { next = fn; return 1; }, clearTimeout() { next = null; },
  };
  globalThis.Image = class {
    async decode() { this.naturalWidth = 1024; this.naturalHeight = 1280; }
  };
  globalThis.createImageBitmap = (img, x, y, width, height) => ({ width, height, src: img.src });
  t.after(() => { delete globalThis.window; delete globalThis.Image; delete globalThis.createImageBitmap; });
  const canvas = {
    getContext: () => ({ clearRect() { calls.length = 0; },
      drawImage(bitmap, x, y, w, h) { calls.push([x, y, w, h]); } }),
  };
  const scene = { dataset: {}, style: { setProperty() {} } };
  const sprite = { style: {}, getClientRects: () => [{}] };
  const stage = createAwayStage({ canvas, sprite, scene, message: {}, signMessage: { style: {} } },
    async () => pack, () => reduced);
  await stage.load("default");
  stage.playStoryboard(() => true, () => {});
  assert.equal(canvas.width, 1920);
  assert.deepEqual(calls, [[0, 0, 1024, 1024], [896, 0, 1024, 1024]]);
  window.devicePixelRatio = 1;
  window.innerWidth = 1280;
  window.innerHeight = 720;
  resize();
  assert.deepEqual(calls, [[0, 0, 640, 640], [640, 0, 640, 640]]);
  for (let i = 0; i < 29; i++) next();
  assert.deepEqual(calls, [[640, 0, 640, 640], [0, 0, 640, 640]]);
  for (let i = 0; i < 29; i++) next();
  assert.equal(canvas.width, 640);
  assert.deepEqual(calls, [[0, 0, 640, 640]]);
  stage.stopStoryboard();
  reduced = true;
  stage.playHold(() => true);
  assert.deepEqual(calls, [[0, 0, 640, 640]]);
  assert.equal(scene.dataset.awayStorySign, "true");
  assert.equal(next, null);
  stage.clear();
});

test("only complete cooking rounds can burn, with three safe rounds after each", () => {
  const values = [1/6, 0.166, 0];
  const next = cookingRounds(false, () => values.shift());
  assert.deepEqual(Array.from({ length: 9 }, next), [false, false, false, false, true, false, false, false, true]);
  const preview = cookingRounds(true, () => 0);
  assert.deepEqual(Array.from({ length: 5 }, preview), [true, false, false, false, true]);
});

function setup(t, reduced = false, selected = pack) {
  let id = 0;
  const timers = new Map();
  globalThis.window = {
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  t.after(() => { delete globalThis.window; });
  const canvas = {
    save() {}, restore() {}, translate() {}, scale() {},
    drawImage() { draws.at(-1).companions++; },
  };
  const draws = [];
  const buddy = companionRenderer(selected, frames, {}, canvas, (frame) => draws.push({ frame, companions: 0 }), () => reduced);
  const player = createDesktopPlayer(selected, frames, buddy.show, {
    random: () => 0.3, onStop: buddy.stop, reducedMotion: () => reduced,
  });
  const advance = () => {
    const [key, event] = timers.entries().next().value;
    timers.delete(key);
    event.fn();
    return event.ms;
  };
  return { player, draws, timers, advance };
}

test("single companion on the desk, joint frames replace it, hiding cancels both clocks", (t) => {
  const { player, draws, timers } = setup(t);
  player.play("rest-long");
  assert.equal(draws.at(-1).companions, 1);
  assert.equal(timers.size, 3);
  player.play("rest");
  assert.deepEqual(draws.at(-1), { frame: frames["rest-nap"][0], companions: 0 });
  player.previewRest("rest-plane");
  assert.equal(draws.at(-1).frame, frames["rest-plane"][0]);
  assert.equal(draws.at(-1).companions, 0);
  assert.equal(timers.size, 1);
  player.play("focus");
  player.previewRest("rest-plane");
  assert.equal(draws.at(-1).frame, frames.focus[0]);
  assert.equal(draws.at(-1).companions, 0);
  assert.equal(timers.size, 1);
  player.play("water");
  assert.equal(draws.at(-1).companions, 0);
  assert.equal(companionPose("drink", 0).bottom, 80);
  player.play("hidden");
  assert.equal(timers.size, 0);
  player.play("game");
  assert.equal(draws.at(-1).companions, 1);
  player.stop();
  assert.equal(timers.size, 0);
});

test("drink and the walk share a clock with Pomo, with no second pet or extra reminder time", (t) => {
  const { player, draws, timers, advance } = setup(t);
  for (const id of ["water", "movement", "water movement"]) {
    assert.deepEqual(reminderTiming(pack, id), reminderTiming(solo, id));
  }
  player.play("water movement");
  let elapsed = 0;
  for (const [id, length] of [["drink", 42], ["walk-start", 19], ["walk-loop", 64]]) {
    assert.equal(pack.actions[id].sheet.path, "pomo/moves.png");
    assert.equal(frames[id].length, length);
    for (const frame of frames[id]) {
      assert.deepEqual(draws.at(-1), { frame, companions: 0 });
      assert.equal(timers.size, 1);
      elapsed += advance();
    }
    if (id === "drink") assert.equal(elapsed, 4800);
  }
  assert.equal(elapsed, 12800);
  assert.equal(draws.at(-1).frame, frames["walk-loop"][0]);
  player.play("hidden");
  assert.equal(timers.size, 0);
});

test("a missing joint clip keeps the separate Pomo beside the book", (t) => {
  const partial = { ...solo, actions: { ...solo.actions } };
  delete partial.actions["drink-pomo"];
  const { player, draws } = setup(t, false, withPomo(partial));
  player.play("water");
  assert.equal(draws.at(-1).companions, 1);
  player.stop();
});

test("stretch preview follows both bends once, then restores independent motion", (t) => {
  const { player, draws, timers, advance } = setup(t);
  player.play("rest");
  player.previewRest("rest-stretch");
  let elapsed = 0;
  assert.equal(frames["rest-stretch"].length, 39);
  for (const frame of frames["rest-stretch"]) {
    assert.equal(timers.size, 1);
    assert.deepEqual(draws.at(-1), { frame, companions: 0 });
    elapsed += advance();
  }
  assert.equal(elapsed, solo.actions["rest-stretch"].frameMs.reduce((a, b) => a + b));
  assert.equal(draws.at(-1).companions, 1);
  player.stop();
});

test("reduced motion keeps joint reminder poses still and ignores stretch preview", (t) => {
  const { player, draws, timers } = setup(t, true);
  player.play("rest");
  const sitting = draws.at(-1);
  player.previewRest("rest-stretch");
  assert.equal(draws.at(-1), sitting);
  player.play("movement");
  assert.deepEqual(draws.at(-1), { frame: frames["walk-start"][0], companions: 0 });
  player.play("water");
  assert.deepEqual(draws.at(-1), { frame: frames.drink[0], companions: 0 });
  assert.equal(timers.size, 0);
});

test("plane preview shows all 125 cells once, then resumes the ordinary rotation", (t) => {
  const { player, timers, draws, advance } = setup(t);
  player.play("rest");
  player.previewRest("rest-plane");
  let elapsed = 0;
  for (const frame of frames["rest-plane"]) {
    assert.equal(timers.size, 1);
    assert.deepEqual(draws.at(-1), { frame, companions: 0 });
    elapsed += advance();
  }
  assert.equal(elapsed, 12740);
  assert.equal(draws.at(-1).companions, 1);
  player.stop();
  assert.equal(timers.size, 0);
});

test("reduced motion still shows Pomo without starting either animation", (t) => {
  const { player, draws, timers } = setup(t, true);
  player.play("rest");
  player.previewRest("rest-plane");
  assert.equal(draws.at(-1).companions, 1);
  player.play("focus");
  assert.equal(draws.at(-1).frame, frames.focus[0]);
  assert.equal(timers.size, 0);
});

test("rest timer firing early still waits until the chase lands", (t) => {
  const { player, timers, draws, advance } = setup(t);
  player.play("rest");
  // With random=0.3 the bag starts with rest then game. Finish the game
  // with its props before the next rest action.
  player.nextRest();
  player.nextRest();
  for (let i = 0; i < 500 && draws.at(-1).frame !== frames["rest-plane"][0]; i++) advance();
  assert.equal(draws.at(-1).frame, frames["rest-plane"][0]);
  const slot = [...timers.entries()].find(([, event]) => event.ms >= 12740);
  assert.ok(slot);
  timers.delete(slot[0]);
  slot[1].fn();
  for (const frame of frames["rest-plane"]) {
    assert.equal(draws.at(-1).frame, frame);
    advance();
  }
  // The landing briefly restores the seated pair. The next draw is
  // the joint stretch, which must not receive another companion.
  assert.deepEqual(draws.at(-2), { frame: frames.rest[0], companions: 1 });
  assert.deepEqual(draws.at(-1), { frame: frames["rest-stretch"][0], companions: 0 });
  player.stop();
});

test("cooking preview survives resize, switches only after plating, and stops on clear", (t) => {
  let resize, pending, last;
  globalThis.window = {
    innerWidth: 1920, innerHeight: 1080,
    addEventListener(event, callback) { if (event === "resize") resize = callback; },
    setTimeout(callback) { pending = callback; return 1; },
    clearTimeout(id) { if (id) pending = undefined; },
  };
  t.after(() => { delete globalThis.window; });
  const canvas = {
    getContext: () => ({ canvas, clearRect() {}, drawImage(sheet, x, y) { last = [sheet, x, y]; } }),
  };
  const scene = { dataset: {}, style: { setProperty() {} } };
  const sprite = { style: {}, getClientRects: () => [{}] };
  let reduced = false;
  const stage = createAwayStage({ canvas, sprite, scene }, () => Promise.resolve(pack), () => reduced);
  const art = (sheet) => ({ sheet, frameSize: 128, action: pack.actions[sheet], notices: new Map() });
  const normal = "away-hold@cooking", burnt = "cooking-pomo-burn";
  stage.setScene({ ...art(normal), id: "cooking", burnt: art(burnt), firstBurnt: true }, false);
  stage.playHold(() => true);
  for (let n = 0; n < 88; n++) {
    assert.deepEqual(last, [burnt, n % 8 * 128, Math.floor(n / 8) * 128]);
    if (n === 43) {
      const current = last;
      window.innerHeight = 720;
      resize();
      assert.deepEqual(last, current);
    }
    pending();
  }
  assert.deepEqual(last, [normal, 0, 0]);
  reduced = true;
  stage.replayHold(() => true);
  assert.deepEqual(last, [normal, 7 * 128, 2 * 128]);
  assert.equal(pending, undefined);
  reduced = false;
  stage.replayHold(() => true);
  assert.equal(typeof pending, "function");
  stage.clear();
  assert.equal(pending, undefined);

  for (const [id, cell] of [["bathing", 71], ["toilet", 55]]) {
    const key = "away-hold@" + id;
    stage.setScene({ ...art(key), id }, false);
    reduced = true;
    stage.showSceneStart();
    assert.deepEqual(last, [key, cell % 8 * 128, Math.floor(cell / 8) * 128]);
    const still = last;
    stage.playHold(() => true);
    assert.deepEqual(last, still);
    assert.equal(pending, undefined);
    reduced = false;
    stage.showSceneStart();
    assert.deepEqual(last, [key, 0, 0]);
    stage.clear();
  }

  const back = "away-return@cooking";
  const serving = { ...art(back), burntAction: pack.actions["return-cooking-pomo-burn"] };
  for (const [firstBurnt, n, row] of [[false, 67, 0], [true, 35, 0], [true, 36, 4],
    [true, 67, 4], [true, 76, 4], [true, 77, 0]]) {
    stage.setScene({ ...art(normal), id: "cooking", burnt: art(burnt), firstBurnt }, false);
    stage.playHold(() => true);
    for (let i = 0; i < n; i++) pending();
    stage.playReturn(serving, () => {});
    resize();
    assert.deepEqual(last, [back, 0, row * 128], "serve the egg visible at frame " + n);
    stage.clear();
    assert.equal(pending, undefined);
  }
});

test("nap plays to the pop without a duplicate floor companion", (t) => {
  const { player, draws, advance } = setup(t);
  player.play("rest");
  player.previewRest("rest-nap");
  let time = 0;
  for (const frame of frames["rest-nap"]) {
    assert.deepEqual(draws.at(-1), { frame, companions: 0 });
    time += advance();
  }
  assert.equal(time, 8124);
  player.stop();
});

test("paired game keeps entry, celebration and exit on the same timeline", (t) => {
  const { player, draws, advance } = setup(t);
  player.play("rest");
  player.nextRest();
  for (let i = 0; i < 200 && draws.at(-1).frame !== frames["game-duo"][0]; i++) advance();
  let time = 0;
  for (const frame of frames["game-duo"]) {
    assert.deepEqual(draws.at(-1), { frame, companions: 0 });
    time += advance();
  }
  assert.equal(time, 9100);
  assert.deepEqual(draws.at(-1), { frame: frames["rest-game-end"][0], companions: 1 });
  player.stop();
});

test("a reminder during the joint game puts props away, while focus interrupts immediately", (t) => {
  const { player, draws, advance } = setup(t);
  player.play("rest");
  player.previewRest("game-duo");
  assert.equal(draws.at(-1).frame, frames["rest-game-start"][0]);
  for (let i = 0; i < 200 && draws.at(-1).frame !== frames["game-duo"][0]; i++) advance();
  assert.equal(draws.at(-1).frame, frames["game-duo"][0]);
  player.play("water");
  assert.equal(draws.at(-1).frame, frames["rest-game-end"][0]);
  assert.ok(player.delayMs() > 0);
  player.play("focus");
  assert.equal(draws.at(-1).frame, frames.focus[0]);
  player.stop();
});
