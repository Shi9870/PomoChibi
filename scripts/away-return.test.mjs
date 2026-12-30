import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createAwayReturn } from "../src/awayReturn.ts";
import { AWAY_PROFILES } from "../src/awayProfile.ts";
import { drawScene, playScene } from "../src/awayScenes.ts";
import { withPomo } from "../src/pomo.ts";
import { parseManifest } from "../src/pack.ts";

const manifest = new URL("../public/packs/ryder/manifest.json", import.meta.url);
const pack = parseManifest(JSON.parse(readFileSync(manifest, "utf8")), "/");

function fixture(t, selected = pack) {
  globalThis.window = globalThis;
  const state = { reduced: false, images: [], decode: async () => {} };
  globalThis.Image = class {
    decode() {
      const { columns, rows } = Object.values(pack.actions)
        .find((a) => pack.base + a.sheet?.path === this.src).sheet;
      this.naturalWidth = columns * pack.frameSize;
      this.naturalHeight = rows * pack.frameSize;
      state.images.push(this.src);
      return state.decode();
    }
  };
  // The paper masks read the sheet's pixels; blank ones are enough here.
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        clearRect() {}, drawImage() {},
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      }),
    }),
  };
  globalThis.Path2D = class { rect() {} };
  t.after(() => { delete globalThis.Image; delete globalThis.window; delete globalThis.document; delete globalThis.Path2D; });
  const player = createAwayReturn(async () => selected, () => state.reduced);
  return { player, state };
}

test("duo returns retain the moving notices and prepare both servings with a single decode", async (t) => {
  const { player, state } = fixture(t, withPomo(pack));
  for (const id of AWAY_PROFILES) {
    await player.prepare(id);
    assert.deepEqual(state.images.splice(0), [id === "meeting" ? "/away/return-meeting.png" : "/pomo/return-" + id + "-pomo.png"]);
    const art = player.take();
    const original = pack.actions["away-return@" + id];
    assert.equal(art.action.notice, original.notice);
    assert.deepEqual(art.action.frameMs, original.frameMs);
    assert.equal(art.action.loop, false);
    assert.equal(art.action.sheet.cells[0], 0);
    if (id === "cooking") {
      assert.equal(art.burntAction.sheet.cells[0], 32);
      assert.equal(art.burntAction.notice, original.notice);
    } else assert.equal(art.burntAction, undefined);
    assert.equal(player.take(), null);
  }
});

for (const id of AWAY_PROFILES) {
  test(id + " return is decoded while away and handed over once at wake", async (t) => {
    const { state, player } = fixture(t);
    const action = pack.actions["away-return@" + id];
    assert.equal(action.loop, false);
    await player.prepare(id);
    assert.deepEqual(state.images, ["/away/return-" + id + ".png"]);
    const art = player.take();
    assert.equal(art.action, action);
    assert.equal(art.frameSize, 128);
    assert.equal(art.notices.size, action.notice.rects.size, "every notice frame has its mask");
    assert.equal(player.take(), null, "a return plays once");
  });

  test(id + " return carries the text on from where the away screen held it", () => {
    const { notice } = pack.actions["away-return@" + id];
    if (id === "default") {
      // The sign's text sits at the hold's signRect (percent of the frame).
      const { x, y, w, h } = pack.actions["away-hold"].signRect;
      assert.deepEqual(notice.rects.get(0), { x: x * 1.28, y: y * 1.28, w: w * 1.28, h: h * 1.28 });
      return;
    }
    const hold = pack.actions["away-hold@" + id].notice;
    assert.equal(notice.text, hold.text);
    assert.equal(notice.paperColor, hold.paperColor);
    assert.deepEqual(notice.rects.get(0), [...hold.rects.values()].at(-1));
  });
}

test("a return plays every frame once, then reports done after the last frame's time", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.window = globalThis;
  t.after(() => { delete globalThis.window; });
  const action = pack.actions["away-return@toilet"];
  const seen = [];
  let done = 0;
  playScene(action, (frame) => seen.push(frame), () => done++);
  for (const ms of action.frameMs.slice(0, -1)) t.mock.timers.tick(ms);
  assert.equal(seen.length, action.frames.length);
  t.mock.timers.tick(action.frameMs.at(-1) - 1);
  assert.equal(done, 0, "the last frame stays up for its own time");
  t.mock.timers.tick(1);
  assert.equal(done, 1);

  const stop = playScene(action, () => {}, () => done++);
  stop();
  t.mock.timers.tick(5000);
  assert.equal(done, 1, "stopped returns do not report done");
});

test("the default sign keeps its own text, set like the sign on the away screen", () => {
  const action = pack.actions["away-return@default"];
  const calls = [];
  const ctx = {
    canvas: { width: 1024 }, save() {}, restore() {}, drawImage() {}, scale() {}, clip() {},
    fillText(...args) { calls.push([this.font, ...args]); },
  };
  const notices = new Map([...action.notice.rects].map(([frame, rect]) => [frame, { rect, clip: "paper" }]));
  const sign = { text: "開會中", weight: "900", family: "\"Segoe UI\"" };
  for (let i = 0; i < action.frames.length; i++) drawScene(ctx, { action, frameSize: 128, notices, sign }, i);
  assert.equal(calls.length, 8, "until the sign leaves the frame");
  // As the away screen fits it: half the height, or 90% of the width shared by the characters.
  assert.deepEqual(calls[0], ["900 10px \"Segoe UI\"", "開會中", 64, 103, 68]);
});

test("late sheet decode cannot replace a different scene", async (t) => {
  const { state, player } = fixture(t);
  let finish;
  state.decode = () => new Promise((resolve) => { finish = resolve; });
  const old = player.prepare("toilet");
  await Promise.resolve();
  assert.equal(player.take(), null, "nothing ready yet: come back at once");
  state.decode = async () => {};
  await player.prepare("default");
  finish();
  await old;
  assert.equal(player.take().action, pack.actions["away-return@default"]);
  await player.prepare("bathing");
  player.stop();
  assert.equal(player.take(), null);
});

test("reduced motion is checked at wake, including changes while away", async (t) => {
  const { state, player } = fixture(t);
  await player.prepare("toilet");
  state.reduced = true;
  assert.equal(player.take(), null);
  await player.prepare("bathing");
  state.reduced = false;
  assert.equal(player.take().action, pack.actions["away-return@bathing"]);
});
