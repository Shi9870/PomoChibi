import test from "node:test";
import assert from "node:assert/strict";
import { createSongReader } from "../src/songInfo.ts";

test("no query without scope and stale results discarded even after regrant", async () => {
  const calls = [], shown = [];
  let scope = null;
  const sync = createSongReader({
    scope: () => scope,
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
