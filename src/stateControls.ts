// The state buttons under the pet fade out after a few seconds and come back
// while the pointer is over the pet or the buttons, or while a button has focus.
const HIDE_DELAY_MS = 5000;

export type StateControls = {
  /** Shows the buttons now and hides them again after the delay. */
  startAutoHide(): void;
};

export function createStateControls(scene: HTMLElement, controls: HTMLElement, pet: HTMLElement): StateControls {
  let hideTimer = 0;

  const inUse = (): boolean =>
    pet.matches(":hover") || controls.matches(":hover") || controls.contains(document.activeElement);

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

  pet.addEventListener("pointerenter", show);
  pet.addEventListener("pointerleave", scheduleHide);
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
  };
}
