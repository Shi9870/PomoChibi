import type { SceneId } from "./awayScenes";

// Which away animation plays, and the sign text of the default one. Both are
// chosen in the away settings and kept in localStorage.
export type AwayProfileId = "default" | SceneId;

const PROFILE_STORAGE_KEY = "pomo-chibi.away-profile.v1";
const MESSAGE_STORAGE_KEY = "pomo-chibi.away-message.v1";
const DEFAULT_AWAY_MESSAGE = "主人暫離中";
/**
 * The sign for automatic away. Idle time only says there was no input, so it
 * shows neither the chosen scene nor the user's own text, which might say
 * more than they meant to while they are not there to see it.
 */
export const AUTOMATIC_AWAY_MESSAGE = "我也不知道我家主人去哪了 QAQ";
export const AWAY_MESSAGE_MAX_LENGTH = 20;

/** Cuts text to the sign's limit, counting characters rather than UTF-16 units. */
export const limitAwayMessage = (text: string): string =>
  Array.from(text).slice(0, AWAY_MESSAGE_MAX_LENGTH).join("");

export const AWAY_PROFILES: readonly AwayProfileId[] = ["default", "bathing", "eating", "cooking", "toilet"];
export const AWAY_PROFILE_LABELS: Record<AwayProfileId, string> = {
  default: "預設", bathing: "洗澡", eating: "吃飯", cooking: "煮飯", toilet: "如廁",
};

export function normalizeAwayProfile(profile: string | null | undefined): AwayProfileId {
  return profile === "bathing" || profile === "eating" || profile === "cooking" || profile === "toilet" ? profile : "default";
}

export function storedAwayProfile(): AwayProfileId {
  return normalizeAwayProfile(localStorage.getItem(PROFILE_STORAGE_KEY));
}

export function storedAwayMessage(): string {
  return limitAwayMessage(localStorage.getItem(MESSAGE_STORAGE_KEY) ?? DEFAULT_AWAY_MESSAGE);
}

/** Saves the default sign's text without changing the chosen scene. */
export function saveAwayMessage(message: string): void {
  localStorage.setItem(MESSAGE_STORAGE_KEY, limitAwayMessage(message).trim() || DEFAULT_AWAY_MESSAGE);
}

/** Saves the profile; the sign text only matters for (and is only saved with) the default one. */
export function saveAwayProfile(profile: AwayProfileId, message: string): void {
  localStorage.setItem(PROFILE_STORAGE_KEY, profile);
  if (profile === "default") {
    localStorage.setItem(MESSAGE_STORAGE_KEY, limitAwayMessage(message).trim() || DEFAULT_AWAY_MESSAGE);
  }
}
