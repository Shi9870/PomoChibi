import {
  availableMonitors,
  getCurrentWindow,
  LogicalSize,
  PhysicalPosition,
  PhysicalSize,
  primaryMonitor,
  type Monitor,
} from "@tauri-apps/api/window";

const DESKTOP_SIZE = new LogicalSize(320, 280);
const POSITION_STORAGE_KEY = "pomo-chibi.desktop-position.v1";

export type WindowPosition = PhysicalPosition;
type WindowMode = "desktop" | "transition" | "away";

function containsRect(monitor: Monitor, position: PhysicalPosition, size: PhysicalSize): boolean {
  const left = monitor.position.x;
  const top = monitor.position.y;
  const right = left + monitor.size.width;
  const bottom = top + monitor.size.height;
  return (
    position.x >= left &&
    position.y >= top &&
    position.x + size.width <= right &&
    position.y + size.height <= bottom
  );
}

function centeredDesktopPosition(monitor: Monitor): PhysicalPosition {
  const scale = monitor.scaleFactor;
  const { width, height } = DESKTOP_SIZE.toPhysical(scale);
  return new PhysicalPosition(
    monitor.position.x + Math.round((monitor.size.width - width) / 2),
    monitor.position.y + Math.round((monitor.size.height - height) / 2),
  );
}

function desktopPosition(monitor: Monitor): PhysicalPosition {
  const scale = monitor.scaleFactor;
  const { width, height } = DESKTOP_SIZE.toPhysical(scale);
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

// Stored coordinates are physical. The desktop window size is logical,
// so validate it at the scale of each candidate monitor.
function resolvePosition(
  position: PhysicalPosition | null,
  monitors: Monitor[],
  primary: Monitor | null,
): PhysicalPosition | null {
  if (position && monitors.some((monitor) =>
    containsRect(monitor, position, DESKTOP_SIZE.toPhysical(monitor.scaleFactor)),
  )) return position;
  return primary ? centeredDesktopPosition(primary) : null;
}

export function createWindowManager(getMode: () => WindowMode) {
  const appWindow = getCurrentWindow();
  let monitorSignature = "";
  let positionSaveTimer = 0;

  function schedulePositionSave(position: PhysicalPosition): void {
    if (getMode() !== "desktop") return;
    window.clearTimeout(positionSaveTimer);
    positionSaveTimer = window.setTimeout(() => {
      if (getMode() === "desktop") {
        window.localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify({ x: position.x, y: position.y }));
      }
    }, 300);
  }

  async function placeDesktopWindow(position?: PhysicalPosition | null): Promise<void> {
    const primary = await primaryMonitor();
    if (!primary) return;

    await appWindow.setFullscreen(false);
    await appWindow.setSize(DESKTOP_SIZE);
    await appWindow.setPosition(position ?? desktopPosition(primary));
    await appWindow.setAlwaysOnTop(true);
    await appWindow.setFocusable(false);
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
    if (!primary || monitors.length === 0) return;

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

    const position = await appWindow.outerPosition();
    const size = await appWindow.outerSize();
    if (!monitors.some((monitor) => containsRect(monitor, position, size))) {
      await appWindow.setPosition(centeredDesktopPosition(primary));
    }
  }

  const onResize = () => void reconcilePosition();

  async function initialize(): Promise<void> {
    void appWindow.onMoved(({ payload }) => schedulePositionSave(payload));
    window.addEventListener("resize", onResize);
    const monitors = await availableMonitors();
    const stored = readStoredPosition();
    const primary = await primaryMonitor();
    // With no saved position, use the lower right of the work area on first run.
    await placeDesktopWindow(stored ? resolvePosition(stored, monitors, primary) : null);
    await reconcilePosition();
    await appWindow.show();
  }

  async function watchMonitors(): Promise<void> {
    window.setInterval(onResize, 2000);
    await appWindow.onScaleChanged(onResize);
    await appWindow.onResized(onResize);
  }

  async function hide(): Promise<void> {
    await appWindow.setFocusable(false);
    await appWindow.hide();
  }

  return {
    initialize,
    watchMonitors,
    primaryMonitor,
    showAway,
    placeDesktopWindow,
    restoreDesktop,
    hide,
    outerPosition: () => appWindow.outerPosition(),
    isVisible: () => appWindow.isVisible(),
    setFocusable: (value: boolean) => appWindow.setFocusable(value),
    startDragging: () => appWindow.startDragging(),
    close: () => appWindow.close(),
  };
}
