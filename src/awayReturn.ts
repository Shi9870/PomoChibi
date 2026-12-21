import type { AwayProfileId } from "./awayProfile";
import { loadSheet, type Pack, type PackAction } from "./pack.ts";
import type { DesktopMode } from "./types";

type ReturnSheet = { profile: AwayProfileId; action: PackAction; image: HTMLImageElement; size: number };

// Return art is optional. Decode only the current scene's sheet during away.
// Waking never waits for a fetch, the next loop boundary or the animation.
export function createAwayReturn(
  ctx: CanvasRenderingContext2D,
  getPack: () => Promise<Pack>,
  reducedMotion: () => boolean,
  onDone: () => void,
) {
  let ready: ReturnSheet | undefined;
  let generation = 0;
  let timer = 0;
  let playing: DesktopMode | null = null;

  function stop(): void {
    generation++;
    ready = undefined;
    window.clearTimeout(timer);
    timer = 0;
    playing = null;
    delete ctx.canvas.dataset.returning;
  }

  async function prepare(profile: AwayProfileId): Promise<void> {
    stop();
    // Motion preferences can change before wake. Decide whether to play then.
    const token = generation;
    try {
      const pack = await getPack();
      const action = pack.actions[`away-return@${profile}`];
      if (!action?.sheet || token !== generation) return;
      const image = await loadSheet(pack, action);
      if (token === generation) ready = { profile, action, image, size: pack.frameSize };
    } catch (error) {
      console.warn("Skipping unavailable return animation", error);
    }
  }

  function play(mode: DesktopMode): void {
    const sheet = ready;
    stop();
    if (!sheet || reducedMotion()) return;
    const { image, size, action, profile } = sheet;
    const { cells, columns } = action.sheet!;
    playing = mode;
    ctx.canvas.dataset.returning = profile;
    let index = 0;
    const tick = (): void => {
      if (index === cells.length) {
        stop();
        onDone();
        return;
      }
      const cell = cells[index];
      const { width, height } = ctx.canvas;
      ctx.clearRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, (cell % columns) * size, Math.floor(cell / columns) * size,
        size, size, 0, 0, width, height);
      timer = window.setTimeout(tick, action.frameMs[index++]);
    };
    tick();
  }

  return { prepare, play, stop, playing: () => playing };
}
