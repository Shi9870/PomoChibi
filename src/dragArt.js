// V3 pixel rig. The desktop follows the hand directly; only the secondary
// motion is spring driven. All lengths are in the original 128px sprite grid.
const round = Math.round,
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

export function createDragArt(c, img, kind) {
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

  function leg(hip, knee, foot, side) {
    poly([hip, knee, foot], 6, 17);
    poly([hip, knee, foot], 4, 18);
    line([hip[0] + side * 2, hip[1]], lerp(hip, knee, 0.54), 1, 19);
    c.drawImage(
      img,
      side < 0 ? 49 : 65,
      115,
      15,
      10,
      round(foot[0] - (side < 0 ? 8 : 6)),
      round(foot[1] - 3),
      15,
      10,
    );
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
  function head(x, y, tilt, look, up, face, blink, flutter) {
    // Rebuild the original silhouette by pixel rows around a moving neck.
    for (let j = 2; j <= 54; j++) {
      let shift = round((52 - j) * tilt + (j < 22 || j > 46 ? flutter * 0.55 : 0));
      c.drawImage(img, 35, j, 58, 1, round(x) - 29 + shift, round(y) + j, 58, 1);
    }
    let cx = x + round(10 * tilt),
      cy = y + 42;
    for (let side of [-1, 1]) {
      let ex = cx + (side < 0 ? -6 : 8);
      rect(ex - 1, cy - 3, 4, 6, 4);
      if (blink || face === 3) {
        rect(ex - 2, cy, 5, 1, 3);
        if (face === 3) rect(ex + side * 2, cy - 1, 2, 1, 3);
      } else {
        let xx = ex + round(look),
          yy = cy - round(up);
        rect(xx - 1, yy - 3, 3, face ? 6 : 5, 3);
        if (face) rect(xx - 1, yy - 3, 2, 2, 22);
      }
    }
    if (face) {
      rect(cx - 3, cy + 5, 8, 4, 4);
      if (face === 1) {
        oval(cx + 1, cy + 6, 2, 2, 3);
        rect(cx, cy + 7, 3, 1, 6);
      } else if (face === 2) {
        rect(cx - 2, cy + 6, 6, 2, 3);
        rect(cx - 1, cy + 6, 4, 1, 22);
      } else rect(cx - 1, cy + 6, 4, 1, 3);
    }
  }
  function pomo(x, y, tail, stretch, blink, shock, squish, grip, bow = 0) {
    let w = round(10 + 2 * squish + stretch),
      h = round(7 - 2 * squish + stretch * 2);
    const length = hypot(x - tail[0], y - tail[1]),
      n = max(6, Math.ceil(length)),
      points = [];
    for (let i = 0; i <= n; i++) {
      let u = i / n,
        t = sin(Math.PI * u),
        arc = t * stretch * (7 + 3 * sin(T * 6) + bow);
      let dx = (y - tail[1]) / max(1, length),
        dy = (x - tail[0]) / max(1, length);
      let rad = round(
        3 + stretch * (2 * (1 - u) ** 7 + 0.6 * sin(8 * u - T * 5) + 6 * u ** 3) - 0.9 * sin(u * 5),
      );
      points.push([
        mix(tail[0], x, u) + dx * arc,
        mix(tail[1], y, u) + dy * arc * 0.7 + t * stretch * 4,
        rad,
      ]);
    }
    for (let j of [1, 0]) {
      let k = j ? 11 : 17;
      for (let [a, b, r] of points) oval(a, b, r + j, r + j, k);
      oval(x, y, w + j, h + j, k);
    }
    rect(x - 5, y + h - 1, 10, 1, 18);
    rect(x + 3, y - h + 2, 3, 1, 19);
    for (let s of [-1, 1]) {
      if (blink) {
        rect(x + s * 4 - 2, y - 1, 5, 1, 11);
        if (shock) rect(x + s * 5, y - 2, 2, 1, 11);
      } else rect(x + s * 4 - 1, y - 4, 3, shock ? 5 : 4, 11);
    }
    if (shock) {
      rect(x - 1, y + 2, 3, 2, 27);
    } else rect(x - 2, y + 2, 4, 1, 27);
    if (grip)
      for (let s of [-1, 1]) {
        oval(x + s * 7, y + h, 2, 2, 11);
        oval(x + s * 7, y + h - 1, 2, 2, 17);
      }
  }
  function canopy(cx, cy, w, h, opening, blink, t) {
    let wave = sin(t * 7),
      base = cy + h * 0.4;
    const tip = [cx + w * 0.34 + wave * 4, cy - h - 4 + 2 * sin(t * 9)];
    for (let border of [1, 0]) {
      line([cx + w * 0.21, cy - h * 0.5], tip, 3 + border, border ? 11 : 17);
      oval(...tip, 3 + border, 3 + border, border ? 11 : 17);
    }
    for (let j = -w; j <= w; j++) {
      const u = j / w,
        b = 1 - u * u;
      let top = cy - h * 0.65 + (0.96 - Math.sqrt(max(0, b))) * h;
      let bottom = base + 3 * opening * cos(4 * Math.PI * u) + 4 * (1 - opening) * b;
      const tilt = wave * u * 2 * opening;
      let a = round(top + tilt),
        z = round(bottom + tilt);
      rect(cx + j - 1, a - 1, 3, max(2, z - a + 3), 11);
    }
    for (let j = -w; j <= w; j++) {
      const u = j / w,
        b = 1 - u * u,
        tilt = wave * u * 2 * opening;
      let a = round(cy - h * 0.65 + (0.96 - Math.sqrt(max(0, b))) * h + tilt),
        z = round(base + 3 * opening * cos(4 * Math.PI * u) + 4 * (1 - opening) * b + tilt);
      rect(cx + j, a, 1, max(1, z - a + 1), 17);
      if (z - a > 5) rect(cx + j, z - 2, 1, 2, 18);
      if (abs(u) > 0.45 && abs(u) < 0.79 && z - a > 8) rect(cx + j, a + 2, 1, 2, 19);
    }
    for (let s of [-1, 1]) {
      let ex = cx + s * (4 + opening * 3);
      if (blink) rect(ex - 2, cy - 2, 5, 1, 11);
      else rect(ex - 1, cy - 4, 3, 5, 11);
      rect(ex + s * 3 - 1, cy + 1, 3, 1, 27);
    }
    rect(cx - 2, cy + 2, 5, 1, 11);
    rect(cx - 1, cy + 3, 3, 1, 11);
  }

  // One short-lived rig per pointer capture. Speeds are pixels per second.
  class Motion {
    constructor() {
      this.x = 144;
      this.grab(kind);
    }
    motion() {
      Object.assign(this, {
        vx: 0,
        vy: 0,
        prevX: 0,
        prevY: 0,
        bx: 0,
        by: 0,
        tailX: 0,
        tailY: 0,
        coast: 0,
        throwX: 0,
        throwY: 0,

        chute: false,
      });
      this.springs = {};
    }
    // Substep the underdamped body and tail separately on slower displays.
    spring(key, target, omega, zeta, dt) {
      let v = (this.springs[key] ??= { x: 0, v: 0 });
      for (let left = dt; left > 0; left -= 1 / 180) {
        let h = min(left, 1 / 180);
        v.v += h * (omega * omega * (target - v.x) - 2 * zeta * omega * v.v);
        v.x += v.v * h;
      }
      return v.x;
    }
    physics(dt) {
      if (dt <= 0) return;
      for (let axis of ["X", "Y"]) {
        const now = axis === "X" ? this.dx : this.dy;
        let dv = this.hold ? clamp((now - this["prev" + axis]) / dt, -850, 850) : 0;
        this["prev" + axis] = now;
        let key = "v" + axis.toLowerCase(),
          old = this[key];
        this[key] = mix(old, dv, 1 - Math.exp(-dt * 24));
        let drive = clamp(this[key] * 0.041 + ((this[key] - old) / dt) * 0.0017, -26, 26);
        this["b" + axis.toLowerCase()] = this.spring("b" + axis, drive, 15, 0.41, dt);
        this["tail" + axis] = this.spring("t" + axis, drive * 0.65, 19, 0.32, dt);
      }
      if (!this.hold && this.k === 1 && this.rel < this.dur) {
        this.coast += this.throwX * dt;
        this.throwX *= Math.exp(-6 * dt);
      }
    }
    grab(k) {
      this.motion();
      this.k = k;
      this.hold = true;
      this.age = 0;
      this.side = 1;
      this.home = this.x;
      this.dx = this.dy = 0;
      this.rel = 0;
    }
    move(dx, dy) {
      this.dx = dx;
      this.dy = dy;
      if (this.k === 2 && (this.age < 0.26 || dx * this.side < -29) && abs(dx) > 3) this.side = Math.sign(dx);
    }
    drop() {
      if (!this.hold) return;
      this.throwX = clamp(this.vx * 0.57, -245, 245);
      this.throwY = clamp(this.vy * 0.5, -165, 165);
      this.hold = false;
      this.rel = 0;
      this.dur = this.k === 1 ? 0.18 + 0.14 * clamp(-this.dy / 80) : 0.37;
      this.chute = this.k === 1 && this.dy < -22 && this.vy < -105;
      if (this.chute) {
        this.h0 = clamp(12 - this.dy, 5, 84) * ease(this.age / 0.2);
        this.peak = min(88, this.h0 + clamp(-this.vy * 0.1, 22, 54));
        this.apex = 0.22 + clamp((this.peak - this.h0) / 54) * 0.17;
        this.dur = this.apex + 0.24 + this.peak / 51;
      }
    }
    tick(dt) {
      T += dt;
      c.setTransform(1, 0, 0, 1, 0, 44);
      c.clearRect(0, -44, 288, 294);
      c.imageSmoothingEnabled = false;
      if (this.hold) this.age += dt;
      else this.rel += dt;
      this.physics(dt);
      let a = this.age,
        r = this.rel,
        d = this.dur || 0.3,
        flight = this.hold ? 1 : 1 - ease(r / d),
        land = this.hold ? 10 : r - d;
      if (!this.hold && land > 0.48) this.k = 0;
      let R = this.k === 1,
        P = this.k === 2,
        S = this.side;
      let lift = R ? ease(a / 0.2) * (this.hold ? 1 : max(0, 1 - (r / d) ** 2)) : 0;
      let pull = P ? ease(a / 0.37) * flight : 0,
        reach = P ? ease((a - 0.05) / 0.27) * (this.hold ? 1 : 1 - ease((r - 0.16) / 0.42)) : 0;
      let tension = clamp(hypot(this.dx, this.dy) / 89) * pull,
        blink = T % 3.6 < 0.11;
      let impact = this.k && land >= 0 ? Math.exp(-land * 8) * sin(land * 20) * 1.6 : 0;
      let hop = R ? clamp(12 - this.dy, 5, 84) * lift : 0,
        sw = sin((a + r) * 9);
      if (R) {
        hop = clamp(hop - this.throwY * r * max(0, 1 - r / d), 0, 84);
      }
      // At the apex Pomo opens up. Fade the cords and grip after touchdown.
      let sky = R && this.chute,
        open = 0,
        hang = 0,
        drift = 0;
      if (sky) {
        let f = clamp((r - this.apex) / (d - this.apex)),
          g = clamp(r / this.apex);
        hop =
          r < this.apex
            ? mix(this.h0, this.peak, g * (2 - g))
            : this.peak * (1 - f * (1 - 0.45 * (1 - f) ** 5));
        open = ease((r - this.apex + 0.12) / 0.31) * (1 - ease((land - 0.015) / 0.32));
        hang = ease((r - 0.035) / 0.31) * (1 - ease((land + 0.045) / 0.32));
        drift = sin((r - this.apex) * 3.9) * open * clamp(hop / 16);
        lift = mix(lift, 1, ease(r / 0.22)) * clamp(hop / 8);
        impact *= 0.6;
      }
      let inertia = clamp(this.bx, -19, 19),
        vertical = clamp(this.by, -12, 12);
      let tx = clamp(this.tailX, -15, 15),
        ty = clamp(this.tailY, -10, 10);
      let sway = lift * (inertia + sw * 3),
        lean = P ? S * (reach * (4 + tension * 8 - inertia * S * 0.23) - impact * 5) : 0;
      if (sky) sway = mix(sway, drift * 6, hang);
      let x = clamp(this.x + drift * 9, 47, 241),
        y = 224 - hop,
        breath = round(sin(T * 2.7) * 0.8),
        bent = impact * 10 + reach * 3 - vertical * 0.24 * lift;
      let hip = [x - sway * 0.6 - lean * 0.32, y - 37 + bent * 0.65],
        neck = [x - sway * 0.19 + lean, y - 71 + breath + bent],
        hx = neck[0] + sway * 0.2 + lean * 0.28,
        hy = neck[1] - 53;
      let tilt = clamp((lean - sway) * 0.008, -0.15, 0.15);

      for (let s of [-1, 1]) {
        let kick = lift * (0.5 + 0.5 * sw * s) * (1 - hang * 0.67),
          step = reach * (s === S ? 6 : 9);
        let foot = [
          x + s * (7 + step + lift * 5) - sway * 1.35 + s * kick * 5,
          y - 6 - kick * 9 - vertical * 0.55 * lift - (s !== S ? 6 * tension : 0),
        ];
        leg(
          [hip[0] + s * 6, hip[1] - 1],
          [hip[0] + s * (7 + kick * 6 + bent * 0.42) - sway * 0.5, y - 20 + bent * 0.4 - kick * 4],
          foot,
          s,
        );
      }
      let hat = [hx + tilt * 42 + 5, hy + 2],
        p = hat,
        tail,
        grip = false;
      let chase = 0,
        hand;
      if (P) {
        const ox = this.home + 6,
          oy = 101,
          aim = [clamp(ox + this.dx, 16, 271), clamp(oy + this.dy, 13, 203)];
        let catchAt = [hx + S * (26 + 4 * tension), hy + 18 + 7 * tension + sin(T * 7) * tension * 2];
        let tip = lerp([hx + S * 18, hy + 44], catchAt, reach);
        hand = tip;
        let retract = ease((r - 0.12) / 0.28),
          settle = land > 0 ? Math.exp(-land * 7) * sin(land * 17) * 11 : 0;
        p = lerp(aim, [catchAt[0] + S * 3, catchAt[1] - 6], ease(r / 0.15));
        let out = r * Math.exp(-r * 14) * max(0, 1 - r / 0.27);
        p[0] = clamp(p[0] + this.throwX * out * 2, 15, 272);
        p[1] = clamp(p[1] + this.throwY * out * 2, 13, 213);
        p = lerp(p, hat, retract);
        p[1] -= settle + sin(Math.PI * retract) * 22;
        let attach = lerp([hat[0] + S * 8, hat[1] + 4], tip, ease((a - 0.06) / 0.27));
        tail = lerp(attach, [p[0] + 14, p[1] - 3], this.hold ? 0 : ease((r - 0.14) / 0.19));
        chase = clamp(hypot(p[0] - tail[0], p[1] - tail[1]) / 75);
      } else {
        p = [hat[0] - sway * 0.32, hat[1] + lift * 1 + impact * 3];
        tail = [
          p[0] + 14 - sway * 0.5 - tx * 0.75,
          p[1] - 3 - 3 * sin(T * 6) - lift * (5 + 4 * sw) - ty * 0.6,
        ];
        grip = lift > 0.18;
      }
      let arms = [];
      let center = mix(p[0], x + drift * 5, open),
        base = mix(p[1], hy - 19, open);
      let radius = round(10 + 31 * open + 4 * open * Math.exp(-((r - (this.apex || 0) - 0.2) ** 2) / 0.005)),
        height = round(8 + 16 * open);

      for (let s of [-1, 1]) {
        let A = [neck[0] + s * 12, neck[1] + 9],
          B = [A[0] + s * 2, A[1] + 11],
          D = [A[0] + s * 3, A[1] + 24];
        if (R) {
          let wave = sin((a + r) * 10 + s * 1.8);
          B = lerp(B, [A[0] + s * 13, A[1] + 5 + wave * 5], lift);
          D = lerp(D, [A[0] + s * 22 - sway * 0.5, A[1] - 4 + wave * 12 - vertical * 0.72], lift);
        }
        if (P && s === S) {
          B = lerp(B, [hx + s * (25 + tension * 3), hy + 47], reach);
          D = lerp(D, hand, reach);
          D[0] += s * sin(reach * Math.PI) * 8;
        } else if (P) {
          B = lerp(B, [A[0] + s * 12, A[1] + 8], reach);
          D = lerp(D, [A[0] + s * 22, A[1] + 10 + 7 * sin(T * 6) * tension], reach);
        }
        if (sky) {
          B = lerp(B, [x + s * 24, hy + 58], hang);
          D = lerp(D, [x + s * 29, hy + 43 + drift * s * 2], hang);
          if (open > 0.12) {
            for (let f of [0.54, 0.98]) {
              let anchor = [center + s * radius * f, base + height * 0.4];
              line(anchor, lerp(anchor, D, ease((open - 0.12) / 0.48)), 0, 11);
            }
          }
        }
        arms.push([A, B, D, s]);
      }
      for (let [A, B, D, s] of arms) if (!P || s !== S) arm(A, B, D);
      for (let j = 53; j < 88; j++) {
        let t = (j - 53) / 35,
          u = mix(neck[0], hip[0], t),
          half = j < 58 ? 10 : j < 65 ? 14 : 12;
        c.drawImage(
          img,
          64 - half,
          j,
          half * 2,
          1,
          round(u) - half,
          round(mix(neck[1], hip[1], t)),
          half * 2,
          2,
        );
      }
      head(
        hx,
        hy,
        tilt,
        P ? clamp((p[0] - hx) / 10, -1, 1) : lift * sw,
        P ? pull : 0,
        impact > 0.1
          ? 3
          : R && lift > 0.1 && open < 0.7
            ? 1
            : P && pull > 0.05
              ? tension > 0.76
                ? 3
                : 2
              : 0,
        blink || impact > 0.22,
        lift * sw,
      );
      if (P) {
        let [A, B, D] = arms[S === 1 ? 1 : 0];
        arm(A, B, D);
      }
      if (impact > 0.1) {
        for (let s of [-1, 1]) {
          let dx = x + s * (15 + land * 54);
          rect(dx, 220 - land * 12, 4, 2, 11);
          rect(dx + s * 6, 217 - land * 20, 2, 2, 11);
        }
      }

      if (open > 0.005) canopy(center, base, radius, height, open, blink, r);
      else
        pomo(
          ...p,
          tail,
          chase,
          blink || abs(impact) > 0.3,
          lift > 0.2 || pull > 0.06,
          impact + sin(T * 3) * 0.14,
          grip,
          clamp(
            (((p[0] - tail[0]) * ty - (p[1] - tail[1]) * tx) /
              max(10, hypot(p[0] - tail[0], p[1] - tail[1]))) *
              1.6,
            -21,
            21,
          ),
        );
      if (P && reach > 0.7 && r < 0.18) {
        oval(...hand, 4, 4, 3);
        oval(...hand, 3, 3, 4);
        rect(hand[0] - 2, hand[1] - 1, 4, 1, 5);
      }
      if (this.hold && a < 0.45) {
        let z = round(hx - 31),
          u = round(hy + 15 - a * 12);
        rect(z, u, 2, 6, 26);
        rect(z, u + 8, 2, 2, 26);
      }
      if (P && tension > 0.5) {
        star(p[0] + 13, p[1] - 9, 2, 26);
        star(p[0] + 17, p[1] - 4, 1, 11);
      }

      return { hop, open, drift, coast: this.coast, done: this.k === 0 };
    }
  }
  return new Motion();
}
