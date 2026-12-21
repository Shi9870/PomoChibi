import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createAwayReturn } from "../src/awayReturn.ts";
import { AWAY_PROFILES } from "../src/awayProfile.ts";
import { parseManifest } from "../src/pack.ts";

const manifest = new URL("../public/packs/ryder/manifest.json", import.meta.url);
const pack = parseManifest(JSON.parse(readFileSync(manifest, "utf8")), "/");

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.window = globalThis;
  const state = { done: 0, reduced: false, images: [], frames: [], decode: async () => {} };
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
  t.after(() => { delete globalThis.Image; delete globalThis.window; });
  const canvas = { width: 128, height: 128, dataset: {} };
  const ctx = {
    canvas, clearRect() {},
    drawImage(image, ...crop) {
      assert.equal(this.imageSmoothingEnabled, false);
      state.frames.push([image.src, ...crop]);
    },
  };
  const player = createAwayReturn(ctx, async () => pack, () => state.reduced, () => state.done++);
  return { player, canvas, state };
}

for (const id of AWAY_PROFILES) {
  test(id + " returns once at desktop size, then releases the canvas", async (t) => {
    const { state, canvas, player } = fixture(t);
    const action = pack.actions["away-return@" + id];
    const path = "/away/return-" + id + ".png";
    assert.equal(action.loop, false);
    await player.prepare(id);
    assert.deepEqual(state.images, [path]);
    assert.equal(state.frames.length, 0);
    player.play("rest");
    assert.equal(canvas.dataset.returning, id);
    for (const [i, ms] of action.frameMs.entries()) {
      assert.equal(player.playing(), "rest");
      assert.deepEqual(state.frames[i], [path, i % 8 * 128, Math.floor(i / 8) * 128, 128, 128, 0, 0, 128, 128]);
      t.mock.timers.tick(ms);
    }
    t.mock.timers.tick(5000);
    assert.equal(state.frames.length, action.frames.length);
    assert.equal(state.done, 1);
    assert.equal(player.playing(), null);
    assert.equal(canvas.dataset.returning, undefined);
  });
}

test("late sheet decode cannot replace a different scene or replay after interruption", async (t) => {
  const { state, canvas, player } = fixture(t);
  let finish;
  state.decode = () => new Promise((resolve) => { finish = resolve; });
  const old = player.prepare("toilet");
  await Promise.resolve();
  player.play("focus");
  assert.equal(player.playing(), null);
  state.decode = async () => {};
  await player.prepare("default");
  finish();
  await old;
  player.play("rest");
  assert.equal(canvas.dataset.returning, "default");
  player.stop();
  t.mock.timers.tick(5000);
  assert.equal(state.frames.length, 1);
  assert.equal(state.done, 0);
});

test("reduced motion is checked at wake, including changes while away", async (t) => {
  const { state, player } = fixture(t);
  await player.prepare("toilet");
  state.reduced = true;
  player.play("focus");
  assert.equal(player.playing(), null);
  assert.equal(state.frames.length, 0);
  await player.prepare("bathing");
  state.reduced = false;
  player.play("rest");
  assert.equal(player.playing(), "rest");
  player.stop();
});
