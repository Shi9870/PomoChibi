import test from "node:test";
import assert from "node:assert/strict";
import { covers, coverPhase, parseCover, parseCoverScene, saveCoverScene, fallbackScene, storedCoverScene } from "../src/cityCover.ts";

test("local city covers change at six boundaries including a night spanning midnight", () => {
  const hours = [4,4,4,5,5,5,0,0,0,0,0,1,1,1,1,1,2,2,2,3,3,3,4,4];
  for (let hour = 0; hour < 24; hour++) {
    assert.equal(coverPhase("auto", hour), hours[hour]);
    for (const [phase, id] of covers.entries()) {
      assert.equal(coverPhase(parseCover(id), hour), phase);
    }
  }
});

test("all five landscapes and album art round-trip and unknown settings fall back to city", () => {
  for (const raw of [null, "", "city", "dusk", "unknown"]) assert.equal(parseCoverScene(raw), "city");
  for (const scene of ["city", "camp", "wild", "falls", "forest", "album"]) assert.equal(parseCoverScene(scene), scene);
});

test("missing and unrecognized cover choices use local time", () => {
  for (const value of [null, "", "0", "unknown", "auto"]) assert.equal(parseCover(value), "auto");
});

test("album fallback remembers the last saved landscape, including after saving twice", t => {
  const store = new Map();
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key),
  } });
  t.after(() => old ? Object.defineProperty(globalThis, "localStorage", old) : delete globalThis.localStorage);
  for (const scene of ["camp", "forest", "city"]) {
    saveCoverScene(scene);
    saveCoverScene("album");
    saveCoverScene("album");
    assert.equal(storedCoverScene(), "album");
    assert.equal(fallbackScene(), scene);
  }
});
