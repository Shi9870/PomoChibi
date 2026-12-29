export function createClickArt(
  context: CanvasRenderingContext2D,
  rest: ImageBitmap,
  study: ImageBitmap,
  focus: boolean,
  who: 1 | 2,
  multi: boolean,
  look: number,
): (seconds: number) => boolean;
