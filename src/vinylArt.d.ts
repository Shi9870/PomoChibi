export function createCitySleeve(phase: number): HTMLCanvasElement;

/** Returns the tail's centreline and radii for grabbing the stylus. */
export function createVinylArt(
  canvas: HTMLCanvasElement,
): (progress: number, angle: number, seconds: number, lift: number, art: HTMLCanvasElement) => [number, number, number][];
