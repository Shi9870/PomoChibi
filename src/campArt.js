// Lake camp at the same six local times as the city. Draw the terrain once.
export function paintCamp(sky, phase, { rect, oval, star, mix, step }, [gradient, city, cloud]) {
  const { round: R, sin, floor, max, abs, PI } = Math;
  const bg = sky.getContext("2d");
  sky.width = 108;
  sky.height = 93;
  const night = phase === 3 || phase === 4, lit = phase >= 2 && phase <= 4;
  const pick = (...v) => v[phase], px = (x, y, w, h, k) => rect(bg, x, y, w, h, k);
  const disc = (x, y, r, k) => oval(bg, x, y, r, r, k);
  const base = pick("#7dbb77", "#65ac52", "#977145", "#674253", "#273351", "#686177");
  const dark = pick("#20444b", "#184349", "#492c48", "#221c40", "#10162f", "#302946");
  const grass = pick("#b3d471", "#b7cf59", "#f3ab53", "#b36b51", "#455379", "#af879a");
  const water = pick("#56adbf", "#1e91b4", "#cc7370", "#6b57a1", "#284b88", "#9b83ae");
  const edge = pick("#ffe499", "#fff5bc", "#ffbd60", "#f4a351", "#e48451", "#e79575");
  const face = pick("#ffbd4e", "#ffac39", "#ff922e", "#ff9c36", "#cf5735", "#ee8660");
  const side = pick("#e66b38", "#df5332", "#b9422f", "#ad3b38", "#682744", "#ac4e51");
  let seed = 913;
  const rnd = (n) => (seed = seed * 16807 % 2147483647) % n;
  const tint = (a, b, t) => 'rgb(' + [1, 3, 5].map(i => R(mix(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), t))).join(',') + ')';
  for (let y = 0; y < 58; y += 2) {
    const t = y / 58 * 3, i = floor(t);
    px(0, y, 108, 2, tint(gradient[i], gradient[i + 1], t - i));
  }
  if (night || phase === 5)
    for (let i = 0; i < (phase === 4 ? 66 : 23); i++) {
      let x = rnd(108), y = rnd(41);
      if (x < 62 && y < 29)
        continue;
      if (i % 8 === 0)
        star(bg, x, y, "#fff8cb", 1);
      else
        px(x, y, 1, 1, i % 3 ? "#a2bbee" : "#fff1c8");
    }
  const [sx, sy] = [[74, 29], [75, 15], [68, 40], [70, 26], [77, 14], [69, 48]][phase];
  const sr = pick(9, 8, 12, 8, 8, 11);
  for (let r = sr + 7; r > sr; r -= 3) {
    bg.globalAlpha = night ? .035 : .09;
    disc(sx, sy, r, '#ffe690');
  }
  bg.globalAlpha = 1;
  for (let j = -sr; j <= sr; j++)
    for (let i = -sr; i <= sr; i++) {
      if (i * i + j * j > sr * sr || night && (i - 4) ** 2 + (j + 3) ** 2 < (sr - 1) ** 2)
        continue;
      px(sx + i, sy + j, 1, 1, night ? '#fff5b9' : j > sr * .45 ? '#ffe77b' : '#fff6b8');
    }

  function breeze(x, y, w, k) {
    px(x, y, w, 2, k);
    px(x + 5, y - 2, w * .45, 2, k);
    px(x + 9, y - 4, w * .21, 2, k);
    px(x - 6, y + 1, 4, 1, k);
  }
  if (!night) {
    breeze(6, 34, 32, cloud);
    breeze(83, 27, 24, cloud);
    breeze(48, phase === 2 ? 44 : 38, 19, cloud);
  }
  if (phase === 0 || phase === 1) {
    for (const [x, y] of [[48, 31], [56, 27], [39, 28]]) {
      px(x - 2, y, 2, 1, dark);
      px(x + 1, y, 2, 1, dark);
      px(x, y + 1, 1, 1, dark);
    }
  }
  const ridge = (points, k, snow) => {
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1], [x1, y1] = points[i];
      for (let x = x0; x < x1; x++) {
        const y = R(mix(y0, y1, (x - x0) / (x1 - x0))) + rnd(3) - 1;
        px(x, y, 1, 64 - y, k);
        if (snow && y < 44)
          px(x, y, 1, 1 + rnd(4) + (y1 < y0 ? 2 : 0), snow);
      }
    }
  };
  seed = 55;
  ridge([[0, 48], [20, 41], [29, 46], [46, 32], [56, 43], [61, 40], [75, 52], [92, 36], [108, 47]], city[0], pick('#ffecc5', '#f3ffff', '#ffcf98', '#e69996', '#8298c2', '#f8c5c6'));
  ridge([[0, 44], [22, 52], [37, 45], [55, 55], [72, 49], [78, 51], [97, 42], [108, 40]], city[1]);
  if (phase === 0 || phase === 5) {
    bg.globalAlpha = .7;
    px(0, 46, 71, 2, cloud);
    px(39, 50, 70, 2, cloud);
    bg.globalAlpha = 1;
  }

  function pine(x, y, h, k, hi) {
    px(x - 1, y - h, 2, h, k);
    for (let j = 0; j < 5; j++) {
      const w = 2 + floor(h * (.035 + j * .035)), top = y - h + R(j * h * .14);
      for (let r = 0; r <= w; r++) {
        let spread = r - (r > 2 && r % 4 === 0 ? 1 : 0);
        px(x - spread, top + R(r * 1.35), spread * 2 + 1, 2, k);
        if (hi && r > 1)
          px(x - spread, top + R(r * 1.35), R(spread * .5), 1, hi);
      }
    }
  }
  for (let x = 0; x < 110; x += 3)
    pine(x, 61, 5 + rnd(9), city[2]);
  px(0, 60, 108, 16, water);
  for (let i = 0; i < 65; i++)
    px(rnd(108), 60 + rnd(14), 1 + rnd(8), 1, i % 3 ? city[1] : city[0]);
  for (let j = 0; j < 10; j++)
    px(sx - 6 + rnd(7), 60 + j, 2 + rnd(9), 1, night ? '#ffdab6' : cloud);
  for (let x = 0; x < 108; x++) {
    let y = 68 + R(3 * sin(x * .047 - 1.6)) + rnd(2);
    px(x, y, 1, 93 - y, base);
    px(x, y, 1, 1, grass);
  }
  for (let i = 0; i < 94; i++)
    px(rnd(108), 74 + rnd(19), 1 + rnd(4), 1, i % 2 ? grass : city[2]);
  for (const [x, y, h] of [[2, 73, 49], [17, 70, 30], [88, 70, 23], [102, 69, 55], [95, 74, 40], [109, 79, 47], [10, 75, 42]])
    pine(x, y, h, dark, city[2]);

  // Flysheet, lit triangular door, seams and guy lines.

  function line(x, y, u, v, k) {
    const n = max(abs(u - x), abs(v - y));
    for (let i = 0; i <= n; i++)
      px(mix(x, u, i / n), mix(y, v, i / n), 1, 1, k);
  }
  oval(bg, 37, 83, 27, 4, dark);
  line(29, 53, 6, 84, edge);
  line(51, 55, 68, 82, edge);
  for (let j = 0; j < 30; j++) {
    const w = R(j * .61);
    px(29 - w, 53 + j, 23 + 2 * w, 1, dark);
    if (j > 0)
      px(30 - w, 53 + j, 21 + 2 * w, 1, side);
    if (j > 0)
      px(30 - w, 53 + j, 2 * w, 1, face);
    if (j > 8)
      px(29 - R((j - 8) * .55), 53 + j, 1 + 2 * R((j - 8) * .55), 1, dark);
    if (j > 11)
      px(29 - R((j - 11) * .48), 53 + j, 1 + 2 * R((j - 11) * .48), 1, lit ? '#ffdf78' : city[2]);
  }
  line(29, 54, 46, 82, edge);
  line(29, 54, 12, 82, edge);
  line(29, 54, 50, 54, edge);
  line(48, 57, 62, 81, dark);
  line(46, 66, 54, 66, edge);
  line(47, 68, 55, 68, edge);
  px(28, 52, 3, 3, dark);
  px(28, 47, 1, 6, dark);
  px(29, 47, 7, 2, '#ff7651');
  px(29, 49, 4, 2, '#ff7651');
  for (const x of [6, 12, 46, 66])
    px(x, 81, 2, 4, dark);
  if (lit) {
    px(26, 79, 7, 3, '#fff6b8');
    for (let i = 0; i < 4; i++) {
      bg.globalAlpha = .48 - i * .1;
      px(22 - i * 2, 84 + i, 15 + 4 * i, 1, edge);
    }
    bg.globalAlpha = 1;
  }

  // Small lantern and a line of warm bulbs.
  px(90, 51, 2, 25, dark);
  for (let i = 0; i < 40; i++) {
    const y = R(52 + 6 * sin(PI * i / 40));
    px(51 + i, y, 1, 1, dark);
    if (i % 7 === 5) {
      px(50 + i, y + 1, 3, 3, dark);
      px(51 + i, y + 2, 1, 2, lit ? '#fff7a4' : edge);
      if (lit) {
        px(50 + i, y + 2, 3, 2, '#ffce68');
        px(51 + i, y + 1, 1, 3, '#fff6b8');
      }
    }
  }
  for (const [x, y] of [[7, 90], [52, 89], [101, 85], [62, 91], [94, 89]]) {
    px(x, y - 3, 1, 4, dark);
    px(x - 2, y - 2, 2, 1, dark);
    px(x + 1, y - 3, 2, 1, dark);
    px(x, y - 4, 2, 2, edge);
  }

  function campLife(t) {
    const fire = phase === 2 || phase === 3 || phase === 4;
    if (fire) {
      const f = floor(t * 6) % 5;
      for (let i = 0; i < 3; i++) {
        bg.globalAlpha = .15 + i * .08;
        oval(bg, 77, 82, 19 - i * 4 + f % 2, 7 - i, '#ff962e');
      }
      bg.globalAlpha = 1;
      for (let i = 0; i < 3; i++) {
        const q = (t * .6 + i * .35) % 1;
        px(77 + sin(7 * q + i) * 4, 71 - q * 12, 1, 2, q < .6 ? '#ffef7d' : '#ed8758');
      }
      const flame = (x, y, h, w, k) => {
        for (let j = 0; j < h; j++) {
          const r = R(w * (1 - (j / h) ** 1.5));
          px(x - r + R(j / h * 2 * sin(j * .44 + f)), y - j, r * 2 + 1, 1, k);
        }
      };
      flame(77, 81, 14 + f, 6, '#ed4d2e');
      flame(72, 81, 10 + f % 3, 3, '#ff8032');
      flame(82, 81, 8 + f, 3, '#ff8032');
      flame(77, 81, 10 + f % 4, 4, '#ffbc35');
      flame(76, 81, 6 + f % 3, 2, '#fff9b2');
    }
    else if (phase < 2) {
      const bx = 73 + R(7 * sin(t * 1.3)), by = 72 + R(3 * sin(2 * t));
      const w = 1 + R(1 + sin(t * 12));
      px(bx - w, by - 2, w, 3, '#ffef6d');
      px(bx + 1, by - 2, w, 3, '#ffef6d');
      px(bx, by, 1, 3, dark);
    }
    for (let j = 0; j < 3; j++) {
      line(69, 81 + j, 85, 84 + j, dark);
      line(70, 84 + j, 84, 81 + j, dark);
    }
    px(70, 82, 3, 2, side);
    px(82, 82, 3, 2, side);
    for (let i = 0; i < 6; i++)
      oval(bg, 66 + i * 4, 85 + (i === 0 || i === 5 ? 0 : 2), 2, 1, city[1]);
  }
  const still = bg.getImageData(5, 57, 103, 36);
  campLife(0);

  // Timed in active, unpaused sleeve seconds. No stationary streak in the sky.
  let nextShower = 0, meteors = [];
  if (phase === 4)
    nextShower = 1 + Math.random() * 1.5;

  function meteorSky(g, t) {
    if (t >= nextShower) {
      const chance = Math.random(), count = chance < .52 ? 1 : chance < .88 ? 2 : 3;
      let start = t, upper = Math.random() < .5;
      for (let i = 0; i < count; i++) {
        const x = upper ? 69 + Math.random() * 2 : 84 + Math.random() * 6;
        const y = upper ? 1 + Math.random() * 4 : 23 + Math.random() * 3;
        const dx = upper ? 12 + Math.random() * 2 : 27 + Math.random() * 6;
        const dy = upper ? 30 : 13 + Math.random() * 2;
        const life = .74 + Math.random() * .42;
        meteors.push({ x, y, dx, dy, start, life });
        if (i < count - 1)
          start += .25 + Math.random() * .48;
        upper = !upper;
      }
      nextShower = start + 1.16 + 6 + Math.random() * 11;
    }
    meteors = meteors.filter(m => t < m.start + m.life);
    for (const m of meteors) {
      const u = (t - m.start) / m.life;
      if (u <= 0)
        continue;
      const brightness = step(0, .14, u) * (1 - step(.68, 1, u));
      for (let j = 14; j >= 0; j--) {
        const q = u - j / max(m.dx, m.dy);
        if (q < 0)
          continue;
        const x = R(m.x - q * m.dx), y = R(m.y + q * m.dy);
        if ((x < 59 && y < 24) || (x < 50 && y < 29) || (x - 77) ** 2 + (y - 14) ** 2 < 81)
          continue;
        g.globalAlpha = brightness * (1 - j / 15) ** 1.35;
        rect(g, 14 + x, 9 + y, 1, 1, j < 3 ? '#fffbd9' : j < 8 ? '#afe9ff' : '#8fa6ff');
        if (!j && brightness > .6) {
          g.globalAlpha = brightness * .62;
          star(g, 14 + x, 9 + y, '#eaffff', 1);
        }
      }
      g.globalAlpha = 1;
    }
  }
  let elapsed = 0;
  return function animate(g, dt) {
    if (phase === 5)
      return;
    if (dt > 0) {
      elapsed += dt;
      bg.putImageData(still, 5, 57);
      campLife(elapsed);
    }
    g.drawImage(sky, 5, 57, 103, 36, 19, 66, 103, 36);
    if (phase === 4)
      meteorSky(g, elapsed);
  };
}
