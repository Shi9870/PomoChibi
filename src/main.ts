import {
  availableMonitors,
  getCurrentWindow,
  LogicalSize,
  PhysicalPosition,
  PhysicalSize,
  primaryMonitor,
  type Monitor,
} from "@tauri-apps/api/window";

type Mode = "focus" | "rest" | "away";
type DesktopMode = Exclude<Mode, "away">;

const DESKTOP_SIZE = new LogicalSize(320, 280);
const POSITION_STORAGE_KEY = "pomo-chibi.desktop-position.v1";
const AWAY_MESSAGE_STORAGE_KEY = "pomo-chibi.away-message.v1";
const DEFAULT_AWAY_MESSAGE = "主人暫離中";
const scene = document.querySelector<HTMLElement>("#scene")!;
const stateLabel = document.querySelector<HTMLElement>("#status-label")!;
const speech = document.querySelector<HTMLElement>("#speech")!;
const contextMenu = document.querySelector<HTMLElement>("#context-menu")!;
const awayMessage = document.querySelector<HTMLElement>("#away-message")!;
const awaySettings = document.querySelector<HTMLDialogElement>("#away-settings")!;
const awaySettingsForm = document.querySelector<HTMLFormElement>("#away-settings-form")!;
const awayMessageInput = document.querySelector<HTMLInputElement>("#away-message-input")!;
const awayMessageCount = document.querySelector<HTMLElement>("#away-message-count")!;
const appWindow = getCurrentWindow();

let mode: Mode = "focus";
let returnMode: DesktopMode = "focus";
let savedPosition: PhysicalPosition | null = null;
let wakeAfter = Number.POSITIVE_INFINITY;
let monitorSignature = "";
let positionSaveTimer = 0;

const copy: Record<Mode, { label: string; speech: string }> = {
  focus: { label: "專注中", speech: "一起安靜專注吧。" },
  rest: { label: "休息中", speech: "喝口水，伸展一下。" },
  away: { label: "暫離中", speech: "主人暫離中" },
};

function renderMode(nextMode: Mode): void {
  mode = nextMode;
  scene.dataset.mode = nextMode;
  stateLabel.textContent = copy[nextMode].label;
  speech.textContent = nextMode === "away" ? "" : copy[nextMode].speech;
  document.querySelectorAll<HTMLButtonElement>("[data-state]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.state === nextMode));
  });
}

function updateAwayMessageCount(): void {
  const characters = Array.from(awayMessageInput.value).slice(0, 20);
  awayMessageInput.value = characters.join("");
  awayMessageCount.textContent = `${characters.length} / 20`;
}

function openAwaySettings(): void {
  closeContextMenu();
  awayMessageInput.value = awayMessage.textContent ?? DEFAULT_AWAY_MESSAGE;
  updateAwayMessageCount();
  void appWindow.setFocusable(true).then(() => {
    awaySettings.showModal();
    awayMessageInput.focus();
  });
}

function closeAwaySettings(): void {
  if (awaySettings.open) awaySettings.close();
  void appWindow.setFocusable(false);
}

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
  const width = DESKTOP_SIZE.width * scale;
  const height = DESKTOP_SIZE.height * scale;
  return new PhysicalPosition(
    monitor.position.x + Math.round((monitor.size.width - width) / 2),
    monitor.position.y + Math.round((monitor.size.height - height) / 2),
  );
}

function desktopPosition(monitor: Monitor): PhysicalPosition {
  const scale = monitor.scaleFactor;
  const width = DESKTOP_SIZE.width * scale;
  const height = DESKTOP_SIZE.height * scale;
  const margin = 20 * scale;
  return new PhysicalPosition(
    monitor.workArea.position.x + Math.max(0, monitor.workArea.size.width - width - margin),
    monitor.workArea.position.y + Math.max(0, monitor.workArea.size.height - height - margin),
  );
}

function readStoredPosition(): PhysicalPosition | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(POSITION_STORAGE_KEY) ?? "null");
    if (typeof value !== "object" || value === null || !("x" in value) || !("y" in value)) return null;
    const { x, y } = value as { x: unknown; y: unknown };
    return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)
      ? new PhysicalPosition(x, y)
      : null;
  } catch {
    return null;
  }
}

function schedulePositionSave(position: PhysicalPosition): void {
  if (mode === "away") return;
  window.clearTimeout(positionSaveTimer);
  positionSaveTimer = window.setTimeout(() => {
    if (mode !== "away") localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify({ x: position.x, y: position.y }));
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

async function enterAway(): Promise<void> {
  const primary = await primaryMonitor();
  if (!primary) return;

  returnMode = mode === "away" ? returnMode : mode;
  savedPosition = await appWindow.outerPosition();
  renderMode("away");
  await appWindow.setFocusable(true);
  await appWindow.setPosition(primary.position);
  await appWindow.setSize(new PhysicalSize(primary.size.width, primary.size.height));
  await appWindow.setAlwaysOnTop(true);
  await appWindow.show();
  await appWindow.setFocus();
  wakeAfter = Date.now() + 700;
}

async function leaveAway(nextMode: DesktopMode = returnMode): Promise<void> {
  renderMode(nextMode);
  const monitors = await availableMonitors();
  const primary = await primaryMonitor();
  const safePosition = savedPosition && monitors.some((monitor) =>
    containsRect(
      monitor,
      savedPosition!,
      new PhysicalSize(DESKTOP_SIZE.width * monitor.scaleFactor, DESKTOP_SIZE.height * monitor.scaleFactor),
    ),
  )
    ? savedPosition
    : primary
      ? centeredDesktopPosition(primary)
      : null;
  await placeDesktopWindow(safePosition);
  wakeAfter = Number.POSITIVE_INFINITY;
}

async function setMode(nextMode: Mode): Promise<void> {
  closeContextMenu();
  if (nextMode === "away") {
    if (mode !== "away") await enterAway();
    return;
  }
  if (mode === "away") {
    await leaveAway(nextMode);
    return;
  }
  renderMode(nextMode);
}

function closeContextMenu(): void {
  contextMenu.hidden = true;
  contextMenu.replaceChildren();
}

function addMenuButton(label: string, action: () => void): void {
  const button = document.createElement("button");
  button.type = "button";
  button.role = "menuitem";
  button.textContent = label;
  button.addEventListener("click", () => void action());
  contextMenu.append(button);
}

function openContextMenu(event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
  if (mode === "away") {
    void leaveAway();
    return;
  }
  closeContextMenu();
  addMenuButton("切換到專注", () => void setMode("focus"));
  addMenuButton("切換到休息", () => void setMode("rest"));
  addMenuButton("切換到暫離", () => void setMode("away"));
  addMenuButton("編輯暫離牌", openAwaySettings);
  addMenuButton("隱藏小精靈", () => void hideCompanion());
  addMenuButton("結束程式", () => void appWindow.close());

  const menuWidth = 190;
  const menuHeight = contextMenu.childElementCount * 38 + 12;
  contextMenu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8))}px`;
  contextMenu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8))}px`;
  contextMenu.hidden = false;
}
async function hideCompanion(): Promise<void> {
  closeContextMenu();
  await appWindow.setFocusable(false);
  await appWindow.hide();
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

  if (mode === "away") {
    if (changed) {
      await appWindow.setPosition(primary.position);
      await appWindow.setSize(new PhysicalSize(primary.size.width, primary.size.height));
    }
    return;
  }

  const position = await appWindow.outerPosition();
  const size = await appWindow.outerSize();
  if (!monitors.some((monitor) => containsRect(monitor, position, size))) {
    await appWindow.setPosition(centeredDesktopPosition(primary));
  }
}

window.addEventListener("contextmenu", openContextMenu);

awayMessageInput.addEventListener("input", updateAwayMessageCount);
awaySettingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const message = Array.from(awayMessageInput.value).slice(0, 20).join("").trim() || DEFAULT_AWAY_MESSAGE;
  awayMessage.textContent = message;
  localStorage.setItem(AWAY_MESSAGE_STORAGE_KEY, message);
  closeAwaySettings();
});
document.querySelector<HTMLButtonElement>("#away-settings-cancel")!.addEventListener("click", closeAwaySettings);
awaySettings.addEventListener("close", () => void appWindow.setFocusable(false));

const petArt = document.querySelector<SVGElement>(".pet-art")!;
petArt.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || mode === "away") return;
  event.preventDefault();
  void appWindow.startDragging();
});

void appWindow.onMoved(({ payload }) => schedulePositionSave(payload));
window.addEventListener("click", (event) => {
  if (!contextMenu.hidden && !contextMenu.contains(event.target as Node)) closeContextMenu();
});
window.addEventListener("pointermove", () => {
  if (mode === "away" && Date.now() >= wakeAfter) void leaveAway();
});
window.addEventListener("keydown", (event) => {
  if (mode !== "away" || ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  void leaveAway();
}, true);

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-state]")) {
  button.addEventListener("click", () => {
    const nextMode = button.dataset.state as Mode | undefined;
    if (nextMode) void setMode(nextMode);
  });
}

window.addEventListener("resize", () => void reconcilePosition());

async function start(): Promise<void> {
  renderMode("focus");
  const savedMessage = localStorage.getItem(AWAY_MESSAGE_STORAGE_KEY);
  awayMessage.textContent = savedMessage ? Array.from(savedMessage).slice(0, 20).join("") : DEFAULT_AWAY_MESSAGE;
  const monitors = await availableMonitors();
  const storedPosition = readStoredPosition();
  const validStoredPosition = storedPosition && monitors.some((monitor) =>
    containsRect(
      monitor,
      storedPosition,
      new PhysicalSize(DESKTOP_SIZE.width * monitor.scaleFactor, DESKTOP_SIZE.height * monitor.scaleFactor),
    ),
  );
  const primary = await primaryMonitor();
  const initialPosition = storedPosition
    ? validStoredPosition && storedPosition
      ? storedPosition
      : primary
        ? centeredDesktopPosition(primary)
        : null
    : null;
  await placeDesktopWindow(initialPosition);
  await reconcilePosition();
  await appWindow.show();
  window.setInterval(() => void reconcilePosition(), 2000);
  await appWindow.onScaleChanged(() => void reconcilePosition());
  await appWindow.onResized(() => void reconcilePosition());
}

void start();
