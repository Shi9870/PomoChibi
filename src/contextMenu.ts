import type { AwayFlow } from "./awayFlow";
import { AWAY_PROFILE_LABELS, AWAY_PROFILES, type AwayProfileId } from "./awayProfile.ts";
import type { PopupFocus } from "./popupFocus";
import type { Mode } from "./types";
import type { createWindowManager } from "./windowManager";

// The right-click menu. On the desktop it opens a menu fitted inside the part
// of the window that is on screen; during the away transition a right click
// cancels it, and on the away screen it brings the pet back. Its 暫離 item
// opens a submenu of the away scenes beside it, on whichever side has room.
type WindowManager = ReturnType<typeof createWindowManager>;
export type MenuArea = Awaited<ReturnType<WindowManager["visibleDesktop"]>>;

export type ContextMenuDeps = {
  element: HTMLElement;
  popupFocus: PopupFocus;
  scene: HTMLElement;
  appWindow: Pick<WindowManager, "visibleDesktop" | "hide" | "close">;
  away: Pick<AwayFlow, "isTransitioning" | "isTransitionActive" | "cancel" | "leave">;
  getMode(): Mode;
  setMode(mode: Mode): Promise<void>;
  /** 開始循環, or 停止循環 with the phase and time left as a second line. */
  cycleItem(): { label: string; detail?: string };
  toggleCycle(): void;
  awayProfile(): AwayProfileId;
  /** Saves the scene and goes away with it. */
  chooseAway(profile: AwayProfileId): void;
  /** Opens 設定 › 暫離情境, where the default sign's text is edited. */
  editAwaySign(): void;
  drawAwayThumbnail(profile: AwayProfileId, canvas: HTMLCanvasElement): void;
  hasWakeConsent(): boolean;
  openSettings(): void;
  /** Developer builds add a submenu of test actions. */
  devMenu?: { label: string; open(menu: ContextMenu, event: MouseEvent, area: MenuArea): void };
};

export type ContextMenu = ReturnType<typeof createContextMenu>;

export function createContextMenu(deps: ContextMenuDeps) {
  const { element, scene, appWindow, away } = deps;
  const submenu = document.createElement("div");
  submenu.className = "context-menu context-submenu";
  submenu.role = "menu";
  submenu.ariaLabel = "暫離情境";
  submenu.hidden = true;
  element.after(submenu);
  let area: MenuArea | null = null;

  function closeSubmenu(): void {
    submenu.hidden = true;
    submenu.replaceChildren();
    element.querySelector("[aria-haspopup]")?.setAttribute("aria-expanded", "false");
  }

  function close(): void {
    deps.popupFocus.close(close);
    closeSubmenu();
    element.hidden = true;
    element.replaceChildren();
  }

  function addButton(label: string, action: () => void, disabled = false, parent: HTMLElement = element): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.role = "menuitem";
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener("click", () => void action());
    parent.append(button);
    return button;
  }

  // Beside the menu, level with its 暫離 item; over the menu if neither side has room.
  function placeSubmenu(anchor: HTMLElement, at: MenuArea): void {
    submenu.style.maxHeight = (at.height - 16) + "px";
    submenu.style.left = "0px";
    submenu.style.top = "0px";
    submenu.hidden = false;
    const menuBox = element.getBoundingClientRect();
    const { width, height } = submenu.getBoundingClientRect();
    const minX = at.left + 8;
    const maxX = at.left + at.width - 8;
    let x: number;
    if (menuBox.right + 4 + width <= maxX) x = menuBox.right + 4;
    else if (menuBox.left - 4 - width >= minX) x = menuBox.left - 4 - width;
    else x = Math.max(minX, Math.min(menuBox.left, maxX - width));
    const y = Math.max(at.top + 8, Math.min(anchor.getBoundingClientRect().top - 6, at.top + at.height - height - 8));
    submenu.style.left = x + "px";
    submenu.style.top = y + "px";
  }

  function openSubmenu(anchor: HTMLButtonElement): void {
    if (!area || !submenu.hidden) return;
    const current = deps.awayProfile();
    for (const profile of AWAY_PROFILES) {
      const button = addButton("", () => {
        close();
        deps.chooseAway(profile);
      }, false, submenu);
      button.role = "menuitemradio";
      button.setAttribute("aria-checked", String(profile === current));
      button.dataset.awayProfile = profile;
      const picture = document.createElement("canvas");
      picture.className = "menu-thumbnail";
      picture.ariaHidden = "true";
      const name = document.createElement("span");
      name.textContent = AWAY_PROFILE_LABELS[profile];
      button.append(picture, name);
      deps.drawAwayThumbnail(profile, picture);
    }
    submenu.append(Object.assign(document.createElement("hr"), { className: "menu-separator" }));
    addButton("修改牌子文字…", () => {
      close();
      deps.editAwaySign();
    }, false, submenu);
    anchor.setAttribute("aria-expanded", "true");
    placeSubmenu(anchor, area);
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
    deps.popupFocus.open(close);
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
    if (document.querySelector("dialog[open]")) return;
    if (away.isTransitioning()) {
      if (away.isTransitionActive() && deps.hasWakeConsent()) void away.cancel();
      return;
    }
    if (deps.getMode() === "away") {
      void away.leave();
      return;
    }
    const visible = await visibleArea();
    if (deps.getMode() === "away" || away.isTransitioning()) return;
    close();
    area = visible;
    fitDialogs(visible);
    const cycle = deps.cycleItem();
    const cycleButton = addButton(cycle.label, () => {
      close();
      deps.toggleCycle();
    });
    if (cycle.detail) {
      cycleButton.append(Object.assign(document.createElement("span"), { className: "menu-detail", textContent: cycle.detail }));
    }
    // Pointing at it already opens the list, so a click keeps it open.
    const awayButton = addButton("暫離 ›", () => {
      openSubmenu(awayButton);
      submenu.querySelector<HTMLButtonElement>("[aria-checked=true]")?.focus({ preventScroll: true });
    });
    awayButton.setAttribute("aria-haspopup", "menu");
    awayButton.setAttribute("aria-expanded", "false");
    awayButton.addEventListener("pointerenter", () => openSubmenu(awayButton));
    addButton("設定", deps.openSettings);
    const devMenu = deps.devMenu;
    if (devMenu) addButton(devMenu.label, () => devMenu.open(menu, event, visible));
    addButton("隱藏小精靈", () => void hideCompanion());
    addButton("結束程式", () => void appWindow.close());
    // Pointing at another item puts the scene list away again.
    for (const button of element.querySelectorAll<HTMLButtonElement>("button")) {
      if (button !== awayButton) button.addEventListener("pointerenter", closeSubmenu);
    }

    place(event, 150, visible);
  }

  const menu = {
    element, open, close, addButton, place,
    /** Fits the dialogs to the screen again after the window changed size. */
    refitDialogs: async () => fitDialogs(await visibleArea()),
  };

  window.addEventListener("contextmenu", open);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !element.hidden) close();
  });
  // The window can change size under an open dialog (設定 › 外觀, DPI).
  window.addEventListener("resize", () => {
    if (deps.getMode() !== "away" && !away.isTransitioning() && document.querySelector("dialog[open]")) {
      void menu.refitDialogs();
    }
  });
  window.addEventListener("click", (event) => {
    const path = event.composedPath();
    if (!element.hidden && !path.includes(element) && !path.includes(submenu)) close();
  });

  return menu;
}
