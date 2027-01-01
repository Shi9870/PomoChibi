// Keep the original time preference independent of the scenery.
const SCENE_KEY = "pomo-chibi.cover-scene.v1";
const BACKUP_KEY = "pomo-chibi.cover-landscape.v1";
const scenes = ["city", "camp", "wild", "falls", "forest", "album"] as const;
export type CoverScene = typeof scenes[number];

export function parseCoverScene(value: string | null): CoverScene {
  return scenes.find(scene => scene === value) ?? "city";
}
export function storedCoverScene(): CoverScene {
  return parseCoverScene(localStorage.getItem(SCENE_KEY));
}
export function fallbackScene(): Exclude<CoverScene, "album"> {
  const saved = storedCoverScene();
  const fallback = saved === "album" ? parseCoverScene(localStorage.getItem(BACKUP_KEY)) : saved;
  return fallback === "album" ? "city" : fallback;
}
export function saveCoverScene(scene: CoverScene) {
  if (scene === "album") localStorage.setItem(BACKUP_KEY, fallbackScene());
  else localStorage.removeItem(BACKUP_KEY);
  if (scene === "city") localStorage.removeItem(SCENE_KEY);
  else localStorage.setItem(SCENE_KEY, scene);
}

const KEY = "pomo-chibi.city-cover.v1";
export const covers = ["morning", "noon", "dusk", "evening", "night", "dawn"] as const;
export type Cover = "auto" | typeof covers[number];

export function parseCover(raw: string | null): Cover {
  return covers.find(id => id === raw) ?? "auto";
}
export function coverPhase(choice: Cover, hour: number): number {
  if (choice !== "auto") return covers.indexOf(choice);
  if (hour < 3) return 4;
  if (hour < 6) return 5;
  if (hour < 11) return 0;
  if (hour < 16) return 1;
  if (hour < 19) return 2;
  return hour < 22 ? 3 : 4;
}
export function storedCover(): Cover {
  return parseCover(localStorage.getItem(KEY));
}
export function saveCover(choice: Cover) {
  if (choice === "auto") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, choice);
}
