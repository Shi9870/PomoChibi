import { loadSheet, PackError, type Pack, type PackAction, type Rect } from "./pack.ts";

// The built-in away situations. Each one replaces the default away animation
// with the pack's `away-hold@<id>` action (spec Q8), drawn straight from its
// sprite sheet.
export type SceneId = "bathing" | "eating" | "cooking";
export const sceneNotes: Record<SceneId, string> = {
  bathing: "淋浴後拉上浴簾，貼上「在洗澡非禮勿視」並停留。",
  eating: "循環播放吃飯、換碗的動作，不顯示牌子。",
  cooking: "循環播放煎蛋、裝盤的動作，不顯示牌子。",
};

/** A frame that shows what each scene is about: the card picture in the settings. */
export const SCENE_KEY_FRAMES: Record<SceneId, number> = {
  bathing: 25, // in the shower
  eating: 23, // eating from the bowl
  cooking: 23, // the egg in the pan
};

/**
 * The frame to hold when the system asks for reduced motion: the end of a
 * scene that plays once (bathing ends with the notice up), else the key frame.
 */
export function sceneStillFrame(id: SceneId, action: PackAction): number {
  const last = action.frames.length - 1;
  return action.loop ? Math.min(SCENE_KEY_FRAMES[id], last) : last;
}

const NOTICE_COLOR = "#491e0d";

type Notice = { rect: Rect; clip: Path2D };
export type AwayScene = {
  id: SceneId;
  action: PackAction;
  frameSize: number;
  sheet: CanvasImageSource;
  notices: Map<number, Notice>;
};

export function sceneAction(pack: Pack, id: SceneId): PackAction | undefined {
  return pack.actions[`away-hold@${id}`];
}

function cellOrigin(scene: Pick<AwayScene, "action" | "frameSize">, frame: number): [number, number] {
  const { columns, cells } = scene.action.sheet!;
  const cell = cells[frame];
  return [(cell % columns) * scene.frameSize, Math.floor(cell / columns) * scene.frameSize];
}

// Read just the original cells once. Clip the text to the paper so the moving
// hand stays in front of it, including when the paper is partly offscreen.
function paperMasks(scene: Omit<AwayScene, "notices">): Map<number, Notice> {
  const masks = new Map<number, Notice>();
  const notice = scene.action.notice;
  if (!notice) return masks;
  const size = scene.frameSize;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  for (const [frame, rect] of notice.rects) {
    const { x, y, w, h } = rect;
    const [left, top] = cellOrigin(scene, frame);
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(scene.sheet, -left, -top);
    const { data } = ctx.getImageData(x, y, w, h);
    const clip = new Path2D();
    for (let row = 0; row < h; row++) {
      let start = -1;
      for (let col = 0; col <= w; col++) {
        const p = (row * w + col) * 4;
        const paper = col < w && data[p + 3] === 255 &&
          ((data[p] << 16) | (data[p + 1] << 8) | data[p + 2]) === notice.paperColor;
        if (paper && start < 0) start = col;
        if (!paper && start >= 0) {
          clip.rect(x + start, y + row, col - start, 1);
          start = -1;
        }
      }
    }
    masks.set(frame, { rect, clip });
  }
  return masks;
}

export async function loadScene(pack: Pack, id: SceneId): Promise<AwayScene> {
  const action = sceneAction(pack, id);
  if (!action?.sheet) throw new PackError([`素材包沒有 away-hold@${id} 的 Sprite Sheet`]);
  const sheet = await loadSheet(pack, action);
  const scene = { id, action, frameSize: pack.frameSize, sheet };
  return { ...scene, notices: paperMasks(scene) };
}

export function drawScene(ctx: CanvasRenderingContext2D, scene: AwayScene, frame: number): void {
  const { frameSize } = scene;
  const size = ctx.canvas.width;
  const [left, top] = cellOrigin(scene, frame);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(scene.sheet, left, top, frameSize, frameSize, 0, 0, size, size);

  const notice = scene.notices.get(frame);
  if (!notice) return;
  const { x, y, w, h } = notice.rect;
  ctx.save();
  ctx.scale(size / frameSize, size / frameSize);
  ctx.clip(notice.clip);
  ctx.fillStyle = NOTICE_COLOR;
  ctx.font = 'bold 10px "Microsoft JhengHei", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(scene.action.notice!.text, x + w / 2, y + h / 2, w);
  ctx.restore();
}

// Loops, or plays once and stays on the last frame (spec section 3). A held
// frame has no outstanding timer. Resizes redraw the current frame without
// touching this clock.
export function playScene(action: PackAction, show: (frame: number) => void): () => void {
  const { frameMs, loop } = action;
  let timer = 0;
  let frame = 0;
  function tick(): void {
    show(frame);
    const delay = frameMs[frame++];
    if (frame === frameMs.length) {
      if (!loop) return;
      frame = 0;
    }
    timer = window.setTimeout(tick, delay);
  }
  tick();
  return () => window.clearTimeout(timer);
}
