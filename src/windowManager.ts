import {
  availableMonitors,
  getCurrentWindow,
  LogicalSize,
  PhysicalPosition,
  PhysicalSize,
  primaryMonitor,
  type Monitor,
} from "@tauri-apps/api/window";
import { DEFAULT_PET_SIZE, desktopWindowSize, topKeepingFeet, type PetSize } from "./petSize.ts";

// extra: height added above or below the pet for the 外觀 panel while it is open.
const logicalWindowSize = (size: PetSize, extra = 0): LogicalSize => {
  const { width, height } = desktopWindowSize(size);
  return new LogicalSize(width, height + extra);
};

/** Where the 外觀 panel goes: above the pet, or below it when the screen has no room above. */
export type PanelSide = "above" | "below";
type Room = { above: number; below: number };
const POSITION_STORAGE_KEY = "pomo-chibi.desktop-position.v1";

export type WindowPosition = PhysicalPosition;
type WindowMode = "desktop" | "transition" | "away";

type DragBounds = Pick<DOMRect, "x" | "y" | "width" | "height">;
// The canvas may have entirely transparent borders. Keep it inside the work
// area, allowing only the surrounding transparent window to hang outside.
function reachablePosition(
  position: PhysicalPosition,
  pet: DragBounds,
  monitors: Monitor[],
  primary: Monitor,
  windowSize: LogicalSize,
  liveScale?: number,
  moving = false,
): PhysicalPosition {
  let nearest: PhysicalPosition | undefined;
  let distance = Infinity;
  for (const monitor of monitors) {
    const scale = liveScale ?? monitor.scaleFactor;
    const left = position.x + Math.floor(pet.x * scale);
    const top = position.y + Math.floor(pet.y * scale);
    const right = position.x + Math.ceil((pet.x + pet.width) * scale);
    const bottom = position.y + Math.ceil((pet.y + pet.height) * scale);
    const { x, y } = monitor.position;
    // A fling can overshoot the entire monitor in one frame. Only restore
    // to the centre when recovering a genuinely lost saved/display position.
    if (!moving && (right <= x || bottom <= y ||
        left >= x + monitor.size.width || top >= y + monitor.size.height)) continue;

    const area = monitor.workArea;
    let x0 = area.position.x, y0 = area.position.y;
    let x1 = x0 + area.size.width, y1 = y0 + area.size.height;
    // Cross a real seam freely, without treating gaps or taskbars as usable.
    for (const { workArea: other } of monitors) {
      const a = other.position.x, b = other.position.y;
      const c = a + other.size.width, d = b + other.size.height;
      if (top >= Math.max(y0, b) && bottom <= Math.min(y1, d)) {
        if (c === x0) x0 = a;
        if (a === x1) x1 = c;
      }
      if (left >= Math.max(x0, a) && right <= Math.min(x1, c)) {
        if (d === y0) y0 = b;
        if (b === y1) y1 = d;
      }
    }
    const dx = Math.max(x0 - left, Math.min(0, x1 - right));
    const dy = Math.max(y0 - top, Math.min(0, y1 - bottom));
    if (!dx && !dy) return position;
    const delta = dx * dx + dy * dy;
    if (delta < distance) {
      nearest = new PhysicalPosition(position.x + dx, position.y + dy);
      distance = delta;
    }
  }
  return nearest ?? centeredDesktopPosition(primary, windowSize);
}

function centeredDesktopPosition(monitor: Monitor, windowSize: LogicalSize): PhysicalPosition {
  const scale = monitor.scaleFactor;
  const { width, height } = windowSize.toPhysical(scale);
  return new PhysicalPosition(
    monitor.position.x + Math.round((monitor.size.width - width) / 2),
    monitor.position.y + Math.round((monitor.size.height - height) / 2),
  );
}

function desktopPosition(monitor: Monitor, windowSize: LogicalSize): PhysicalPosition {
  const scale = monitor.scaleFactor;
  const { width, height } = windowSize.toPhysical(scale);
  const margin = 20 * scale;
  return new PhysicalPosition(
    monitor.workArea.position.x + Math.max(0, monitor.workArea.size.width - width - margin),
    monitor.workArea.position.y + Math.max(0, monitor.workArea.size.height - height - margin),
  );
}

function readStoredPosition(): PhysicalPosition | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(POSITION_STORAGE_KEY) ?? "null");
    if (typeof value !== "object" || value === null || !("x" in value) || !("y" in value)) return null;
    const { x, y } = value as { x: unknown; y: unknown };
    return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)
      ? new PhysicalPosition(x, y)
      : null;
  } catch {
    return null;
  }
}

export function createWindowManager(getMode: () => WindowMode, getDragBounds: () => DragBounds) {
  // The desktop window's size follows the pet's, plus any room the 外觀
  // panel needs above it (setPetSize).
  let windowSize = logicalWindowSize(DEFAULT_PET_SIZE);
  let room: Room = { above: 0, below: 0 };
  let placed = false;
  let resizing: Promise<void> = Promise.resolve();
  // While away, the desktop canvas is hidden or laid out in a full-screen
  // window. Use the last desktop measurement when restoring its position.
  let desktopBounds: DragBounds | undefined;
  function measureDesktop(): void {
    if (getMode() !== "desktop") return;
    const rect = getDragBounds();
    if (rect.width > 0 && rect.height > 0 && rect.x >= 0 && rect.y >= 0 &&
        rect.x + rect.width <= windowSize.width && rect.y + rect.height <= windowSize.height) {
      desktopBounds = rect;
    }
  }

  function resolvePosition(position: PhysicalPosition | null, monitors: Monitor[], primary: Monitor | null) {
    if (!position) return primary ? centeredDesktopPosition(primary, windowSize) : null;
    if (!primary || !desktopBounds || !monitors.length) return position;
    return reachablePosition(position, desktopBounds, monitors, primary, windowSize);
  }

  const appWindow = getCurrentWindow();
  let monitorSignature = "";
  let positionSaveTimer = 0;

  function schedulePositionSave(position: PhysicalPosition): void {
    // A window grown for the 外觀 panel is not where the pet lives.
    if (getMode() !== "desktop" || room.above > 0 || room.below > 0) return;
    window.clearTimeout(positionSaveTimer);
    positionSaveTimer = window.setTimeout(() => {
      positionSaveTimer = 0;
      if (getMode() === "desktop") {
        window.localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify({ x: position.x, y: position.y }));
      }
    }, 300);
  }

  async function placeDesktopWindow(position?: PhysicalPosition | null): Promise<void> {
    const primary = await primaryMonitor();
    if (!primary) return;

    await appWindow.setFullscreen(false);
    await appWindow.setSize(windowSize);
    await appWindow.setPosition(position ?? desktopPosition(primary, windowSize));
    await appWindow.setAlwaysOnTop(true);
    await appWindow.setFocusable(false);
    placed = true;
  }

  async function resize(size: PetSize, next: Room): Promise<void> {
    const previous = windowSize;
    const previousBelow = room.below;
    windowSize = logicalWindowSize(size, next.above + next.below);
    room = next;
    desktopBounds = undefined;
    if (!placed || getMode() !== "desktop" ||
        (previous.height === windowSize.height && previousBelow === next.below)) return;
    const [position, scale] = await Promise.all([appWindow.outerPosition(), appWindow.scaleFactor()]);
    // The pet stands at the bottom of the part of the window above the room below it.
    const top = topKeepingFeet(position.y, Math.round((previous.height - previousBelow) * scale),
      Math.round((windowSize.height - next.below) * scale));
    // Move, then resize: the page's resize event then sees the window in its
    // final place, so the dialogs are fitted to the right part of the screen.
    await appWindow.setPosition(new PhysicalPosition(position.x, top));
    await appWindow.setSize(windowSize);
  }

  /**
   * Sizes the desktop window for the pet, with `above` or `below` logical px
   * of room for the 外觀 panel, keeping the pet's feet where they were. Before
   * the window is placed (start-up) or while away, the size is only noted and
   * used when the desktop window is next placed. Calls run one after another.
   */
  function setPetSize(size: PetSize, above = 0, below = 0): Promise<void> {
    const clean = (px: number) => Math.max(0, Math.round(px));
    const next = resizing.then(() => resize(size, { above: clean(above), below: clean(below) }));
    resizing = next.catch(() => undefined);
    return next;
  }

  /**
   * Whether a panel `height` logical px tall fits on screen above the window,
   * or else below it. With no room either way it goes above, and the dialog
   * is fitted into the visible part of the window, over the pet.
   */
  async function panelSide(height: number): Promise<PanelSide> {
    if (!placed || getMode() !== "desktop") return "above";
    const [position, scale, monitors] = await Promise.all([
      appWindow.outerPosition(), appWindow.scaleFactor(), availableMonitors()]);
    const needed = Math.round(height * scale);
    const width = Math.round(windowSize.width * scale);
    const tall = Math.round(windowSize.height * scale);
    const middle = { x: position.x + width / 2, y: position.y + tall / 2 };
    const area = monitors.map((monitor) => monitor.workArea).find(({ position: p, size: s }) =>
      middle.x >= p.x && middle.x < p.x + s.width && middle.y >= p.y && middle.y < p.y + s.height);
    if (!area) return "above";
    if (position.y - needed >= area.position.y) return "above";
    if (position.y + tall + needed <= area.position.y + area.size.height) return "below";
    return "above";
  }

  async function restoreDesktop(position: PhysicalPosition | null): Promise<void> {
    const monitors = await availableMonitors();
    const primary = await primaryMonitor();
    await placeDesktopWindow(resolvePosition(position, monitors, primary));
  }

  async function coverMonitor(primary: Monitor): Promise<void> {
    await appWindow.setPosition(primary.position);
    await appWindow.setSize(new PhysicalSize(primary.size.width, primary.size.height));
  }

  async function showAway(primary: Monitor, phase: "transition" | "away"): Promise<void> {
    // The entrance animation must not take keyboard focus.
    if (phase === "transition") await appWindow.setFullscreen(false);
    await appWindow.setFocusable(phase === "away");
    await coverMonitor(primary);
    await appWindow.setAlwaysOnTop(true);
    await appWindow.show();
    if (phase === "away") await appWindow.setFocus();
  }

  async function reconcilePosition(): Promise<void> {
    const monitors = await availableMonitors();
    const primary = await primaryMonitor();
    if (!primary || monitors.length === 0 || getMode() === "transition") return;

    const nextSignature = monitors
      .map((monitor) => `${monitor.position.x},${monitor.position.y}:${monitor.size.width}x${monitor.size.height}:${monitor.scaleFactor}`)
      .sort()
      .join("|");
    const changed = nextSignature !== monitorSignature;
    monitorSignature = nextSignature;

    if (getMode() === "away") {
      if (changed) await coverMonitor(primary);
      return;
    }

    // A move event can arrive while a native window query is in flight.
    if (positionSaveTimer) return;
    const position = await appWindow.outerPosition();
    if (getMode() !== "desktop" || positionSaveTimer) return;
    measureDesktop();
    if (!desktopBounds) return;
    const target = reachablePosition(position, desktopBounds, monitors, primary, windowSize, window.devicePixelRatio);
    if (target.x !== position.x || target.y !== position.y) await appWindow.setPosition(target);
  }

  const onResize = () => void reconcilePosition();

  async function initialize(): Promise<void> {
    void appWindow.onMoved(({ payload }) => schedulePositionSave(payload));
    window.addEventListener("resize", onResize);
    // The window starts hidden (tauri.conf.json) so the pet never flashes at
    // the system's default position before moving. Show it once placed, and
    // also if placement fails, so the pet cannot stay invisible.
    try {
      const monitors = await availableMonitors();
      measureDesktop();
      const stored = readStoredPosition();
      const primary = await primaryMonitor();
      // With no saved position, use the lower right of the work area on first run.
      await placeDesktopWindow(stored ? resolvePosition(stored, monitors, primary) : null);
      await reconcilePosition();
    } finally {
      await appWindow.show();
    }
  }

  async function watchMonitors(): Promise<void> {
    window.setInterval(onResize, 2000);
    await appWindow.onScaleChanged(onResize);
    await appWindow.onResized(onResize);
  }

  // A parked pet can leave part of the webview off-screen. Put the menu and
  // its dialogs in the largest visible work area without moving the pet.
  async function visibleDesktop() {
    const [position, monitors] = await Promise.all([appWindow.outerPosition(), availableMonitors()]);
    const { width, height } = windowSize;
    let visible: { left: number; top: number; width: number; height: number } = { left: 0, top: 0, width, height };
    let largest = 0;
    for (const { workArea, scaleFactor } of monitors) {
      const scale = window.devicePixelRatio || scaleFactor;
      const x = workArea.position.x - position.x;
      const y = workArea.position.y - position.y;
      const left = Math.max(0, Math.ceil(x / scale));
      const top = Math.max(0, Math.ceil(y / scale));
      const right = Math.min(width, Math.floor((x + workArea.size.width) / scale));
      const bottom = Math.min(height, Math.floor((y + workArea.size.height) / scale));
      if (right <= left || bottom <= top) continue;
      const area = (right - left) * (bottom - top);
      if (area > largest) {
        largest = area;
        visible = { left, top, width: right - left, height: bottom - top };
      }
    }
    // The window's own size too: the page may not have been resized yet.
    return { ...visible, windowWidth: width, windowHeight: height };
  }

  // A drag is scoped to one desktop gesture. Use the same physical
  // coordinates as onMoved and constrain the pet, not the transparent window.
  async function beginPetMove() {
    const [origin, monitors, primary] = await Promise.all([
      appWindow.outerPosition(), availableMonitors(), primaryMonitor(),
    ]);
    const scale = window.devicePixelRatio || 1;
    const rect = getDragBounds();
    const screens = monitors.length ? monitors : primary ? [primary] : [];
    return async (dx: number, dy: number) => {
      if (getMode() !== "desktop") return;
      const next = new PhysicalPosition(origin.x + Math.round(dx * scale), origin.y + Math.round(dy * scale));
      const display = primary ?? screens[0];
      if (!display || !rect.width || !rect.height) return;
      const bounded = reachablePosition(next, rect, screens, display, windowSize, window.devicePixelRatio || scale, true);
      await appWindow.setPosition(bounded);
      return { x: Math.sign(bounded.x - next.x), y: Math.sign(bounded.y - next.y) };
    };
  }

  async function hide(): Promise<void> {
    await appWindow.setFocusable(false);
    await appWindow.hide();
  }

  return {
    initialize,
    watchMonitors,
    visibleDesktop,
    primaryMonitor,
    showAway,
    placeDesktopWindow,
    restoreDesktop,
    setPetSize,
    panelSide,
    hide,
    outerPosition: () => appWindow.outerPosition(),
    isVisible: () => appWindow.isVisible(),
    setFocusable: (value: boolean) => appWindow.setFocusable(value),
    focus: () => appWindow.setFocus(),
    beginPetMove,
    startDragging: () => appWindow.startDragging(),
    close: () => appWindow.close(),
  };
}
