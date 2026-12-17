import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PET_SIZE, desktopWindowSize, parsePetSize, topKeepingFeet } from "../src/petSize.ts";

test("only the three sizes are read back; anything else is the standard size", () => {
  assert.equal(DEFAULT_PET_SIZE, 128);
  for (const size of [96, 128, 160]) assert.equal(parsePetSize(String(size)), size);
  for (const raw of [null, "", "abc", "100", "1e3", "-96", "96.5"]) assert.equal(parsePetSize(raw), 128);
});

test("the window keeps its width and grows or shrinks with the pet", () => {
  assert.deepEqual(desktopWindowSize(96), { width: 320, height: 248 });
  assert.deepEqual(desktopWindowSize(128), { width: 320, height: 280 });
  assert.deepEqual(desktopWindowSize(160), { width: 320, height: 312 });
});

test("the window's bottom edge stays put when its height changes", () => {
  assert.equal(topKeepingFeet(400, 420, 468), 352);
  assert.equal(topKeepingFeet(-100, 280, 248), -68);
});

test("info modes: only the three are read back; anything else is 計時", async () => {
  const { DEFAULT_INFO_MODE, parseInfoMode, infoModeNotes } = await import("../src/infoMode.ts");
  assert.equal(DEFAULT_INFO_MODE, "timer");
  for (const mode of ["minimal", "timer", "full"]) {
    assert.equal(parseInfoMode(mode), mode);
    assert.ok(infoModeNotes[mode].length > 0);
  }
  for (const raw of [null, undefined, "", "Minimal", "compact"]) assert.equal(parseInfoMode(raw), "timer");
});
