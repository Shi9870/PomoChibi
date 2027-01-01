export type ArtScope = "manual" | "spotify" | "both";
type Access = { scope: ArtScope; paused: boolean };

// Keep at most one query in flight per active selection. Closing or changing
// selection invalidates both late IPC responses and late image decodes.
export function createArtReader<T>(deps: {
  access(): Access | null;
  query(scope: ArtScope, known: string | null): Promise<ArrayBuffer>;
  decode(bytes: ArrayBuffer): Promise<T>;
  show(image: T | null): void;
}) {
  let access: Access | null = null;
  let revision = 0;
  let known: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const valid = (token: number, scope: ArtScope) => {
    const current = deps.access();
    return token === revision && current?.scope === scope && !current.paused;
  };
  async function poll(token: number, scope: ArtScope) {
    try {
      const result = await deps.query(scope, known);
      if (!valid(token, scope)) return;
      if (!result.byteLength && known) return;
      if (result.byteLength <= 8) throw new Error("No cover");
      const tag = Array.from(new Uint8Array(result, 0, 8), b => b.toString(16).padStart(2, "0")).join("");
      if (known === tag) return;
      const image = await deps.decode(result.slice(8));
      if (!valid(token, scope)) return;
      known = tag;
      deps.show(image);
    } catch {
      if (valid(token, scope) && known) {
        known = null;
        deps.show(null);
      }
    } finally {
      if (valid(token, scope)) timer = setTimeout(() => {
        if (valid(token, scope)) void poll(token, scope);
      }, 1500);
    }
  }
  return function sync() {
    const next = deps.access();
    if (access?.scope === next?.scope && access?.paused === next?.paused) return;
    clearTimeout(timer);
    revision++;
    if (next?.scope !== access?.scope) {
      known = null;
      deps.show(null);
    }
    access = next;
    if (next && !next.paused) void poll(revision, next.scope);
  };
}

export async function decodeCover(bytes: ArrayBuffer): Promise<HTMLCanvasElement> {
  const image = await createImageBitmap(new Blob([bytes]));
  try {
    const size = Math.min(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 324;
    const g = canvas.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.fillStyle = "#1c1b29";
    g.fillRect(0, 0, 324, 324);
    g.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 324, 324);
    return canvas;
  } finally {
    image.close();
  }
}
