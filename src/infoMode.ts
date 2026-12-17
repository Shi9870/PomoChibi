// How much the desktop pet shows around itself day to day (設定 › 外觀):
//  - minimal: only the pet; the state and countdown come back while the
//    pointer is over it, and briefly when the mode changes.
//  - timer: the state and countdown, without the pet's everyday line.
//  - full: the state, countdown and the pet's line.
// Reminders, the end of a focus period and errors show their text in every mode.
export type InfoMode = "minimal" | "timer" | "full";
export const INFO_MODES: readonly InfoMode[] = ["minimal", "timer", "full"];
export const DEFAULT_INFO_MODE: InfoMode = "timer";
const STORAGE_KEY = "pomo-chibi.info-mode.v1";

export const infoModeNotes: Record<InfoMode, string> = {
  minimal: "平時只留角色；滑到角色上或狀態改變時，暫時顯示狀態與倒數。",
  timer: "顯示狀態與倒數，不顯示角色平時說的話。",
  full: "顯示狀態、倒數與角色平時說的話。",
};

export function parseInfoMode(raw: string | null | undefined): InfoMode {
  return (INFO_MODES as readonly (string | null | undefined)[]).includes(raw) ? (raw as InfoMode) : DEFAULT_INFO_MODE;
}

export function storedInfoMode(): InfoMode {
  return parseInfoMode(localStorage.getItem(STORAGE_KEY));
}

export function saveInfoMode(mode: InfoMode): void {
  localStorage.setItem(STORAGE_KEY, mode);
}
