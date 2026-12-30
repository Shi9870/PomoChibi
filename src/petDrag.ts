import { createClickArt } from "./clickArt.js";
import { createDragArt } from "./dragArt.js";
import { isPomoPixel } from "./dragHit.ts";

type Move = (x: number, y: number) => Promise<{ x: number; y: number } | undefined>;
export function createPetDrag(
  scene: HTMLElement,
  pet: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  beginMove: () => Promise<Move>,
  refresh: () => void,
  blocked: () => boolean,
  pose: () => "rest" | "focus" | null,
) {
  const canvas = document.createElement("canvas");
  canvas.width = 288;
  canvas.height = 294;
  canvas.className = "drag-art";
  canvas.setAttribute("aria-hidden", "true");
  canvas.hidden = true;
  pet.after(canvas);
  const ctx = canvas.getContext("2d", { alpha: true, willReadFrequently: true })!;
  let idle: ImageBitmap | undefined;
  let active: { cancel: () => void; held: boolean } | undefined;
  let sprites: [ImageBitmap, ImageBitmap] | undefined;
  let previousTap: { kind: number; time: number; mode: string } | undefined;

  function begin(e: PointerEvent) {
    if (!idle || blocked() || !e.isPrimary || e.button !== 0) return false;
    const regrabbing = !canvas.hidden;
    const overlayRect = canvas.getBoundingClientRect();
    const overlayPomo =
      regrabbing &&
      isPomoPixel(
        ctx.getImageData(0, 0, canvas.width, canvas.height).data,
        Math.floor(((e.clientX - overlayRect.left) * canvas.width) / overlayRect.width),
        Math.floor(((e.clientY - overlayRect.top) * canvas.height) / overlayRect.height),
        canvas.width,
      );
    active?.cancel();
    const bounds = pet.getBoundingClientRect(),
      scale = bounds.width / 128;
    if (!scale) return false;
    const px = (e.clientX - bounds.left) / scale,
      py = (e.clientY - bounds.top) / scale;
    const kind = (
      regrabbing
        ? overlayPomo
        : isPomoPixel(context.getImageData(0, 0, 128, 128).data, Math.floor(px), Math.floor(py))
    )
      ? 2
      : 1;
    const art = createDragArt(ctx, idle, kind);
    const id = e.pointerId;
    try {
      pet.setPointerCapture(id);
    } catch {
      return false;
    }
    let raf = 0,
      previous = performance.now(),
      dragged = false,
      dx = 0,
      dy = 0,
      releaseHeight = 0;
    let move: Move | undefined,
      moving = false,
      pending: [number, number] | undefined;
    const events = new AbortController(),
      options = { signal: events.signal };
    const session = { held: true, cancel };
    active = session;
    let wallX = 0, wallY = 0;
    let bump: Animation | undefined;
    let previousMove = [0, 0];
    function cancel() {
      bump?.cancel();
      if (active !== session) return;
      active = undefined;
      events.abort();
      cancelAnimationFrame(raf);
      if (pet.hasPointerCapture(id)) pet.releasePointerCapture(id);
      delete scene.dataset.grab;
      delete scene.dataset.reaction;
      canvas.hidden = true;
      refresh();
    }
    // Coalesce slow native position requests; never queue a trail of old points.
    async function flush() {
      if (!move || moving) return;
      moving = true;
      try {
        while (pending && active === session && !blocked()) {
          const next = pending;
          pending = undefined;
          const wall = await move(...next);
          if (!wall || active !== session) return;
          // Only a new impact gets a short visual recoil. Never move the
          // window itself away from the user's chosen edge.
          const x = wall.x !== wallX && Math.abs(next[0] - previousMove[0]) >= 5 ? wall.x : 0;
          const y = wall.y !== wallY && Math.abs(next[1] - previousMove[1]) >= 5 ? wall.y : 0;
          wallX = wall.x;
          wallY = wall.y;
          previousMove = next;
          if (x || y) {
            bump?.cancel();
            bump = canvas.animate([
              { transform: "translate(0, 0)" },
              { transform: "translate(" + x * 5 + "px," + y * 5 + "px)", offset: 0.3 },
              { transform: "translate(0, 0)" },
            ], { duration: 155, easing: "ease-out" });
          }
        }
      } catch {
        cancel();
      } finally {
        moving = false;
      }
    }
    let lastX = 0,
      lastY = 0;
    function frame(now: number) {
      if (active !== session) return;
      if (blocked()) {
        cancel();
        return;
      }
      const dt = Math.max(0.001, Math.min(0.04, (now - previous) / 1000));
      previous = now;
      const state = art.tick(dt);
      canvas.dataset.canopy = state.open > 0.8 ? "open" : "closed";
      if (session.held) releaseHeight = state.hop;
      // Keep the feet anchored while held. The chute needs extra headroom
      // at large sizes; shrink only as much as the top of the window requires.
      const foot = bounds.top + 125 * scale;
      const zoom = Math.min(scale, (foot - 2) / (143 + 40 * state.open));
      canvas.style.width = 288 * zoom + "px";
      canvas.style.height = 294 * zoom + "px";
      canvas.style.left = bounds.left + bounds.width / 2 - 144 * zoom + "px";
      canvas.style.top = foot - (268 - state.hop) * zoom + "px";
      if (kind === 1) {
        const x = Math.round(dx + state.coast * scale);
        const y = Math.round(dy + (art.chute ? (releaseHeight - state.hop) * scale : 0));
        if (x !== lastX || y !== lastY) {
          pending = [x, y];
          lastX = x;
          lastY = y;
          void flush();
        }
      }
      if (!session.held) refresh();
      if (state.done && !pending && !moving) {
        cancel();
        return;
      }
      raf = requestAnimationFrame(frame);
    }
    function update(ev: PointerEvent) {
      if (ev.pointerId !== id || !session.held) return;
      dx = ev.screenX - e.screenX;
      dy = ev.screenY - e.screenY;
      if (!dragged) {
        if (Math.hypot(dx, dy) < 3) return;
        dragged = true;
        previousTap = undefined;
        scene.dataset.grab = kind === 1 ? "ryder" : "pomo";
        canvas.hidden = false;
        if (kind === 1)
          void beginMove()
            .then((fn) => {
              move = fn;
              void flush();
            })
            .catch(cancel);
      }
      if (kind === 1) art.move(dx / scale, dy / scale);
      else {
        // Keep Pomo within the transparent window even at the largest size.
        const margin = Math.min(115, window.innerWidth / (2 * scale) - 20);
        art.move(
          Math.max(-margin, Math.min(margin, px - 70 + dx / scale)),
          Math.max(16 - bounds.top / scale, py - 2 + dy / scale),
        );
      }
      if (!raf) frame(performance.now());
    }
    const initialPose = pose();
    function react() {
      if (!sprites || !initialPose || initialPose !== pose() || blocked()) return cancel();
      const start = performance.now();
      const multi = previousTap?.kind === kind && previousTap.mode === initialPose && start - previousTap.time < 500;
      previousTap = multi ? undefined : { kind, mode: initialPose, time: start };
      const focus = initialPose === "focus";
      const draw = createClickArt(ctx, sprites[0], sprites[1], focus, kind, multi, Math.max(-1, Math.min(1, (px - 64) / 32)));
      scene.dataset.reaction = focus ? (kind === 1 ? "shh" : "roll")
        : kind === 1 ? (multi ? "scratch" : "wave") : (multi ? "puff" : "bounce");
      canvas.style.width = 288 * scale + "px";
      canvas.style.height = 294 * scale + "px";
      canvas.style.left = bounds.left - 80 * scale + "px";
      canvas.style.top = bounds.top - 83 * scale + "px";
      canvas.hidden = false;
      function animate(now: number) {
        if (active !== session) return;
        if (blocked() || initialPose !== pose() || !draw(Math.max(0, now - start) / 1000)) return cancel();
        refresh();
        raf = requestAnimationFrame(animate);
      }
      animate(start);
    }
    function release(ev: PointerEvent) {
      if (ev.pointerId !== id || !session.held) return;
      if (ev.type === "pointerup") update(ev);
      session.held = false;
      if (!dragged) {
        if (ev.type === "pointerup") react();
        else cancel();
        return;
      }
      art.drop();
      refresh();
    }
    pet.addEventListener("pointermove", update, options);
    pet.addEventListener("pointerup", release, options);
    pet.addEventListener("pointercancel", cancel, options);
    pet.addEventListener("lostpointercapture", release, options);
    window.addEventListener(
      "blur",
      () => {
        if (session.held) cancel();
      },
      options,
    );
    refresh();
    return true;
  }
  return {
    begin,
    canvas,
    ready: (sprite: ImageBitmap) => {
      idle = sprite;
    },
    clickReady: (rest: ImageBitmap, focus: ImageBitmap) => {
      sprites = [rest, focus];
    },
    holding: () => !!active?.held,
    cancel: () => active?.cancel(),
  };
}
