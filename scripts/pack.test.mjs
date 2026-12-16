import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildHold, buildStory } from "../src/awayStage.ts";
import { createDesktopPlayer, createRestPicker, desktopActionIds, loadDesktopFrames, reminderDurationMs } from "../src/desktopPet.ts";
import { PackError, parseFrameRef, parseManifest } from "../src/pack.ts";

const packUrl = new URL("../public/packs/ryder/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", packUrl), "utf8"));
const pack = parseManifest(manifest, "/packs/ryder/");
const pngSize = (url) => {
  const png = readFileSync(url);
  assert.equal(png.toString("latin1", 1, 4), "PNG", url.pathname);
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
};

test("the built-in pack passes the checks", () => {
  assert.equal(pack.name, "Ryder OC");
  assert.equal(pack.renderMode, "pixel");
  assert.equal(pack.frameSize, 128);
  assert.equal(pack.base, "/packs/ryder/");
});

test("every frame of the built-in pack exists at the pack's frame size", () => {
  const sheets = new Map();
  for (const [id, action] of Object.entries(pack.actions)) {
    for (const ref of action.frames) {
      const { path, cell } = parseFrameRef(ref);
      if (cell === null) {
        assert.deepEqual(pngSize(new URL(path, packUrl)), [128, 128], `${id}: ${path}`);
      } else {
        sheets.set(path, action.sheet);
      }
    }
  }
  for (const [path, { columns, rows }] of sheets) {
    assert.deepEqual(pngSize(new URL(path, packUrl)), [columns * 128, rows * 128], path);
  }
  assert.deepEqual([...sheets.keys()].sort(), ["away/bathing.png", "away/cooking.png", "away/eating.png", "away/story.png"]);
});

// The storyboard the program played before it was read from the pack.
const OLD_STORY = [
  [0, "left", 260], [1, "left", 300], [2, "left", 300], [3, "left", 250], [4, "left", 180], [5, "left", 180], [6, "left", 320],
  [6, "left", 160, "hidden"],
  [9, "right", 260], [10, "right", 300], [11, "right", 300], [12, "right", 250], [13, "right", 360], [14, "right", 320], [15, "right", 240],
  [15, "right", 160, "hidden"],
  [16, "bottom", 260], [17, "bottom", 300], [18, "bottom", 360], [19, "bottom", 380], [20, "bottom", 420, "sign"], [21, "bottom", 2220, "sign"],
];

test("the storyboard built from the pack matches the one played before", () => {
  const story = buildStory(pack);
  const sign = { x: 23.4375, y: 72.65625, w: 53.125, h: 15.625 };
  assert.deepEqual(story, OLD_STORY.map(([cell, anchor, durationMs, flag]) => ({
    frame: `away/story.png#${cell}`,
    anchor,
    durationMs,
    ...(flag === "hidden" ? { visible: false } : { sign: flag === "sign" ? sign : undefined }),
  })));
  assert.deepEqual(buildHold(pack), [{ frame: "away/story.png#21", anchor: "bottom", durationMs: 200, sign }]);
});

function broken(change) {
  const copy = structuredClone(manifest);
  change(copy);
  try {
    parseManifest(copy, "/packs/test/");
  } catch (error) {
    assert.ok(error instanceof PackError);
    return error.problems.join("\n");
  }
  assert.fail("the manifest was accepted");
}

test("a pack that breaks the rules is refused with the reason", () => {
  assert.match(broken((m) => { m.specVersion = 2; }), /specVersion/);
  assert.match(broken((m) => { delete m.actions.idle; }), /idle/);
  assert.match(broken((m) => { m.renderMode = "smooth"; }), /renderMode/);
  assert.match(broken((m) => { m.frameSize = 256; }), /frameSize/);
  assert.match(broken((m) => { m.actions.focus.frameMs.pop(); }), /focus：frameMs/);
  assert.match(broken((m) => { m.actions.drink.frames[0] = "../secret.png"; }), /drink：frames/);
  assert.match(broken((m) => { m.actions.drink.frames[0] = "/abs.png"; }), /drink：frames/);
  assert.match(broken((m) => { m.actions["away-rise"].frames.push(24); }), /away-rise：frames/);
  assert.match(broken((m) => { m.actions["away-hold"].rows = 4; }), /away-hold：.*欄列數/);
  assert.match(broken((m) => { m.actions["away-hold"].signRect.x = 60; }), /away-hold：signRect/);
  assert.match(broken((m) => { m.actions["away-rise"].signFrom = 6; }), /away-rise：signFrom/);
  assert.match(broken((m) => { m.actions["away-hold@bathing"].notice.rects["99"] = { x: 0, y: 0, w: 1, h: 1 }; }), /notice\.rects/);
  assert.match(broken((m) => { m.actions["away-hold@bathing"].notice.rects["60"].x = 128; }), /notice\.rects/);
  assert.match(broken((m) => { m.restPlayback.repeat.push("nap"); }), /restPlayback\.repeat/);
  assert.match(broken((m) => { m.restPlayback.afterOnce = "rest/99.png"; }), /afterOnce/);
  assert.match(broken((m) => { m.actions["Bad Name"] = m.actions.idle; }), /Bad Name/);
  assert.match(broken((m) => { m.actions["rest-game"].start = "rest-game-intro"; }), /rest-game：start/);
  assert.match(broken((m) => { m.actions["rest-game"].end = "rest-game"; }), /rest-game：end/);
  assert.match(broken((m) => { m.actions["rest-game"].end = "rest"; }), /rest-game：end 指向的 rest 必須只播一次/);
  // Every problem is reported at once.
  const all = broken((m) => { m.specVersion = 0; delete m.actions.idle; });
  assert.match(all, /specVersion/);
  assert.match(all, /idle/);
});

test("frame timing may be one number for every frame, or left to the default", () => {
  const minimal = parseManifest({
    specVersion: 1, renderMode: "pixel", frameSize: 128,
    actions: {
      idle: { frames: ["idle/00.png", "idle/01.png"], frameMs: 500, loop: true },
      drink: { frames: ["drink/00.png"] },
    },
  }, "/packs/mini");
  assert.equal(minimal.name, "未命名角色");
  assert.equal(minimal.base, "/packs/mini/");
  assert.deepEqual(minimal.actions.idle.frameMs, [500, 500]);
  assert.deepEqual(minimal.actions.drink.frameMs, [200]);
  assert.equal(minimal.actions.drink.loop, false);
});

test("a pack with only idle still plays every desktop state (spec Q3)", async (t) => {
  const mini = parseManifest({
    specVersion: 1, renderMode: "pixel", frameSize: 128,
    actions: { idle: { frames: ["idle/00.png", "idle/01.png"], frameMs: [400, 600], loop: true } },
  }, "/packs/mini/");
  assert.deepEqual(desktopActionIds(mini), ["idle"]);
  const frames = await loadDesktopFrames(mini, async (ref) => ref, () => {});
  assert.deepEqual(frames, { idle: ["idle/00.png", "idle/01.png"] });

  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.window = globalThis;
  t.after(() => { delete globalThis.window; });
  const seen = [];
  const player = createDesktopPlayer(mini, frames, (frame) => seen.push(frame), { random: () => 0 });
  for (const state of ["focus", "rest", "water", "movement", "water movement"]) {
    seen.length = 0;
    player.play(state);
    t.mock.timers.tick(1000);
    assert.ok(seen.length > 0 && seen.every((frame) => frame.startsWith("idle/")), state);
  }
  player.stop();
  assert.equal(createRestPicker(mini, () => 0)().id, "idle");
  assert.equal(reminderDurationMs(mini, "water"), 8000);
  assert.deepEqual(buildStory(mini), []);
  assert.deepEqual(buildHold(mini), []);
});
