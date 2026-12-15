import type { Pack, PackAction, RestPlayback } from "./pack";

// What the desktop pet is doing. Reminder states combine when both are due.
export type DesktopState = "focus" | "rest" | "water" | "movement" | "water movement" | "hidden";
/** Loaded frames of each desktop action the pack has, by action id. */
export type DesktopFrames<T> = Record<string, T[]>;
export type DesktopPlayer = { play(state: DesktopState): void; stop(): void; nextRest?(): void };

type Step<T> = { frame: T; ms: number };
type PlayerOptions = { random?: () => number; reducedMotion?: () => boolean };

// The desktop actions of spec section 3. A pack only has to provide idle: a
// missing action falls back to idle, except walk-start, which is skipped.
const DESKTOP_ACTIONS = ["idle", "focus", "rest", "drink", "walk-start", "walk-loop"] as const;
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

/** Every action the desktop pet may play, in the pack's order. */
export function desktopActionIds(pack: Pack): string[] {
  const { repeat, playOnce } = restPlaybackOf(pack);
  const wanted = new Set<string>([...DESKTOP_ACTIONS, ...repeat, ...playOnce]);
  return Object.keys(pack.actions).filter((id) => wanted.has(id));
}

export const stateLabels: Record<DesktopState, string> = {
  focus: "專注閱讀中的小精靈",
  rest: "休息中的小精靈",
  water: "喝水中的小精靈",
  movement: "起身走動的小精靈",
  "water movement": "喝水後起身走動的小精靈",
  hidden: "",
};

function durations(pack: Pack, id: string): number[] {
  return action(pack, id).frameMs;
}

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
): Promise<DesktopFrames<T>> {
  const firstId = actionId(pack, "focus")!;
  const first = await Promise.all(pack.actions[firstId].frames.map(async (ref, index) => {
    const frame = await load(ref);
    if (index === 0) showFirst(frame);
    return frame;
  }));
  const others = desktopActionIds(pack).filter((id) => id !== firstId);
  const entries = await Promise.all(others.map(async (id) =>
    [id, await Promise.all(pack.actions[id].frames.map(load))] as const,
  ));
  return { ...Object.fromEntries(entries), [firstId]: first };
}

export const MIN_REMINDER_MS = 8000;
const REMINDER_ACTIONS: Partial<Record<DesktopState, string[]>> = {
  water: ["drink"],
  movement: ["walk-start", "walk-loop"],
  "water movement": ["drink", "walk-start", "walk-loop"],
};

// A reminder stays up for at least 8 s and long enough to play its actions once:
// water 8 s, movement 8 s, water + movement 12.8 s (drink 4.8 s, then walk 8 s).
// Temporary rule; a better way to combine reminders is still open (spec Q13).
export function reminderDurationMs(pack: Pack, state: DesktopState): number {
  const ids = REMINDER_ACTIONS[state] ?? [];
  const length = ids.reduce((sum, id) => sum + durations(pack, id).reduce((total, ms) => total + ms, 0), 0);
  return Math.max(MIN_REMINDER_MS, length);
}

export type RestChoice = { id: string; once: boolean; ms: number };

// Shuffle bag over the rest actions, never the same action twice in a row.
// Each action lasts at least its own length and otherwise a random 8–18 s:
// looping actions repeat for that time, play-once actions then sit on rest/00.
export function createRestPicker(pack: Pack, random: () => number = Math.random): () => RestChoice {
  const { repeat, playOnce, minMs, maxMs } = restPlaybackOf(pack);
  let bag: string[] = [];
  let current: string | null = null;
  return () => {
    if (bag.length === 0) bag = [...repeat, ...playOnce];
    const options = bag.filter((id) => id !== current);
    const pool = options.length > 0 ? options : bag;
    const id = pool[Math.floor(random() * pool.length)];
    bag.splice(bag.indexOf(id), 1);
    current = id;
    const length = durations(pack, id).reduce((sum, ms) => sum + ms, 0);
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
  { random = Math.random, reducedMotion = () => false }: PlayerOptions = {},
): DesktopPlayer {
  let state: DesktopState | null = null;
  let frameTimer = 0;
  let restTimer = 0;
  let pickRest = createRestPicker(pack, random);
  const restIdle = frameAt(pack, frames, restPlaybackOf(pack).afterOnce);

  function stop(): void {
    window.clearTimeout(frameTimer);
    window.clearTimeout(restTimer);
    frameTimer = 0;
    restTimer = 0;
  }

  // Plays the steps in order. With loopFrom it then repeats from that step;
  // without it the last frame (or `hold`) stays on screen.
  function playSteps(sequence: Step<T>[], loopFrom: number | null, hold?: T): void {
    window.clearTimeout(frameTimer);
    frameTimer = 0;
    if (reducedMotion()) {
      show(hold ?? sequence[0].frame);
      return;
    }
    let index = 0;
    const tick = (): void => {
      if (index === sequence.length) {
        frameTimer = 0;
        if (loopFrom === null) {
          if (hold !== undefined) show(hold);
          return;
        }
        index = loopFrom;
      }
      const step = sequence[index++];
      show(step.frame);
      frameTimer = window.setTimeout(tick, step.ms);
    };
    tick();
  }

  function nextRest(): void {
    if (reducedMotion()) {
      show(restIdle);
      return;
    }
    const { id, once, ms } = pickRest();
    playSteps(steps(pack, frames, id), once ? null : 0, once ? restIdle : undefined);
    restTimer = window.setTimeout(nextRest, ms);
  }

  function play(next: DesktopState): void {
    if (next === state) return;
    state = next;
    stop();
    if (next === "focus") {
      playSteps(steps(pack, frames, "focus"), 0);
    } else if (next === "rest") {
      pickRest = createRestPicker(pack, random);
      nextRest();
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
    ...(import.meta.env?.PROD ? {} : {
      nextRest(): void {
        if (state !== "rest" || reducedMotion()) return;
        stop();
        nextRest();
      },
    }),
    stop(): void {
      stop();
      state = null;
    },
  };
}
