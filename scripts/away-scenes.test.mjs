import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { drawScene, frameSize, playScene } from "../src/awayScenes.ts";
import manifest from "../src/awayScenes.json" with { type: "json" };

const durations = { bathing: 7170, eating: 9150, cooking: 9040 };

for (const [id, action] of Object.entries(manifest.actions)) {
  test(id + " sheet and frame coordinates", () => {
    const sheet = readFileSync(new URL("../public/assets/away/" + id + ".png", import.meta.url));
    assert.equal(sheet.readUInt32BE(16), frameSize * action.columns);
    assert.equal(sheet.readUInt32BE(20), frameSize * action.frameMs.length / action.columns);
    assert.equal(action.frameMs.reduce((sum, ms) => sum + ms, 0), durations[id]);
    const size = frameSize * 8;
    const ctx = { canvas: { width: size }, drawImage(...args) { this.crop = args.slice(1); } };
    for (let frame = 0; frame < action.frameMs.length; frame++) {
      drawScene(ctx, { id, sheet, notices: new Map() }, frame);
      assert.equal(ctx.imageSmoothingEnabled, false);
      assert.deepEqual(ctx.crop, [(frame % 8) * 128, Math.floor(frame / 8) * 128, 128, 128, 0, 0, 1024, 1024]);
    }
  });

  test(id + " holds or loops, then stops and restarts cleanly", (t) => {
    let pending;
    const seen = [];
    globalThis.window = {
      setTimeout(next, ms) {
        assert.equal(pending, undefined);
        assert.equal(ms, action.frameMs[seen.at(-1)]);
        pending = next;
        return 1;
      },
      clearTimeout() { pending = undefined; },
    };
    t.after(() => { delete globalThis.window; });
    const show = frame => seen.push(frame);
    const stop = playScene(id, show);
    const frames = action.frameMs.map((_, i) => i);
    const expected = id === "bathing" ? frames : [...frames, ...frames, 0];
    for (let i = 1; i < expected.length; i++) {
      const advance = pending;
      pending = undefined;
      advance();
    }
    assert.deepEqual(seen, expected);
    if (id === "bathing") assert.equal(pending, undefined);
    stop();
    assert.equal(pending, undefined);
    const cancel = playScene(id, show);
    assert.equal(seen.at(-1), 0);
    cancel();
    assert.equal(pending, undefined);
  });
}

test("only the bath notice is drawn and follows the paper", () => {
  const { notice, hold } = manifest.actions.bathing;
  assert.equal(hold, 71);
  assert.equal(notice.text, "在洗澡非禮勿視");
  const calls = [];
  const ctx = {
    canvas: { width: 1024 }, save() {}, restore() {}, drawImage() {},
    scale(x, y) { assert.deepEqual([x, y], [8, 8]); },
    clip(path) { assert.equal(path, "paper"); },
    fillText(...args) { calls.push(args); },
  };
  const notices = new Map();
  for (let i = notice.from; i <= hold; i++) notices.set(i, { rect: notice.positions[i], clip: "paper" });
  for (let i = 0; i <= hold; i++) drawScene(ctx, { id: "bathing", notices }, i);
  assert.equal(calls.length, 19);
  assert.deepEqual(calls[0], [notice.text, 152, 69.5, 78]);
  assert.deepEqual(calls.at(-1), [notice.text, 64, 58.5, 78]);
});
