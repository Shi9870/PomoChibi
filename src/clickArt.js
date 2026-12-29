// Click V2: fixed upper arm and forearm, independent shoulder and head timing.
export function createClickArt(c, rest, study, focus, who, multi, look) {
  const PI = Math.PI,
    round = Math.round,
    { sin, cos, abs, min, max, hypot } = Math,
    clamp = (n, a = 0, b = 1) => max(a, min(b, n)),
    mix = (a, b, t) => a + (b - a) * t,
    ease = (t) => ((t = clamp(t)), t * t * (3 - 2 * t)),
    lerp = (a, b, t) => a.map((v, i) => mix(v, b[i], t)),
    pal = [
      "#602307",
      "#FF8026",
      "#D64B03",
      "#441F21",
      "#FFC3CF",
      "#E78090",
      "#E55263",
      "#053855",
      "#28AADD",
      "#47C5F6",
      "#D5BAF6",
      "#FFEACC",
      "#FFD129",
      "#491E0D",
      "#9D592D",
      "#693619",
      "#FFDFBD",
      "#1C1B29",
      "#343449",
      "#49496A",
      "#1994E6",
      "#98AACF",
      "#FFFDF7",
      "#27B7B9",
      "#68E2DE",
      "#C3E9FF",
      "#FFB029",
      "#F44C4C",
      "#83C968",
      "#30568A",
      "#B8273C",
    ];
  let T = 0;
  function rect(x, y, w, h, k) {
    c.fillStyle = typeof k === "number" ? pal[k] : k;
    c.fillRect(round(x), round(y), round(w), round(h));
  }
  function oval(x, y, w, h, k) {
    for (let i = -h; i <= h; i++) {
      let dx = round(w * Math.sqrt(max(0, 1 - (i / (h + 0.35)) ** 2)));
      rect(x - dx, y + i, dx * 2 + 1, 1, k);
    }
  }
  function line(a, b, r, k, end = r) {
    let n = max(1, Math.ceil(hypot(a[0] - b[0], a[1] - b[1])));
    for (let i = 0; i <= n; i++) {
      let [x, y] = lerp(a, b, i / n),
        v = round(mix(r, end, i / n));
      oval(x, y, v, v, k);
    }
  }
  function poly(pts, r, k) {
    for (let i = 1; i < pts.length; i++) line(pts[i - 1], pts[i], r, k);
  }
  function star(x, y, s, k) {
    rect(x - s, y, 2 * s + 1, 1, k);
    rect(x, y - s, 1, 2 * s + 1, k);
  }

  function arm(a, b, d) {
    let wrist = lerp(b, d, 0.7);
    poly([a, b, wrist], 5, 7);
    poly([a, b, wrist], 3, 8);
    line([a[0], a[1] - 2], [b[0], b[1] - 2], 1, 9);
    line(lerp(b, d, 0.22), lerp(b, d, 0.52), 3, 10);
    oval(...d, 4, 4, 3);
    oval(...d, 3, 3, 4);
    rect(d[0] - 2, d[1] + 2, 4, 1, 5);
    rect(d[0] - 1, d[1] - 2, 2, 1, 11);
  }

  const motifs = {
    question: ["01110", "10001", "00001", "00010", "00100", "00000", "00100"],
    heart: ["0110110", "1111111", "1111111", "0111110", "0011100", "0001000"],
    z: ["11111", "00010", "00100", "01000", "11111"],
    huff: ["01010", "11011", "00000", "11011", "01010"],
  };
  function icon(id, x, y, k, n = 1) {
    motifs[id].forEach((row, j) =>
      [...row].forEach((bit, i) => {
        if (bit === "1") rect(x + i * n, y + j * n, n, n, k);
      }),
    );
  }
  function env(t, d, r = 0.22, f = 0.36) {
    return ease(t / r) * ease((d - t) / f);
  }
  function face(img, x, y, f, tilt, look, up, blink, wink, smile, oh) {
    let end = f ? 63 : 55;
    for (let j = 0; j < end; j++) {
      let shift = round((end - j) * tilt);
      c.drawImage(img, 22, j, 84, 1, round(x) - 42 + shift, round(y) + j, 84, 1);
    }
    let mid = round(x + tilt * 11),
      ey = round(y) + (f ? 53 : 42);
    for (let s of [-1, 1]) {
      let ex = mid + (f ? (s < 0 ? -8 : 8) : s < 0 ? -6 : 8);
      rect(ex - 2, ey - 3, f ? 5 : 4, f ? 7 : 6, 4);
      if (blink || (wink && s > 0)) {
        rect(ex - 2, ey, 5, 1, 3);
        if (wink) rect(ex + s * 2, ey - 1, 2, 1, 3);
      } else {
        let xx = ex + round(look),
          yy = ey - round(up);
        rect(xx - 1, yy - 3, 3, f ? 6 : 5, 3);
        rect(xx - 1, yy - 3, 1, 1, 22);
      }
    }
    let my = ey + (f ? 6 : 6);
    if (oh || smile) {
      rect(mid - 4, my - 1, 10, 4, 4);
      if (oh) {
        oval(mid, my, 2, 2, 3);
        rect(mid - 1, my + 1, 3, 1, 6);
      } else {
        rect(mid - 3, my - 1, 8, 2, 3);
        rect(mid - 2, my, 6, 2, 3);
        rect(mid - 1, my + 1, 4, 1, 6);
      }
    }
  }
  function pivot(a, n, deg) {
    const v = (deg * PI) / 180;
    return [a[0] + n * cos(v), a[1] + n * sin(v)];
  }
  function bend(a, d, l, m, side = 1) {
    const x = d[0] - a[0],
      y = d[1] - a[1],
      h = hypot(x, y),
      u = (l * l - m * m + h * h) / (2 * h),
      v = side * Math.sqrt(l * l - u * u);
    return [a[0] + (x * u + y * v) / h, a[1] + (y * u - x * v) / h];
  }
  function sweep(t) {
    t = clamp(t);
    return t * t * t * (10 + t * (-15 + 6 * t));
  }
  function drawRyder(s) {
    let f = s.focus,
      t = s.t,
      R = s.who === 1,
      B = s.who === 2,
      r = R ? env(t, s.d) : 0,
      b = B ? env(t, s.d) : 0,
      confused = R && s.multi,
      w = R ? sweep((t - 0.085) / 0.45) * sweep((s.d - t) / 0.47) : 0,
      turn = confused ? sin(t * 5) * r : 0;
    let x = (f ? 112 : 122) + round((f ? 1 : 2) * s.look + (f ? 0 : 2) * r - (f ? 0 : 3) * b),
      y = (f ? 28 : 27) + round(sin(T * 2.7) * 0.7 - r * (f ? 3 : 2) + r * sin(t * 9) * 0.65);
    let tilt = (f ? 0.027 : 0.04) * s.look + (confused ? 0.15 : 0.06) * r + turn * 0.04 - (f ? 0 : 0.1) * b;
    const lift = R ? sweep((t - 0.035) / 0.39) * sweep((s.d - t - 0.04) / 0.5) : 0;
    if (confused && !f) y += round(4 * lift);
    if (f) y += round(3 * w);
    const blink = T % 3.8 < 0.105 || (R && t > 0.06 && t < 0.14) || (confused && t > 1 && t < 1.12);
    if (f) {
      c.drawImage(study, 0, 63, 128, 65, 48, 91, 128, 65);
      rect(105, 86, 14, 7, 4);
      rect(106, 91, 12, 2, 5);
      if (w > 0) {
        // Rebuild the freed edge of the book, desk and cuff behind the lifting hand.
        for (let j = 94; j <= 114; j++) {
          const edge = min(132, 128 + Math.floor((j - 94) / 2));
          c.clearRect(edge, j, 144 - edge, 1);
          rect(edge - 2, j, 2, 1, 7);
        }
        rect(124, 100, 6, 11, 8);
        rect(125, 108, 8, 2, 3);
        rect(125, 110, 8, 6, 11);
        rect(133, 109, 2, 8, 3);
        rect(135, 114, 9, 2, 3);
        rect(135, 116, 8, 2, 1);
      }
      face(study, x, y, true, tilt, r ? 0 : s.look, r, blink, false, false, false);
      if (w > 0) {
        const a = [129, 98 - lift],
          hand = lerp([132, 111], [x + 2, y + 67], w);
        hand[0] -= 3 * sin(PI * w);
        hand[1] += 4 * sin(PI * w);
        const e = bend(a, hand, 11, 13);
        arm(a, e, hand);
        let finger = [hand[0], hand[1] - 8 * w];
        line(hand, finger, 2, 3);
        line(hand, finger, 1, 4);
        if (w > 0.92) {
          rect(finger[0], finger[1], 1, 2, 11);
          if (t < 1.1) {
            rect(x + 13, y + 60, 3, 1, 11);
            rect(x + 14, y + 63, 4, 1, 11);
          }
        }
      }
    } else {
      c.drawImage(rest, 0, 90, 128, 38, 58, 117, 128, 38);
      rect(109, 116, 26, 1, 17);
      rect(100, 82, 45, 34, 13);
      rect(103, 85, 39, 30, 14);
      for (let j = 53; j < 89; j++) {
        const u = (89 - j) / 36,
          half = j < 58 ? 10 : 13;
        c.drawImage(rest, 64 - half, j, 2 * half, 1, round(mix(122, x, u)) - half, 27 + j, 2 * half, 1);
      }
      rect(x - 5, 75, 10, 7, 4);
      const left = [x - 11, 91],
        palm = [101, 111];
      arm(left, bend(left, palm, 13, 13, -1), palm);
      const shoulder = [x + 11 + lift, 91 - (confused ? 5 : 3) * lift];
      const flex = R ? sweep((t - 0.115) / 0.4) * sweep((s.d - t - 0.03) / 0.47) : 0;
      const elbow = pivot(shoulder, 13, mix(50, confused ? -16 : 23, lift));
      const pulse = sweep((t - 0.46) / 0.18) * sweep((s.d - t - 0.43) / 0.2);
      const hand = pivot(
        elbow,
        13,
        mix(82, confused ? -105 + 7 * pulse * sin(t * 16) : -69 + 22 * pulse * sin((t - 0.5) * 12), flex),
      );

      arm(shoulder, elbow, hand);
      face(
        rest,
        x,
        y,
        false,
        tilt,
        s.look - 1.6 * b,
        0,
        blink,
        !confused && r > 0.72 && t < 0.84,
        !confused && r > 0.45,
        confused && r > 0.32,
      );
      if (w > 0) {
        oval(...hand, 4, 4, 3);
        oval(...hand, 3, 3, 4);
        rect(hand[0] - 1, hand[1] - 2, 2, 1, 11);
      }
      if (confused && w > 0.6) {
        icon("question", x + 28, y + 1 + 2 * sin(t * 5), 13, 2);
        icon("question", x + 27, y + 2 * sin(t * 5), 11, 2);
      } else if (!confused && w > 0.75) {
        star(hand[0] + 7, hand[1] - 8, 2, 11);
        star(hand[0] + 12, hand[1] - 3, 1, 11);
      }
    }
    s.crown = [x + round(tilt * 54) - 4, y + 7];
  }

  function drawPomo(s) {
    const f = s.focus,
      t = s.t,
      A = s.who === 2,
      r = A ? env(t, s.d, 0.15, 0.38) : 0,
      angry = A && s.multi && !f;
    let jump = f || angry || !A ? 0 : sin(PI * clamp((t - 0.13) / 0.68)) ** 1.25;
    let puff = angry ? env(t - 0.06, s.d - 0.06, 0.3, 0.38) : 0;
    let squash =
      A && !f ? (env(t, 0.22, 0.11, 0.11) + env(t - 0.73, 0.24, 0.1, 0.14)) * (angry ? 0.4 : 1) : 0;
    let roll = f ? r * ease((t - 0.25) / 0.54) : 0;
    let w = round(11 + puff * 6 + 3 * squash - 2 * jump),
      h = round((f ? 6 : 8) + puff * 7 - 3 * squash + 2 * jump + 0.55 * sin(3 * T));
    let x = round(f ? s.crown[0] + 3 - 5 * roll : 57 + 3 * jump + 1.6 * puff * sin(t * 24)),
      y = round(f ? s.crown[1] - h + 1 - 3 * sin(roll * PI) : 152 - h - jump * 31);
    let tail = [
      x + (f ? 1 : -1) * round((w + 5) * (1 - 2 * roll)),
      y - 3 + round(2 * sin(T * 5) + jump * 4 - puff * 6 - 7 * sin(PI * roll)),
    ];
    for (let k of [1, 0]) {
      let ink = k ? 11 : 17;
      line([x, y], tail, 4 + k, ink, 3 + k);
      oval(x, y, w + k, h + k, ink);
    }
    rect(x - 5, y + h - 1, 10, 1, 18);
    rect(x + 3, y - h + 2, 3, 1, 19);
    const sleepy = f && !(A && t > 0.08 && t < 0.42),
      blink = T % 3.1 < 0.1;
    for (let side of [-1, 1]) {
      let ex = x + side * (4 + round(puff * 2)) + round(s.look * (f ? 0 : 1));
      if (sleepy || blink || jump > 0.4) {
        rect(ex - 2, y - 1, 5, 1, 11);
        if (jump > 0.4) {
          rect(ex - 1, y - 2, 3, 1, 11);
          rect(ex - 1, y - 1, 3, 1, 17);
        }
      } else {
        rect(ex - 1, y - 4, 3, 4, 11);
        if (puff > 0.4) line([ex - side * 2, y - 4], [ex + side * 2, y - 6], 0, 11);
      }
      if (puff > 0.2) rect(ex + side * 4 - 1, y + 1, 3, 1, 27);
    }
    if (jump > 0.3) oval(x, y + 3, 2, 2, 27);
    else if (puff > 0.3) {
      rect(x - 2, y + 2, 5, 1, 11);
      rect(x - 1, y + 1, 3, 1, 11);
    } else rect(x - 1, y + 2, 3, 1, 27);
    if (A && !f && !angry && t > 0.22 && t < 1.38) icon("heart", x - 6, y - 16 - 12 * t, 27, 2);
    if (angry && puff > 0.3) {
      icon("huff", x + 11, y - 22, 27, 2);
      for (let i of [-1, 1]) {
        let u = (t * 1.6 + 0.1) % 1;
        oval(x + i * (19 + 8 * u), y - 6 - 8 * u, round(3 * (1 - u)), round(3 * (1 - u)), 11);
      }
    }
    if (sleepy) {
      let u = T % 1.9;
      icon("z", x + 22, y - 6 - 4 * u, 11);
      if (u > 0.65) icon("z", x + 29, y - 12 - 3 * u, 11);
    }
  }

  const s = { focus, who, multi, look, d: focus ? 2 : multi ? 2.16 : who === 1 ? 1.86 : 1.55 };
  return function draw(seconds) {
    if (seconds >= s.d) return false;
    T = seconds + 0.25;
    s.t = seconds;
    // The shared drag canvas leaves a 44px headroom transform after landing.
    c.save();
    c.resetTransform();
    c.clearRect(0, 0, 288, 294);
    c.translate(focus ? 32 : 22, focus ? 55 : 56);
    drawRyder(s);
    if (!focus) c.translate(22, -2);
    drawPomo(s);
    c.restore();
    return true;
  };
}
