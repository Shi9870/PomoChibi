/** V3 sprite rig. Coordinates use native 128px sprite units, time is in seconds. */
export function createDragArt(
  ctx: CanvasRenderingContext2D,
  idle: ImageBitmap,
  kind: 1 | 2,
): {
  move(dx: number, dy: number): void;
  drop(): void;
  chute: boolean;
  tick(dt: number): { hop: number; open: number; drift: number; coast: number; done: boolean };
};
