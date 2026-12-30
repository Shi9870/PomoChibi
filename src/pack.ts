// Character packs: a folder with manifest.json and PNG frames, as described in
// 開發日記/角色素材包規格.md. The built-in character is loaded the same way a
// user's pack will be, so every pack goes through the same checks.
//
// A frame is referred to by its path in the pack: "focus/00.png" for its own
// file, or "away/story.png#3" for cell 3 of a sprite sheet.

export type Rect = { x: number; y: number; w: number; h: number };

export type PackAction = {
  frames: string[];
  /** Optional companion synchronized to these frames, anchored at the opposite edge. */
  oppositeFrames?: string[];
  frameMs: number[];
  loop: boolean;
  loopFrom?: number; // Away scenes may start with a one-time entrance.
  /** For sheet actions: the sheet path and the cell of each frame. */
  sheet?: { path: string; columns: number; rows: number; cells: number[] };
  /** Blank sign area, in percent of the frame; shown from frame signFrom on. */
  signRect?: Rect;
  signFrom: number;
  /** Text drawn by the program onto a paper in the art (in frame pixels, per frame). */
  notice?: { text: string; paperColor: number; rects: Map<number, Rect> };
  /** Actions played once before (start) and after (end) this one, e.g. putting props on and away. */
  start?: string;
  end?: string;
};

export type RestPlayback = {
  minMs: number;
  maxMs: number;
  /** Rest actions that loop for their time slot. */
  repeat: string[];
  /** Rest actions that play once, then hold afterOnce. */
  playOnce: string[];
  afterOnce: string;
};

export type Pack = {
  /** URL of the pack folder, ending in "/". */
  base: string;
  name: string;
  renderMode: "pixel";
  frameSize: number;
  actions: Record<string, PackAction>;
  restPlayback?: RestPlayback;
};

export class PackError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`素材包無法載入：${problems.join("；")}`);
    this.name = "PackError";
    this.problems = problems;
  }
}

export const SPEC_VERSION = 1;
// What the program can draw today. The spec also allows "smooth" art and other
// frame sizes; those need scaling work before packs may use them.
const SUPPORTED_FRAME_SIZE = 128;
const DEFAULT_FRAME_MS = 200;
const ACTION_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:@[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
const FRAME_PATH = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.png$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isWholeNumber = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** Splits a frame reference into its file and, for a sheet, its cell. */
export function parseFrameRef(ref: string): { path: string; cell: number | null } {
  const hash = ref.indexOf("#");
  return hash < 0 ? { path: ref, cell: null } : { path: ref.slice(0, hash), cell: Number(ref.slice(hash + 1)) };
}

/** A rect inside 0..max; with mayOverflow it only has to start inside (e.g. paper sliding in from the edge). */
function readRect(value: unknown, max: number, mayOverflow = false): Rect | null {
  if (!isObject(value)) return null;
  const { x, y, w, h } = value;
  if (![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)) return null;
  const rect = { x, y, w, h } as Rect;
  if (rect.w <= 0 || rect.h <= 0) return null;
  return mayOverflow ? (rect.x < max && rect.y < max ? rect : null)
    : (rect.x + rect.w <= max && rect.y + rect.h <= max ? rect : null);
}

/**
 * Checks a parsed manifest.json and turns it into a Pack. Throws a PackError
 * that lists every problem found, so a pack author can fix them in one go.
 */
export function parseManifest(raw: unknown, base: string): Pack {
  const problems: string[] = [];
  if (!isObject(raw)) throw new PackError(["manifest.json 不是 JSON 物件"]);
  if (raw.specVersion !== SPEC_VERSION) problems.push(`specVersion 必須是 ${SPEC_VERSION}`);
  if (raw.renderMode !== "pixel") problems.push("renderMode 目前只支援 \"pixel\"");
  if (raw.frameSize !== SUPPORTED_FRAME_SIZE) problems.push(`frameSize 目前只支援 ${SUPPORTED_FRAME_SIZE}`);
  const frameSize = SUPPORTED_FRAME_SIZE;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "未命名角色";

  const actions: Record<string, PackAction> = {};
  const sheets = new Map<string, { columns: number; rows: number }>();
  if (!isObject(raw.actions)) {
    problems.push("缺少 actions");
  } else {
    for (const [id, value] of Object.entries(raw.actions)) {
      const action = readAction(id, value, frameSize, sheets, problems);
      if (action) actions[id] = action;
    }
    if (!("idle" in raw.actions)) problems.push("缺少必要動作 idle");
    for (const [id, action] of Object.entries(actions)) {
      const value = raw.actions[id] as Record<string, unknown>;
      for (const key of ["start", "end"] as const) {
        const ref = value[key];
        if (ref === undefined) continue;
        const target = typeof ref === "string" ? actions[ref] : undefined;
        if (!target || ref === id) problems.push(`動作 ${id}：${key} 必須是另一個已定義的動作`);
        else if (target.loop) problems.push(`動作 ${id}：${key} 指向的 ${ref} 必須只播一次（loop: false）`);
        else action[key] = ref as string;
      }
    }
  }

  let restPlayback: RestPlayback | undefined;
  if (raw.restPlayback !== undefined) restPlayback = readRestPlayback(raw.restPlayback, actions, problems);

  if (problems.length > 0) throw new PackError(problems);
  return { base: base.endsWith("/") ? base : `${base}/`, name, renderMode: "pixel", frameSize, actions, restPlayback };
}

function readAction(
  id: string,
  value: unknown,
  frameSize: number,
  sheets: Map<string, { columns: number; rows: number }>,
  problems: string[],
): PackAction | null {
  const where = `動作 ${id}`;
  if (!ACTION_ID.test(id)) {
    problems.push(`${where}：名稱只能用小寫英文、數字與 -（情境用 @ 連接）`);
    return null;
  }
  if (!isObject(value)) {
    problems.push(`${where}：格式錯誤`);
    return null;
  }

  let frames: string[] = [];
  let sheet: PackAction["sheet"];
  if (value.sheet !== undefined) {
    const { sheet: path, columns, rows, frames: cells } = value;
    if (typeof path !== "string" || !FRAME_PATH.test(path)) problems.push(`${where}：sheet 必須是素材包內的 PNG 路徑`);
    else if (!isWholeNumber(columns, 1) || !isWholeNumber(rows, 1)) problems.push(`${where}：sheet 需要 columns 與 rows`);
    else if (!Array.isArray(cells) || cells.length === 0 || !cells.every((cell) => isWholeNumber(cell, 0, columns * rows - 1))) {
      problems.push(`${where}：frames 必須是 0 到 ${columns * rows - 1} 的格子編號`);
    } else {
      const known = sheets.get(path);
      if (known && (known.columns !== columns || known.rows !== rows)) {
        problems.push(`${where}：${path} 的欄列數與其他動作不一致`);
      }
      sheets.set(path, { columns, rows });
      sheet = { path, columns, rows, cells: cells as number[] };
      frames = sheet.cells.map((cell) => `${path}#${cell}`);
    }
  } else if (!Array.isArray(value.frames) || value.frames.length === 0) {
    problems.push(`${where}：至少需要一格 frames`);
  } else if (!value.frames.every((path) => typeof path === "string" && FRAME_PATH.test(path))) {
    problems.push(`${where}：frames 必須是素材包內的 PNG 路徑`);
  } else {
    frames = value.frames as string[];
  }
  if (frames.length === 0) return null;

  let frameMs: number[] = frames.map(() => DEFAULT_FRAME_MS);
  const isDuration = (ms: unknown): ms is number => typeof ms === "number" && Number.isFinite(ms) && ms > 0;
  if (isDuration(value.frameMs)) {
    frameMs = frames.map(() => value.frameMs as number);
  } else if (Array.isArray(value.frameMs)) {
    if (value.frameMs.length !== frames.length || !value.frameMs.every(isDuration)) {
      problems.push(`${where}：frameMs 必須是正數，且數量與影格相同`);
    } else {
      frameMs = value.frameMs as number[];
    }
  } else if (value.frameMs !== undefined) {
    problems.push(`${where}：frameMs 必須是正數或正數陣列`);
  }

  if (value.loop !== undefined && typeof value.loop !== "boolean") problems.push(`${where}：loop 必須是 true 或 false`);
  const action: PackAction = { frames, frameMs, loop: value.loop === true, signFrom: 0, sheet };

  if (value.loopFrom !== undefined) {
    if (!action.loop || !isWholeNumber(value.loopFrom, 0, frames.length - 1)) problems.push(`${where}：loopFrom 必須是循環內的影格`);
    else action.loopFrom = value.loopFrom;
  }

  if (value.signRect !== undefined) {
    const rect = readRect(value.signRect, 100);
    if (!rect) problems.push(`${where}：signRect 必須是畫格內的百分比範圍 {x, y, w, h}`);
    else action.signRect = rect;
  }
  if (value.signFrom !== undefined) {
    if (!isWholeNumber(value.signFrom, 0, frames.length - 1)) problems.push(`${where}：signFrom 超出影格範圍`);
    else action.signFrom = value.signFrom;
  }

  if (value.notice !== undefined) {
    const notice = value.notice;
    if (!isObject(notice) || typeof notice.text !== "string" || !notice.text ||
        typeof notice.paperColor !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(notice.paperColor) || !isObject(notice.rects)) {
      problems.push(`${where}：notice 需要 text、paperColor（#RRGGBB）與 rects`);
    } else {
      const rects = new Map<number, Rect>();
      for (const [key, rectValue] of Object.entries(notice.rects)) {
        const frame = Number(key);
        const rect = readRect(rectValue, frameSize, true);
        if (!isWholeNumber(frame, 0, frames.length - 1) || !rect) problems.push(`${where}：notice.rects 的第 ${key} 格超出範圍`);
        else rects.set(frame, rect);
      }
      action.notice = { text: notice.text, paperColor: parseInt(notice.paperColor.slice(1), 16), rects };
    }
  }
  return action;
}

function readRestPlayback(value: unknown, actions: Record<string, PackAction>, problems: string[]): RestPlayback | undefined {
  if (!isObject(value)) {
    problems.push("restPlayback 格式錯誤");
    return undefined;
  }
  const ids = (list: unknown, key: string): string[] => {
    if (!Array.isArray(list) || !list.every((id) => typeof id === "string" && id in actions)) {
      problems.push(`restPlayback.${key} 必須列出已定義的動作`);
      return [];
    }
    return list as string[];
  };
  const repeat = ids(value.repeat ?? [], "repeat");
  const playOnce = ids(value.playOnce ?? [], "playOnce");
  if (repeat.length + playOnce.length === 0) problems.push("restPlayback 至少需要一個休息動作");
  const { minMs, maxMs, afterOnce } = value;
  if (!isWholeNumber(minMs, 1) || !isWholeNumber(maxMs, 1) || minMs > maxMs) {
    problems.push("restPlayback 的 minMs、maxMs 必須是正整數，且 minMs ≤ maxMs");
  }
  if (typeof afterOnce !== "string" || !Object.values(actions).some((action) => action.frames.includes(afterOnce))) {
    problems.push("restPlayback.afterOnce 必須是素材包內某個影格");
  }
  return { repeat, playOnce, minMs: minMs as number, maxMs: maxMs as number, afterOnce: afterOnce as string };
}

/** Loads and checks a pack from its folder URL. */
export async function loadPack(base: string): Promise<Pack> {
  const folder = base.endsWith("/") ? base : `${base}/`;
  const response = await fetch(`${folder}manifest.json`);
  if (!response.ok) throw new PackError([`找不到 manifest.json（${response.status}）`]);
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new PackError(["manifest.json 不是有效的 JSON"]);
  }
  return parseManifest(raw, folder);
}

async function decode(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new PackError([`無法讀取圖片 ${url}`]);
  }
  return image;
}

/**
 * Returns a loader that turns a frame reference into its own bitmap (sheet
 * cells are cut out, so drawing never samples the neighbouring cell). Each
 * sheet is decoded once; every image is checked against frameSize.
 */
export function createFrameLoader(pack: Pack): (ref: string) => Promise<ImageBitmap> {
  const sheets = new Map<string, Promise<HTMLImageElement>>();
  const grids = new Map<string, { columns: number; rows: number }>();
  for (const action of Object.values(pack.actions)) {
    if (action.sheet) grids.set(action.sheet.path, action.sheet);
  }
  const size = pack.frameSize;

  function sheetImage(path: string): Promise<HTMLImageElement> {
    let image = sheets.get(path);
    if (!image) {
      const { columns, rows } = grids.get(path)!;
      image = decode(pack.base + path).then((sheet) => {
        if (sheet.naturalWidth !== columns * size || sheet.naturalHeight !== rows * size) {
          throw new PackError([`${path} 應為 ${columns * size}×${rows * size}，實際是 ${sheet.naturalWidth}×${sheet.naturalHeight}`]);
        }
        return sheet;
      });
      image.catch(() => sheets.delete(path));
      sheets.set(path, image);
    }
    return image;
  }

  return async (ref) => {
    const { path, cell } = parseFrameRef(ref);
    if (cell === null) {
      const image = await decode(pack.base + path);
      if (image.naturalWidth !== size || image.naturalHeight !== size) {
        throw new PackError([`${path} 應為 ${size}×${size}，實際是 ${image.naturalWidth}×${image.naturalHeight}`]);
      }
      return createImageBitmap(image);
    }
    const sheet = await sheetImage(path);
    const { columns } = grids.get(path)!;
    return createImageBitmap(sheet, (cell % columns) * size, Math.floor(cell / columns) * size, size, size);
  };
}

/** Decodes a whole sprite sheet (for actions drawn straight from the sheet). */
export async function loadSheet(pack: Pack, action: PackAction): Promise<HTMLImageElement> {
  if (!action.sheet) throw new PackError(["這個動作不是 Sprite Sheet"]);
  const { path, columns, rows } = action.sheet;
  const sheet = await decode(pack.base + path);
  if (sheet.naturalWidth !== columns * pack.frameSize || sheet.naturalHeight !== rows * pack.frameSize) {
    throw new PackError([`${path} 的尺寸與 columns、rows 不符`]);
  }
  return sheet;
}
