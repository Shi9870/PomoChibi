import { apngDurationMs, introPlacement } from "./startupIntro.ts";

// The exit animation: the creature waves from the C and shrinks away with
// the logo (Codex, app-outro). Played once, where the pet stands, when a pet
// the pomodoro app started quits; the app then ends on its last, empty
// frame, so the pet never flashes back. Without the file (it is optional),
// or if it is slow to load, the app quits at once.

/** Bundled with the page (public/intro), next to the opening. */
export const OUTRO_URL = "/intro/outro.apng";
/** Not ready by then, it is skipped rather than keep the app open. */
export const OUTRO_LOAD_LIMIT_MS = 2000;

type Deps = {
  scene: HTMLElement;
  image: HTMLImageElement;
  /** The pet as it is laid out now (hidden while the animation plays). */
  petRect(): DOMRect;
  fetch(url: string): Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;
  setTimeout(fn: () => void, ms: number): unknown;
};

export function createExitOutro({ scene, image, petRect, fetch, setTimeout }: Deps) {
  let playing: Promise<void> | null = null;
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  async function load(): Promise<number> {
    const response = await fetch(OUTRO_URL);
    if (!response.ok) throw new Error(`${OUTRO_URL}: ${response.status}`);
    const durationMs = apngDurationMs(new Uint8Array(await response.arrayBuffer()));
    if (durationMs === null) throw new Error(`${OUTRO_URL} is not an animated PNG`);
    return durationMs;
  }

  async function playOnce(): Promise<void> {
    try {
      const timeout = wait(OUTRO_LOAD_LIMIT_MS).then(() => {
        throw new Error("the exit animation took too long to load");
      });
      // Loaded in time, the limit's later failure is nobody's.
      timeout.catch(() => undefined);
      const durationMs = await Promise.race([load(), timeout]);
      image.src = OUTRO_URL;
      await Promise.race([image.decode(), timeout]);
      const { left, top, width, height } = introPlacement(petRect());
      Object.assign(image.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
      image.hidden = false;
      // The pet and its labels give way to the animation.
      scene.dataset.outro = "playing";
      await wait(durationMs);
    } catch (error) {
      console.warn("Exit animation skipped", error);
    }
  }

  return {
    /** Plays it once; resolves when it has played, or was given up. Asking again waits for the same one. */
    play(): Promise<void> {
      playing ??= playOnce();
      return playing;
    },
  };
}
