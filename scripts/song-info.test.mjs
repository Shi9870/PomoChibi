import test from "node:test";
import assert from "node:assert/strict";
import { createSongReader } from "../src/songInfo.ts";

test("no query without scope and stale results discarded even after regrant", async () => {
  const calls = [], shown = [];
  let scope = null;
  const sync = createSongReader({
    scope: () => scope,
    hovered: () => true,
    remainingMs: () => 0,
    query: current => new Promise(resolve => calls.push({ current, resolve })),
    show: value => shown.push(value),
  });
  sync();
  assert.equal(calls.length, 0);
  scope = "manual";
  sync();
  sync();
  assert.equal(calls.length, 1);
  scope = null;
  sync();
  scope = "manual";
  sync();
  calls[0].resolve(["stale", ""]);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(shown.every(value => value === null));
  scope = null;
  sync();
  calls[1].resolve(["also stale", ""]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(shown.at(-1), null);
});

test("source changes clear the previous card and leaving stops polling", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let scope = "both";
  const seen = [];
  let card;
  const sync = createSongReader({
    scope: () => scope,
    hovered: () => true,
    remainingMs: () => 0,
    query: async current => { seen.push(current); return ["title", "artist"]; },
    show: value => { card = value; },
  });
  sync();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(card, ["title", "artist"]);
  scope = "spotify";
  sync();
  assert.equal(card, null);
  await new Promise(resolve => setImmediate(resolve));
  scope = null;
  sync();
  t.mock.timers.tick(10000);
  assert.deepEqual(seen, ["both", "spotify"]);
  assert.equal(card, null);
});

test("finish the first lap without extra reads; returning preserves the animation and revoke clears it", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  let hovered = true, allowed = true, reads = 0;
  const shown = [];
  const sync = createSongReader({
    scope: () => allowed ? "manual" : null,
    hovered: () => hovered,
    remainingMs: () => 13000 - Date.now(),
    query: async () => { reads++; return ["long", ""]; },
    show: value => shown.push(value),
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  sync();
  await flush();
  hovered = false;
  sync();
  t.mock.timers.tick(10000);
  assert.equal(reads, 1);
  assert.deepEqual(shown.at(-1), ["long", ""]);
  hovered = true;
  sync();
  assert.deepEqual(shown.at(-1), ["long", ""]);
  await flush();
  hovered = false;
  sync();
  t.mock.timers.tick(2999);
  assert.equal(reads, 2);
  assert.deepEqual(shown.at(-1), ["long", ""]);
  t.mock.timers.tick(1);
  assert.equal(shown.at(-1), null);

  hovered = true;
  sync();
  await flush();
  hovered = false;
  allowed = false;
  sync();
  assert.equal(shown.at(-1), null);
});
