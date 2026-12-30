import type { SceneId } from "./awayScenes";

// Which away animation plays, the sign text of the default one and the
// notice text of the built-in scenes, kept in localStorage.
export type AwayProfileId = "default" | SceneId;

const PROFILE_STORAGE_KEY = "pomo-chibi.away-profile.v1";
const MESSAGE_STORAGE_KEY = "pomo-chibi.away-message.v1";
const NOTICE_STORAGE_KEY = "pomo-chibi.away-notices.v1";
export const DEFAULT_AWAY_MESSAGE = "主人暫離中";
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

export const AWAY_PROFILES: readonly AwayProfileId[] = ["default", "bathing", "eating", "cooking", "toilet", "meeting"];
export const AWAY_PROFILE_LABELS: Record<AwayProfileId, string> = {
  default: "預設", bathing: "洗澡", eating: "吃飯", cooking: "煮飯", toilet: "如廁", meeting: "開會中",
};

export const SCENE_IDS: readonly SceneId[] = ["bathing", "eating", "cooking", "toilet", "meeting"];

/** The user's own notice text for each built-in scene. A scene left out uses its pack's text. */
export function storedNoticeTexts(): Partial<Record<SceneId, string>> {
  let saved: unknown;
  try {
    saved = JSON.parse(localStorage.getItem(NOTICE_STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
  const texts: Partial<Record<SceneId, string>> = {};
  if (typeof saved !== "object" || saved === null) return texts;
  for (const id of SCENE_IDS) {
    const text = (saved as Record<string, unknown>)[id];
    if (typeof text === "string" && limitAwayMessage(text).trim()) texts[id] = limitAwayMessage(text).trim();
  }
  return texts;
}

/** Saves the scenes' notice texts; an empty one goes back to the pack's text. */
export function saveNoticeTexts(texts: Partial<Record<SceneId, string>>): void {
  const kept: Partial<Record<SceneId, string>> = {};
  for (const id of SCENE_IDS) {
    const text = limitAwayMessage(texts[id] ?? "").trim();
    if (text) kept[id] = text;
  }
  if (Object.keys(kept).length === 0) localStorage.removeItem(NOTICE_STORAGE_KEY);
  else localStorage.setItem(NOTICE_STORAGE_KEY, JSON.stringify(kept));
}

export function normalizeAwayProfile(profile: string | null | undefined): AwayProfileId {
  return profile === "bathing" || profile === "eating" || profile === "cooking" || profile === "toilet" || profile === "meeting" ? profile : "default";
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
