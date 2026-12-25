import type { ReturnArt } from "./awayReturn";
import { cookingRounds } from "./pomo.ts";
import { drawScene, loadScene, playScene, sceneNotes, sceneStillFrame, type AwayScene, type SheetArt } from "./awayScenes.ts";
import { storedAwayMessage, storedNoticeTexts, type AwayProfileId } from "./awayProfile.ts";
import { createFrameLoader, type Pack, type PackAction, type Rect } from "./pack.ts";

// Draws the full-screen away animation: the default storyboard (peek in from
// the left, then the right, then hold up the sign) or one of the built-in
// scenes from awayScenes.ts.
type AwayStoryAnchor = "left" | "right" | "bottom";
export type AwayStoryStep = {
  /** A frame reference of the pack (storyboard), or a frame index (scene). */
  frame: string | number;
  oppositeFrame?: string;
  anchor: AwayStoryAnchor;
  durationMs: number;
  /** The blank sign area of this frame, if it shows the sign. */
  sign?: Rect;
  visible?: boolean;
};

// The order and pauses of the storyboard belong to the program (spec Q11);
// the pack provides the frames and their timing.
const STORY_SEGMENTS: { id: string; anchor: AwayStoryAnchor; pauseAfter: boolean }[] = [
  { id: "away-peek-left", anchor: "left", pauseAfter: true },
  { id: "away-peek-right", anchor: "right", pauseAfter: true },
  { id: "away-rise", anchor: "bottom", pauseAfter: false },
];
/** Blank time between the peeks, so each one reads as leaving the screen. */
const PEEK_PAUSE_MS = 160;

export type AwayHintPlace = "side" | "top" | "bottom";
/** Narrower than this, the hint would wrap into more than three lines. */
const HINT_SIDE_MIN_PX = 200;
/** The hint's height with its margins. */
const HINT_TOP_MIN_PX = 64;

/**
 * Where the way-back hint goes, given the free space (CSS px) beside the
 * centred, bottom-anchored away art and above it. Below the art it would
 * cover the sign's lower edge on short screens (720p), so it goes beside the
 * art when there is room (any landscape screen), else above it, and only as
 * a last resort at the bottom.
 */
export function awayHintPlace(sideRoom: number, topRoom: number): AwayHintPlace {
  if (sideRoom >= HINT_SIDE_MIN_PX) return "side";
  if (topRoom >= HINT_TOP_MIN_PX) return "top";
  return "bottom";
}

function signOf(action: PackAction, index: number): Rect | undefined {
  return action.signRect && index >= action.signFrom ? action.signRect : undefined;
}

function actionSteps(action: PackAction, anchor: AwayStoryAnchor): AwayStoryStep[] {
  return action.frames.map((frame, index) => ({
    frame, anchor, durationMs: action.frameMs[index], sign: signOf(action, index),
    ...(action.oppositeFrames && { oppositeFrame: action.oppositeFrames[index] }),
  }));
}

/** The storyboard steps for a pack; segments the pack lacks are left out. */
export function buildStory(pack: Pack): AwayStoryStep[] {
  const steps: AwayStoryStep[] = [];
  for (const { id, anchor, pauseAfter } of STORY_SEGMENTS) {
    const action = pack.actions[id];
    if (!action) continue;
    steps.push(...actionSteps(action, anchor));
    if (pauseAfter) steps.push({ frame: action.frames[action.frames.length - 1], anchor, durationMs: PEEK_PAUSE_MS, visible: false });
  }
  return steps;
}

/** The away screen after the storyboard: the pack's away-hold, centred at the bottom. */
export function buildHold(pack: Pack): AwayStoryStep[] {
  const action = pack.actions["away-hold"];
  return action ? actionSteps(action, "bottom") : [];
}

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

/**
 * `reducedMotion` is the system's "reduce motion" setting: the storyboard is
 * skipped and the away screen holds one frame that still tells the story.
 */
export function createAwayStage(elements: AwayStageElements, getPack: () => Promise<Pack>, reducedMotion: () => boolean = () => false) {
  const { scene, message, art, sprite, canvas, signMessage } = elements;
  const context = canvas.getContext("2d", { alpha: true })!;
  let activeScene: AwayScene | null = null;
  // What the canvas draws from: the active scene, or a return playing over it.
  let sheetArt: SheetArt | null = null;
  let stopScene: (() => void) | null = null;
  // Each storyboard frame is cut into its own bitmap once, so drawing and scaling a
  // frame can never sample pixels from the neighbouring cell of the sheet.
  let storyFrames = new Map<string, ImageBitmap>();
  let story: AwayStoryStep[] = [];
  let hold: AwayStoryStep[] = [];
  let frameSize = 0;
  let currentStep: AwayStoryStep | null = null;
  let storyReady: Promise<void> | undefined;
  let storyTimer = 0;

  async function loadStory(): Promise<void> {
    const pack = await getPack();
    const steps = buildStory(pack);
    const holdSteps = buildHold(pack);
    const load = createFrameLoader(pack);
    const refs = [...new Set([...steps, ...holdSteps].flatMap(({ frame, oppositeFrame }) =>
      oppositeFrame ? [frame as string, oppositeFrame] : [frame as string]))];
    const bitmaps = await Promise.all(refs.map(load));
    storyFrames = new Map(refs.map((ref, index) => [ref, bitmaps[index]]));
    story = steps;
    hold = holdSteps;
    frameSize = pack.frameSize;
  }

  // Pixel-art rendering (spec v0.2, section 5): the frame is enlarged by the
  // largest whole-number factor that fits the screen, with nearest-neighbour
  // sampling, so every source pixel becomes an equal square block. The frame is
  // pinned to the bottom edge (and to the left/right edge for side peeks) so the
  // cut edges of the art sit on the screen edge; spare space stays transparent at
  // the top.
  function showStep(step: AwayStoryStep): void {
    currentStep = step;
    const bitmap = typeof step.frame === "string" ? storyFrames.get(step.frame) : undefined;
    const pixelRatio = window.devicePixelRatio || 1;
    const viewportWidth = Math.round(window.innerWidth * pixelRatio);
    const viewportHeight = Math.round(window.innerHeight * pixelRatio);
    const frameWidth = sheetArt ? sheetArt.frameSize : bitmap?.width ?? (frameSize || 1);
    const frameHeight = sheetArt ? sheetArt.frameSize : bitmap?.height ?? (frameSize || 1);
    const integerScale = Math.max(1, Math.floor(Math.min(viewportWidth / frameWidth, viewportHeight / frameHeight)));
    const opposite = step.oppositeFrame && storyFrames.get(step.oppositeFrame);
    const side = frameWidth * integerScale;
    // Span the viewport only during paired peeks. Each sprite stays square
    // and physically anchored even on a wide screen or after a resize.
    const width = opposite ? Math.max(viewportWidth, side) : side;
    const height = frameHeight * integerScale;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    if (sheetArt) {
      drawScene(context, sheetArt, step.frame as number);
    } else if (bitmap) {
      context.imageSmoothingEnabled = false;
      const right = width - side;
      context.drawImage(bitmap, step.anchor === "right" ? right : 0, 0, side, height);
      if (opposite) context.drawImage(opposite, step.anchor === "left" ? right : 0, 0, side, height);
    }

    sprite.style.opacity = String(step.visible === false ? 0 : 1);
    sprite.style.width = `${width / pixelRatio}px`;
    sprite.style.height = `${height / pixelRatio}px`;
    sprite.style.top = "auto";
    sprite.style.bottom = "0";
    sprite.style.transform = "none";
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
      // The away screen holds a centred frame; keep the hint off it.
      const sideRoom = (viewportWidth - width) / 2 / pixelRatio;
      scene.dataset.awayHint = awayHintPlace(sideRoom, (viewportHeight - height) / pixelRatio);
      scene.style.setProperty("--away-side-room", `${Math.floor(sideRoom)}px`);
    }
    scene.dataset.awayStorySign = String(step.sign !== undefined);
    if (step.sign) {
      // Lay the custom text (up to 20 characters) over the blank sign area
      // given by the pack (signRect, in percent of the frame), and fit it inside.
      const { x, y, w, h } = step.sign;
      signMessage.style.left = `${x}%`;
      signMessage.style.top = `${y}%`;
      signMessage.style.width = `${w}%`;
      signMessage.style.height = `${h}%`;
      const text = message.textContent ?? "";
      signMessage.textContent = text;
      const signWidth = (width / pixelRatio) * (w / 100);
      const signHeight = (height / pixelRatio) * (h / 100);
      const fontSize = Math.min(signHeight * 0.5, (signWidth * 0.9) / Math.max(1, Array.from(text).length));
      signMessage.style.fontSize = `${Math.floor(fontSize)}px`;
    }
  }

  function showSceneFrame(frame: number): void {
    showStep({ frame, anchor: "bottom", durationMs: 0 });
  }

  function playSteps(steps: AwayStoryStep[], loop: boolean, isPlaying: () => boolean, onDone?: () => void): void {
    let stepIndex = 0;
    const advance = (): void => {
      if (!isPlaying()) return;
      if (stepIndex === steps.length && loop && steps.length > 1) stepIndex = 0;
      const step = steps[stepIndex];
      if (!step) {
        storyTimer = 0;
        onDone?.();
        return;
      }
      stepIndex += 1;
      showStep(step);
      // A single held frame needs no timer.
      storyTimer = loop && steps.length === 1 ? 0 : window.setTimeout(advance, step.durationMs);
    };
    advance();
  }

  window.addEventListener("resize", () => {
    if (currentStep && sprite.getClientRects().length > 0) showStep(currentStep);
  });

  return {
    /** The profile last applied to the screen. */
    profile: (): string | undefined => scene.dataset.awayProfile,
    /** Whether a built-in scene (rather than the default storyboard) is active. */
    hasScene: (): boolean => activeScene !== null,
    /** Whether the away screen has art to show after the transition (a scene, or the pack's away-hold). */
    hasHold: (): boolean => activeScene !== null || hold.length > 0,
    /** Whether that art shows the sign with the custom text. */
    holdShowsSign: (): boolean => activeScene === null && hold.some((step) => step.sign !== undefined),

    /** Shows a profile; `sign` replaces the default profile's saved text. */
    applyProfile(profile: AwayProfileId, sign?: string): void {
      scene.dataset.awayProfile = profile;
      message.textContent = profile === "default" ? sign ?? storedAwayMessage() : "";
      const description = profile === "default" ? message.textContent : sceneNotes[profile];
      art.setAttribute("aria-label", description);
      sprite.setAttribute("aria-label", description);
    },

    /** Loads the art for a profile; the default storyboard is loaded once and kept. */
    async load(profile: AwayProfileId, firstBurnt = false): Promise<AwayScene | null> {
      if (profile !== "default") return loadScene(await getPack(), profile, firstBurnt);
      try {
        storyReady ??= loadStory();
        await storyReady;
      } catch (error) {
        storyReady = undefined;
        throw error;
      }
      return null;
    },

    /**
     * Makes a loaded scene (or null for the storyboard) the one to show. With
     * `ownText` its notice carries the user's own text for the scene, if there
     * is one; without it (following the pomodoro app) the pack's text.
     */
    setScene(loaded: AwayScene | null, ownText = true): void {
      activeScene = loaded && { ...loaded, text: ownText ? storedNoticeTexts()[loaded.id] : undefined };
      sheetArt = activeScene;
    },

    // The window can be visible while it grows. In reduced motion, show
    // the same still from the first paint, even before playHold runs.
    showSceneStart(): void {
      if (!activeScene) return;
      showSceneFrame(reducedMotion() ? sceneStillFrame(activeScene.id, activeScene.action) : 0);
    },

    /** Steps through the storyboard while isPlaying() holds, then calls onDone. */
    playStoryboard(isPlaying: () => boolean, onDone: () => void): void {
      playSteps(reducedMotion() ? [] : story, false, isPlaying, onDone);
    },

    stopStoryboard(): void {
      window.clearTimeout(storyTimer);
      storyTimer = 0;
    },

    /** Shows the away screen art: loops the active scene, or the pack's away-hold. */
    playHold(isShowing: () => boolean): void {
      sheetArt = activeScene;
      if (reducedMotion()) {
        if (activeScene) showSceneFrame(sceneStillFrame(activeScene.id, activeScene.action));
        else if (hold.length > 0) showStep(hold[hold.length - 1]);
        return;
      }
      if (activeScene) {
        const regular = activeScene;
        const burnt = regular.burnt && { ...regular.burnt, text: regular.text };
        const burn = cookingRounds(regular.firstBurnt);
        stopScene = playScene(regular.action, (frame) => {
          if (frame === 0 && burnt) sheetArt = burn() ? burnt : regular;
          showSceneFrame(frame);
        });
      } else if (hold.length > 0) playSteps(hold, true, isShowing);
    },

    /** Starts the away screen art over, e.g. after the reduced-motion setting changed. */
    replayHold(isShowing: () => boolean): void {
      stopScene?.();
      stopScene = null;
      window.clearTimeout(storyTimer);
      storyTimer = 0;
      this.playHold(isShowing);
    },

    /**
     * Plays a return (away-return@<profile>) once in place of the away screen
     * art, at the same full-screen size, then calls onDone. clear() stops it
     * without calling onDone.
     */
    playReturn(art: ReturnArt, onDone: () => void): void {
      // The egg is charred from the flare until the plate leaves, not for the entire round.
      const frame = currentStep?.frame;
      if (art.burntAction && activeScene?.burnt && sheetArt?.sheet === activeScene.burnt.sheet &&
          typeof frame === "number" && frame >= 36 && frame <= 76) {
        art = { ...art, action: art.burntAction };
      }
      stopScene?.();
      window.clearTimeout(storyTimer);
      storyTimer = 0;
      if (scene.dataset.awayProfile === "default") {
        // The sign keeps the text it was held up with.
        const { fontWeight, fontFamily } = getComputedStyle(signMessage);
        art = { ...art, sign: { text: message.textContent ?? "", weight: fontWeight, family: fontFamily } };
      } else {
        art = { ...art, text: activeScene?.text };
      }
      sheetArt = art;
      stopScene = playScene(art.action, showSceneFrame, onDone);
    },

    clear(): void {
      stopScene?.();
      stopScene = null;
      window.clearTimeout(storyTimer);
      storyTimer = 0;
      activeScene = null;
      sheetArt = null;
      currentStep = null;
      context.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}
