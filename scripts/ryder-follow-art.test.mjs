import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseManifest } from "../src/pack.ts";

const base = new URL("../public/packs/ryder/", import.meta.url);
const { actions } = parseManifest(JSON.parse(readFileSync(new URL("manifest.json", base), "utf8")), "/packs/ryder/");
const ref = (id, index = 0) => actions[id].frames.at(index);

test("Ryder pauses at the desk and returns to the same reading pose", () => {
  const { start, end, loop } = actions.paused;
  assert.equal(loop, true);
  assert.equal(ref(start), ref("focus"));
  assert.equal(ref(start, -1), ref("paused"));
  assert.equal(ref("paused", -1), ref(end));
  assert.equal(ref(end, -1), ref("focus"));
});

test("Ryder checks the watch in a loop and waves only on return", () => {
  const waiting = ref("away-desktop");
  const overdue = "away-desktop-overdue";
  const back = "away-return-desktop";
  assert.equal(actions[overdue].loop, true);
  assert.equal(actions[back].loop, false);
  assert.equal(ref(overdue), waiting);
  assert.equal(ref(overdue, -1), waiting);
  assert.ok(actions[overdue].frames.some((path) => path !== waiting));
  assert.equal(ref(back), waiting);
  assert.equal(ref(back, -1), ref("idle"));
});
