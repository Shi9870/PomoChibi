// Lets clicks on the transparent parts of the desktop window reach the
// programs underneath. The window takes mouse input only while the pointer is
// over something visible: the pet's own pixels, its labels and the menu.
// While clicks go through, the page receives no pointer events; the native
// side then reports the cursor whenever it is over the window (cursor()).

export type Point = { x: number; y: number };
/** What is under a point of the page: the pet, another visible element, or nothing. */
export type Hit = "pet" | "ui" | null;

export type ClickThroughDeps = {
  /** The whole window must take input (away screen, menu or dialog open). */
  capturesAll(): boolean;
  /** What is visible at a point, in CSS pixels of the page. */
  hitTest(point: Point): Hit;
  /** Turns click-through, and the native cursor reports, on or off. */
  setClickThrough(enabled: boolean): Promise<void>;
  /** The pointer moved onto or off the pet's pixels. */
  onPetHover(over: boolean): void;
};

export function createClickThrough(deps: ClickThroughDeps) {
  // The window starts out taking input (Tauri's default).
  let capturing = true;
  let applied = true;
  let applying = false;
  let failed = false;
  let lastPoint: Point | null = null;
  let petHover = false;

  // Applies the latest wanted state, one call at a time, so quick changes
  // cannot arrive out of order and leave the window in the wrong state.
  async function apply(): Promise<void> {
    if (applying) return;
    applying = true;
    try {
      while (applied !== capturing && !failed) {
        const target = capturing;
        await deps.setClickThrough(!target);
        applied = target;
      }
    } catch (error) {
      // Without click-through the window behaves as before: it takes all input.
      console.error("Click-through is unavailable", error);
      failed = true;
      capturing = true;
      void deps.setClickThrough(false).catch(() => undefined);
    } finally {
      applying = false;
    }
  }

  function setPetHover(over: boolean): void {
    if (over === petHover) return;
    petHover = over;
    deps.onPetHover(over);
  }

  function evaluate(point: Point | null): void {
    const hit = point ? deps.hitTest(point) : null;
    setPetHover(hit === "pet");
    const next = failed || hit !== null || deps.capturesAll();
    if (next === capturing) return;
    capturing = next;
    void apply();
  }

  return {
    /** The page saw the pointer at this point, or leave the window (null). */
    pointer(point: Point | null): void {
      lastPoint = point;
      // Events can still arrive just after the window stopped taking input.
      if (capturing) evaluate(point);
    },
    /** The native side saw the cursor over the window while clicks go through. */
    cursor(point: Point): void {
      if (capturing) return;
      // Remembered: until the pointer moves, the page sends no pointer events,
      // and a refresh must still know the cursor is over the pet.
      lastPoint = point;
      evaluate(point);
    },
    /** Something visible or the window's role changed; decide again. */
    refresh(): void {
      evaluate(capturing ? lastPoint : null);
    },
    isCapturing: () => capturing,
  };
}

export type ClickThrough = ReturnType<typeof createClickThrough>;
