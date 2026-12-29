import assert from "node:assert/strict";
import test from "node:test";
import { createDragArt } from "../src/dragArt.js";
import { isPomoPixel } from "../src/dragHit.ts";

function rig(kind) {
  const img = {};
  const ctx = {
    setTransform() {},
    clearRect() {},
    drawImage(sprite, ...coords) {
      assert.equal(sprite, img);
      if (!coords.every(Number.isFinite)) throw Error("Invalid sprite coordinates");
    },
    fillRect(...coords) {
      if (!coords.every(Number.isInteger) || !this.fillStyle) throw Error("Unpainted or fractional pixel");
    },
  };
  return createDragArt(ctx, img, kind);
}

for (const fps of [30, 60, 120]) {
  test("upthrow opens once and settles at " + fps + " fps", () => {
    const r = rig(1);
    for (let i = 0; i < fps / 2; i++) r.tick(1 / fps);
    for (let i = 1; i <= fps / 5; i++) {
      r.move((i * 150) / fps, (-i * 300) / fps);
      r.tick(1 / fps);
    }
    r.drop();
    assert.equal(r.chute, true);
    let transitions = 0,
      opened = false,
      last;
    for (let i = 0; i < fps * 4; i++) {
      last = r.tick(1 / fps);
      if (last.open > 0.8 && !opened) transitions++;
      opened = last.open > 0.8;
      if (last.done) break;
    }
    assert.equal(transitions, 1);
    assert.equal(last.hop, 0);
    assert.equal(last.open, 0);
    assert.equal(last.done, true);
    assert.ok(last.coast > 4 && last.coast < 25);
  });
}
test("a stopped hand, horizontal throw or Pomo pull never opens a chute", () => {
  for (const [kind, dy, hold] of [
    [1, -65, 36],
    [1, 0, 0],
    [2, -65, 0],
  ]) {
    const r = rig(kind);
    for (let i = 0; i < 15; i++) {
      r.move(4 * i, (dy * i) / 14);
      r.tick(1 / 60);
    }
    for (let i = 0; i < hold; i++) r.tick(1 / 60);
    r.drop();
    assert.equal(r.chute, false);
    let end;
    for (let i = 0; i < 60; i++) end = r.tick(1 / 60);
    assert.equal(end.done, true);
    if (hold) assert.ok(Math.abs(end.coast) < 1);
    if (kind === 2) assert.equal(end.coast, 0);
  }
});
test("dark clothing alone is not Pomo; a cream outline and eyes still allow grabbing", () => {
  const data = new Uint8ClampedArray(128 * 128 * 4);
  for (let y = 1; y <= 16; y++) for (let x = 1; x <= 20; x++) data.set([28, 27, 41, 255], 4 * (128 * y + x));
  assert.equal(isPomoPixel(data, 10, 8), false);
  for (let x = 1; x <= 20; x++) for (let y of [1, 16]) data.set([255, 234, 204, 255], 4 * (128 * y + x));
  data.set([255, 234, 204, 255], 4 * (128 * 8 + 9));
  assert.equal(isPomoPixel(data, 9, 8), true);
  assert.equal(isPomoPixel(data, 127, 7), false);
});
