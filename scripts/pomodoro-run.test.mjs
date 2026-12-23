import assert from "node:assert/strict";
import test from "node:test";
import { createExitOutro, OUTRO_LOAD_LIMIT_MS } from "../src/exitOutro.ts";
import { createPomodoroRun, NEVER_LINKED_MS, SITUATION_NOTES } from "../src/pomodoroRun.ts";

// ---- how this run goes along with the pomodoro app ----------------------------------------------

/** A run whose calls are written down; `clock.advance` fires its timers. */
function run(startedByPomodoro) {
  const calls = [];
  const timers = new Map();
  let now = 0;
  let next = 0;
  const r = createPomodoroRun({
    startedByPomodoro,
    setFollow: (on) => calls.push(`follow:${on}`),
    quit: () => calls.push("quit"),
    setTimeout: (fn, ms) => { timers.set(++next, { fn, at: now + ms }); return next; },
    clearTimeout: (id) => timers.delete(id),
  });
  const advance = (ms) => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(id);
        timer.fn();
      }
    }
  };
  return { r, calls, advance };
}

test("started by the pomodoro app: it follows whatever the saved switch says", () => {
  const { r } = run(true);
  assert.equal(r.startedByPomodoro(), true);
  assert.equal(r.follows(false), true);
  const own = run(false).r;
  assert.equal(own.follows(false), false);
  assert.equal(own.follows(true), true);
});

test("started by the pomodoro app: it quits once the link is gone for good, once", () => {
  const { r, calls } = run(true);
  r.link("off");
  r.link("searching");
  assert.deepEqual(calls, [], "not linked yet: it may still come");
  r.link("connected");
  r.link("searching"); // lib.rs says so only after the link's grace time
  r.link("off");
  r.link("connected");
  assert.deepEqual(calls, ["quit"]);
});

test("started by the pomodoro app: a refused link, a quit or no link at all ends it", () => {
  for (const status of ["disabled", "unsupported", "busy"]) {
    const { r, calls } = run(true);
    r.link(status);
    assert.deepEqual(calls, ["quit"], status);
  }
  const asked = run(true);
  asked.r.link("connected");
  asked.r.quitAsked();
  asked.r.quitAsked();
  assert.deepEqual(asked.calls, ["quit"], "quits once, without switching following");

  const never = run(true);
  never.advance(NEVER_LINKED_MS - 1);
  assert.deepEqual(never.calls, []);
  never.advance(1);
  assert.deepEqual(never.calls, ["quit"]);

  const linked = run(true);
  linked.r.link("connected");
  linked.advance(NEVER_LINKED_MS * 2);
  assert.deepEqual(linked.calls, [], "linked in time, no deadline");
});

test("started by the user: it never quits; asked to quit, it stops following for this run", () => {
  const { r, calls, advance } = run(false);
  advance(NEVER_LINKED_MS * 2);
  for (const status of ["connected", "searching", "disabled", "busy", "unsupported", "off"]) r.link(status);
  assert.deepEqual(calls, []);
  r.quitAsked();
  assert.deepEqual(calls, ["follow:false"]);
  assert.equal(r.follows(true), false, "not even with the saved switch on");
  // The pomodoro app starts it again: following comes back.
  r.followAsked();
  assert.deepEqual(calls, ["follow:false", "follow:true"]);
  assert.equal(r.follows(false), true);
  r.link("connected");
  r.link("searching");
  assert.ok(!calls.includes("quit"), "started by the user, it still stays");
});

test("the user's own switch wins after a quit, and asking keeps it on", () => {
  const own = run(false);
  own.r.quitAsked();
  own.r.userChose(true);
  assert.equal(own.r.follows(true), true);
  own.r.userChose(false);
  assert.deepEqual(own.calls, ["follow:false", "follow:true", "follow:false"]);

  const asked = run(false);
  asked.r.followAsked();
  asked.r.userChose(false);
  assert.deepEqual(asked.calls, ["follow:true", "follow:true"], "the pomodoro app asked for this run");

  // Started again by the pomodoro app, then asked to quit: its ask is over too.
  const over = run(false);
  over.r.followAsked();
  over.r.quitAsked();
  over.r.userChose(false);
  assert.deepEqual(over.calls, ["follow:true", "follow:false", "follow:false"]);
  assert.equal(over.r.follows(false), false);
});

test("設定 can tell how this run goes along with the pomodoro app", () => {
  assert.equal(run(true).r.situation(), "started");
  const { r } = run(false);
  assert.equal(r.situation(), "own");
  r.followAsked();
  assert.equal(r.situation(), "asked");
  r.quitAsked();
  assert.equal(r.situation(), "stopped");
  r.userChose(true);
  assert.equal(r.situation(), "own", "the user's choice ends the stop, and the ask with it");
  r.followAsked();
  r.userChose(false);
  assert.equal(r.situation(), "asked", "switching off does not undo the pomodoro app's ask");
  // Started by the pomodoro app, nothing changes that.
  const started = run(true).r;
  started.userChose(false);
  started.followAsked();
  assert.equal(started.situation(), "started");
});

test("the notes say who decides this run, and nothing for the user's own", () => {
  assert.equal(SITUATION_NOTES.own, "");
  assert.match(SITUATION_NOTES.started, /由番茄鐘啟動/);
  assert.match(SITUATION_NOTES.started, /一起關閉/);
  assert.match(SITUATION_NOTES.asked, /不會關閉/);
  assert.match(SITUATION_NOTES.stopped, /停止跟隨/);
  for (const note of [SITUATION_NOTES.started, SITUATION_NOTES.asked]) assert.match(note, /開關是你自己開啟小精靈時的設定/);
});

// ---- the exit animation ---------------------------------------------------------------------------

/** An APNG of one frame of `ms` (only what apngDurationMs reads). */
function apng(ms) {
  const chunk = (type, data) => {
    const bytes = new Uint8Array(12 + data.length);
    new DataView(bytes.buffer).setUint32(0, data.length);
    bytes.set([...type].map((c) => c.charCodeAt(0)), 4);
    bytes.set(data, 8);
    return bytes;
  };
  const fctl = new Uint8Array(26);
  new DataView(fctl.buffer).setUint16(20, ms);
  new DataView(fctl.buffer).setUint16(22, 1000);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("fcTL", fctl), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out.buffer;
}

function outroFixture(t, response) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const scene = { dataset: {} };
  const image = { hidden: true, style: {}, src: "", decode: async () => {} };
  const fetched = [];
  const outro = createExitOutro({
    scene,
    image,
    petRect: () => ({ left: 96, top: 120, width: 128, height: 128 }),
    fetch: async (url) => { fetched.push(url); return response(); },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
  });
  return { outro, scene, image, fetched };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the exit plays once where the pet stands, and ends when it has played", async (t) => {
  const { outro, scene, image, fetched } = outroFixture(t, () => ({ ok: true, status: 200, arrayBuffer: async () => apng(2000) }));
  let done = false;
  const playing = outro.play().then(() => { done = true; });
  const again = outro.play();
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(scene.dataset.outro, "playing");
  assert.equal(image.hidden, false);
  assert.equal(image.src, "/intro/outro.apng");
  assert.equal(image.style.width, "320px", "as big as the opening, on the pet's feet");
  assert.deepEqual(fetched, ["/intro/outro.apng"], "asked twice, played once");
  t.mock.timers.tick(1999);
  await settle();
  assert.equal(done, false);
  t.mock.timers.tick(1);
  await playing;
  await again;
  assert.equal(done, true);
});

test("without the file, or too slow, the exit gives way at once", async (t) => {
  // A failed answer is not played, whatever it carries.
  const missing = outroFixture(t, () => ({ ok: false, status: 404, arrayBuffer: async () => apng(2000) }));
  await missing.outro.play();
  assert.equal(missing.scene.dataset.outro, undefined);
  assert.equal(missing.image.hidden, true);
  t.mock.timers.reset();

  const slow = outroFixture(t, () => new Promise(() => {}));
  let done = false;
  const playing = slow.outro.play().then(() => { done = true; });
  t.mock.timers.tick(OUTRO_LOAD_LIMIT_MS - 1);
  await settle();
  assert.equal(done, false);
  t.mock.timers.tick(1);
  await playing;
  assert.equal(slow.image.hidden, true);
});
