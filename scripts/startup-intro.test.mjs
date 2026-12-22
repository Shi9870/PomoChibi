import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { apngDurationMs, INTRO_FRAME, introEnabled, introPlacement, playsAtStart, saveIntroEnabled } from "../src/startupIntro.ts";

const asset = new Uint8Array(readFileSync(new URL("../public/intro/startup.apng", import.meta.url)));

function chunk(type, data) {
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set([...type].map((c) => c.charCodeAt(0)), 4);
  bytes.set(data, 8);
  return bytes; // CRC left as zeros: the duration does not read it.
}

function fcTL(numerator, denominator) {
  const data = new Uint8Array(26);
  new DataView(data.buffer).setUint16(20, numerator);
  new DataView(data.buffer).setUint16(22, denominator);
  return chunk("fcTL", data);
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const png = (...chunks) => new Uint8Array([...SIGNATURE, ...chunks.flatMap((c) => [...c]), ...chunk("IEND", new Uint8Array())]);

test("the bundled animation plays through once in 5 s", () => {
  assert.equal(apngDurationMs(asset), 5000);
});

test("the duration adds the frames' delays; a zero denominator means hundredths", () => {
  assert.equal(apngDurationMs(png(fcTL(1, 30), fcTL(1, 30), fcTL(11, 30))), 433);
  assert.equal(apngDurationMs(png(fcTL(50, 0))), 500);
});

test("a still PNG, another file or a cut-off file has no duration", () => {
  assert.equal(apngDurationMs(png(chunk("IHDR", new Uint8Array(13)))), null);
  assert.equal(apngDurationMs(new TextEncoder().encode("<!doctype html>")), null);
  assert.equal(apngDurationMs(asset.subarray(0, 200)), null);
});

test("it plays when started by the user, at sign-in or after clearing data, turned on, with motion allowed", () => {
  assert.equal(playsAtStart("launch", true, false), true);
  assert.equal(playsAtStart("cleared", true, false), true);
  assert.equal(playsAtStart("update", true, false), false);
  assert.equal(playsAtStart(undefined, true, false), false);
  assert.equal(playsAtStart("launch", false, false), false);
  assert.equal(playsAtStart("launch", true, true), false);
});

test("the setting is on unless turned off, and remembered", () => {
  const map = new Map();
  globalThis.localStorage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  assert.equal(introEnabled(), true);
  saveIntroEnabled(false);
  assert.equal(introEnabled(), false);
  saveIntroEnabled(true);
  assert.equal(introEnabled(), true);
  assert.equal(map.size, 0);
});

test("the logo stands where the pet stands, scaled with the pet in whole pixels", () => {
  // The standard pet (128 px): the frame at half size, 4 px blocks.
  const pet = { left: 96, top: 46, width: 128, height: 128 };
  const at = introPlacement(pet);
  assert.deepEqual(at, { left: 0, top: 33, width: 320, height: 192 });
  assert.equal(at.left + INTRO_FRAME.centreX / 2, pet.left + pet.width / 2);
  assert.equal(at.top + INTRO_FRAME.feetY / 2, pet.top + pet.height);
  // Small and large: 3 px and 5 px blocks.
  assert.equal(introPlacement({ left: 0, top: 0, width: 96, height: 96 }).width, 240);
  assert.equal(introPlacement({ left: 0, top: 0, width: 160, height: 160 }).width, 400);
});
