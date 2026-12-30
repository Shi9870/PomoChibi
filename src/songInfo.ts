type Scope = "manual" | "spotify" | "both";
type Song = [string, string] | null;

export function createSongReader(deps: {
  scope(): Scope | null;
  query(scope: Scope): Promise<Song>;
  show(song: Song): void;
}) {
  let scope: Scope | null = null;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function read(current: Scope, token: number) {
    const song = await deps.query(current).catch(() => null);
    if (revision !== token || deps.scope() !== current) return;
    deps.show(song);
    timer = setTimeout(() => {
      if (token === revision && deps.scope() === current) void read(current, token);
    }, 2000);
  }
  return () => {
    const next = deps.scope();
    if (next === scope) return;
    scope = next;
    revision++;
    clearTimeout(timer);
    deps.show(null);
    if (next) void read(next, revision);
  };
}

export function createSongCard(canvas: HTMLCanvasElement, motion: MediaQueryList) {
  const card = document.querySelector<HTMLElement>("#song-info")!;
  const clip = card.querySelector<HTMLElement>(".song-clip")!;
  const title = card.querySelector<HTMLElement>(".song-title")!;
  const artist = card.querySelector<HTMLElement>(".song-artist")!;
  let animation: Animation | undefined;

  function layout() {
    animation?.cancel();
    animation = undefined;
    if (card.hidden || canvas.hidden) return;
    const rect = canvas.getBoundingClientRect();
    const parent = card.offsetParent!.getBoundingClientRect();
    card.style.left = rect.left - parent.left + rect.width * 11 / 224 + "px";
    card.style.top = rect.top - parent.top + rect.height * 120 / 128 + "px";
    card.style.width = rect.width * 114 / 224 + "px";
    const over = title.scrollWidth - clip.clientWidth;
    if (motion.matches || over <= 0) return;
    const duration = 3200 + over * 1000 / (parseFloat(getComputedStyle(title).fontSize) * 1.6);
    const hold = 1600 / duration;
    const end = "translateX(-" + over + "px)";
    animation = title.animate([
      { transform: "translateX(0)" }, { transform: "translateX(0)", offset: hold },
      { transform: end, offset: 1 - hold }, { transform: end },
    ], { duration, iterations: Infinity });
    if (clip.matches(":hover")) animation.pause();
  }
  clip.onpointerenter = () => animation?.pause();
  clip.onpointerleave = () => animation?.play();
  motion.addEventListener("change", layout);
  new ResizeObserver(layout).observe(canvas);
  window.addEventListener("resize", layout);
  return (song: Song) => {
    const [name, by] = song ?? ["", ""];
    if (title.textContent === name && artist.textContent === by) return;
    title.textContent = title.title = name;
    artist.textContent = artist.title = by;
    card.hidden = !name;
    layout();
  };
}
