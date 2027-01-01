import { fallbackScene, coverPhase, storedCover, storedCoverScene, type Cover, type CoverScene } from "./cityCover";
import { createSleeve, createVinylArt } from "./vinylArt.js";

const DURATION = 5.85;
const TAU = 2 * Math.PI;
const SPEED = TAU / 5;
type Grip = {
  id: number;
  spin: boolean;
  x: number;
  y: number;
  last: number;
  phi: number | null;
};

export function createVinyl(
  pet: HTMLCanvasElement,
  refresh: () => void,
  startMove: () => void,
  reduced: () => boolean,
  afterExit: () => void,
) {
  const canvas = document.createElement("canvas");
  canvas.width = 224;
  canvas.height = 128;
  canvas.className = "vinyl-art";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "聽音樂中的波姆，撥動外圈旋轉，拖曳中央或尾巴移動");
  canvas.hidden = true;
  pet.after(canvas);
  let poses: ImageBitmap[] | undefined;
  let draw: ReturnType<typeof createVinylArt> | undefined;
  let tail: [number, number, number][] = [];
  let progress = 0,
    angle = 0,
    speed = 0,
    previous = 0,
    raf = 0;
  let leaving = false;
  let paused = false;
  let lift = 0;
  let grip: Grip | null = null;
  let choice = storedCover();
  let phase = -1;
  let scene = storedCoverScene();
  let sleeve: ReturnType<typeof createSleeve>;
  let clock = 0;
  let album: ReturnType<typeof createSleeve>["album"];

  function showAlbum(image: HTMLCanvasElement | null) {
    const turn = image && album && !reduced() && !leaving && progress === DURATION;
    album = image ? { image, before: turn ? album?.image : undefined, progress: turn ? 0 : 1 } : undefined;
    if (sleeve) sleeve.album = album;
    if (draw && !canvas.hidden) {
      tail = draw(progress, angle, 0, lift, sleeve);
      refresh();
    }
  }

  // Update just the sleeve, including when reduced motion has stopped the RAF.
  function updateSleeve() {
    const next = coverPhase(choice, new Date().getHours());
    if (phase === next) return;
    sleeve = createSleeve(next, scene === "album" ? fallbackScene() : scene);
    sleeve.album = album;
    phase = next;
    if (draw && !canvas.hidden) {
      tail = draw(progress, angle, 0, lift, sleeve);
      refresh();
    }
  }

  function setCover(value: Cover, nextScene: CoverScene = scene) {
    if (scene !== nextScene) phase = -1;
    scene = nextScene;
    choice = value;
    window.clearInterval(clock);
    if (canvas.hidden) return;
    updateSleeve();
    if (choice === "auto") clock = window.setInterval(updateSleeve, 10000);
  }

  function release() {
    const held = grip;
    grip = null;
    if (held && canvas.hasPointerCapture(held.id)) canvas.releasePointerCapture(held.id);
    canvas.style.cursor = "grab";
    if (held) refresh();
  }

  function hide() {
    window.clearInterval(clock);
    cancelAnimationFrame(raf);
    release();
    canvas.hidden = true;
    pet.hidden = false;
    leaving = false;
    draw = undefined;
    refresh();
  }

  function frame(now: number) {
    const dt = Math.min(0.09, (now - previous) / 1000);
    // Keep pixel art at 24–30 fps, but follow a user's hand at display speed.
    if (!grip && dt < 0.032) {
      raf = requestAnimationFrame(frame);
      return;
    }
    previous = now;
    if (leaving) {
      progress -= dt * 1.7;
      if (progress <= 0) {
        hide();
        afterExit();
        return;
      }
      angle *= Math.exp(-dt * 6);
    } else {
      progress = Math.min(DURATION, progress + dt);
      // Lift quickly, then coast. On resume let the platter spin up before contact.
      lift = paused ? Math.min(1, lift + dt / 0.48) : Math.max(0, lift - dt / 0.76);
      if (grip?.spin) {
        if (now - grip.last > 85) speed *= Math.exp(-dt * 22);
      } else {
        const ramp = Math.max(0, (progress - 5.6) / (DURATION - 5.6));
        const target = paused ? 0 : SPEED * ramp * ramp * (3 - 2 * ramp);
        speed = target + (speed - target) * Math.exp(-dt * (Math.abs(speed) > 2 ? 1.8 : 3.1));
        if (paused && Math.abs(speed) < 0.01) speed = 0;
        angle = (angle + speed * dt) % TAU;
      }
    }
    if (album?.before) {
      album.progress = Math.min(1, album.progress + dt / 0.76);
      if (album.progress === 1) album.before = undefined;
    }
    tail = draw!(progress, angle, dt, lift, sleeve);
    refresh();
    raf = requestAnimationFrame(frame);
  }

  function show(isPaused: boolean) {
    paused = isPaused;
    cancelAnimationFrame(raf);
    const opening = canvas.hidden;
    if (opening) {
      lift = paused ? 1 : 0;
      progress = angle = speed = 0;
      draw = createVinylArt(canvas, poses);
    }
    leaving = false;
    pet.hidden = true;
    canvas.hidden = false;
    if (reduced()) {
      release();
      lift = paused ? 1 : 0;
      progress = DURATION;
      if (album) { album.progress = 1; album.before = undefined; }
      angle = speed = 0;
      draw = createVinylArt(canvas, poses);
    }
    if (opening) setCover(choice);
    tail = draw!(progress, angle, 0, lift, sleeve);
    refresh();
    previous = performance.now();
    if (!reduced()) raf = requestAnimationFrame(frame);
  }

  function stop(animate: boolean) {
    if (canvas.hidden) return false;
    if (!animate || reduced() || !progress) {
      hide();
      return false;
    }
    release();
    leaving = true;
    speed = 0;
    angle = Math.atan2(Math.sin(angle), Math.cos(angle));
    return true;
  }

  // Undo the perspective projection before measuring the angle of the pointer.
  function point(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) * 224) / rect.width;
    const y = ((e.clientY - rect.top) * 128) / rect.height;
    const u = x - 160,
      v = ((y - 70) * 48) / 30;
    const radius = Math.hypot(u, v);
    const stylus = tail.some(([a, b, r], i) => i > 10 && Math.hypot(x - 96 - a, y - 1 - b) < r + 4);
    return {
      phi: radius < 8 ? null : Math.atan2(v, u),
      spin:
        !reduced() &&
        progress === DURATION &&
        !stylus &&
        x >= 125 &&
        radius > 19 &&
        radius <= (v > 0 ? 56 : 49),
    };
  }
  canvas.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0 || grip || leaving) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) * canvas.width) / rect.width);
    const y = Math.floor(((e.clientY - rect.top) * canvas.height) / rect.height);
    if (!canvas.getContext("2d")!.getImageData(x, y, 1, 1).data[3]) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    grip = { ...point(e), id: e.pointerId, x: e.screenX, y: e.screenY, last: performance.now() };
    if (grip.spin) speed = 0;
    canvas.style.cursor = "grabbing";
    refresh();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!grip || grip.id !== e.pointerId) return;
    if (!grip.spin) {
      if (Math.hypot(e.screenX - grip.x, e.screenY - grip.y) >= 3) {
        release();
        startMove();
      }
      return;
    }
    const { phi } = point(e),
      now = performance.now();
    if (phi !== null && grip.phi !== null) {
      const delta = phi - grip.phi;
      const arc = Math.atan2(Math.sin(delta), Math.cos(delta));
      angle += arc;
      speed = speed * 0.45 + 0.55 * Math.max(-13, Math.min(13, (arc * 1000) / Math.max(6, now - grip.last)));
    } else speed = 0;
    grip.phi = phi;
    grip.last = now;
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    canvas.addEventListener(type, (e) => {
      if (grip?.id !== e.pointerId) return;
      if (grip.spin && (type !== "pointerup" || performance.now() - grip.last > 115)) speed = 0;
      release();
    });
  }
  window.addEventListener("blur", release);
  return { setPoses(frames: ImageBitmap[]) { poses = frames; }, canvas, show, stop, setCover, showAlbum, wantsAlbum: () => scene === "album", holding: () => grip !== null };
}
