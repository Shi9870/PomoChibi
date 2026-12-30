import type { AwayProfileId } from "./awayProfile";
import { SCENE_KEY_FRAMES } from "./awayScenes.ts";
import { loadSheet, type Pack, type PackAction } from "./pack.ts";

// The pictures on the away scene cards (設定 › 暫離情境): one frame of each
// scene, cut from the pack's own sprite sheet, so no extra art is needed.
const THUMBNAIL_FRAMES: Record<AwayProfileId, { action: string; frame: number }> = {
  default: { action: "away-hold", frame: 0 }, // holding the sign
  bathing: { action: "away-hold@bathing", frame: SCENE_KEY_FRAMES.bathing },
  eating: { action: "away-hold@eating", frame: SCENE_KEY_FRAMES.eating },
  cooking: { action: "away-hold@cooking", frame: SCENE_KEY_FRAMES.cooking },
  meeting: { action: "away-hold@meeting", frame: SCENE_KEY_FRAMES.meeting },
  toilet: { action: "away-hold@toilet", frame: SCENE_KEY_FRAMES.toilet },
};

export type ThumbnailSource = { action: PackAction; x: number; y: number; size: number };

/** Where a scene's card picture sits in its sheet; null if the pack has no such scene. */
export function thumbnailSource(pack: Pack, profile: AwayProfileId): ThumbnailSource | null {
  const { action: id, frame } = THUMBNAIL_FRAMES[profile];
  const action = pack.actions[id];
  if (!action?.sheet) return null;
  const { cells, columns } = action.sheet;
  const cell = cells[Math.min(frame, cells.length - 1)];
  const size = pack.frameSize;
  return { action, x: (cell % columns) * size, y: Math.floor(cell / columns) * size, size };
}

/** Draws a scene's card picture; a pack without the scene leaves the card blank. */
export async function drawSceneThumbnail(pack: Pack, profile: AwayProfileId, canvas: HTMLCanvasElement): Promise<void> {
  const source = thumbnailSource(pack, profile);
  if (!source) return;
  const sheet = await loadSheet(pack, source.action);
  const { x, y, size } = source;
  canvas.width = canvas.height = size;
  canvas.getContext("2d")?.drawImage(sheet, x, y, size, size, 0, 0, size, size);
}
