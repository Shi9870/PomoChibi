// Map groups of dusk colors to the other four daylight/night palettes and dawn.
const { round: R, floor, sin, cos, min, max, abs, PI } = Math;
function pigments(id, h) {
  const result = {};
  if (h === 2) return result;
  function ramp(keys, ...variants) {
    const colors = variants[h > 2 ? h - 1 : h].split(" ");
    keys
      .split(" ")
      .forEach((group, i) => group.split("/").forEach((k) => (result["#" + k] = "#" + colors[i])));
  }
  if (id === "wild") {
    ramp(
      "da7260 993949/ae4755/934059 853b51/843b4f ed734b/f58a51/cd514a bf5350 ef8953/dc704a b24e4c ffad63 f98b4d 6b3046 361f3c 27213c ff9055/ffb36b ca6050 652d3f/843a42 ffb562",
      "cd9790 b15847 863d43 ff9856 d06143 f2b774 c87752 ffd893 f09952 865043 462f42 204841 ffd885 54804c 75422b fcd07c",
      "e7ac83 b95035 803434 ff8c38 db653e f3aa54 c95f39 ffe099 ffbb55 97402e 54283a 11504a a3be4e 397643 76362b fdd574",
      "9c5484 65345e 432751 ba5762 8b4062 a35268 743252 e69076 b55d6a 412044 261735 15162f d97873 71406a 321838 f39477",
      "3e487c 28325d 1e2346 485b96 333d73 39477b 273365 788bcc 56659e 1b2045 0c122e 080f24 7b96cc 34447d 11152d 809fde",
      "af7e9c 734868 533858 c07878 905779 cc8882 955e79 ffbc92 db8b79 503452 312545 24233e f39981 775573 3a2245 e99989",
    );
  } else if (id === "forest") {
    ramp(
      "bf6463 974d57 633956 77404e e28b54 ffc471 a6534b f7a350 392c48 984751 502c46 914046 ac5840 ffdc98 fa5630 ffba3d/ffc771 ee6d35 222139 ffe596/ffd772",
      "9bb6a5 638b79 30645e 527249 cb985a fbd384 799548 bdd75b 1c453f 896040 275641 609049 90ae4d fff1c0 f45233 e5c851 87b847 162e35 fff9b1",
      "86bcc2 468f88 16615c 417448 b9874a ffe294 719942 a3db51 143f42 825036 17553b 459445 b9d443 fff7ca fa432c c8ec53 6cc243 122e34 fffdd0",
      "af6996 754679 442d65 393052 855678 c58992 744259 c57866 2a214a 684066 353059 604277 c97677 ffa774 dc4664 e69851 e26a4b 141433 ddaaff",
      "485694 333e74 1c2b57 1b2451 41518a 899fd1 31426c 638b95 101c40 334175 172955 26437a 5579a0 92f4d8 349ebe c3ff87 8abebf 080f26 9bdcff",
      "b38caf 806899 534673 574264 ad7683 fac19b 885570 d78c80 30274e 734869 44345c 74517a d68570 ffc290 e25859 fdb079 d9746b 1b1937 ffc19c",
    );
  } else {
    ramp(
      "ad5867 374150/424052 193b3c 295347 3e6c45 627f44 8f994d e0b860 205564 37707a 518b8a 1c465a 7fb0bb afdada dff4e8/b3e2da/c7e6d9 ecfae6/fffbe4/fff5ce/fffceb ffefcc 7cafa9 ffce78 ae7858/e1a95e",
      "8fa8a8 42586b 174348 246451 388751 72a34c b5ce57 ffd989 216878 298c94 4cb6ad 164964 6aa8ca a5dcea d4f8f6 fffff5 ffffea 92e1d5 fff3bf e6bb76",
      "78bcce 375471 103849 14634a 20884e 55ac43 91ce3b e1ea60 10637b 078698 22abae 094967 409acc 85d8f6 c3f3ff ffffff e4fcff 79e6eb fffbdc ecc270",
      "8e5380 392954 191e42 273056 404272 684379 9a537f e58190 252653 494173 745589 181c44 66629b 8b84ba c2abd6 ffd6c1 ffadba b883ac ffb48e 9d5276",
      "3b4476 222846 0e1731 16264a 1d3760 254276 395993 7099b7 101d42 193467 29497a 0c1631 34548b 537bb2 78a8d1 c1e5f4 81bfea 4b75aa afddff 35446b",
      "a67f9c 584363 2b2848 39355c 524979 7b5d86 a57b92 f3a993 433d6c 635581 8f7295 292949 857baa b199bf dbc2d3 ffe4c8 ffd5cf d294aa ffb6a2 ab7277",
    );
    if (h >= 3)
      ramp(
        "202034 956448/755143 50404a/503c40 53525b 1b3139/222d3b",
        "-",
        "-",
        "141231 633d60 352244 403059 161838",
        "070f22 293863 141e3b 202942 0b122c",
        "1b1534 80556e 3d304f 564461 231e3f",
      );
  }
  return result;
}
export function landscape(id, phase, art, stamp, { rect, oval, star, themes }) {
  const a = art.getContext("2d"),
    c = document.createElement("canvas");
  c.width = 108;
  c.height = 93;
  const colors = pigments(id, phase);
  const b = c.getContext("2d"),
    p = (x, y, w, h, k) => rect(b, x, y, w, h, colors[k] || k),
    o = (x, y, w, h, k) => oval(b, x, y, w, h, colors[k] || k);
  let seed = 807;
  const rand = (n) => (seed = (seed * 16807) % 2147483647) % n;
  function line(x, y, u, v, k, w = 1) {
    let n = Math.max(Math.abs(x - u), Math.abs(y - v), 1);
    for (let i = 0; i <= n; i++) p(x + ((u - x) * i) / n, y + ((v - y) * i) / n, w, w, k);
  }
  function ridge(pts, color, crag = 0) {
    for (let j = 1; j < pts.length; j++) {
      const [l, h] = pts[j - 1],
        [r, f] = pts[j];
      for (let x = l; x < r; x++) {
        const y = R(h + ((f - h) * (x - l)) / (r - l)) + rand(crag + 1);
        p(x, y, 1, 93 - y, color);
      }
    }
  }
  const sun = "#fff5bc",
    honey = "#ffce78",
    ink = "#222139";
  const night = phase === 3 || phase === 4;
  if (phase !== 2) {
    const [sky, , cloud, shade] = themes[phase];
    const grad = b.createLinearGradient(0, 0, 0, id === "falls" ? 43 : 57);
    sky.forEach((v, i) => grad.addColorStop(i / 3, v));
    b.fillStyle = grad;
    b.fillRect(0, 0, 108, 93);
    if (phase >= 3)
      for (let i = 0; i < [0, 0, 0, 28, 69, 11][phase]; i++) {
        const sx = (i * 43 + 17) % 108,
          sy = (i * i * 3 + i * 11 + 4) % 46;
        if (sx < 60 && sy < 25) continue;
        if (i % 9) rect(b, sx, sy, 1, 1, i % 3 ? "#98c2e6" : "#fff4d1");
        else star(b, sx, sy, "#fffada", 1);
      }
    const [sx, sy, r] = (
      id === "falls"
        ? [[63, 19, 8], [66, 11, 7], [], [61, 23, 8], [65, 11, 8], [43, 37, 6]]
        : [[71, 32, 13], [74, 15, 10], [], [68, 32, 11], [74, 15, 11], [60, 48, 10]]
    )[phase];
    if (night) {
      for (let j = -r; j <= r; j++)
        for (let i = -r; i <= r; i++)
          if (i * i + j * j <= r * r && (i - 5) ** 2 + (j + 4) ** 2 >= (r - 1) ** 2)
            rect(b, sx + i, sy + j, 1, 1, "#ffecb8");
    } else {
      for (let i = 3; i > 0; i--) {
        b.globalAlpha = 0.09;
        oval(b, sx, sy, r + 3 * i, r + 3 * i, "#ffeca1");
      }
      b.globalAlpha = 1;
      oval(b, sx, sy, r, r, "#ffd06d");
      oval(b, sx, sy, r - 1, r - 1, "#fffad7");
    }
    if (phase !== 4)
      for (let [u, v, w] of [
        [4, 34, 32],
        [77, 27, 29],
        [26, 42, 30],
        [87, 9, 21],
      ]) {
        rect(b, u, v, w, 1, shade);
        rect(b, u + 2, v - 2, w * 0.78, 2, cloud);
        rect(b, u + 7, v - 4, w * 0.36, 2, cloud);
      }
  } else {
    let grad = b.createLinearGradient(0, 0, 0, 65);
    ["#514277", "#a65986", "#e67a75", "#ffa767", "#ffdb84"].forEach((v, i) => grad.addColorStop(i / 4, v));
    b.fillStyle = grad;
    b.fillRect(0, 0, 108, 93);
    const [x, y, r] = id === "wild" ? [68, 43, 17] : id === "falls" ? [44, 33, 8] : [61, 43, 14];
    for (let i = 3; i > 0; i--) {
      b.globalAlpha = 0.09;
      o(x, y, r + 4 * i, r + 4 * i, honey);
    }
    b.globalAlpha = 1;
    o(x, y, r, r, honey);
    o(x, y, r - 1, r - 1, sun);
    for (const [u, v, w] of [
      [6, 35, 33],
      [33, 42, 19],
      [76, 37, 35],
      [55, 48, 20],
      [72, 15, 12],
    ]) {
      p(u, v, w, 1, "#ffb490");
      p(u + 3, v - 2, w * 0.47, 2, "#ffad94");
    }
    for (const [u, v] of [
      [94, 9],
      [64, 18],
      [20, 31],
    ])
      star(b, u, v, sun, 1);
  }
  let animate;
  if (id === "wild") {
    ridge(
      [
        [0, 48],
        [18, 57],
        [34, 49],
        [48, 55],
        [69, 53],
        [85, 57],
        [108, 45],
      ],
      "#da7260",
    );
    function mesa(x, y, w, h, shade, lit) {
      for (let i = 0; i < h; i++) {
        let k = i < 3 ? 0 : i < h * 0.65 ? 2 : 2 + floor((i - h * 0.65) * 0.85);
        p(x - k, y + i, w + 2 * k, 1, shade);
        p(x + w - 4 + k, y + i, 4, 1, lit);
        if (i % 7 === 1) p(x - k, y + i, w + k, 1, "#ae4755");
      }
      p(x + 3, y + 3, 2, h * 0.65, "#853b51");
      p(x + 8, y + 7, 2, h * 0.4, "#843b4f");
      p(x, y, w, 1, "#ffb36b");
    }
    mesa(19, 38, 19, 29, "#993949", "#ed734b");
    mesa(42, 45, 7, 18, "#bf5350", "#f58a51");
    mesa(87, 41, 20, 25, "#934059", "#cd514a");
    ridge(
      [
        [0, 57],
        [20, 61],
        [46, 58],
        [67, 61],
        [108, 56],
      ],
      "#ef8953",
      1,
    );
    ridge(
      [
        [0, 61],
        [34, 66],
        [64, 64],
        [108, 60],
      ],
      "#b24e4c",
    );
    for (let i = 0; i < 60; i++) p(rand(108), 63 + rand(23), rand(7) + 1, 1, "#dc704a");
    const road = (j) => 63 + sin(j * 0.2) * 6 - j * 0.55;
    for (let j = 0; j < 34; j++) {
      let w = 1 + (j * j) / 63;
      p(road(j) - w, 59 + j, w * 2, 1, "#ffad63");
      p(road(j) - w, 59 + j, 1 + j * 0.1, 1, "#f98b4d");
    }
    ridge(
      [
        [0, 69],
        [21, 75],
        [50, 96],
        [80, 82],
        [108, 71],
      ],
      "#6b3046",
      2,
    );
    ridge(
      [
        [0, 74],
        [34, 92],
        [65, 96],
        [88, 85],
        [108, 77],
      ],
      "#361f3c",
      2,
    );
    function cactus(x, y, h, w) {
      const green = "#27213c";
      line(x, y - h, x, y, green, w);
      p(x + 1, y - h - 1, w - 2, 1, green);
      for (let side of [-1, 1]) {
        const k = y - h * 0.46 + side * 3,
          u = x + side * w * 1.6;
        line(x, k, u, k, green, w - 1);
        line(u, k, u, k - h * 0.27, green, w - 1);
        p(u + w - 2, k - h * 0.27, 1, h * 0.24, "#ca6050");
      }
      p(x + w - 1, y - h, 1, h * 0.9, "#ff9055");
    }
    cactus(18, 77, 32, 5);
    cactus(94, 82, 27, 4);
    for (const [i, j] of [
      [9, 84],
      [83, 90],
      [30, 88],
      [101, 78],
    ])
      for (let q = -2; q <= 2; q++) line(i, j, i + q * 2, j - 6 + abs(q), ink, 2);
    animate = (t) => {
      const f = t % 11;
      if (f > 6) return;
      const u = 110 - f * 20,
        v = 73 - abs(sin(f * 4)) * 4 + f * 1.6;
      if (u < 6 || u > 102) return;
      o(u, v + 5, 4, 1, "#843a42");
      for (let i = 0; i < 6; i++)
        line(u, v, u + 4 * cos((i * PI) / 3 - t * 5), v + 4 * sin((i * PI) / 3 - t * 5), "#652d3f");
      for (let i = 0; i < 13; i++)
        p(
          u + 3 * cos((i * PI) / 6 - t * 5),
          v + 3 * sin((i * PI) / 6 - t * 5),
          2,
          1,
          i % 3 ? "#652d3f" : "#ffb562",
        );
    };
  } else if (id === "falls") {
    ridge(
      [
        [0, 28],
        [23, 31],
        [42, 40],
        [70, 22],
        [108, 27],
      ],
      "#ad5867",
      2,
    );
    ridge(
      [
        [0, 24],
        [25, 36],
        [42, 40],
        [68, 24],
        [93, 21],
        [108, 12],
      ],
      "#374150",
      2,
    );
    ridge(
      [
        [0, 36],
        [41, 48],
        [76, 37],
        [108, 26],
      ],
      "#ae7858",
      3,
    );
    ridge(
      [
        [0, 40],
        [43, 51],
        [70, 42],
        [108, 30],
      ],
      "#424052",
      2,
    );
    ridge(
      [
        [0, 40],
        [26, 50],
        [44, 56],
        [81, 49],
        [108, 30],
      ],
      "#222d3b",
      1,
    );
    function grove(x, y, r) {
      o(x, y, r, r, "#193b3c");
      o(x + 1, y - 2, r - 1, r - 2, "#295347");
      for (let i = 0; i < 14; i++) {
        const u = x + rand(r * 2) - r,
          v = y - R(Math.sqrt(max(0, r * r - (u - x) ** 2))) + rand(5);
        o(u, v, 3, 2, i % 3 ? "#3e6c45" : "#627f44");
        p(u + 1, v - 2, 2, 1, i % 4 ? "#8f994d" : "#e0b860");
      }
    }
    for (const args of [
      [7, 32, 8],
      [18, 37, 6],
      [25, 40, 5],
      [34, 42, 4],
      [44, 43, 4],
      [53, 38, 5],
      [61, 34, 7],
      [70, 30, 8],
      [80, 29, 9],
      [5, 46, 9],
      [17, 49, 6],
      [27, 52, 5],
      [55, 49, 4],
    ])
      grove(...args);
    ridge(
      [
        [0, 42],
        [24, 54],
        [41, 61],
        [68, 62],
        [108, 55],
      ],
      "#1b3139",
      2,
    );
    ridge(
      [
        [54, 65],
        [64, 34],
        [74, 28],
        [81, 21],
        [91, 17],
        [100, 10],
        [108, 6],
      ],
      "#53525b",
      2,
    );
    p(0, 63, 108, 30, "#205564");
    for (let i = 0; i < 180; i++)
      p(rand(108), 63 + rand(30), rand(10) + 1, 1, ["#37707a", "#518b8a", "#1c465a"][i % 3]);
    const strands = [];
    for (let x = 65; x < 118; x++) {
      const y = R(35 - (x - 65) * 0.64 + sin(x * 0.38) * 1.3);
      const k = [71, 82, 94, 105, 107, 113].includes(x) ? 0 : rand(8) + 1;
      strands.push([x, y, k, rand(32)]);
    }
    function rock(x, y, w, h) {
      for (let i = 0; i < w; i++) {
        let top = y - h + R(abs(i - w * 0.43) * 0.45) + (floor(i / 5) % 2);
        p(x + i, top, 1, y - top, "#202034");
        p(x + i, top, 1, 2, i < w * 0.6 ? "#956448" : "#50404a");
        if (i < w * 0.42) p(x + i, top + 1, 1, (y - top) * 0.72, i % 4 ? "#503c40" : "#755143");
      }
      p(x + w * 0.16, y - h, w * 0.26, 1, "#e1a95e");
    }
    animate = (t) => {
      for (const [x, y, k, q] of strands) {
        const end = 62 + floor((x - 65) / 7);
        for (let v = y; v <= end; v++) {
          const j = v - y,
            u = x - R(8 * (1 - (1 - min(1, j / 29)) ** 3));
          if (!k && j < 21) continue;
          const glint = (q + floor(40 * t) - j + 64) % 29;
          p(
            u,
            v,
            1,
            1,
            j < 2 ? "#fff5ce" : glint < 5 ? "#fffbe4" : k < 3 ? "#7fb0bb" : k < 6 ? "#afdada" : "#dff4e8",
          );
        }
      }
      for (let i = 0; i < 25; i++) {
        let x = 56 + i * 2,
          y = 62 + i * 0.28 + sin(t * 4 + i);
        o(x, y, 5, 2, "#b3e2da");
        o(x, y - 1, 3, 2, "#ecfae6");
        let f = (t * 1.6 + i * 0.37) % 1;
        p(x - 6 * f, y - 23 * f * (1 - f), 1, 1, "#fffceb");
      }
      for (let i = 0; i < 43; i++)
        p(
          36 + ((i * 17) % 69) + sin(t * 2 + i) * 2,
          66 + (i % 19),
          2 + (i % 6),
          1,
          i % 4 ? "#7cafa9" : honey,
        );
      b.save();
      for (let i = 0; i < 15; i++) {
        b.globalAlpha = 0.08 + i * 0.007;
        o(31 + i * 5, 59 + sin(i + t) * 1.4, 14, 7 + (i % 4), "#ffefcc");
      }
      if (phase === 0 || phase === 1 || phase === 2) {
        const hues = ["#ff8466", "#ffb04c", "#fff38a", "#85e59b", "#6bdfff", "#b399ff"];
        for (let u = 40; u < 108; u++)
          for (let v = 40; v <= 69; v++) {
            const n = floor((84 - Math.hypot(u - 104, v - 126)) / 1.18);
            if (n >= 0 && n < hues.length) {
              b.globalAlpha = 0.88 * min(1, (70 - v) / 6, (116 - u) / 53);
              p(u, v, 1, 1, hues[n]);
            }
          }
      }
      b.restore();
      for (let i = 0; i < 14; i++) p(7 + i * 2, 76 + floor(i * 0.65) + sin(i + t * 4), 5, 2, "#c7e6d9");
      rock(3, 78, 22, 7);
      rock(24, 82, 12, 5);
      rock(38, 95, 21, 15);
      rock(82, 88, 30, 17);
      rock(73, 96, 24, 12);
    };
  } else {
    ridge(
      [
        [0, 47],
        [23, 40],
        [56, 57],
        [84, 41],
        [108, 54],
      ],
      "#bf6463",
      2,
    );
    function fir(x, y, h, k) {
      p(x, y - h, 2, h, k);
      for (let j = 0; j < 5; j++)
        for (let u = 0; u < h * 0.22; u++) {
          let w = R(u * 0.52 + j * h * 0.021);
          p(x - w, y - h + h * 0.15 * j + u, w * 2 + 1, 1, k);
        }
    }
    for (let x = 0; x < 115; x += 6) fir(x, 66, rand(18) + 15, "#974d57");
    for (let x = 0; x < 115; x += 8) fir(x, 69, rand(26) + 22, "#633956");
    p(0, 65, 108, 28, "#77404e");
    for (let j = 0; j < 29; j++) {
      const u = 65 - j * 0.96 + sin(j * 0.25) * 7,
        w = 1 + j * 0.61;
      p(u - w, 65 + j, w * 2, 1, "#e28b54");
      p(u - w * 0.7, 65 + j, w, 1, "#ffc471");
    }
    for (let i = 0; i < 40; i++) p(rand(108), 68 + rand(25), rand(4) + 1, 1, i % 2 ? "#a6534b" : "#f7a350");
    for (let [x, h] of [
      [17, 47],
      [33, 43],
      [86, 50],
      [98, 64],
    ])
      fir(x, 74, h, "#392c48");
    for (let j = 0; j < 55; j++) {
      b.globalAlpha = (night ? 0.09 : 0.22) * (1 - j / 60);
      p(61 - j * 0.91, 38 + j, 6 + j * 0.4, 1, "#ffe596");
      p(79 - j * 0.66, 38 + j, 3 + j * 0.16, 1, "#ffd772");
    }
    b.globalAlpha = 1;
    for (const [x, y, h, w] of [
      [103, 89, 85, 8],
      [10, 87, 56, 7],
      [88, 80, 61, 5],
      [26, 77, 41, 4],
    ]) {
      p(x - w / 2, y - h, w, h, ink);
      p(x + (x < 60 ? w / 2 - 2 : -w / 2), y - h, 2, h, "#984751");
      for (let j = 0; j < 8; j++) {
        const side = j % 2 ? 1 : -1;
        line(x, y - h + j * 6, x + side * 11, y - h + j * 6 - 7, ink, 2);
        o(x + side * 9, y - h + j * 6 - 7, 7, 3, j % 3 ? "#502c46" : "#914046");
      }
      for (let i = -2; i <= 2; i++) line(x, y - 7, x + i * 4, y + 3, ink, 3);
    }
    for (let x = 0; x < 109; x += 4)
      if (x < 27 || x > 61) {
        let y = 87 + R(3 * sin(x * 0.13));
        o(x, y, 6, 6, ink);
        p(x, y - 6, 3, 1, "#ac5840");
      }
    for (let [x, y] of [
      [19, 85],
      [25, 88],
      [76, 86],
    ]) {
      p(x - 1, y - 4, 2, 5, "#ffdc98");
      o(x, y - 5, 4, 2, "#fa5630");
      p(x - 1, y - 6, 2, 1, sun);
    }
    animate = (t) => {
      if (night) return;
      for (let i = 0; i < 5; i++) {
        let f = (t * 0.15 + i * 0.21) % 1,
          u = 31 + i * 11 + sin(f * 13 + i) * 5,
          v = 30 + f * 54;
        b.globalAlpha = min(1, f * 7, (1 - f) * 9);
        p(u, v, 2, 2, i % 2 ? "#ffba3d" : "#ffc771");
        p(u + 1, v - 1, 2, 1, "#ee6d35");
      }
      b.globalAlpha = 1;
    };
  }
  const base = document.createElement("canvas");
  base.width = c.width;
  base.height = c.height;
  base.getContext("2d").drawImage(c, 0, 0);
  let time = 0;
  function paint(dt) {
    time += dt;
    b.drawImage(base, 0, 0);
    animate(time);
    const t = time;
    if (phase !== 2) {
      b.save();
      if (id === "forest" && night) {
        for (let i = 0; i < 14; i++) {
          const u = 22 + ((i * 23) % 71) + sin(t * 0.72 + i) * 3,
            v = 51 + ((i * 13) % 36) + cos(t * 0.8 + i * 7) * 3;
          b.globalAlpha = 0.1 + 0.09 * sin(i + t * 1.6);
          oval(b, u, v, 3, 3, "#b3ff81");
          b.globalAlpha *= 5;
          rect(b, u, v, 1, 1, "#f1ff8e");
        }
      }
      if (id === "wild" && phase === 4) {
        const f = t % 12;
        if (f < 1) {
          b.globalAlpha = sin(f * PI);
          for (let i = 0; i < 11; i++) {
            rect(b, 101 - 40 * f + i, 5 + 22 * f - i * 0.54, 1, 1, "#e1faff");
            b.globalAlpha *= 0.84;
          }
        }
      }
      if (id !== "falls" && phase < 2) {
        const x = 106 - ((t * 4 + 16) % 120);
        for (let j = 0; j < 3; j++) {
          let y = 27 + j * 3 + sin(t + j),
            u = x + j * 6;
          for (let s of [-1, 1]) {
            p(u + s, y, 1, 1, "#3b4d69");
            p(u + s * 2, y + R(sin(4 * t + j)), 1, 1, "#3b4d69");
          }
        }
      }
      if (phase === 5 || phase === 0) {
        for (let i = 0; i < 5; i++) {
          b.globalAlpha = phase === 5 ? 0.12 : 0.066;
          oval(
            b,
            8 + i * 24 + sin(t * 0.22 + i) * 10,
            (id === "forest" ? 63 : id === "falls" ? 59 : 54) + sin(i * 7) * 3,
            27,
            3,
            phase === 5 ? "#ffe5ee" : "#fffbd8",
          );
        }
      }
      b.restore();
    }
    a.drawImage(c, 5, 0, 103, 93, 51, 41, 103, 93);
    stamp();
  }
  paint(0);
  return (g, dt) => {
    if (dt > 0) {
      paint(dt);
      g.drawImage(art, -32, -32);
    }
  };
}
