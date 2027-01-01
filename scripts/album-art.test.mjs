import test from "node:test";
import assert from "node:assert/strict";
import { createArtReader } from "../src/albumArt.ts";

const flush = () => new Promise(resolve => setImmediate(resolve));
const packet = (id = 1) => new Uint8Array(10).fill(id).buffer;

test("no artwork without access; reject late responses and decodes after revoke or source change", async () => {
  let access = null;
  const calls = [], decodes = [], shown = [];
  const sync = createArtReader({
    access: () => access,
    query: scope => new Promise(resolve => calls.push({ resolve, scope })),
    decode: () => new Promise(resolve => decodes.push(resolve)),
    show: value => shown.push(value),
  });
  sync();
  assert.equal(calls.length, 0);
  access = { scope: "both", paused: false };
  sync(); sync();
  assert.equal(calls.length, 1);
  access = { scope: "spotify", paused: false };
  sync();
  calls[0].resolve(packet());
  await flush();
  assert.equal(decodes.length, 0);
  calls[1].resolve(packet());
  await flush();
  access = null;
  sync();
  access = { scope: "spotify", paused: false };
  sync();
  decodes[0]("stale");
  await flush();
  assert.ok(shown.every(x => x === null));
  access = null;
  sync();
});

test("pause retains art, unchanged replies never turn the page, errors and revoke restore scenery", async t => {
  t.mock.timers.enable({ apis:["setTimeout"] });
  let access = { scope: "manual", paused: false };
  const ids = [], shown = [];
  let data = packet();
  const sync = createArtReader({
    access: () => access,
    query: async (_, known) => { ids.push(known); return data; },
    decode: async bytes => {
      if (new Uint8Array(bytes)[0] === 3) throw Error();
      return new Uint8Array(bytes)[0];
    },
    show: value => shown.push(value),
  });
  sync(); await flush();
  assert.deepEqual(shown, [null, 1]);
  data = new ArrayBuffer(0);
  t.mock.timers.tick(1500); await flush();
  assert.deepEqual(ids, [null,"0101010101010101"]);
  access = { ...access, paused: true }; sync();
  t.mock.timers.tick(10000); await flush();
  assert.equal(ids.length, 2);
  assert.deepEqual(shown, [null, 1]);
  access = { ...access, paused: false }; data = packet(2); sync(); await flush();
  assert.equal(shown.at(-1), 2);
  data = packet(3); t.mock.timers.tick(1500); await flush();
  assert.equal(shown.at(-1), null);
  data = packet(); t.mock.timers.tick(1500); await flush();
  assert.equal(ids.at(-1), null);
  assert.equal(shown.at(-1), 1);
  access = null; sync();
  const count = ids.length;
  t.mock.timers.tick(5000); await flush();
  assert.equal(ids.length, count);
  assert.equal(shown.at(-1), null);
});
