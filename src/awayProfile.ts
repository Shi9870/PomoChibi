import type { SceneId } from "./awayScenes";

// Which away animation plays, and the sign text of the default one. Both are
// chosen in the away settings and kept in localStorage.
export type AwayProfileId = "default" | SceneId;

const PROFILE_STORAGE_KEY = "pomo-chibi.away-profile.v1";
const MESSAGE_STORAGE_KEY = "pomo-chibi.away-message.v1";
const DEFAULT_AWAY_MESSAGE = "主人暫離中";
export const AWAY_MESSAGE_MAX_LENGTH = 20;

/** Cuts text to the sign's limit, counting characters rather than UTF-16 units. */
export const limitAwayMessage = (text: string): string =>
  Array.from(text).slice(0, AWAY_MESSAGE_MAX_LENGTH).join("");

export function normalizeAwayProfile(profile: string | null | undefined): AwayProfileId {
  return profile === "bathing" || profile === "eating" || profile === "cooking" ? profile : "default";
}

export function storedAwayProfile(): AwayProfileId {
  return normalizeAwayProfile(localStorage.getItem(PROFILE_STORAGE_KEY));
}

export function storedAwayMessage(): string {
  return limitAwayMessage(localStorage.getItem(MESSAGE_STORAGE_KEY) ?? DEFAULT_AWAY_MESSAGE);
}

/** Saves the profile; the sign text only matters for (and is only saved with) the default one. */
export function saveAwayProfile(profile: AwayProfileId, message: string): void {
  localStorage.setItem(PROFILE_STORAGE_KEY, profile);
  if (profile === "default") {
    localStorage.setItem(MESSAGE_STORAGE_KEY, limitAwayMessage(message).trim() || DEFAULT_AWAY_MESSAGE);
  }
}
