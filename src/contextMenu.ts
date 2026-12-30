import type { AwayFlow } from "./awayFlow";
import { AWAY_PROFILE_LABELS, AWAY_PROFILES, type AwayProfileId } from "./awayProfile.ts";
import type { PopupFocus } from "./popupFocus";
import { besideX, keepInside } from "./submenuPlacement";
import type { Mode } from "./types";
import type { createWindowManager } from "./windowManager";

// The right-click menu. On the desktop it opens a menu fitted inside the part
// of the window that is on screen; during the away transition a right click
// cancels it, and on the away screen it brings the pet back. A click on its
// 暫離 item opens a submenu of the away scenes, and outside a cycle a click on
// 狀態 opens one of what the pet does while resting. Pointing at them opens
// nothing. The list goes beside the menu on whichever side has room; near a
// screen edge, where neither has, it takes the menu's place with 「‹ 返回」 at
// its top, so it never covers the menu's other items.
const REST_ACTIVITIES = [["rest", "休息中"], ["game", "遊戲中"], ["music", "聽音樂中"]] as const;
export type RestActivity = (typeof REST_ACTIVITIES)[number][0];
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
  /** 狀態 ›: what the pet does while resting; null hides the item (during a cycle). */
  restActivity(): RestActivity | null;
  chooseRestActivity(activity: RestActivity): void;
  awayProfile(): AwayProfileId;
  /** Saves the scene and goes away with it. */
  chooseAway(profile: AwayProfileId): void;
  /** Opens the page where the default sign's and the scenes' notice texts are edited. */
  editAwaySign(): void;
  drawAwayThumbnail(profile: AwayProfileId, canvas: HTMLCanvasElement): void;
  hasWakeConsent(): boolean;
  /** Why the cycle and away items are off (following the pomodoro app), or null. */
  blockedReason?(): string | null;
  openMusic(): void;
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
  submenu.hidden = true;
  element.after(submenu);
  let area: MenuArea | null = null;

  let submenuAnchor: HTMLElement | null = null;

  function closeSubmenu(): void {
    submenu.hidden = true;
    submenu.replaceChildren();
    submenu.style.width = "";
    element.classList.remove("replaced");
    submenuAnchor?.setAttribute("aria-expanded", "false");
    submenuAnchor = null;
  }

  /** 「‹ 返回」 or Esc in a list: the menu again, at the item that opened it. */
  function backToMenu(): void {
    const anchor = submenuAnchor;
    closeSubmenu();
    anchor?.focus({ preventScroll: true });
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

  // Beside the menu, level with its item. If neither side has room, in the
  // menu's place: 「‹ 返回」 first, and the menu itself out of sight.
  function placeSubmenu(anchor: HTMLElement, at: MenuArea): void {
    submenu.style.maxHeight = (at.height - 16) + "px";
    submenu.style.left = "0px";
    submenu.style.top = "0px";
    submenu.hidden = false;
    const menuBox = element.getBoundingClientRect();
    const x = besideX(menuBox, submenu.getBoundingClientRect().width, at);
    if (x !== null) {
      const { height } = submenu.getBoundingClientRect();
      submenu.style.left = x + "px";
      submenu.style.top = keepInside(anchor.getBoundingClientRect().top - 6, height, at.top, at.height) + "px";
      return;
    }
    const back = addButton("‹ 返回", backToMenu, false, submenu);
    back.dataset.submenuBack = "";
    submenu.prepend(back);
    submenu.style.width = menuBox.width + "px";
    element.classList.add("replaced");
    const { height } = submenu.getBoundingClientRect();
    submenu.style.left = menuBox.left + "px";
    submenu.style.top = keepInside(menuBox.top, height, at.top, at.height) + "px";
  }

  /** Opens the list for an item, or puts it away on a second click; another item's list closes first. */
  function toggleSubmenu(anchor: HTMLButtonElement, fill: () => void): void {
    if (!area) return;
    if (submenuAnchor === anchor) {
      closeSubmenu();
      return;
    }
    closeSubmenu();
    submenuAnchor = anchor;
    submenu.ariaLabel = anchor.dataset.submenu ?? "";
    fill();
    anchor.setAttribute("aria-expanded", "true");
    placeSubmenu(anchor, area);
    submenu.querySelector<HTMLButtonElement>("[aria-checked=true]")?.focus({ preventScroll: true });
  }

  function fillRestActivities(): void {
    const current = deps.restActivity();
    for (const [activity, label] of REST_ACTIVITIES) {
      const button = addButton(label, () => {
        close();
        deps.chooseRestActivity(activity);
      }, false, submenu);
      button.role = "menuitemradio";
      button.setAttribute("aria-checked", String(activity === current));
    }
  }

  function fillAwayScenes(): void {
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
    addButton("修改告示文字…", () => {
      close();
      deps.editAwaySign();
    }, false, submenu);
  }

  /** An item that opens a list when clicked, never when only pointed at. */
  function addSubmenuItem(label: string, name: string, fill: () => void): HTMLButtonElement {
    const button = addButton(label, () => toggleSubmenu(button, fill));
    button.dataset.submenu = name;
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    return button;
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
    const blocked = deps.blockedReason?.() ?? null;
    const detail = (button: HTMLButtonElement, text: string): void => {
      button.append(Object.assign(document.createElement("span"), { className: "menu-detail", textContent: text }));
    };
    const cycle = deps.cycleItem();
    const cycleButton = addButton(cycle.label, () => {
      close();
      deps.toggleCycle();
    }, blocked !== null);
    const note = blocked ?? cycle.detail;
    if (note) detail(cycleButton, note);
    if (deps.restActivity() !== null) addSubmenuItem("狀態 ›", "狀態", fillRestActivities);
    if (blocked) detail(addButton("暫離 ›", () => undefined, true), blocked);
    else addSubmenuItem("暫離 ›", "暫離情境", fillAwayScenes);
    if (deps.restActivity() === "music") addButton("音樂與唱片", deps.openMusic);
    addButton("設定", deps.openSettings);
    const devMenu = deps.devMenu;
    if (devMenu) addButton(devMenu.label, () => devMenu.open(menu, event, visible));
    addButton("隱藏小精靈", () => void hideCompanion());
    addButton("結束程式", () => void appWindow.close());

    place(event, 150, visible);
  }

  const menu = {
    element, open, close, addButton, place,
    /** Fits the dialogs to the screen again after the window changed size. */
    refitDialogs: async () => fitDialogs(await visibleArea()),
  };

  window.addEventListener("contextmenu", open);
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || element.hidden) return;
    // In a list, Esc goes back to the menu first.
    if (!submenu.hidden) backToMenu();
    else close();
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
