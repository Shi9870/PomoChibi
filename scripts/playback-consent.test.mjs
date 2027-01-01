import test from "node:test";
import assert from "node:assert/strict";
import { createPlaybackConsent } from "../src/playbackConsent.ts";

const key = "pomo-chibi.playback-consent.v1";
const none = { status: false, details: false, artwork: false };
const both = { status: true, details: true, artwork: false };
function fixture() {
  const data = new Map([["pomo-chibi.activity-wake-consent.v2", "true"]]);
  const storage = {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: k => data.delete(k),
  };
  return { data, open: generation => createPlaybackConsent(storage, generation) };
}

test("playback choices are off by default and independent of wake consent", () => {
  const { data, open } = fixture();
  const consent = open(0);
  assert.deepEqual(consent.read(), none);
  for (const choice of [both, { ...none, status: true }, { ...none, details: true }, none]) {
    consent.save(choice);
    assert.deepEqual(open(0).read(), choice);
  }
  assert.equal(data.has(key), false);
  assert.equal(data.get("pomo-chibi.activity-wake-consent.v2"), "true");
});

test("clearing or reinstalling invalidates playback grants", () => {
  const { data, open } = fixture();
  open(0).save(both);
  const next = open(1);
  assert.deepEqual(next.read(), none);
  assert.equal(data.has(key), false);
  next.save(both);
  assert.deepEqual(open(1).read(), both);
  data.clear();
  assert.deepEqual(next.read(), none);
});

test("a missing or invalid generation can never persist a playback grant", () => {
  const { data, open } = fixture();
  for (const generation of [null, -1, 0.1, NaN]) {
    open(0).save(both);
    const session = open(generation);
    assert.deepEqual(session.read(), none);
    session.save(both);
    assert.deepEqual(session.read(), both);
    assert.equal(data.has(key), false);
    assert.deepEqual(open(generation).read(), none);
  }
});

test("unexpected and partial saved tokens cannot grant consent", () => {
  const { data, open } = fixture();
  for (const token of ["true", "0:both:old", "0:stat", "10:details", ""]) {
    data.set(key, token);
    assert.deepEqual(open(0).read(), none);
  }
});

test("old grants never include artwork and all eight new combinations are independent", () => {
  const { data, open } = fixture();
  data.set(key, "3:both|browser|48");
  const consent = open(3);
  assert.deepEqual(consent.read(), both);
  assert.deepEqual(consent.options(), { browsers: true, pauseSeconds: 48 });
  for (const status of [true,false]) for (const details of [true,false]) for (const artwork of [true,false]) {
    const next = { status, details, artwork };
    consent.save(next);
    assert.deepEqual(open(3).read(), next);
  }
  consent.save({ ...both, artwork: true });
  assert.deepEqual(open(4).read(), none);
  const once = open(null);
  once.save({ ...none, artwork: true });
  assert.equal(once.read().artwork, true);
  assert.equal(data.has(key), false);
});
