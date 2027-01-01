import type { CoverScene } from "./cityCover";

export function createSleeve(phase: number, scene: CoverScene): {
  art: HTMLCanvasElement;
  album?: { before?: HTMLCanvasElement; image: HTMLCanvasElement; progress: number };
  animate: ((context: CanvasRenderingContext2D, seconds: number) => void) | null;
};

/** Returns the tail's centreline and radii for grabbing the stylus. */
export function createVinylArt(
  canvas: HTMLCanvasElement,
  poses?: ImageBitmap[],
): (progress: number, angle: number, seconds: number, lift: number, sleeve: ReturnType<typeof createSleeve>) => [number, number, number][];
