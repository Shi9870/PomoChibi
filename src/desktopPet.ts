import pack from "./desktopPet.json" with { type: "json" };

export type DesktopActionId = keyof typeof pack.actions;
// What the desktop pet is doing. Reminder states combine when both are due.
export type DesktopState = "focus" | "rest" | "water" | "movement" | "water movement" | "hidden";
export type DesktopFrames<T> = Record<DesktopActionId, T[]>;
export type DesktopPlayer = { play(state: DesktopState): void; stop(): void; nextRest?(): void };

type Step<T> = { frame: T; ms: number };
type PlayerOptions = { random?: () => number; reducedMotion?: () => boolean };

const { frameSize, actions, restPlayback } = pack;
export { frameSize };

export const stateLabels: Record<DesktopState, string> = {
  focus: "專注閱讀中的小精靈",
  rest: "休息中的小精靈",
  water: "喝水中的小精靈",
  movement: "起身走動的小精靈",
  "water movement": "喝水後起身走動的小精靈",
  hidden: "",
};

function durations(id: DesktopActionId): number[] {
  const { frames, frameMs } = actions[id];
  return frames.map((_, index) => (Array.isArray(frameMs) ? frameMs[index] : frameMs));
}

function steps<T>(frames: DesktopFrames<T>, id: DesktopActionId): Step<T>[] {
  const ms = durations(id);
  return frames[id].map((frame, index) => ({ frame, ms: ms[index] }));
}

// "rest/00.png" -> the matching loaded frame, shown when a play-once rest action ends.
function frameAt<T>(frames: DesktopFrames<T>, path: string): T {
  for (const id of Object.keys(actions) as DesktopActionId[]) {
    const index = (actions[id].frames as string[]).indexOf(path);
    if (index >= 0) return frames[id][index];
  }
  return frames.idle[0];
}

export async function loadDesktopFrame(path: string): Promise<ImageBitmap> {
  const image = new Image();
  image.src = `/assets/desktop/${path}`;
  await image.decode();
  if (image.naturalWidth !== frameSize || image.naturalHeight !== frameSize) {
    throw new Error(`Unexpected desktop frame size: ${path}`);
  }
  return createImageBitmap(image);
}

// Show the initial pose as soon as it decodes. Reuse it in the animation,
// and keep the rest of the pack out of the first batch of image requests.
export async function loadDesktopFrames<T>(
  load: (path: string) => Promise<T>,
  showFirst: (frame: T) => void,
): Promise<DesktopFrames<T>> {
  const focus = await Promise.all(actions.focus.frames.map(async (path, index) => {
    const frame = await load(path);
    if (index === 0) showFirst(frame);
    return frame;
  }));
  const others = (Object.keys(actions) as DesktopActionId[]).filter((id) => id !== "focus");
  const entries = await Promise.all(others.map(async (id) =>
    [id, await Promise.all(actions[id].frames.map(load))] as const,
  ));
  return { ...Object.fromEntries(entries), focus } as DesktopFrames<T>;
}

const MIN_REMINDER_MS = 8000;
const REMINDER_ACTIONS: Partial<Record<DesktopState, DesktopActionId[]>> = {
  water: ["drink"],
  movement: ["walk-start", "walk-loop"],
  "water movement": ["drink", "walk-start", "walk-loop"],
};

// A reminder stays up for at least 8 s and long enough to play its actions once:
// water 8 s, movement 8 s, water + movement 12.8 s (drink 4.8 s, then walk 8 s).
// Temporary rule; a better way to combine reminders is still open (spec Q13).
export function reminderDurationMs(state: DesktopState): number {
  const ids = REMINDER_ACTIONS[state] ?? [];
  const length = ids.reduce((sum, id) => sum + durations(id).reduce((total, ms) => total + ms, 0), 0);
  return Math.max(MIN_REMINDER_MS, length);
}

export type RestChoice ={ id: DesktopActionId; once: boolean; ms: number };

// Shuffle bag over the rest actions, never the same action twice in a row.
// Each action lasts at least its own length and otherwise a random 8–18 s:
// looping actions repeat for that time, play-once actions then sit on rest/00.
export function createRestPicker(random: () => number = Math.random): () => RestChoice {
  const repeat = restPlayback.repeat as DesktopActionId[];
  const playOnce = restPlayback.playOnce as DesktopActionId[];
  const { minMs, maxMs } = restPlayback;
  let bag: DesktopActionId[] = [];
  let current: DesktopActionId | null = null;
  return () => {
    if (bag.length === 0) bag = [...repeat, ...playOnce];
    const options = bag.filter((id) => id !== current);
    const pool = options.length > 0 ? options : bag;
    const id = pool[Math.floor(random() * pool.length)];
    bag.splice(bag.indexOf(id), 1);
    current = id;
    const length = durations(id).reduce((sum, ms) => sum + ms, 0);
    return { id, once: playOnce.includes(id), ms: Math.max(length, minMs + random() * (maxMs - minMs)) };
  };
}

// One timer drives the frames; resting also has a second timer that picks the
// next rest action. Replaying the current state is a no-op, so callers can ask
// for the state on every render without restarting the animation.
export function createDesktopPlayer<T>(
  frames: DesktopFrames<T>,
  show: (frame: T) => void,
  { random = Math.random, reducedMotion = () => false }: PlayerOptions = {},
): DesktopPlayer {
  let state: DesktopState | null = null;
  let frameTimer = 0;
  let restTimer = 0;
  let pickRest = createRestPicker(random);
  const restIdle = frameAt(frames, restPlayback.afterOnce);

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
    playSteps(steps(frames, id), once ? null : 0, once ? restIdle : undefined);
    restTimer = window.setTimeout(nextRest, ms);
  }

  function play(next: DesktopState): void {
    if (next === state) return;
    state = next;
    stop();
    if (next === "focus") {
      playSteps(steps(frames, "focus"), 0);
    } else if (next === "rest") {
      pickRest = createRestPicker(random);
      nextRest();
    } else if (next === "water") {
      playSteps(steps(frames, "drink"), null);
    } else if (next === "movement" || next === "water movement") {
      const lead = next === "water movement" ? steps(frames, "drink") : [];
      const start = [...lead, ...steps(frames, "walk-start")];
      playSteps([...start, ...steps(frames, "walk-loop")], start.length);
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
