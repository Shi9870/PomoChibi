import type { AwayProfileId } from "./awayProfile";
import { loadSheetArt, type SheetArt } from "./awayScenes.ts";
import type { Pack, PackAction } from "./pack.ts";

export type ReturnArt = SheetArt & { burntAction?: PackAction };

// The way back from away (away-return@<profile>) is optional art. The current
// scene's sheet is decoded while away, so waking never waits for a fetch; the
// away screen then plays it full size before the window shrinks back to the
// pet (awayFlow.ts). A sheet that is not ready yet is skipped.
export function createAwayReturn(getPack: () => Promise<Pack>, reducedMotion: () => boolean) {
  let ready: ReturnArt | undefined;
  let generation = 0;

  function stop(): void {
    generation++;
    ready = undefined;
  }

  async function prepare(profile: AwayProfileId): Promise<void> {
    stop();
    // Motion preferences can change before wake. Decide whether to play then.
    const token = generation;
    try {
      const pack = await getPack();
      const action = pack.actions[`away-return@${profile}`];
      if (!action?.sheet || token !== generation) return;
      const art = await loadSheetArt(pack, action);
      if (token !== generation) return;
      // Both servings share one image, notice masks and timing. Only the cells change.
      const burnt = pack.actions["return-cooking-pomo-burn"];
      if (profile === "cooking" && burnt?.sheet?.path === action.sheet.path &&
          burnt.sheet.columns === action.sheet.columns && burnt.sheet.rows === action.sheet.rows &&
          burnt.frames.length === action.frames.length) {
        ready = { ...art, burntAction: { ...action, frames: burnt.frames, sheet: burnt.sheet } };
      } else ready = art;
    } catch (error) {
      console.warn("Skipping unavailable return animation", error);
    }
  }

  /** The prepared return, once, or null to come back at once (none, or reduced motion). */
  function take(): ReturnArt | null {
    const art = ready;
    stop();
    return art && !reducedMotion() ? art : null;
  }

  return { prepare, take, stop };
}
