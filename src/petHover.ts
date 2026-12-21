// Whether the pointer is on the pet: scene[data-hover] is "true" while it is
// over the pet's own pixels and for a few seconds after it leaves. The
// minimal 平時顯示 shows the state line then (see styles.css). Only the pet's
// pixels count (see clickThrough.ts), not its transparent surroundings.
const LINGER_MS = 5000;

export type PetHover = {
  /** The pointer moved onto or off the pet. */
  petHover(over: boolean): void;
};

export function createPetHover(scene: HTMLElement): PetHover {
  let timer = 0;
  scene.dataset.hover = "false";

  return {
    petHover(over: boolean): void {
      window.clearTimeout(timer);
      timer = 0;
      if (over) {
        scene.dataset.hover = "true";
        return;
      }
      timer = window.setTimeout(() => {
        timer = 0;
        scene.dataset.hover = "false";
      }, LINGER_MS);
    },
  };
}
