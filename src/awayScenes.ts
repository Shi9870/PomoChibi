import manifest from "./awayScenes.json" with { type: "json" };

const { frameSize, actions } = manifest;
export type SceneId = keyof typeof actions;
export const sceneNotes: Record<SceneId, string> = {
  bathing: `淋浴後拉上浴簾，貼上「${actions.bathing.notice.text}」並停留。`,
  eating: "循環播放吃飯、換碗的動作，不顯示牌子。",
  cooking: "循環播放煎蛋、裝盤的動作，不顯示牌子。",
};

type Rect = typeof actions.bathing.notice.rectPx;
type Notice = { rect: Rect; clip: Path2D };
export type AwayScene = {
  id: SceneId;
  sheet: HTMLImageElement;
  notices: Map<number, Notice>;
};

// Read just the original 128px cells once. Clip the text to the paper so the
// moving hand stays in front of it, including when the paper is partly offscreen.
function paperMasks(sheet: HTMLImageElement): Map<number, Notice> {
  const { columns, notice } = actions.bathing;
  const color = parseInt(notice.maskColor.slice(1), 16);
  const masks = new Map<number, Notice>();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = frameSize;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  for (const [index, rect] of Object.entries(notice.positions)) {
    const frame = Number(index);
    if (frame < notice.from) continue;
    const { x, y, w, h } = rect;
    ctx.clearRect(0, 0, frameSize, frameSize);
    ctx.drawImage(sheet, -(frame % columns) * frameSize, -Math.floor(frame / columns) * frameSize);
    const { data } = ctx.getImageData(x, y, w, h);
    const clip = new Path2D();
    for (let row = 0; row < h; row++) {
      let start = -1;
      for (let col = 0; col <= w; col++) {
        const p = (row * w + col) * 4;
        const paper = col < w && data[p + 3] === 255 &&
          ((data[p] << 16) | (data[p + 1] << 8) | data[p + 2]) === color;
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

export async function loadScene(id: SceneId): Promise<AwayScene> {
  const sheet = new Image();
  sheet.src = `/assets/away/${id}.png`;
  await sheet.decode();
  const { columns, frameMs } = actions[id];
  if (sheet.naturalWidth !== columns * frameSize ||
      sheet.naturalHeight !== Math.ceil(frameMs.length / columns) * frameSize) {
    throw new Error("Unexpected away sprite dimensions");
  }
  return { id, sheet, notices: id === "bathing" ? paperMasks(sheet) : new Map() };
}

export function drawScene(ctx: CanvasRenderingContext2D, scene: AwayScene, frame: number): void {
  const { columns } = actions[scene.id];
  const size = ctx.canvas.width;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(scene.sheet, (frame % columns) * frameSize, Math.floor(frame / columns) * frameSize,
    frameSize, frameSize, 0, 0, size, size);

  const notice = scene.notices.get(frame);
  if (!notice) return;
  const { x, y, w, h } = notice.rect;
  ctx.save();
  ctx.scale(size / frameSize, size / frameSize);
  ctx.clip(notice.clip);
  ctx.fillStyle = "#491e0d";
  ctx.font = 'bold 10px "Microsoft JhengHei", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(actions.bathing.notice.text, x + w / 2, y + h / 2, w);
  ctx.restore();
}

export { frameSize };

// A held frame has no outstanding timer. Resizes redraw the current frame
// without touching this clock.
export function playScene(id: SceneId, show: (frame: number) => void): () => void {
  const action = actions[id];
  let timer = 0;
  let frame = 0;
  function tick(): void {
    show(frame);
    if ("hold" in action && frame === action.hold) return;
    const delay = action.frameMs[frame++];
    if (frame === action.frameMs.length) {
      if (!action.loop) return;
      frame = 0;
    }
    timer = window.setTimeout(tick, delay);
  }
  tick();
  return () => window.clearTimeout(timer);
}
