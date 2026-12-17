// The desktop pet's size (設定 › 外觀): small, standard or large, in CSS px.
// The art is 128 px; the window grows or shrinks with the pet so the label,
// speech and buttons keep their room.
export type PetSize = 96 | 128 | 160;
export const PET_SIZES: readonly PetSize[] = [96, 128, 160];
export const DEFAULT_PET_SIZE: PetSize = 128;
const STORAGE_KEY = "pomo-chibi.pet-size.v1";

/** The desktop window at the standard size; it changes height with the pet. */
const BASE_WINDOW = { width: 320, height: 280 };

export function parsePetSize(raw: string | null): PetSize {
  const value = Number(raw);
  return (PET_SIZES as readonly number[]).includes(value) ? (value as PetSize) : DEFAULT_PET_SIZE;
}

export function storedPetSize(): PetSize {
  return parsePetSize(localStorage.getItem(STORAGE_KEY));
}

export function savePetSize(size: PetSize): void {
  localStorage.setItem(STORAGE_KEY, String(size));
}

/** The desktop window (logical px) for a pet size. */
export function desktopWindowSize(size: PetSize): { width: number; height: number } {
  return { width: BASE_WINDOW.width, height: BASE_WINDOW.height + size - DEFAULT_PET_SIZE };
}

/**
 * The window's new top (physical px) after its height changes, so its bottom
 * edge stays put. The content is centred with fixed space under it, so the
 * pet's feet stay where they were.
 */
export function topKeepingFeet(top: number, oldHeight: number, newHeight: number): number {
  return top + oldHeight - newHeight;
}
