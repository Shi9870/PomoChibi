import type { AwayFlow } from "./awayFlow";
import type { ContextMenu, MenuArea } from "./contextMenu";
import type { Cycle } from "./cycle";
import type { Reminders } from "./reminders";
import type { DesktopMode, Mode, ReminderId } from "./types";

// Developer-only test actions in the right-click menu (preview reminders and
// away scenes, force a mode, skip to the next rest action). main.ts creates
// this only when import.meta.env.DEV, so release builds leave it out.
export type DevMenuDeps = {
  reminders: Pick<Reminders, "preview" | "isPreviewing" | "pauseVisible" | "showPending">;
  cycle: Pick<Cycle, "isActive" | "expire" | "start">;
  away: Pick<AwayFlow, "begin">;
  getMode(): Mode;
  setMode(mode: Mode): Promise<void>;
  canSkipRest(): boolean;
  skipRest(): void;
};

export function createDevMenu(deps: DevMenuDeps) {
  const { reminders, cycle, away } = deps;

  function switchMode(next: DesktopMode): void {
    if (reminders.isPreviewing()) reminders.pauseVisible();
    if (!cycle.isActive()) {
      // Without a cycle the pet already rests; focus comes with the cycle.
      if (next === "focus") cycle.start();
      else reminders.showPending();
    } else if (deps.getMode() !== next) {
      // Expire the current phase so the actual cycle settings and cue apply.
      cycle.expire();
    } else {
      reminders.showPending();
    }
  }

  return {
    label: "開發測試 ›",
    open(menu: ContextMenu, event: MouseEvent, area: MenuArea): void {
      menu.close();
      menu.addButton("‹ 返回主選單", () => menu.open(event));
      const grid = document.createElement("div");
      grid.style.display = "grid";
      grid.style.gridTemplateColumns = area.width < 264 ? "1fr" : "repeat(2, minmax(0, 1fr))";
      menu.element.append(grid);

      const item = (label: string, run: () => void, disabled = false): void => {
        menu.addButton(label, () => {
          menu.close();
          run();
        }, disabled, grid);
      };
      const previewReminder = (...ids: ReminderId[]): void => reminders.preview(ids);

      item("喝水提醒", () => previewReminder("water"));
      item("走動提醒", () => previewReminder("movement"));
      item("同時提醒", () => previewReminder("water", "movement"));
      item("下一個休息動作", deps.skipRest, !deps.canSkipRest());
      item("暫離 · 預設", () => void away.begin({ preview: "default" }));
      item("暫離 · 洗澡", () => void away.begin({ preview: "bathing" }));
      item("暫離 · 吃飯", () => void away.begin({ preview: "eating" }));
      item("暫離 · 煮飯", () => void away.begin({ preview: "cooking" }));
      item("強制專注", () => switchMode("focus"));
      item("強制休息", () => switchMode("rest"));
      menu.place(event, 296, area);
    },
  };
}
