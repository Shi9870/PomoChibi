type Scope = "manual" | "spotify" | "both";
type Song = [string, string] | null;

export function createSongReader(deps: {
  scope(): Scope | null;
  hovered(): boolean;
  remainingMs(): number;
  query(scope: Scope): Promise<Song>;
  show(song: Song): void;
}) {
  let scope: Scope | null = null;
  let revision = 0;
  let finishing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function read(current: Scope, token: number) {
    const song = await deps.query(current).catch(() => null);
    if (revision !== token || deps.scope() !== current) return;
    deps.show(song);
    timer = setTimeout(() => {
      if (token === revision && deps.scope() === current) void read(current, token);
    }, 2000);
  }
  return function sync() {
    const allowed = deps.scope();
    const next = deps.hovered() ? allowed : null;
    // Once normal hover grace expires, finish only the already visible title.
    // Stop reading immediately; revoked consent or a different source clears it.
    if (!next && scope && scope === allowed) {
      const remaining = deps.remainingMs();
      if (remaining > 0) {
        finishing = true;
        revision++;
        clearTimeout(timer);
        timer = setTimeout(sync, Math.max(32, Math.ceil(remaining)));
        return;
      }
    }
    if (next === scope && !finishing) return;
    finishing = false;
    revision++;
    clearTimeout(timer);
    if (next !== scope) deps.show(null);
    scope = next;
    if (next) void read(next, revision);
  };
}

export function createSongCard(canvas: HTMLCanvasElement, motion: MediaQueryList) {
  const card = document.querySelector<HTMLElement>("#song-info")!;
  const clip = card.querySelector<HTMLElement>(".song-clip")!;
  const track = card.querySelector<HTMLElement>(".song-track")!;
  const repeat = card.querySelector<HTMLElement>(".song-repeat")!;
  const title = card.querySelector<HTMLElement>(".song-title")!;
  const artist = card.querySelector<HTMLElement>(".song-artist")!;
  let animation: Animation | undefined;

  function layout() {
    animation?.cancel();
    animation = undefined;
    repeat.textContent = "";
    if (card.hidden || canvas.hidden) return;
    const rect = canvas.getBoundingClientRect();
    const parent = card.offsetParent!.getBoundingClientRect();
    card.style.left = rect.left - parent.left + rect.width * 11 / 224 + "px";
    card.style.top = rect.top - parent.top + rect.height * 120 / 128 + "px";
    card.style.width = rect.width * 114 / 224 + "px";
    if (motion.matches || title.getBoundingClientRect().width <= clip.getBoundingClientRect().width) return;

    // Move one full title plus the gap. At the seam the copy occupies the
    // original's exact position, even when only a fraction of a glyph overflows.
    repeat.textContent = title.textContent;
    const distance = repeat.getBoundingClientRect().left - title.getBoundingClientRect().left;
    const pixelsPerSecond = parseFloat(getComputedStyle(title).fontSize) * 1.6;
    animation = track.animate([
      { transform: "translateX(0)" },
      { transform: "translateX(-" + distance + "px)" },
    ], { duration: distance * 1000 / pixelsPerSecond, easing: "linear", iterations: Infinity });
    if (clip.matches(":hover")) animation.pause();
  }
  clip.onpointerenter = () => animation?.pause();
  clip.onpointerleave = () => animation?.play();
  motion.addEventListener("change", layout);
  new ResizeObserver(layout).observe(canvas);
  window.addEventListener("resize", layout);
  function show(song: Song) {
    const [name, by] = song ?? ["", ""];
    if (title.textContent === name && artist.textContent === by) return;
    title.textContent = title.title = name;
    artist.textContent = artist.title = by;
    card.hidden = !name;
    layout();
  }

  function remainingMs() {
    if (!animation) return 0;
    const lap = Number(animation.effect?.getTiming().duration);
    return Math.max(0, lap - Number(animation.currentTime));
  }
  return { show, remainingMs };
}
