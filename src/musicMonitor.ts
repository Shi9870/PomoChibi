export type MusicOptions = { browsers: boolean; pauseSeconds: number };
type Source = "spotify" | "browser" | null;

// The caller supplies options only while consent and desktop state allow polling.
export function createMusicMonitor(deps: {
  options(): MusicOptions | null;
  query(browsers: boolean): Promise<Source | "paused">;
  changed(): void;
  now(): number;
}) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let epoch = 0;
  let polling = false;
  let active = false;
  let paused = false;
  let override = false;
  let candidate: Source = null;
  let since = 0;
  let quiet: number | null = null;
  let options: MusicOptions | null = null;

  function display(next: boolean, lifted = false) {
    if (active === next && paused === lifted) return;
    active = next;
    paused = lifted;
    deps.changed();
  }

  function sample(source: Source, pauseSeconds: number, explicitPause: boolean) {
    const now = deps.now();
    if (source) {
      quiet = null;
      if (candidate !== source) {
        candidate = source;
        since = now;
      }
      if (active || (!override && now - since >= 3000)) display(true);
    } else {
      candidate = null;
      quiet ??= now;
      if (now - quiet >= pauseSeconds * 1000) {
        override = false;
        display(false);
      } else if (active && (explicitPause || now > quiet)) {
        // Ignore one missing sample between tracks, but honor an explicit pause.
        display(true, true);
      }
    }
  }

  async function poll() {
    const current = deps.options();
    if (!current || !options || polling) return;
    const token = epoch;
    polling = true;
    try {
      const result = await deps.query(current.browsers).catch(() => null);
      const allowed = deps.options();
      if (token !== epoch || !allowed || allowed.browsers !== current.browsers) return;
      const valid = result === "spotify" || (result === "browser" && allowed.browsers);
      sample(valid ? result : null, allowed.pauseSeconds, result === "paused");
    } finally {
      if (token === epoch) polling = false;
    }
  }

  function sync() {
    const next = deps.options();
    if (next?.browsers === options?.browsers) {
      options = next;
      return;
    }
    epoch++;
    polling = false;
    clearInterval(timer);
    options = next;
    candidate = quiet = null;
    if (next) {
      timer = setInterval(() => void poll(), 1000);
      void poll();
    }
    display(false);
  }

  return {
    sync,
    active: () => active,
    paused: () => paused,
    clearOverride() { override = false; },
    manual(rest: boolean) {
      override = rest && (active || !!candidate || polling || override);
      paused = false;
      active = false; // The menu selection itself repaints the pet.
    },
  };
}
