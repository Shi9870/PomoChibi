import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { awayHintPlace, buildHold, buildStory } from "../src/awayStage.ts";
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
  assert.deepEqual([...sheets.keys()].sort(), [
    "away/bathing.png", "away/cooking-notice.png", "away/eating-notice.png", "away/meeting.png",
    "away/return-bathing.png", "away/return-cooking.png", "away/return-default.png",
    "away/return-eating.png", "away/return-meeting.png", "away/return-toilet.png", "away/story.png", "away/toilet.png",
    "pomo/bathing-pomo.png", "pomo/companions.png", "pomo/cooking-pomo-burn.png", "pomo/cooking-pomo.png",
    "pomo/desk.png", "pomo/eating-pomo.png", "pomo/moves.png", "pomo/rest-duo.png", "pomo/return-bathing-pomo.png", "pomo/return-cooking-pomo.png",
    "pomo/return-default-pomo.png", "pomo/return-eating-pomo.png", "pomo/return-toilet-pomo.png",
    "pomo/story-pomo.png", "pomo/toilet-pomo.png",
  ]);
});

test("the built-in away story peeks twice, raises the sign and holds the last pose", () => {
  const story = buildStory(pack);
  const sign = { x: 23.4375, y: 72.65625, w: 53.125, h: 15.625 };
  const expected = [];
  let cell = 0;
  for (const [id, anchor, count, duration] of [
    ["away-peek-left", "left", 28, 1790],
    ["away-peek-right", "right", 28, 2030],
    ["away-rise", "bottom", 23, 3940],
  ]) {
    const { frameMs } = pack.actions[id];
    assert.equal(frameMs.length, count);
    assert.equal(frameMs.reduce((sum, ms) => sum + ms, 0), duration);
    for (const [index, durationMs] of frameMs.entries()) {
      expected.push({
        frame: `away/story.png#${cell++}`,
        anchor,
        durationMs,
        sign: anchor === "bottom" && index >= 20 ? sign : undefined,
      });
    }
    if (anchor !== "bottom") {
      expected.push({ frame: expected.at(-1).frame, anchor, durationMs: 160, visible: false });
    }
  }
  assert.deepEqual(story, expected);
  assert.deepEqual(buildHold(pack), [{ frame: story.at(-1).frame, anchor: "bottom", durationMs: 200, sign }]);
});

test("Ryder returns to the seated pose after each one-shot rest action", () => {
  const image = (ref) => readFileSync(new URL(ref, packUrl));
  const seated = image(pack.restPlayback.afterOnce);
  for (const id of ["rest-plane", "rest-stretch"]) {
    const { frames, loop } = pack.actions[id];
    assert.ok(pack.restPlayback.playOnce.includes(id));
    assert.equal(loop, false);
    assert.deepEqual(image(frames[0]), seated, id + " entry");
    assert.deepEqual(image(frames.at(-1)), seated, id + " exit");
  }
});

test("a short rest slot still allows the full paper plane chase and return", () => {
  const draws = [0.6, 0]; // Third bag entry, then the shortest possible slot.
  const choice = createRestPicker(pack, () => draws.shift())();
  assert.deepEqual(choice, { id: "rest-plane", once: true, ms: 11370 });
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
  assert.match(broken((m) => { const rise = m.actions["away-rise"]; rise.frames.push(rise.columns * rise.rows); }), /away-rise：frames/);
  assert.match(broken((m) => { m.actions["away-hold"].rows += 1; }), /away-hold：.*欄列數/);
  assert.match(broken((m) => { m.actions["away-hold"].signRect.x = 60; }), /away-hold：signRect/);
  assert.match(broken((m) => { const rise = m.actions["away-rise"]; rise.signFrom = rise.frames.length; }), /away-rise：signFrom/);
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

test("the away hint goes beside the art, else above it, never over the sign if avoidable", () => {
  // Free space beside and above the art, as awayStage.ts lays it out (CSS px).
  const place = (width, height) => {
    const scale = Math.max(1, Math.floor(Math.min(width / 128, height / 128)));
    return awayHintPlace((width - 128 * scale) / 2, height - 128 * scale);
  };
  assert.equal(place(1280, 720), "side", "720p: 640 px art leaves 320 px each side");
  assert.equal(place(1366, 768), "side", "the art fills the height; only the sides are free");
  assert.equal(place(1920, 1080), "side");
  assert.equal(place(3840, 2160), "side");
  assert.equal(place(1080, 1920), "top", "portrait: room above the art");
  assert.equal(place(1024, 1024), "bottom", "no room anywhere: keep the old place");
});
