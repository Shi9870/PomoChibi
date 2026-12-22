// The opening animation (設定 › 外觀 › 播放啟動動畫): the logo's black creature
// bites the clock and burrows into the C. It plays where the pet stands, on
// a transparent window, when the app is started by hand or at sign-in, and
// after 清除所有資料 (a start from factory settings); not when the app comes
// back from the tray (it never stopped), nor when it reopens after an update.

/** Bundled with the page (public/intro), so it plays offline. */
export const INTRO_URL = "/intro/startup.apng";
const STORAGE_KEY = "pomo-chibi.startup-intro.v1";

/**
 * How this run of the app began, set by lib.rs before the page loads:
 * started by the user or at sign-in, by the installer's 執行 after an update,
 * or by the app itself after 清除所有資料.
 */
export type LaunchKind = "launch" | "update" | "cleared";

export function introEnabled(): boolean {
  return localStorage.getItem(STORAGE_KEY) !== "off";
}

export function saveIntroEnabled(enabled: boolean): void {
  if (enabled) localStorage.removeItem(STORAGE_KEY);
  else localStorage.setItem(STORAGE_KEY, "off");
}

/** Whether the app opens with the animation, or with the pet at once. */
export function playsAtStart(launch: unknown, enabled: boolean, reducedMotion: boolean): boolean {
  return (launch === "launch" || launch === "cleared") && enabled && !reducedMotion;
}

/**
 * The time an APNG takes to play through once, in ms, from its frames'
 * delays; null if it is not an animated PNG. A frame with a delay
 * denominator of 0 counts in hundredths of a second, as the format says.
 */
export function apngDurationMs(bytes: Uint8Array): number | null {
  const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || PNG.some((value, i) => bytes[i] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  let frames = 0;
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (at + 12 + length > bytes.length) return null;
    if (type === "fcTL") {
      if (length < 26) return null;
      const numerator = view.getUint16(at + 8 + 20);
      const denominator = view.getUint16(at + 8 + 22) || 100;
      total += (numerator / denominator) * 1000;
      frames++;
    }
    if (type === "IEND") break;
    at += 12 + length;
  }
  return frames > 0 ? Math.round(total) : null;
}

// The animation's frame (startup.apng): 640 × 384, drawn in 8 px blocks.
// The logo stands on y = 282 and is centred on x = 320; the wordmark is under it.
export const INTRO_FRAME = { width: 640, height: 384, feetY: 282, centreX: 320 };
/** At the standard pet size (128 px) the logo is about as tall as the pet: 4 px blocks. */
const SCALE_AT_STANDARD = 0.5;

/**
 * Where the animation goes, in CSS px of the page: the logo standing where
 * the pet stands, as big next to the pet as the chosen pet size makes it.
 */
export function introPlacement(pet: { left: number; top: number; width: number; height: number }) {
  const scale = (pet.width / 128) * SCALE_AT_STANDARD;
  const width = INTRO_FRAME.width * scale;
  const height = INTRO_FRAME.height * scale;
  return {
    left: Math.round(pet.left + pet.width / 2 - INTRO_FRAME.centreX * scale),
    top: Math.round(pet.top + pet.height - INTRO_FRAME.feetY * scale),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/** After the last frame shows, the logo fades and the pet comes back. */
export const INTRO_FADE_MS = 400;
/** Not ready by then (a slow disk), it is skipped rather than keep the pet waiting. */
const LOAD_LIMIT_MS = 2000;

type Deps = {
  scene: HTMLElement;
  image: HTMLImageElement;
  /** The pet as it is laid out now (hidden while the animation plays). */
  petRect(): DOMRect;
};

export function createStartupIntro({ scene, image, petRect }: Deps) {
  let source: Promise<{ blob: Blob; durationMs: number }> | null = null;
  let run = 0;
  let endTimer = 0;
  let objectUrl = "";

  function load() {
    source ??= fetch(INTRO_URL)
      .then((response) => {
        if (!response.ok) throw new Error(`${INTRO_URL}: ${response.status}`);
        return response.arrayBuffer();
      })
      .then((buffer) => {
        const durationMs = apngDurationMs(new Uint8Array(buffer));
        if (durationMs === null) throw new Error(`${INTRO_URL} is not an animated PNG`);
        return { blob: new Blob([buffer], { type: "image/apng" }), durationMs };
      });
    // A failed load is not kept: a later 預覽 tries again.
    source.catch(() => { source = null; });
    return source;
  }

  function place(): void {
    const { left, top, width, height } = introPlacement(petRect());
    Object.assign(image.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  }

  function finish(id: number): void {
    if (id !== run) return;
    // A play still loading must not start once it has been ended.
    run++;
    window.clearTimeout(endTimer);
    image.hidden = true;
    image.removeAttribute("src");
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = "";
    delete scene.dataset.intro;
  }

  function fadeOut(id: number): void {
    if (id !== run || scene.dataset.intro !== "playing") return;
    window.clearTimeout(endTimer);
    scene.dataset.intro = "ending";
    endTimer = window.setTimeout(() => finish(id), INTRO_FADE_MS);
  }

  /**
   * Plays the animation once where the pet is, then hands back to the pet.
   * Resolves when it starts (or is given up: the pet then shows at once).
   */
  async function play(): Promise<void> {
    const id = ++run;
    window.clearTimeout(endTimer);
    // Hide the pet now, so it does not show before the logo.
    scene.dataset.intro = "loading";
    try {
      const timeout = new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error("the opening animation took too long to load")), LOAD_LIMIT_MS));
      const { blob, durationMs } = await Promise.race([load(), timeout]);
      if (id !== run) return;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      // A new address each time, so the animation starts from its first frame.
      objectUrl = URL.createObjectURL(blob);
      image.src = objectUrl;
      await Promise.race([image.decode(), timeout]);
      if (id !== run) return;
      place();
      image.hidden = false;
      scene.dataset.intro = "playing";
      endTimer = window.setTimeout(() => fadeOut(id), durationMs);
    } catch (error) {
      console.warn("Opening animation skipped", error);
      finish(id);
    }
  }

  /** One click (or the pet being needed elsewhere) ends it: the pet comes back. */
  function skip(): void {
    if (scene.dataset.intro === "playing") fadeOut(run);
    else if (scene.dataset.intro) finish(run);
  }

  image.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    skip();
  });
  // Not the menu: a right click only skips it too.
  image.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  window.addEventListener("resize", () => {
    if (scene.dataset.intro === "playing") place();
  });

  return {
    play,
    skip,
    /** Starts loading early, so playing waits less. */
    preload: () => void load().catch(() => undefined),
    isActive: () => scene.dataset.intro !== undefined,
  };
}
