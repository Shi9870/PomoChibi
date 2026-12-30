import { AWAY_PROFILE_LABELS, AWAY_PROFILES } from "./awayProfile";
import type { AwayFlow } from "./awayFlow";
import type { RestPreview } from "./desktopPet";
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
  previewRest(id: RestPreview): void;
  /** 遊戲中 is playing, so a variation can be asked for. */
  canVaryGame(): boolean;
  varyGame(): void;
  /** Following the pomodoro app now: forcing a mode or an away scene is off. */
  following?(): boolean;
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
      item("遊戲變化動作", deps.varyGame, !deps.canVaryGame());
      const following = deps.following?.() ?? false;
      const restDisabled = following || !deps.canSkipRest();
      item("波姆 · 打遊戲", () => deps.previewRest("game-duo"), restDisabled);
      item("波姆 · 靠椅放空", () => deps.previewRest("rest-nap"), restDisabled);
      item("波姆 · 紙飛機", () => deps.previewRest("rest-plane"), restDisabled);
      item("波姆 · 伸懶腰", () => deps.previewRest("rest-stretch"), restDisabled);
      item("波姆 · 煎焦了", () => void away.begin({ preview: "cooking", burn: true }), following);
      for (const profile of AWAY_PROFILES) {
        item(`暫離 · ${AWAY_PROFILE_LABELS[profile]}`, () => void away.begin({ preview: profile }), following);
      }
      item("強制專注", () => switchMode("focus"), following);
      item("強制休息", () => switchMode("rest"), following);
      menu.place(event, 296, area);
    },
  };
}
