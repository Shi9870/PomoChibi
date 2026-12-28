import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AUTOMATIC_AWAY_MESSAGE } from "../src/awayProfile.ts";
import { GAME_ACTION } from "../src/desktopPet.ts";
import {
  FOLLOW_AWAY_HINT,
  FOLLOW_AWAY_SIGN,
  FOLLOW_REASON,
  LINK_STATUS_TEXT,
  NOT_FOLLOWING,
  changeOf,
  cueInEffect,
  formatCountdown,
  ownFeatures,
  parseLinkStatus,
  parseState,
  present,
  remainingAt,
  restPlaybackFor,
  sceneFor,
  step,
} from "../src/follow.ts";
import { parseManifest } from "../src/pack.ts";

const pack = parseManifest(JSON.parse(readFileSync(new URL("../public/packs/ryder/manifest.json", import.meta.url), "utf8")), "/packs/ryder/");

// Messages as the pomodoro app sends them (its observe.rs).
const msg = (state, extra = {}) => ({
  type: "state",
  state,
  remainingMs: 600_000,
  totalMs: 600_000,
  away: null,
  idlePaused: false,
  ...extra,
});
const awayMsg = (reason, extra = {}) => msg("away", { away: { reason, timeUp: false }, ...extra });
const at = (raw, t = 0) => parseState(raw, t);

// ---- the link ----------------------------------------------------------------------

test("each link status has the text the user reads", () => {
  assert.deepEqual(LINK_STATUS_TEXT, {
    off: "已關閉",
    searching: "等待番茄鐘啟動",
    connected: "已連線，正在跟隨",
    disabled: "請在番茄鐘允許外掛讀取狀態",
    unsupported: "請更新番茄鐘或小精靈",
    busy: "番茄鐘目前無法接受更多連線",
  });
  for (const status of Object.keys(LINK_STATUS_TEXT)) assert.equal(parseLinkStatus(status), status);
  for (const odd of ["", "Connected", "toString", "__proto__", null, 3, {}]) assert.equal(parseLinkStatus(odd), "off");
});

// ---- reading states ------------------------------------------------------------------

test("a state message is read field by field", () => {
  assert.deepEqual(at(msg("focus", { remainingMs: 2_996_190, totalMs: 3_000_000 }), 42), {
    phase: "focus",
    remainingMs: 2_996_190,
    totalMs: 3_000_000,
    away: null,
    idlePaused: false,
    receivedAt: 42,
  });
  assert.deepEqual(at(awayMsg("meal", { away: { reason: "meal", timeUp: true } })).away, { reason: "meal", timeUp: true });
  assert.equal(at(msg("idle", { remainingMs: null })).remainingMs, null);
});

test("anything that is not a state message is ignored", () => {
  for (const raw of [null, undefined, "state", 1, [], { type: "hello", protocol: 1 }, { state: "focus" }, { type: "State", state: "focus" }]) {
    assert.equal(parseState(raw, 0), null, JSON.stringify(raw));
  }
});

test("values this build does not know fall back to neutral ones", () => {
  // A state from a newer pomodoro app: rest, rather than keep showing focus.
  assert.equal(at(msg("aiWait")).phase, "idle");
  assert.equal(at(msg(7)).phase, "idle");
  // An unknown or missing away reason: the neutral sign.
  assert.deepEqual(at(awayMsg("garden")).away, { reason: null, timeUp: false });
  assert.deepEqual(at(msg("away")).away, { reason: null, timeUp: false });
  assert.deepEqual(at(msg("away", { away: { reason: "meal", timeUp: "yes" } })).away, { reason: "meal", timeUp: false });
  // Away details only belong to away.
  assert.equal(at(msg("focus", { away: { reason: "meal", timeUp: false } })).away, null);
  for (const bad of [-1, NaN, Infinity, "600000", null]) {
    assert.equal(at(msg("focus", { remainingMs: bad })).remainingMs, null, String(bad));
    assert.equal(at(msg("focus", { totalMs: bad })).totalMs, 0, String(bad));
  }
  assert.equal(at(msg("paused", { idlePaused: "true" })).idlePaused, false);
  assert.equal(at(msg("focus", { idlePaused: true })).idlePaused, false);
  assert.equal(at(msg("focus", { somethingNew: 1 })).phase, "focus");
});

test("the countdown runs between messages, holds while paused and never goes back up", () => {
  const focus = at(msg("focus", { remainingMs: 10_000 }), 1_000);
  assert.equal(remainingAt(focus, 1_000), 10_000);
  assert.equal(remainingAt(focus, 4_500), 6_500);
  assert.equal(remainingAt(focus, 60_000), 0);
  assert.equal(remainingAt(focus, 0), 10_000, "a clock set back does not add time");
  assert.equal(remainingAt(at(msg("paused", { remainingMs: 10_000 }), 1_000), 99_000), 10_000);
  assert.equal(remainingAt(at(awayMsg("meal", { remainingMs: 5_000 }), 0), 2_000), 3_000);
  assert.equal(remainingAt(at(msg("idle", { remainingMs: null }), 0), 5_000), null);
  assert.equal(formatCountdown(0), "00:00");
  assert.equal(formatCountdown(1), "00:01");
  assert.equal(formatCountdown(59_200), "01:00");
  assert.equal(formatCountdown(3_000_000), "50:00");
  assert.equal(formatCountdown(180 * 60_000), "180:00");
  assert.equal(formatCountdown(-5), "00:00");
});

// ---- how the pet shows it ---------------------------------------------------------------

test("each state has its look, label, countdown and reminder rule", () => {
  const rows = [
    // state, extra → pet, rest, label, countdown, reminders
    ["focus", {}, "focus", null, "專注中", true, false],
    ["paused", {}, "paused", null, "暫停中", true, false],
    ["paused", { idlePaused: true }, "paused", null, "閒置暫停中", true, false],
    ["shortBreak", {}, "rest", "short", "短休息", true, true],
    ["longBreak", {}, "rest", "long", "長休息", true, true],
    ["idle", {}, "rest", "free", "休息中", false, false],
    ["awaitingStart", {}, "rest", "short", "休息結束", false, false],
    ["away", { away: { reason: "meal", timeUp: false } }, "away", null, "暫離中", true, false],
    ["away", { away: { reason: "meal", timeUp: true } }, "away", null, "時間到了", false, false],
  ];
  for (const [state, extra, pet, rest, label, countdown, reminders] of rows) {
    const p = present(at(msg(state, extra)));
    assert.deepEqual([p.pet, p.rest, p.label, p.countdown, p.reminders], [pet, rest, label, countdown, reminders], `${state} ${JSON.stringify(extra)}`);
    assert.equal(p.scene === null, pet !== "away");
  }
  assert.equal(present(at(msg("awaitingStart"))).speech, "休息結束了，回番茄鐘按開始。");
  assert.equal(present(at(awayMsg("meal"))).speech, "", "the away screen has no speech");
});

test("away reasons pick scenes; only an explicit other reason can use the custom sign", () => {
  assert.equal(sceneFor("bathroom"), "toilet");
  assert.equal(sceneFor("shower"), "bathing");
  assert.equal(sceneFor("meal"), "eating");
  assert.equal(sceneFor("other"), "default");
  assert.equal(at(awayMsg("other")).away.reason, "other");
  assert.equal(present(at(awayMsg("garden"))).scene, "default");
  for (const reason of ["bathroom", "shower", "meal", "other", "garden"]) {
    assert.notEqual(present(at(awayMsg(reason))).scene, "cooking");
  }
  assert.equal(FOLLOW_AWAY_SIGN, "主人暫離中");
  assert.notEqual(FOLLOW_AWAY_SIGN, AUTOMATIC_AWAY_MESSAGE);
  assert.equal(FOLLOW_AWAY_HINT, "按右鍵或 Esc 收起畫面，再到番茄鐘按「我回來了」");
});

test("breaks rest without the game; idle keeps everything", () => {
  const base = pack.restPlayback;
  const before = structuredClone(base);
  assert.equal(restPlaybackFor(base, "free", GAME_ACTION), base);
  const short = restPlaybackFor(base, "short", GAME_ACTION);
  assert.deepEqual(short.repeat, ["rest"]);
  assert.deepEqual(short.playOnce, ["rest-stretch"]);
  const long = restPlaybackFor(base, "long", GAME_ACTION);
  assert.deepEqual(long.repeat, ["rest"]);
  assert.deepEqual(new Set(long.playOnce), new Set(["rest-plane", "rest-stretch"]));
  assert.deepEqual(base, before, "the pack's rotation is not changed");
  assert.ok(base.repeat.includes(GAME_ACTION), "the pack itself still has the game, for idle");

  // Another pack: other play-once actions, and only the game on a loop.
  const other = { ...base, repeat: [GAME_ACTION], playOnce: ["juggle", GAME_ACTION] };
  assert.deepEqual(restPlaybackFor(other, "short", GAME_ACTION).repeat, ["rest"]);
  assert.deepEqual(restPlaybackFor(other, "long", GAME_ACTION).playOnce, ["juggle"]);
});

// ---- what changed ---------------------------------------------------------------------------

test("only changes that matter restart anything", () => {
  const s = (raw) => at(raw);
  const cases = [
    [msg("focus", { remainingMs: 600_000 }), msg("focus", { remainingMs: 599_000 }), "countdown"],
    [msg("shortBreak"), msg("shortBreak", { remainingMs: 1 }), "countdown"],
    [msg("focus"), msg("shortBreak"), "switch"],
    [msg("focus"), msg("paused"), "switch"],
    [msg("paused"), msg("paused", { idlePaused: true }), "switch"],
    [msg("shortBreak"), msg("awaitingStart"), "switch"],
    [msg("idle"), msg("focus"), "switch"],
    [msg("focus"), awayMsg("bathroom"), "away-begin"],
    [awayMsg("bathroom"), msg("focus"), "away-end"],
    [awayMsg("bathroom", { remainingMs: 1_000 }), awayMsg("bathroom", { remainingMs: 500 }), "countdown"],
    [awayMsg("meal", { totalMs: 600_000 }), awayMsg("meal", { totalMs: 900_000, remainingMs: 300_000 }), "away-extend"],
    [
      awayMsg("meal", { away: { reason: "meal", timeUp: true }, remainingMs: 0 }),
      awayMsg("meal", { totalMs: 900_000, remainingMs: 300_000 }),
      "away-extend",
    ],
    [awayMsg("meal"), awayMsg("meal", { away: { reason: "meal", timeUp: true }, remainingMs: 0 }), "away-time-up"],
  ];
  for (const [before, after, change] of cases) {
    assert.equal(changeOf(s(before), s(after)), change, `${before.state} → ${after.state}`);
  }
  assert.equal(changeOf(null, s(msg("focus"))), "switch");
  assert.equal(changeOf(null, s(awayMsg("meal"))), "away-begin");
});

// ---- following, step by step ------------------------------------------------------------------

/** Runs events from a view; returns the last view and every effect, by name. */
function play(events, view = NOT_FOLLOWING) {
  const effects = [];
  for (const event of events) {
    const result = step(view, event);
    view = result.view;
    for (const e of result.effects) {
      effects.push(
        e.do === "present" ? `present:${e.presentation.label}` : e.do === "away-full" || e.do === "return" ? `${e.do}:${e.where ?? ""}${e.scene}` : e.do,
      );
    }
  }
  return { view, effects };
}
const state = (raw, t = 0) => ({ type: "state", state: at(raw, t) });
const tick = (n) => state(msg("focus", { remainingMs: 600_000 - n * 1000 }));

test("linking takes over once; the countdown alone restarts nothing", () => {
  const { effects } = play([tick(0), tick(1), tick(2), state(msg("shortBreak")), state(msg("shortBreak", { remainingMs: 5 }))]);
  assert.deepEqual(effects, ["take-over", "present:專注中", "countdown", "countdown", "present:短休息", "countdown"]);
});

test("away: full screen, collapsed by the user, never full again, then one return on the desk", () => {
  const { view, effects } = play([
    tick(0),
    state(awayMsg("bathroom", { remainingMs: 600_000 })),
    state(awayMsg("bathroom", { remainingMs: 599_000 })),
    { type: "collapse" },
    state(awayMsg("bathroom", { remainingMs: 598_000 })),
    state(awayMsg("bathroom", { totalMs: 900_000, remainingMs: 500_000 })),
    state(awayMsg("bathroom", { away: { reason: "bathroom", timeUp: true }, remainingMs: 0 })),
    { type: "collapse" },
    tick(3),
  ]);
  assert.deepEqual(effects, [
    "take-over",
    "present:專注中",
    "away-full:toilet",
    "countdown",
    "away-collapse",
    "present:暫離中",
    "countdown",
    "present:暫離中", // more time: the label stays, the scene keeps playing
    "present:時間到了", // not back yet
    "return:desktoilet",
    "present:專注中",
  ]);
  assert.equal(view.away, "none");
  assert.ok(!effects.slice(3).some((e) => e.startsWith("away-full")));
});

test("away that ends while the scene is still full screen returns there", () => {
  const { effects } = play([tick(0), state(awayMsg("shower")), state(msg("idle", { remainingMs: null }))]);
  assert.deepEqual(effects, ["take-over", "present:專注中", "away-full:bathing", "return:fullbathing", "present:休息中"]);
});

test("following during away starts with the scene", () => {
  const { effects } = play([state(awayMsg("meal"))]);
  assert.deepEqual(effects, ["take-over", "away-full:eating"]);
});

test("a hidden pet shows nothing, and never jumps to full screen later in that away", () => {
  const hidden = play([tick(0), { type: "hidden", hidden: true }, state(awayMsg("meal")), state(msg("shortBreak")), state(awayMsg("meal"))]);
  assert.deepEqual(hidden.effects, ["take-over", "present:專注中"]);
  assert.equal(hidden.view.away, "desk");
  assert.equal(hidden.view.state.phase, "away", "the data keeps up while hidden");

  const shown = play([{ type: "hidden", hidden: false }, state(awayMsg("meal", { remainingMs: 1 })), tick(1)], hidden.view);
  assert.deepEqual(shown.effects, ["present:暫離中", "countdown", "return:deskeating", "present:專注中"]);

  const stillHidden = play([state(msg("focus"))], hidden.view);
  assert.deepEqual(stillHidden.effects, [], "no return while hidden");
  assert.equal(stillHidden.view.away, "none");
});

test("hiding during the full-screen scene puts it away for good", () => {
  const { view, effects } = play([state(awayMsg("meal")), { type: "hidden", hidden: true }, { type: "hidden", hidden: false }]);
  assert.deepEqual(effects, ["take-over", "away-full:eating", "away-collapse", "present:暫離中"]);
  assert.equal(view.away, "desk");
});

test("a lost link never leaves the user stuck on the away screen", () => {
  const full = play([state(awayMsg("meal")), { type: "lost" }]);
  assert.deepEqual(full.effects, ["take-over", "away-full:eating", "close-away", "release"]);
  assert.deepEqual(full.view, NOT_FOLLOWING);

  const desk = play([tick(0), { type: "lost" }, { type: "lost" }]);
  assert.deepEqual(desk.effects, ["take-over", "present:專注中", "release"]);

  // Linked again: the pomodoro app takes over again from its latest state.
  const again = play([state(msg("longBreak"))], desk.view);
  assert.deepEqual(again.effects, ["take-over", "present:長休息"]);

  const hidden = play([tick(0), { type: "hidden", hidden: true }, { type: "lost" }]);
  assert.equal(hidden.view.hidden, true, "losing the link does not show a hidden pet");
});

test("collapsing does nothing unless the scene is full screen", () => {
  assert.deepEqual(play([{ type: "collapse" }]).effects, []);
  assert.deepEqual(play([tick(0), { type: "collapse" }]).effects, ["take-over", "present:專注中"]);
});

// ---- the pet's own features --------------------------------------------------------------------

test("while following the pet's own timer, cue, away and wake are off; the rest stays", () => {
  assert.deepEqual(ownFeatures(true), {
    cycle: false,
    cue: false,
    autoAway: false,
    wakeOnInput: false,
    stateMenu: false,
    awayMenu: false,
    reason: FOLLOW_REASON,
  });
  assert.deepEqual(ownFeatures(false), {
    cycle: true,
    cue: true,
    autoAway: true,
    wakeOnInput: true,
    stateMenu: true,
    awayMenu: true,
    reason: null,
  });
  assert.equal(FOLLOW_REASON, "正在跟著番茄鐘");
});

test("the cue is muted while following without touching the saved settings", () => {
  const saved = { focusMinutes: 50, restMinutes: 10, soundEnabled: true, soundVolumePercent: 80 };
  const muted = cueInEffect(saved, true);
  assert.equal(muted.soundEnabled, false);
  assert.equal(muted.soundVolumePercent, 80);
  assert.deepEqual(saved, { focusMinutes: 50, restMinutes: 10, soundEnabled: true, soundVolumePercent: 80 });
  assert.equal(cueInEffect(saved, false), saved);
});
