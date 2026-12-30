import type { DesktopFrames } from "./desktopPet";
import { loadSheet, type Pack, type PackAction } from "./pack.ts";

// Keep the logical action names: the shuffle bag and the pomodoro break
// rules still refer to rest-plane. Packs without these extras stay solo.
export function withPomo(pack: Pack): Pack {
  if (!pack.actions["pomo-idle"]) return pack;
  const actions = { ...pack.actions };
  for (const id of ["focus", "rest-nap", "game-duo", "rest-plane", "rest-stretch", "drink", "walk-start", "walk-loop"]) {
    if (actions[id + "-pomo"]) actions[id] = actions[id + "-pomo"];
  }
  // The side peeks play on opposite monitor edges. Rise, hold and return
  // already contain both characters, with the original sign geometry.
  for (const side of ["left", "right"]) {
    const key = "away-peek-" + side;
    const opposite = actions["pomo-peek-" + side];
    if (opposite && actions[key]?.frames.length === opposite.frames.length) {
      actions[key] = { ...actions[key], oppositeFrames: opposite.frames };
    }
  }
  for (const [key, variant] of [
    ["away-rise", "pomo-rise"], ["away-hold", "pomo-hold"], ["away-return@default", "return-default-pomo"],
  ]) {
    const clip = actions[variant];
    if (clip?.sheet && actions[key]?.frames.length === clip.frames.length) {
      actions[key] = { ...actions[key], frames: clip.frames, sheet: clip.sheet };
    }
  }
  for (const id of ["eating", "cooking", "bathing", "toilet"]) {
    const key = "away-hold@" + id;
    const duo = actions[id + "-pomo"];
    if (!duo?.sheet || !actions[key]) continue;
    actions[key] = { ...duo, notice: actions[key].notice };
    const back = "away-return@" + id;
    const finish = actions["return-" + id + "-pomo"];
    if (finish?.sheet && actions[back]) actions[back] = { ...finish, notice: actions[back].notice };
  }
  return { ...pack, actions };
}

// Start with three ordinary rounds, including after each mishap. Decide
// only at a loop boundary, never on a redraw or an individual frame.
export function cookingRounds(firstBurnt = false, random: () => number = Math.random) {
  let normal = 0;
  return () => {
    const burnt = firstBurnt || (normal >= 3 && random() < 1 / 6);
    firstBurnt = false;
    normal = burnt ? 0 : normal + 1;
    return burnt;
  };
}

type Place = "floor" | "book" | "quiet";
type Pose = { place: Place; bottom: number; left: number };

// The desk slides down as Ryder gets up. Track the top of the book stack.
const BOOK_BOTTOM = [80, 80, 80, 80, 80, 80, 80, 81, 85, 92, 102, 114];
export function companionPose(id: string, index: number): Pose {
  if (id === "focus" || id === "drink" || id.startsWith("paused") || (id === "walk-start" && index < BOOK_BOTTOM.length)) {
    return { place: "book", bottom: id === "walk-start" ? BOOK_BOTTOM[index] : 80, left: 21 };
  }
  if (id === "walk-loop") {
    // Leave room for the turn at the left edge.
    const inset = Math.min(1, Math.max(0, (index - 30) / 8), Math.max(0, (62 - index) / 8));
    return { place: "quiet", bottom: 123, left: 21 - Math.round(inset * 4) };
  }
  return { place: id.startsWith("away-") || id === "walk-start" ? "quiet" : "floor", bottom: 123, left: 21 };
}

// One atlas, one clock for the small companion, and the same canvas (and
// alpha hit test) as Ryder. A joint pose already contains both characters.
export async function companionSheet(pack: Pack): Promise<HTMLImageElement | null> {
  const idle = pack.actions["pomo-idle"];
  if (!idle?.sheet) return null;
  return loadSheet(pack, idle);
}

export function companionRenderer(
  pack: Pack, frames: DesktopFrames<ImageBitmap>, sheet: HTMLImageElement | null,
  context: CanvasRenderingContext2D, drawRyder: (frame: ImageBitmap) => void, reduced: () => boolean,
) {
  if (!sheet) return { show: drawRyder, stop() {} };
  const atlas = sheet;
  const poses = new Map<ImageBitmap, Pose>();
  for (const [id, images] of Object.entries(frames)) {
    // Only skip the overlay when this pack actually supplied the joint clip.
    if (pack.actions[id] === pack.actions[id + "-pomo"]) continue;
    images.forEach((frame, i) => poses.set(frame, companionPose(id, i)));
  }
  const clips = pack.actions;
  const idle = clips["pomo-idle"];
  const tricks = ["look", "wonder", "stretch", "bounce"].map((id) => clips["pomo-" + id])
    .filter((clip) => clip?.sheet && clip.sheet.path === idle.sheet?.path);
  let clip: PackAction = idle;
  let index = 0;
  let timer = 0;
  let breaths = 0;
  let current: { frame: ImageBitmap; pose: Pose } | null = null;

  function stop() {
    window.clearTimeout(timer);
    timer = 0;
    current = null;
  }

  function paint() {
    if (!current || !clip.sheet) return;
    const { frame, pose } = current;
    const { cells, columns } = clip.sheet;
    const size = pack.frameSize;
    const cell = cells[index];
    drawRyder(frame);
    context.save();
    // At the turn Ryder walks in front of Pomo, never underneath it.
    if (pose.place === "quiet") context.globalCompositeOperation = "destination-over";
    // Mirror the left companion to face Ryder. Anchor (64,110) becomes (63,110).
    context.translate(pose.left + 65, pose.bottom - 110);
    context.scale(-1, 1);
    context.drawImage(atlas, cell % columns * size, Math.floor(cell / columns) * size,
      size, size, 0, 0, size, size);
    context.restore();
  }

  function tick() {
    if (!current) return;
    if (++index === clip.frames.length) {
      index = 0;
      if (current.pose.place === "floor" && tricks.length) {
        if (clip === idle && ++breaths >= 3) {
          breaths = 0;
          clip = tricks[Math.floor(Math.random() * tricks.length)];
        } else clip = idle;
      }
    }
    paint();
    timer = window.setTimeout(tick, clip.frameMs[index]);
  }

  function show(frame: ImageBitmap) {
    const pose = poses.get(frame);
    if (!pose) {
      if (current) stop();
      drawRyder(frame);
      return;
    }
    if (current?.pose.place !== pose.place) {
      stop();
      index = breaths = 0;
      clip = pose.place === "book" ? clips["pomo-sleep"] ?? idle : idle;
      if (!reduced()) timer = window.setTimeout(tick, clip.frameMs[0]);
    }
    current = { frame, pose };
    paint();
  }

  return { show, stop };
}
