import { loadSheet, PackError, type Pack, type PackAction, type Rect } from "./pack.ts";

// The built-in away situations. Each one replaces the default away animation
// with the pack's `away-hold@<id>` action (spec Q8), drawn straight from its
// sprite sheet.
export type SceneId = "bathing" | "eating" | "cooking" | "toilet" | "meeting";
export const sceneNotes: Record<SceneId, string> = {
  bathing: "淋浴後拉上浴簾，貼上「在洗澡非禮勿視」並停留。",
  eating: "吃飯、換碗，桌前顯示「吃飯中，等我一下」。",
  cooking: "煎蛋、裝盤，右上方顯示「煮飯中，馬上回來」。",
  meeting: "Ryder 和波姆進入會議室，關門後掛上「開會中，請稍後」。",
  toilet: "跑進廁所，關門後貼上「如廁中，馬上回來」。",
};

/** A frame that shows what each scene is about: the card picture in the settings. */
export const SCENE_KEY_FRAMES: Record<SceneId, number> = {
  bathing: 25, // in the shower
  eating: 23, // eating from the bowl
  cooking: 23, // the egg in the pan
  meeting: 96,
  toilet: 55, // closed door with the notice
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
/** Art drawn from one sprite-sheet action: a scene, or a return (away-return@<profile>). */
export type SheetArt = {
  action: PackAction;
  frameSize: number;
  sheet: CanvasImageSource;
  notices: Map<number, Notice>;
  /** The user's own notice text, in place of the pack's. */
  text?: string;
  /**
   * The default sign's own text, in place of the pack's notice text, set in
   * the type and size of the sign's text on the away screen (awayStage.ts).
   */
  sign?: { text: string; weight: string; family: string };
};
export type AwayScene = SheetArt & { id: SceneId; burnt?: SheetArt; firstBurnt?: boolean };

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
function paperMasks(scene: Omit<SheetArt, "notices">): Map<number, Notice> {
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

export async function loadSheetArt(pack: Pack, action: PackAction): Promise<SheetArt> {
  const sheet = await loadSheet(pack, action);
  const art = { action, frameSize: pack.frameSize, sheet };
  return { ...art, notices: paperMasks(art) };
}

export async function loadScene(pack: Pack, id: SceneId, firstBurnt = false): Promise<AwayScene> {
  const action = sceneAction(pack, id);
  if (!action?.sheet) throw new PackError([`素材包沒有 away-hold@${id} 的 Sprite Sheet`]);
  const alternate = pack.actions["cooking-pomo-burn"];
  if (id === "cooking" && action.sheet.path === pack.actions["cooking-pomo"]?.sheet?.path &&
      alternate?.sheet && alternate.frameMs.length === action.frameMs.length &&
      alternate.frameMs.every((ms, i) => ms === action.frameMs[i])) {
    // Both sheets use the same blank notice and clock. A missing variation
    // should never prevent an ordinary cooking scene.
    const [regular, burnt] = await Promise.all([
      loadSheetArt(pack, action),
      loadSheetArt(pack, { ...alternate, notice: action.notice }).catch(() => undefined),
    ]);
    return { id, ...regular, burnt, firstBurnt };
  }
  return { id, ...await loadSheetArt(pack, action) };
}

export function drawScene(ctx: CanvasRenderingContext2D, scene: SheetArt, frame: number): void {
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
  const { sign } = scene;
  const text = sign ? sign.text : scene.text ?? scene.action.notice!.text;
  const chars = Array.from(text);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (sign) {
    const size = Math.min(h * 0.5, (w * 0.9) / Math.max(1, chars.length));
    ctx.font = `${sign.weight} ${size}px ${sign.family}`;
    ctx.fillText(text, x + w / 2, y + h / 2, w);
  } else if (h > w) {
    // Tall order slip: read down the right column first. 1–5 characters fit
    // one column, 6–12 two and up to 20 three (the art's own layout notes).
    const columns = chars.length <= 5 ? 1 : chars.length <= 12 ? 2 : 3;
    const rows = Math.ceil(chars.length / columns);
    const unit = Math.min(w / columns, h / rows);
    ctx.font = `bold ${unit * 0.93}px "Microsoft JhengHei", sans-serif`;
    chars.forEach((char, index) => {
      const col = columns - 1 - Math.floor(index / rows);
      const row = index % rows;
      ctx.fillText(char === "，" ? "、" : char,
        x + w / 2 + (col - (columns - 1) / 2) * unit,
        y + h / 2 + (row - (rows - 1) / 2) * unit, unit);
    });
  } else {
    // One line; a text of your own over 10 characters takes two (the art's own layout notes).
    const lines = chars.length > 10 ? 2 : 1;
    const perLine = Math.ceil(chars.length / lines);
    const size = Math.min(10, (h * 0.88) / lines, w / perLine);
    ctx.font = `bold ${size}px "Microsoft JhengHei", sans-serif`;
    for (let line = 0; line < lines; line++) {
      ctx.fillText(chars.slice(line * perLine, (line + 1) * perLine).join(""),
        x + w / 2, y + h / 2 + (line - (lines - 1) / 2) * size, w);
    }
  }
  ctx.restore();
}

// Loops, or plays once and stays on the last frame (spec section 3). A held
// frame has no outstanding timer, unless onDone waits for the last frame's
// time to pass. Resizes redraw the current frame without touching this clock.
export function playScene(action: PackAction, show: (frame: number) => void, onDone?: () => void): () => void {
  const { frameMs, loop } = action;
  let timer = 0;
  let frame = 0;
  function tick(): void {
    show(frame);
    const delay = frameMs[frame++];
    if (frame === frameMs.length) {
      if (!loop) {
        if (onDone) timer = window.setTimeout(onDone, delay);
        return;
      }
      frame = action.loopFrom ?? 0;
    }
    timer = window.setTimeout(tick, delay);
  }
  tick();
  return () => window.clearTimeout(timer);
}
