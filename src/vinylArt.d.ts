/** Returns the tail's centreline and radii for grabbing the stylus. */
export function createVinylArt(
  canvas: HTMLCanvasElement,
): (progress: number, angle: number, seconds: number, lift: number) => [number, number, number][];
