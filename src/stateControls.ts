// The state buttons under the pet fade out after a few seconds and come back
// while the pointer is over the pet or the buttons, or while a button has focus.
// Only the pet's own pixels count (see clickThrough.ts), not its transparent
// surroundings, so the caller reports when the pointer is over the pet.
const HIDE_DELAY_MS = 5000;

export type StateControls = {
  /** Shows the buttons now and hides them again after the delay. */
  startAutoHide(): void;
  /** The pointer moved onto or off the pet. */
  petHover(over: boolean): void;
};

export function createStateControls(scene: HTMLElement, controls: HTMLElement): StateControls {
  let hideTimer = 0;
  let overPet = false;

  const inUse = (): boolean =>
    overPet || controls.matches(":hover") || controls.contains(document.activeElement);

  function pauseHide(): void {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
  }

  function show(): void {
    pauseHide();
    scene.dataset.controlsHidden = "false";
    controls.inert = false;
  }

  function scheduleHide(): void {
    pauseHide();
    if (inUse()) return;
    hideTimer = window.setTimeout(() => {
      hideTimer = 0;
      if (inUse()) {
        scheduleHide();
        return;
      }
      scene.dataset.controlsHidden = "true";
      controls.inert = true;
    }, HIDE_DELAY_MS);
  }

  controls.addEventListener("pointerenter", pauseHide);
  controls.addEventListener("pointerleave", scheduleHide);
  controls.addEventListener("focusin", pauseHide);
  controls.addEventListener("focusout", (event) => {
    if (!(event.relatedTarget instanceof Node) || !controls.contains(event.relatedTarget)) scheduleHide();
  });
  // A mouse click should not leave a focus ring that keeps the buttons visible.
  controls.addEventListener("click", (event) => {
    if (event.detail > 0 && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });

  return {
    startAutoHide(): void {
      show();
      scheduleHide();
    },
    petHover(over: boolean): void {
      overPet = over;
      if (over) show();
      else scheduleHide();
    },
  };
}
