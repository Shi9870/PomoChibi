import { drawScene, frameSize, loadScene, playScene, sceneNotes, type AwayScene } from "./awayScenes.ts";
import { storedAwayMessage, type AwayProfileId } from "./awayProfile.ts";

// Draws the full-screen away animation: the default storyboard (peek in from
// the left, then the right, then hold up the sign) or one of the built-in
// scenes from awayScenes.ts.
type AwayStoryAnchor = "left" | "right" | "bottom";
type AwayStoryStep = { frame: number; anchor: AwayStoryAnchor; durationMs: number; scale?: number; showSign?: boolean; visible?: boolean };

const STORY_SHEET = "/assets/away/default.png";
const STORY_COLUMNS = 8;
const STORY_ROWS = 3;
const STORY_FRAME_COUNT = STORY_COLUMNS * STORY_ROWS;
const STORY_SEQUENCE: AwayStoryStep[] = [
  { frame: 0, anchor: "left", durationMs: 260, scale: 1 },
  { frame: 1, anchor: "left", durationMs: 300, scale: 1 },
  { frame: 2, anchor: "left", durationMs: 300, scale: 1 },
  { frame: 3, anchor: "left", durationMs: 250, scale: 1 },
  { frame: 4, anchor: "left", durationMs: 180, scale: 1 },
  { frame: 5, anchor: "left", durationMs: 180, scale: 1 },
  { frame: 6, anchor: "left", durationMs: 320, scale: 1 },
  { frame: 6, anchor: "left", durationMs: 160, visible: false },
  { frame: 9, anchor: "right", durationMs: 260, scale: 1 },
  { frame: 10, anchor: "right", durationMs: 300, scale: 1 },
  { frame: 11, anchor: "right", durationMs: 300, scale: 1 },
  { frame: 12, anchor: "right", durationMs: 250, scale: 1 },
  { frame: 13, anchor: "right", durationMs: 360, scale: 1 },
  { frame: 14, anchor: "right", durationMs: 320, scale: 1 },
  { frame: 15, anchor: "right", durationMs: 240, scale: 1 },
  { frame: 15, anchor: "right", durationMs: 160, visible: false },
  { frame: 16, anchor: "bottom", durationMs: 260, scale: 1 },
  { frame: 17, anchor: "bottom", durationMs: 300, scale: 1 },
  { frame: 18, anchor: "bottom", durationMs: 360, scale: 1 },
  { frame: 19, anchor: "bottom", durationMs: 380, scale: 1 },
  { frame: 20, anchor: "bottom", durationMs: 420, scale: 1, showSign: true },
  { frame: 21, anchor: "bottom", durationMs: 2220, scale: 1, showSign: true },
];

export type AwayStageElements = {
  scene: HTMLElement;
  /** The sign text of the static away screen. */
  message: HTMLElement;
  /** The fallback vector art of the static away screen. */
  art: SVGElement;
  sprite: HTMLElement;
  canvas: HTMLCanvasElement;
  /** The text laid over the blank sign in the storyboard art. */
  signMessage: HTMLElement;
};

export type AwayStage = ReturnType<typeof createAwayStage>;

export function createAwayStage(elements: AwayStageElements) {
  const { scene, message, art, sprite, canvas, signMessage } = elements;
  const context = canvas.getContext("2d", { alpha: true })!;
  let activeScene: AwayScene | null = null;
  let stopScene: (() => void) | null = null;
  // Each storyboard frame is cut into its own bitmap once, so drawing and scaling a
  // frame can never sample pixels from the neighbouring cell of the sheet.
  let storyFrames: ImageBitmap[] = [];
  let currentStep: AwayStoryStep | null = null;
  let storyReady: Promise<void> | undefined;
  let storyTimer = 0;

  async function loadStory(): Promise<void> {
    const image = new Image();
    image.src = STORY_SHEET;
    await image.decode();
    const width = Math.floor(image.naturalWidth / STORY_COLUMNS);
    const height = Math.floor(image.naturalHeight / STORY_ROWS);
    storyFrames = await Promise.all(
      Array.from({ length: STORY_FRAME_COUNT }, (_, frame) =>
        createImageBitmap(image, (frame % STORY_COLUMNS) * width,
          Math.floor(frame / STORY_COLUMNS) * height, width, height),
      ),
    );
  }

  // Pixel-art rendering (spec v0.2, section 5): the frame is enlarged by the
  // largest whole-number factor that fits the screen, with nearest-neighbour
  // sampling, so every source pixel becomes an equal square block. The frame is
  // pinned to the bottom edge (and to the left/right edge for side peeks) so the
  // cut edges of the art sit on the screen edge; spare space stays transparent at
  // the top.
  function showStep(step: AwayStoryStep): void {
    currentStep = step;
    const bitmap = storyFrames[step.frame];
    const pixelRatio = window.devicePixelRatio || 1;
    const viewportWidth = Math.round(window.innerWidth * pixelRatio);
    const viewportHeight = Math.round(window.innerHeight * pixelRatio);
    const frameWidth = activeScene ? frameSize : bitmap?.width ?? 1;
    const frameHeight = activeScene ? frameSize : bitmap?.height ?? 1;
    const integerScale = Math.max(1, Math.floor(Math.min(viewportWidth / frameWidth, viewportHeight / frameHeight)));
    const width = frameWidth * integerScale;
    const height = frameHeight * integerScale;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    if (activeScene) {
      drawScene(context, activeScene, step.frame);
    } else if (bitmap) {
      context.imageSmoothingEnabled = false;
      context.drawImage(bitmap, 0, 0, width, height);
    }

    sprite.style.opacity = String(step.visible === false ? 0 : 1);
    sprite.style.width = `${width / pixelRatio}px`;
    sprite.style.height = `${height / pixelRatio}px`;
    sprite.style.top = "auto";
    sprite.style.bottom = "0";
    const scale = step.scale ?? 1;
    sprite.style.transform = scale === 1 ? "none" : `scale(${scale})`;
    if (step.anchor === "left") {
      sprite.style.left = "0";
      sprite.style.right = "auto";
      sprite.style.transformOrigin = "left bottom";
    } else if (step.anchor === "right") {
      sprite.style.left = "auto";
      sprite.style.right = "0";
      sprite.style.transformOrigin = "right bottom";
    } else {
      sprite.style.left = `${Math.round((viewportWidth - width) / 2) / pixelRatio}px`;
      sprite.style.right = "auto";
      sprite.style.transformOrigin = "center bottom";
    }
    scene.dataset.awayStorySign = String(step.showSign ?? false);
    if (step.showSign) {
      // Fit the custom text (up to 20 characters) inside the blank sign area,
      // which is 53.125% x 15.625% of the frame (see .away-story-message).
      const text = message.textContent ?? "";
      signMessage.textContent = text;
      const signWidth = (width / pixelRatio) * 0.53125;
      const signHeight = (height / pixelRatio) * 0.15625;
      const fontSize = Math.min(signHeight * 0.5, (signWidth * 0.9) / Math.max(1, Array.from(text).length));
      signMessage.style.fontSize = `${Math.floor(fontSize)}px`;
    }
  }

  function showSceneFrame(frame: number): void {
    showStep({ frame, anchor: "bottom", durationMs: 0 });
  }

  window.addEventListener("resize", () => {
    if (currentStep && sprite.getClientRects().length > 0) showStep(currentStep);
  });

  return {
    /** The profile last applied to the screen. */
    profile: (): string | undefined => scene.dataset.awayProfile,
    /** Whether a built-in scene (rather than the default storyboard) is active. */
    hasScene: (): boolean => activeScene !== null,

    applyProfile(profile: AwayProfileId): void {
      scene.dataset.awayProfile = profile;
      message.textContent = profile === "default" ? storedAwayMessage() : "";
      const description = profile === "default" ? message.textContent : sceneNotes[profile];
      art.setAttribute("aria-label", description);
      sprite.setAttribute("aria-label", description);
    },

    /** Loads the art for a profile; the default storyboard is loaded once and kept. */
    async load(profile: AwayProfileId): Promise<AwayScene | null> {
      if (profile !== "default") return loadScene(profile);
      try {
        storyReady ??= loadStory();
        await storyReady;
      } catch (error) {
        storyReady = undefined;
        throw error;
      }
      return null;
    },

    /** Makes a loaded scene (or null for the storyboard) the one to show. */
    setScene(loaded: AwayScene | null): void {
      activeScene = loaded;
    },

    showSceneFrame,

    /** Steps through the storyboard while isPlaying() holds, then calls onDone. */
    playStoryboard(isPlaying: () => boolean, onDone: () => void): void {
      let stepIndex = 0;
      const advance = (): void => {
        if (!isPlaying()) return;
        const step = STORY_SEQUENCE[stepIndex];
        if (!step) {
          storyTimer = 0;
          onDone();
          return;
        }
        stepIndex += 1;
        showStep(step);
        storyTimer = window.setTimeout(advance, step.durationMs);
      };
      advance();
    },

    stopStoryboard(): void {
      window.clearTimeout(storyTimer);
      storyTimer = 0;
    },

    /** Loops the active built-in scene, if any. */
    playScene(): void {
      if (activeScene) stopScene = playScene(activeScene.id, showSceneFrame);
    },

    clear(): void {
      stopScene?.();
      stopScene = null;
      activeScene = null;
      currentStep = null;
      context.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}
