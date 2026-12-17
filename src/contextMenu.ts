import type { AwayFlow } from "./awayFlow";
import type { Mode } from "./types";
import type { createWindowManager } from "./windowManager";

// The right-click menu. On the desktop it opens a menu fitted inside the part
// of the window that is on screen; during the away transition a right click
// cancels it, and on the away screen it brings the pet back.
type WindowManager = ReturnType<typeof createWindowManager>;
export type MenuArea = Awaited<ReturnType<WindowManager["visibleDesktop"]>>;

export type ContextMenuDeps = {
  element: HTMLElement;
  scene: HTMLElement;
  appWindow: Pick<WindowManager, "visibleDesktop" | "hide" | "close">;
  away: Pick<AwayFlow, "isTransitioning" | "isTransitionActive" | "cancel" | "leave">;
  getMode(): Mode;
  setMode(mode: Mode): Promise<void>;
  isCycleActive(): boolean;
  hasWakeConsent(): boolean;
  openSettings(): void;
  /** Developer builds add a submenu of test actions. */
  devMenu?: { label: string; open(menu: ContextMenu, event: MouseEvent, area: MenuArea): void };
};

export type ContextMenu = ReturnType<typeof createContextMenu>;

export function createContextMenu(deps: ContextMenuDeps) {
  const { element, scene, appWindow, away } = deps;

  function close(): void {
    element.hidden = true;
    element.replaceChildren();
  }

  function addButton(label: string, action: () => void, disabled = false, parent: HTMLElement = element): void {
    const button = document.createElement("button");
    button.type = "button";
    button.role = "menuitem";
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener("click", () => void action());
    parent.append(button);
  }

  function place(event: MouseEvent, width: number, area: MenuArea): void {
    const menuWidth = Math.min(width, area.width - 16);
    const x = Math.max(area.left + 8, Math.min(event.clientX, area.left + area.width - menuWidth - 8));
    element.style.width = menuWidth + "px";
    element.scrollTop = 0;
    element.style.maxHeight = (area.height - 16) + "px";
    element.style.left = x + "px";
    element.style.top = "8px";
    element.hidden = false;
    const menuHeight = element.getBoundingClientRect().height;
    const y = Math.max(area.top + 8, Math.min(event.clientY, area.top + area.height - menuHeight - 8));
    element.style.top = y + "px";
  }

  // The part of the window that is on screen, for the menu and the dialogs.
  async function visibleArea(): Promise<MenuArea> {
    // If the monitor query fails, use the whole window.
    return appWindow.visibleDesktop().catch(() => ({
      left: 0, top: 0, width: window.innerWidth, height: window.innerHeight,
      windowWidth: window.innerWidth, windowHeight: window.innerHeight,
    }));
  }

  function fitDialogs(area: MenuArea): void {
    scene.style.setProperty("--dialog-inset",
      `${area.top}px ${area.windowWidth - area.left - area.width}px ${area.windowHeight - area.top - area.height}px ${area.left}px`);
    scene.style.setProperty("--visible-width", area.width + "px");
    scene.style.setProperty("--visible-height", area.height + "px");
  }

  async function hideCompanion(): Promise<void> {
    close();
    await appWindow.hide();
  }

  async function open(event: MouseEvent): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    if (away.isTransitioning()) {
      if (away.isTransitionActive() && deps.hasWakeConsent()) void away.cancel();
      return;
    }
    if (deps.getMode() === "away") {
      void away.leave();
      return;
    }
    const area = await visibleArea();
    if (deps.getMode() === "away" || away.isTransitioning()) return;
    close();
    fitDialogs(area);
    const cycleActive = deps.isCycleActive();
    addButton("切換到專注", () => void deps.setMode("focus"), cycleActive);
    addButton("切換到休息", () => void deps.setMode("rest"), cycleActive);
    addButton("切換到暫離", () => void deps.setMode("away"));
    addButton("設定", deps.openSettings);
    const devMenu = deps.devMenu;
    if (devMenu) addButton(devMenu.label, () => devMenu.open(menu, event, area));
    addButton("隱藏小精靈", () => void hideCompanion());
    addButton("結束程式", () => void appWindow.close());

    place(event, 190, area);
  }

  const menu = {
    element, open, close, addButton, place,
    /** Fits the dialogs to the screen again after the window changed size. */
    refitDialogs: async () => fitDialogs(await visibleArea()),
  };

  window.addEventListener("contextmenu", open);
  // The window can change size under an open dialog (設定 › 外觀, DPI).
  window.addEventListener("resize", () => {
    if (deps.getMode() !== "away" && !away.isTransitioning() && document.querySelector("dialog[open]")) {
      void menu.refitDialogs();
    }
  });
  window.addEventListener("click", (event) => {
    if (!element.hidden && !event.composedPath().includes(element)) close();
  });

  return menu;
}
