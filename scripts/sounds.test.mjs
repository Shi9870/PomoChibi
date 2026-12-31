import test from "node:test";
import assert from "node:assert/strict";
import { audible, defaults, events, importSound, names, parseSounds, synth } from "../src/sounds.ts";

test("old volume including zero and disabled timing migrate without enabling reminders", () => {
  const s = parseSounds(undefined, { soundVolumePercent: 0, soundEnabled: false });
  assert.equal(s.volume, 0);
  assert.deepEqual(events.map(id => audible(s,id,false,false)), [false,false,false,false]);
  assert.equal(parseSounds({}, {soundVolumePercent: 38}).volume, 38);
});

test("timer and reminder switches are independent; music only mutes life cues", () => {
  const s = defaults();
  assert.deepEqual(events.map(id => audible(s,id,false,false)), [true,true,false,false]);
  s.water = s.movement = true;
  assert.deepEqual(events.map(id => audible(s,id,true,false)), [false,false,true,true]);
  assert.deepEqual(events.map(id => audible(s,id,false,true)), [true,true,false,false]);
  s.timer = false;
  assert.ok(audible(s,"water",false,false));
  s.volume = 0;
  assert.ok(!audible(s,"movement",false,false));
});

test("damaged clips and invalid options fall back per event", () => {
  const good = { name: "test.wav", samples: new Float32Array([0,.1]) };
  const saved = parseSounds({volume: 101, tones: {focus: 4, rest: 2, water: good,
    movement: { name: "bad", samples: new Float32Array([NaN]) }}});
  assert.deepEqual(saved.tones, {focus:0, rest:2, water:good, movement:1});
  assert.equal(saved.volume,70);
});

test("all built-in cues produce distinct, finite, unclipped samples", () => {
  const outputs = new Set();
  for (const id of events) for (const k of names.keys()) {
    const pcm = synth(k,id,48000);
    assert.ok(pcm.every(x => Math.abs(x) < 1));
    assert.ok(pcm.some(x => Math.abs(x) > .05));
    outputs.add(pcm.slice(0,100).join(",") + pcm.length);
  }
  assert.equal(outputs.size,16);
});

test("unsupported and oversized files are rejected before reading", async () => {
  await assert.rejects(importSound({name:"song.txt",size:5}), /WAV/);
  await assert.rejects(importSound({name:"song.MP3",size:5242881}), /5 MB/);
});
