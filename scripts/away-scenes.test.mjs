import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { drawScene, playScene, sceneAction, sceneStillFrame } from "../src/awayScenes.ts";
import { saveNoticeTexts, storedNoticeTexts } from "../src/awayProfile.ts";
import { parseManifest } from "../src/pack.ts";
import { thumbnailSource } from "../src/sceneThumbnails.ts";

const packUrl = new URL("../public/packs/ryder/", import.meta.url);
const pack = parseManifest(JSON.parse(readFileSync(new URL("manifest.json", packUrl), "utf8")), "/packs/ryder/");
const durations = { bathing: 7170, eating: 9150, cooking: 9040, toilet: 4290, meeting: 9600 };

for (const id of Object.keys(durations)) {
  const action = sceneAction(pack, id);

  test(id + " sheet and frame coordinates", () => {
    const sheet = readFileSync(new URL(action.sheet.path, packUrl));
    assert.equal(sheet.readUInt32BE(16), pack.frameSize * action.sheet.columns);
    assert.equal(sheet.readUInt32BE(20), pack.frameSize * Math.ceil(action.frames.length / action.sheet.columns));
    assert.equal(action.frameMs.reduce((sum, ms) => sum + ms, 0), durations[id]);
    const size = pack.frameSize * 8;
    const ctx = { canvas: { width: size }, drawImage(...args) { this.crop = args.slice(1); } };
    for (let frame = 0; frame < action.frames.length; frame++) {
      drawScene(ctx, { id, action, frameSize: pack.frameSize, sheet, notices: new Map() }, frame);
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
    const stop = playScene(action, show);
    const frames = action.frameMs.map((_, i) => i);
    const expected = id === "meeting" ? [...frames, ...frames.slice(96), 96] : id === "bathing" || id === "toilet" ? frames : [...frames, ...frames, 0];
    for (let i = 1; i < expected.length; i++) {
      const advance = pending;
      pending = undefined;
      advance();
    }
    assert.deepEqual(seen, expected);
    if (!action.loop) assert.equal(pending, undefined, id + " stays on its last frame");
    stop();
    assert.equal(pending, undefined);
    const cancel = playScene(action, show);
    assert.equal(seen.at(-1), 0);
    cancel();
    assert.equal(pending, undefined);
  });
}

test("the bath notice is drawn and follows the paper", () => {
  const action = sceneAction(pack, "bathing");
  const { notice } = action;
  assert.equal(action.loop, false);
  assert.equal(action.frames.length, 72);
  assert.equal(notice.text, "在洗澡非禮勿視");
  const calls = [];
  const ctx = {
    canvas: { width: 1024 }, save() {}, restore() {}, drawImage() {},
    scale(x, y) { assert.deepEqual([x, y], [8, 8]); },
    clip(path) { assert.equal(path, "paper"); },
    fillText(...args) { calls.push(args); },
  };
  const notices = new Map([...notice.rects].map(([frame, rect]) => [frame, { rect, clip: "paper" }]));
  for (let i = 0; i < action.frames.length; i++) drawScene(ctx, { id: "bathing", action, frameSize: 128, notices }, i);
  assert.equal(calls.length, 19);
  assert.deepEqual(calls[0], [notice.text, 152, 69.5, 78]);
  assert.deepEqual(calls.at(-1), [notice.text, 64, 58.5, 78]);
});

test("each away scene card shows one frame cut from its own sheet", () => {
  const cut = (profile) => {
    const { action, x, y, size } = thumbnailSource(pack, profile);
    return [action.sheet.path, x, y, size];
  };
  assert.deepEqual(cut("default"), ["away/story.png", 6 * 128, 9 * 128, 128], "the sign held up (cell 78)");
  assert.deepEqual(cut("bathing"), ["away/bathing.png", 1 * 128, 3 * 128, 128]);
  assert.deepEqual(cut("eating"), ["away/eating-notice.png", 7 * 128, 2 * 128, 128]);
  assert.deepEqual(cut("cooking"), ["away/cooking-notice.png", 7 * 128, 2 * 128, 128]);
  assert.deepEqual(cut("toilet"), ["away/toilet.png", 7 * 128, 6 * 128, 128]);
  const withoutEating = { ...pack, actions: { ...pack.actions } };
  delete withoutEating.actions["away-hold@eating"];
  assert.equal(thumbnailSource(withoutEating, "eating"), null, "a pack without the scene leaves the card blank");
});

test("with reduced motion each scene holds a frame that still tells the story", () => {
  const still = (id) => sceneStillFrame(id, sceneAction(pack, id));
  assert.equal(still("bathing"), sceneAction(pack, "bathing").frames.length - 1, "bathing ends with the notice up");
  assert.ok(sceneAction(pack, "bathing").notice.rects.has(still("bathing")), "and that frame carries the notice");
  assert.equal(still("meeting"), 96);
  assert.equal(still("toilet"), 55);
  assert.equal(still("eating"), 23);
  assert.equal(still("cooking"), 23);
  for (const id of Object.keys(durations)) assert.ok(sceneAction(pack, id).notice.rects.has(still(id)));
});

test("notices stay on the paper, including both columns of the order slip", () => {
  for (const id of ["eating", "cooking", "toilet"]) {
    const action = sceneAction(pack, id);
    const { notice } = action;
    const frame = sceneStillFrame(id, action);
    const rect = notice.rects.get(frame);
    const calls = [];
    const ctx = {
      canvas: { width: 1024 }, save() {}, restore() {}, drawImage() {}, scale() {},
      clip(path) { assert.equal(path, "mask"); },
      fillText(...args) { calls.push(args); },
    };
    const notices = new Map([[frame, { rect, clip: "mask" }]]);
    drawScene(ctx, { id, action, frameSize: 128, notices }, frame);
    assert.equal(calls.map(([ch]) => ch).join("").replace("、", "，"), notice.text);
    for (const [, x, y, width] of calls) {
      assert.ok(x - width / 2 >= rect.x && x + width / 2 <= rect.x + rect.w);
      assert.ok(y > rect.y && y < rect.y + rect.h);
    }
    if (id === "cooking") {
      assert.ok(calls[0][1] > calls.at(-1)[1]);
      assert.ok(calls[0][2] < calls[1][2]);
    } else assert.equal(calls.length, 1);
  }
});

test("your own notice text is saved per scene; empty goes back to the pack's", () => {
  const map = new Map();
  globalThis.localStorage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  try {
    saveNoticeTexts({ eating: "  吃拉麵中  ", cooking: "", toilet: "一二三四五六七八九十一二三四五六七八九十多出來" });
    assert.deepEqual(storedNoticeTexts(), { eating: "吃拉麵中", toilet: "一二三四五六七八九十一二三四五六七八九十" });
    assert.deepEqual(JSON.parse(map.get("pomo-chibi.away-notices.v1")), { eating: "吃拉麵中", toilet: "一二三四五六七八九十一二三四五六七八九十" });
    saveNoticeTexts({ eating: " " });
    assert.equal(map.has("pomo-chibi.away-notices.v1"), false, "nothing of your own left: nothing stored");
    map.set("pomo-chibi.away-notices.v1", "{not json");
    assert.deepEqual(storedNoticeTexts(), {});
    map.set("pomo-chibi.away-notices.v1", JSON.stringify({ eating: 5, bathing: "洗", other: "x" }));
    assert.deepEqual(storedNoticeTexts(), { bathing: "洗" });
  } finally {
    delete globalThis.localStorage;
  }
});

test("a long text of your own stays on the paper: two lines on the stand, three columns on the slip", () => {
  const long = "一二三四五六七八九十一二三四五六七八九十";
  for (const [id, columnsOrLines] of [["eating", 2], ["cooking", 3]]) {
    const action = sceneAction(pack, id);
    const frame = sceneStillFrame(id, action);
    const rect = action.notice.rects.get(frame);
    const calls = [];
    const ctx = {
      canvas: { width: 1024 }, save() {}, restore() {}, drawImage() {}, scale() {}, clip() {},
      fillText(...args) { calls.push(args); },
    };
    drawScene(ctx, { id, action, frameSize: 128, notices: new Map([[frame, { rect, clip: "mask" }]]), text: long }, frame);
    assert.equal(calls.map(([text]) => text).join(""), long);
    for (const [, x, y, width] of calls) {
      assert.ok(x - width / 2 >= rect.x - 0.001 && x + width / 2 <= rect.x + rect.w + 0.001, id + " inside the width");
      assert.ok(y > rect.y && y < rect.y + rect.h, id + " inside the height");
    }
    if (id === "eating") assert.equal(calls.length, columnsOrLines);
    else assert.equal(new Set(calls.map(([, x]) => x)).size, columnsOrLines);
  }
});
