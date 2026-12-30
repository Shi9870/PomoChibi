import { restPlaybackFor } from "./follow.ts";
import type { Pack, PackAction, RestPlayback } from "./pack";
import type { ReminderId } from "./types";

// What the desktop pet is doing. Reminder states combine when both are due.
// While following the pomodoro app (follow.ts) there are also its pause, its
// short and long breaks (resting without the game), and away on the desktop:
// waiting, checking the time once it is up, and the wave on coming back.
export type DesktopState =
  | "focus"
  | "rest"
  | "game"
  | "water"
  | "movement"
  | "water movement"
  | "paused"
  | "rest-short"
  | "rest-long"
  | "away-desk"
  | "away-desk-overdue"
  | "away-return"
  | "hidden";
/** Loaded frames of each desktop action the pack has, by action id. */
export type DesktopFrames<T> = Record<string, T[]>;
export type RestPreview = "rest-plane" | "rest-stretch" | "game-duo" | "rest-nap";
export type DesktopPlayer = {
  play(state: DesktopState): void;
  stop(): void;
  /** How long until the state last asked for starts: the props still being put away. */
  delayMs(): number;
  nextRest?(): void;
  previewRest?(id: RestPreview): void;
  /** Developer menu: during 遊戲中, play a variation at the end of this round of the game. */
  nextGameVariation?(): void;
};

type Step<T> = { frame: T; ms: number };
type PlayerOptions = {
  random?: () => number;
  onStop?: () => void;
  reducedMotion?: () => boolean;
  /** away-return has played through, or had nothing to play. Not called when it was cut short. */
  onAwayReturned?: () => void;
};

// 遊戲中 (the game state, not the game in the rest rotation) loops rest-game
// with its start and end, and every 20–60 s puts in one of these variations.
// Each starts and ends on rest-game's first frame, so it goes in between two
// rounds of the loop. A pack may have any of them, or none.
export const GAME_ACTION = "rest-game";
export const GAME_VARIATIONS = ["game-cheer", "game-frustrated", "game-lean", "game-neck", "game-focus"] as const;
export const GAME_VARIATION_MS = { min: 20_000, max: 60_000 };

// The desktop actions of spec section 3. A pack only has to provide idle: a
// missing action falls back to idle, except walk-start, which is skipped.
const DESKTOP_ACTIONS = ["rest-nap", "game-duo", "idle", "focus", "rest", "drink", "walk-start", "walk-loop"] as const;
// Only while following, and optional: without paused the pet holds its first
// focus frame; without away-desktop it stands (idle); without the overdue
// look it keeps waiting; without the return it comes back at once.
const FOLLOW_ACTIONS = ["paused", "away-desktop", "away-desktop-overdue", "away-return-desktop"] as const;
const NO_ACTION: PackAction = { frames: [], frameMs: [], loop: false, signFrom: 0 };
const DEFAULT_REST: Omit<RestPlayback, "repeat" | "afterOnce"> = { minMs: 8000, maxMs: 18000, playOnce: [] };

/** The id whose frames play for a desktop action, after fallbacks. */
function actionId(pack: Pack, id: string): string | null {
  if (id in pack.actions) return id;
  return id === "walk-start" ? null : "idle";
}

function action(pack: Pack, id: string): PackAction {
  const resolved = actionId(pack, id);
  return resolved === null ? NO_ACTION : pack.actions[resolved];
}

/** How resting plays: the pack's rest rotation, or its rest (or idle) action on a loop. */
function restPlaybackOf(pack: Pack): RestPlayback {
  if (pack.restPlayback) return pack.restPlayback;
  const rest = actionId(pack, "rest")!;
  return { ...DEFAULT_REST, repeat: [rest], afterOnce: pack.actions[rest].frames[0] };
}

/** Every action the desktop pet may play (with their start and end actions), in the pack's order. */
export function desktopActionIds(pack: Pack): string[] {
  const { repeat, playOnce } = restPlaybackOf(pack);
  const wanted = new Set<string>([...DESKTOP_ACTIONS, ...repeat, ...playOnce, GAME_ACTION, ...GAME_VARIATIONS, ...FOLLOW_ACTIONS]);
  for (const id of [...wanted]) {
    const { start, end } = pack.actions[id] ?? {};
    if (start) wanted.add(start);
    if (end) wanted.add(end);
  }
  return Object.keys(pack.actions).filter((id) => wanted.has(id));
}

export const stateLabels: Record<DesktopState, string> = {
  focus: "專注閱讀中的小精靈",
  rest: "休息中的小精靈",
  game: "打遊戲中的小精靈",
  water: "喝水中的小精靈",
  movement: "起身走動的小精靈",
  "water movement": "喝水後起身走動的小精靈",
  paused: "托腮暫停的小精靈",
  "rest-short": "休息中的小精靈",
  "rest-long": "休息中的小精靈",
  "away-desk": "等主人回來的小精靈",
  "away-desk-overdue": "看著錶等主人回來的小精靈",
  "away-return": "揮手迎接主人回來的小精靈",
  hidden: "",
};

function durations(pack: Pack, id: string): number[] {
  return action(pack, id).frameMs;
}

const totalMs = (pack: Pack, id: string | undefined): number =>
  id === undefined ? 0 : durations(pack, id).reduce((sum, ms) => sum + ms, 0);

function steps<T>(pack: Pack, frames: DesktopFrames<T>, id: string): Step<T>[] {
  const resolved = actionId(pack, id);
  if (resolved === null) return [];
  const ms = durations(pack, resolved);
  return frames[resolved].map((frame, index) => ({ frame, ms: ms[index] }));
}

// "rest/00.png" -> the matching loaded frame, shown when a play-once rest action ends.
function frameAt<T>(pack: Pack, frames: DesktopFrames<T>, ref: string): T {
  for (const id of Object.keys(frames)) {
    const index = pack.actions[id].frames.indexOf(ref);
    if (index >= 0) return frames[id][index];
  }
  return frames.idle[0];
}

// Show the initial pose as soon as it decodes. Reuse it in the animation,
// and keep the rest of the pack out of the first batch of image requests.
export async function loadDesktopFrames<T>(
  pack: Pack,
  load: (ref: string) => Promise<T>,
  showFirst: (frame: T) => void,
  firstState: "focus" | "rest" = "focus",
): Promise<DesktopFrames<T>> {
  const firstId = actionId(pack, firstState)!;
  const first = await Promise.all(pack.actions[firstId].frames.map(async (ref, index) => {
    const frame = await load(ref);
    if (index === 0) showFirst(frame);
    return frame;
  }));
  const others = desktopActionIds(pack).filter((id) => id !== firstId);
  const frames: DesktopFrames<T> = { [firstId]: first };
  const pending = others.flatMap(id => {
    frames[id] = [];
    return pack.actions[id].frames.map((ref, index) => ({ id, ref, index }));
  });
  // Leave the renderer time to display the intro between batches.
  const batchSize = 8;
  for (let i = 0; i < pending.length; i += batchSize) {
    await new Promise(resolve => setTimeout(resolve, 12));
    await Promise.all(pending.slice(i, i + batchSize).map(async ({ id, ref, index }) => {
      frames[id][index] = await load(ref);
    }));
  }
  return frames;
}

export const MIN_REMINDER_MS = 8000;
const REMINDER_ACTIONS: Partial<Record<DesktopState, string[]>> = {
  water: ["drink"],
  movement: ["walk-start", "walk-loop"],
  "water movement": ["drink", "walk-start", "walk-loop"],
};

const actionMs = (pack: Pack, id: string): number => durations(pack, id).reduce((total, ms) => total + ms, 0);

export type ReminderTiming = {
  /** How long the reminder stays up. */
  totalMs: number;
  /** When each reminder's own action has played through, from when it showed. */
  doneAfterMs: Partial<Record<ReminderId, number>>;
};

// A reminder stays up for at least 8 s and long enough to play its actions
// once, after `leadMs` of putting props away: water 8 s, movement 8 s, water
// + movement 12.8 s (drink 4.8 s, then walk 8 s). Water is done once the
// drink has played; movement once the walk has started and looped once.
export function reminderTiming(pack: Pack, state: DesktopState, leadMs = 0): ReminderTiming {
  const ids = REMINDER_ACTIONS[state] ?? [];
  const doneAfterMs: Partial<Record<ReminderId, number>> = {};
  let elapsed = leadMs;
  if (ids.includes("drink")) {
    elapsed += actionMs(pack, "drink");
    doneAfterMs.water = elapsed;
  }
  if (ids.includes("walk-loop")) {
    elapsed += actionMs(pack, "walk-start") + actionMs(pack, "walk-loop");
    doneAfterMs.movement = elapsed;
  }
  return { totalMs: Math.max(MIN_REMINDER_MS, elapsed), doneAfterMs };
}

export function reminderDurationMs(pack: Pack, state: DesktopState): number {
  return reminderTiming(pack, state).totalMs;
}

const isReminder = (state: DesktopState | null): boolean =>
  state === "water" || state === "movement" || state === "water movement";
/** States that may have the game's props out. */
const hasProps = (state: DesktopState | null): boolean =>
  state === "rest" || state === "rest-short" || state === "rest-long" || state === "game";
const isRest = (state: DesktopState): state is "rest" | "rest-short" | "rest-long" =>
  state === "rest" || state === "rest-short" || state === "rest-long";

/** Picks the next game variation at random, never the one just played. */
export function createVariationPicker(ids: readonly string[], random: () => number = Math.random): () => string | null {
  let last: string | null = null;
  return () => {
    if (ids.length === 0) return null;
    const pool = ids.length > 1 ? ids.filter((id) => id !== last) : ids;
    last = pool[Math.floor(random() * pool.length)];
    return last;
  };
}

export type RestChoice = { id: string; once: boolean; ms: number };

// Shuffle bag over the rest actions, never the same action twice in a row.
// Each action lasts at least its own length (with its start and end) and
// otherwise a random 8–18 s: looping actions repeat for that time, play-once
// actions then sit on rest/00.
export function createRestPicker(
  pack: Pack,
  random: () => number = Math.random,
  playback: RestPlayback = restPlaybackOf(pack),
): () => RestChoice {
  const { repeat, playOnce, minMs, maxMs } = playback;
  let bag: string[] = [];
  let current: string | null = null;
  return () => {
    if (bag.length === 0) bag = [...repeat, ...playOnce];
    const options = bag.filter((id) => id !== current);
    const pool = options.length > 0 ? options : bag;
    const id = pool[Math.floor(random() * pool.length)];
    bag.splice(bag.indexOf(id), 1);
    current = id;
    const { start, end } = pack.actions[id];
    const length = totalMs(pack, start) + totalMs(pack, id) + totalMs(pack, end);
    return { id, once: playOnce.includes(id), ms: Math.max(length, minMs + random() * (maxMs - minMs)) };
  };
}

// One timer drives the frames; resting also has a second timer that picks the
// next rest action. Replaying the current state is a no-op, so callers can ask
// for the state on every render without restarting the animation.
export function createDesktopPlayer<T>(
  pack: Pack,
  frames: DesktopFrames<T>,
  show: (frame: T) => void,
  { random = Math.random, reducedMotion = () => false, onStop, onAwayReturned }: PlayerOptions = {},
): DesktopPlayer {
  let state: DesktopState | null = null;
  let frameTimer = 0;
  let restTimer = 0;
  let pickRest = createRestPicker(pack, random);
  const restIdle = frameAt(pack, frames, restPlaybackOf(pack).afterOnce);
  // A looping rest action with an end action: its end, while the loop plays.
  let pendingEnd: Step<T>[] | null = null;
  // Set once the loop should stop at its next boundary (so the end starts from
  // the loop's last frame), and cleared when that happens.
  let finishLoop: (() => void) | null = null;
  // While a rest action with props (a start and an end, like the game) plays:
  // its start and end, and whether the end (or, in 遊戲中, a variation) is
  // playing. With the step on screen, a reminder can have the props put away
  // from where they are.
  let props: { intro: Step<T>[]; outro: Step<T>[]; ending: boolean; varying?: boolean } | null = null;
  const variations = GAME_VARIATIONS.filter((id) => id in pack.actions && id in frames);
  const pickVariation = createVariationPicker(variations, random);
  let shownIndex = 0;
  // Putting props away before a reminder's action: when that will be done.
  let putAwayUntil = 0;

  function stop(): void {
    onStop?.();
    window.clearTimeout(frameTimer);
    window.clearTimeout(restTimer);
    frameTimer = 0;
    restTimer = 0;
    pendingEnd = null;
    finishLoop = null;
    props = null;
    putAwayUntil = 0;
  }

  // Plays the steps in order, from `from`. With loopFrom it then repeats from
  // that step; without it the last frame (or `hold`) stays on screen, then onDone runs.
  function playSteps(sequence: Step<T>[], loopFrom: number | null, hold?: T, onDone?: () => void, from = 0): void {
    window.clearTimeout(frameTimer);
    frameTimer = 0;
    if (reducedMotion()) {
      show(hold ?? sequence[0].frame);
      return;
    }
    let index = from;
    const tick = (): void => {
      if (index === sequence.length) {
        frameTimer = 0;
        if (loopFrom === null) {
          if (hold !== undefined) show(hold);
          onDone?.();
          return;
        }
        if (finishLoop) {
          const finish = finishLoop;
          finishLoop = null;
          finish();
          return;
        }
        index = loopFrom;
      }
      shownIndex = index;
      const step = sequence[index++];
      show(step.frame);
      frameTimer = window.setTimeout(tick, step.ms);
    };
    tick();
  }

  // The joint game clip starts with the console already in hand. Keep the
  // normal intro and outro so reminders can still put the props away.
  function playGameDuo(): void {
    const { start, end } = pack.actions[GAME_ACTION];
    const intro = start ? steps(pack, frames, start) : [];
    const outro = end ? steps(pack, frames, end) : [];
    props = { intro, outro, ending: false };
    playSteps([...intro, ...steps(pack, frames, "game-duo")], null, undefined, () => {
      if (outro.length === 0) return nextRest();
      if (props) props.ending = true;
      playSteps(outro, null, undefined, nextRest);
    });
  }

  function nextRest(): void {
    if (reducedMotion()) {
      show(restIdle);
      return;
    }
    props = null;
    const { id, once, ms } = pickRest();
    const { start, end } = pack.actions[id];
    const intro = start ? steps(pack, frames, start) : [];
    const outro = end ? steps(pack, frames, end) : [];
    if (id === GAME_ACTION && hasArt("game-duo")) return playGameDuo();
    const nap = state === "rest" && id === "rest" && hasArt("rest-nap");
    const body = steps(pack, frames, nap ? "rest-nap" : id);
    if (once || nap) {
      // Timer drift must not cut off the landing. Wait for both the rest
      // slot and the final frame before moving on.
      let waiting = true;
      const finished = () => {
        if (waiting) waiting = false;
        else nextRest();
      };
      playSteps([...intro, ...body, ...outro], null, restIdle, finished);
      restTimer = window.setTimeout(finished, ms);
    } else if (outro.length === 0) {
      playSteps([...intro, ...body], intro.length);
      restTimer = window.setTimeout(nextRest, ms);
    } else {
      // The start plays once, then the body loops. When time is up the loop
      // finishes its round, the end plays, and only then the next action starts.
      playSteps([...intro, ...body], intro.length);
      pendingEnd = outro;
      props = { intro, outro, ending: false };
      restTimer = window.setTimeout(endRest, Math.max(0, ms - totalMs(pack, end)));
    }
  }

  // The steps that put the props away from where they are now: the start
  // played back to its first frame, the whole end, or the rest of the end.
  // An end that is under way is not played again.
  function putAwaySteps(): Step<T>[] {
    if (!props) return [];
    if (props.ending) return props.outro.slice(shownIndex + 1);
    if (props.varying) return props.outro;
    if (shownIndex < props.intro.length) return props.intro.slice(0, shownIndex).reverse();
    return props.outro;
  }

  function endRest(): void {
    const outro = pendingEnd;
    window.clearTimeout(restTimer);
    restTimer = 0;
    pendingEnd = null;
    if (!outro) return;
    finishLoop = () => {
      if (props) props.ending = true;
      playSteps(outro, null, undefined, nextRest);
    };
  }

  // 遊戲中: the start, then the game on a loop with a variation now and then.
  function startGame(): void {
    if (!(GAME_ACTION in pack.actions) || !(GAME_ACTION in frames)) {
      start("rest");
      return;
    }
    const { start: startId, end } = pack.actions[GAME_ACTION];
    const intro = startId ? steps(pack, frames, startId) : [];
    const outro = end ? steps(pack, frames, end) : [];
    const body = steps(pack, frames, GAME_ACTION);
    const duo = hasArt("game-duo") ? steps(pack, frames, "game-duo") : [];
    const round = [...intro, ...duo, ...body];
    const loopStart = intro.length + duo.length;
    props = { intro, outro, ending: false };
    playSteps(round, loopStart, body[0].frame);
    if (reducedMotion()) return;

    const queueVariation = (): void => {
      if (variations.length === 0) return;
      const { min, max } = GAME_VARIATION_MS;
      restTimer = window.setTimeout(varyNext, min + random() * (max - min));
    };
    // At the end of this round of the loop, play one variation, then loop again.
    function varyNext(): void {
      window.clearTimeout(restTimer);
      restTimer = 0;
      finishLoop = () => {
        const id = pickVariation();
        if (!id || !props) return;
        props.varying = true;
        playSteps(steps(pack, frames, id), null, undefined, () => {
          if (props) props.varying = false;
          playSteps(round, loopStart, body[0].frame, undefined, loopStart);
          queueVariation();
        });
      };
    }
    gameVariationNow = varyNext;
    queueVariation();
  }
  let gameVariationNow: (() => void) | null = null;

  const hasArt = (id: string): boolean => id in pack.actions && id in frames;

  // The pause: chin in hand after its start, on a loop. A pack without it
  // holds the first focus frame: at the desk, not reading.
  function startPaused(): void {
    if (!("paused" in pack.actions) || !("paused" in frames)) {
      playSteps(steps(pack, frames, "focus").slice(0, 1), null);
      return;
    }
    const { start: startId, end } = pack.actions.paused;
    const intro = startId && startId in frames ? steps(pack, frames, startId) : [];
    const outro = end && end in frames ? steps(pack, frames, end) : [];
    const body = steps(pack, frames, "paused");
    props = { intro, outro, ending: false };
    playSteps([...intro, ...body], intro.length, body[0].frame);
  }

  function play(next: DesktopState): void {
    if (next === state) return;
    const previous = state;
    state = next;
    // Already putting props away for a reminder: a changed reminder just
    // waits for the same props.
    if (putAwayUntil !== 0 && isReminder(next)) return;
    // A reminder during the game has the props put away first, and so does
    // leaving 遊戲中 for rest. Leaving the pause (chin in hand) plays its end,
    // or its start backwards if that is still playing. Anything else (a mode
    // change, away, hiding) starts at once.
    const tidy = (hasProps(previous) && isReminder(next)) || (previous === "game" && next === "rest") ||
      previous === "paused";
    const putAway = tidy && !reducedMotion() ? putAwaySteps() : [];
    stop();
    if (putAway.length > 0) {
      putAwayUntil = performance.now() + putAway.reduce((sum, step) => sum + step.ms, 0);
      playSteps(putAway, null, undefined, () => {
        putAwayUntil = 0;
        if (state) start(state);
      });
      return;
    }
    start(next);
  }

  function start(next: DesktopState): void {
    if (next === "focus") {
      playSteps(steps(pack, frames, "focus"), 0);
    } else if (isRest(next)) {
      const playback = restPlaybackOf(pack);
      const flavor = next === "rest-short" ? "short" : next === "rest-long" ? "long" : "free";
      pickRest = createRestPicker(pack, random, restPlaybackFor(playback, flavor, GAME_ACTION));
      nextRest();
    } else if (next === "paused") {
      startPaused();
    } else if (next === "away-desk") {
      // One standing frame, held.
      playSteps(steps(pack, frames, "away-desktop"), null);
    } else if (next === "away-desk-overdue") {
      // Checks the time on a loop; still, or without the art, it keeps waiting.
      if (reducedMotion() || !hasArt("away-desktop-overdue")) start("away-desk");
      else playSteps(steps(pack, frames, "away-desktop-overdue"), 0);
    } else if (next === "away-return") {
      // Waves once, then the caller shows what comes next.
      if (reducedMotion() || !hasArt("away-return-desktop")) onAwayReturned?.();
      else playSteps(steps(pack, frames, "away-return-desktop"), null, undefined, () => onAwayReturned?.());
    } else if (next === "game") {
      startGame();
    } else if (next === "water") {
      playSteps(steps(pack, frames, "drink"), null);
    } else if (next === "movement" || next === "water movement") {
      const lead = next === "water movement" ? steps(pack, frames, "drink") : [];
      const start = [...lead, ...steps(pack, frames, "walk-start")];
      playSteps([...start, ...steps(pack, frames, "walk-loop")], start.length);
    }
  }

  return {
    play,
    delayMs: () => (putAwayUntil === 0 ? 0 : Math.max(0, putAwayUntil - performance.now())),
    ...(import.meta.env?.PROD ? {} : {
      nextRest(): void {
        if (state !== "rest" || reducedMotion()) return;
        // An action with an end still puts its props away first.
        if (pendingEnd) {
          endRest();
          return;
        }
        if (finishLoop || props?.ending) return; // already ending
        stop();
        nextRest();
      },
      previewRest(id: RestPreview): void {
        if (state !== "rest" || reducedMotion() || !hasArt(id)) return;
        stop();
        if (id === "game-duo" && hasArt(GAME_ACTION)) return playGameDuo();
        playSteps(steps(pack, frames, id), null, restIdle, nextRest);
      },
      nextGameVariation(): void {
        if (state === "game" && props && !props.varying && !finishLoop) gameVariationNow?.();
      },
    }),
    stop(): void {
      stop();
      state = null;
    },
  };
}
