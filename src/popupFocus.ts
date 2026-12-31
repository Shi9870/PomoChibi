// The desktop pet ignores keyboard focus. A right-click menu and the settings
// it leads to share one focus session, so that clicking the application that
// was already in front can actually deactivate the pet.
type FocusWindow = {
  setFocusable(value: boolean): Promise<void>;
  focus(): Promise<void>;
};
type Dismiss = () => void;

export function createPopupFocus(appWindow: FocusWindow, foreground: () => Promise<[number, boolean]>) {
  let dismiss: Dismiss | null = null;
  let generation = 0;
  let picking = false;
  let timer = 0;
  let previous: number | null = null;

  // Compare before and after the activation request. Do not retry if the
  // user has already switched windows, a dialog closed, or the IPC was slow.
  async function activate(token: number): Promise<void> {
    const started = performance.now();
    const [before] = await Promise.all([
      previous === null ? foreground().catch(() => null) : null,
      appWindow.setFocusable(true).catch(() => undefined),
    ]);
    if (token !== generation) return;
    if (before && before[0] !== 0) previous = before[0];
    await appWindow.focus().catch(() => undefined);
    if (token !== generation) return;
    await check(token, before !== null && !before[1] && before[0] !== 0 ? started : null);
  }

  // WebView2 can miss blur. Sample as soon as the window is activated, not
  // just on the first timer tick. Never refocus a window on a timer.
  async function check(token: number, retryFrom: number | null = null): Promise<void> {
    const current = await foreground().catch(() => null);
    if (token !== generation || !dismiss) return;
    if (current && !picking) {
      const [id, ours] = current;
      // Windows can briefly have no foreground window during a switch.
      if (id !== 0) {
        if (!ours && previous !== null && previous !== id) {
          dismiss();
          return;
        }
        // Right-clicking a non-activating pet can leave the old window
        // in front. Retry once during that gesture, never on a later poll.
        if (!ours && retryFrom !== null && performance.now() - retryFrom < 100) {
          await appWindow.focus().catch(() => undefined);
          if (token === generation) await check(token);
          return;
        }
        previous = id;
      }
    }
    timer = window.setTimeout(() => void check(token), 250);
  }

  window.addEventListener("blur", () => { if (!picking) dismiss?.(); });

  function open(onDismiss: Dismiss): void {
    dismiss = onDismiss;
    const token = ++generation;
    window.clearTimeout(timer);
    // Enable activation on the menu itself, before the physical click on
    // 設定. If focus was denied, that click is a second chance to activate.
    void activate(token);
  }

  function close(onDismiss: Dismiss): void {
    if (dismiss !== onDismiss) return;
    dismiss = null;
    picking = false;
    const token = ++generation;
    window.clearTimeout(timer);
    // A menu item may synchronously replace the menu with a dialog. Keep
    // both the focus and the last foreground id across that hand-off.
    queueMicrotask(() => {
      if (generation !== token) return;
      previous = null;
      void appWindow.setFocusable(false).catch(() => undefined);
    });
  }

  // A native file chooser temporarily takes focus from WebView2.
  return { open, close, pickingFile(value: boolean) { picking = value; } };
}

export type PopupFocus = ReturnType<typeof createPopupFocus>;
