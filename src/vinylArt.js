import { landscape } from "./landscapeArt.js";
import { paintCamp } from "./campArt.js";
const themes = [
  [["#538fcd","#86d8ec","#ffe8b1","#ffba84"], ["#88b6be","#487d98","#284963"], "#fff6dc", "#ffe1b3", "#26395e", "#ffd26a"],
  [["#1565b5","#30a7e4","#92e5ef","#f4f4cf"], ["#68b9cb","#367aa6","#24406c"], "#fffdf4", "#b5f3ff", "#fffad7", "#51dbc9"],
  [["#594c83","#ae688e","#fb987d","#ffcd88"], ["#c37488","#855576","#493d63"], "#ffbc99", "#ca81a1", "#ffeacc", "#ff8152"],
  [["#1c205b","#56418e","#cf6595","#ffa76a"], ["#915285","#493974","#292651"], "#e79bb2", "#8458a5", "#fff2cb", "#f9a2c6"],
  [["#0c102c","#1e2256","#344487","#6464a2"], ["#343867","#262c58","#101931"], "#535d96", "#34376f", "#ffe7ad", "#7dc6fd"],
  [["#313058","#796aa4","#ffb5ad","#ffe4a3"], ["#987c9f","#605880","#343451"], "#ffd3bb", "#ac92c4", "#ffefcd", "#f39ca6"],
];

const { round: R, floor, sin, cos, hypot, atan2, PI, min, max, exp, abs } = Math,
  tau = 2 * PI;
const clamp = (x, a = 0, b = 1) => max(a, min(x, b)),
  mix = (a, b, u) => a + (b - a) * u,
  smooth = (u) => ((u = clamp(u)), u * u * (3 - 2 * u)),
  step = (a, b, x) => smooth((x - a) / (b - a));
const ink = "#1c1b29",
  rim = "#ffeacc",
  coral = "#ff8152",
  lemon = "#ffcd75",
  mint = "#87e0cf";
function rect(ctx, x, y, w, h, k) {
  ctx.fillStyle = k;
  ctx.fillRect(R(x), R(y), R(w), R(h));
}
function oval(ctx, x, y, w, h, k) {
  w = R(w);
  h = R(h);
  for (let i = -h; i <= h; i++) {
    let d = R(w * Math.sqrt(max(0, 1 - (i / (h + 0.35)) ** 2)));
    rect(ctx, x - d, y + i, 2 * d + 1, 1, k);
  }
}
function star(ctx, x, y, k, r = 2) {
  rect(ctx, x - r, y, 2 * r + 1, 1, k);
  rect(ctx, x, y - r, 1, 2 * r + 1, k);
}

export function createSleeve(phase, scene) {
  const [gradient, city, cloud, shade, type, accent] = themes[phase];
  const word = ["MORN", "NOON", "DUSK", "EVE", "LATE", "DAWN"][phase];
  const sky = document.createElement("canvas");
  sky.width = 256;
  sky.height = 156;
  const bg = sky.getContext("2d");
  function skyline() {
    let grad = bg.createLinearGradient(0, 0, 0, 140);
    gradient.forEach((col, i) => grad.addColorStop(i / 3, col));
    bg.fillStyle = grad;
    bg.fillRect(0, 0, 256, 156);
    let seed = 72;
    const rand = (n) => (seed = (seed * 16807) % 2147483647) % n;
    for (let i = 0; i < 42; i++) {
      let x = rand(256),
        y = rand(55);
      if (phase < 2 || (phase === 5 && i % 4)) continue;
      if (i % 9) rect(bg, x, y, 1, 1, "#ffccaf");
      else star(bg, x, y, "#ffe5bd", 1);
    }
    if (phase === 4) {
      for (let j = 0; j < 68; j++)
        rect(bg, (j * 83 + 11) % 130, (j * 29 + 7) % 89, 1, 1, j % 3 ? "#7bb4e1" : "#fff0c8");
      for (const [x, y] of [[74,22],[45,60],[116,68],[28,49],[89,76]]) star(bg, x, y, "#b2f6ec", 2);
      for (let j = 0; j < 16; j++) rect(bg, 41 + j, 47 - floor(j / 2), 2, 1, j < 5 ? "#dafaff" : "#7499db");
    }
    const [sx, sy, sr] = [[81,51,18],[95,28,15],[43,70,21],[84,45,14],[95,28,14],[58,92,19]][phase];
    if (phase === 3 || phase === 4) {
      // The same crescent climbs higher from evening to late night.
      for (let j = -sr; j <= sr; j++)
        for (let i = -sr; i <= sr; i++)
          if (i*i + j*j <= sr*sr && (i-6)**2 + (j+5)**2 >= (sr-1)**2)
            rect(bg, sx + i, sy + j, 1, 1, "#ffecb8");
    } else {
      oval(bg, sx, sy, sr, sr, ["#ffca73","#ffdd73","#ffdda0",null,null,"#ff975f"][phase]);
      oval(bg, sx, sy, sr - 2, sr - 2, ["#fff1a8","#fff8d7","#ffefb5",null,null,"#ffde87"][phase]);
    }
    if (phase < 2) {
      for (const [x, y] of [[45,57],[56,49],[32,50]]) {
        for (const side of [-1, 1]) {
          rect(bg, x + side * 4 - 1, y - 2, 3, 1, "#33577a");
          rect(bg, x + side * 2 - 1, y - 1, 3, 2, "#33577a");
        }
        rect(bg, x - 1, y + 1, 3, 1, "#33577a");
      }
    }
    for (let [x, y] of [
      [4, 55],
      [39, 79],
      [188, 56],
      [224, 32],
      [86, 18],
    ]) {
      if (phase !== 2 && x === 86) { x = 104; y = phase === 1 ? 52 : 70; }
      if (phase === 4 && x === 4) continue;
      if (phase === 1 && y === 79) y = 69;
      for (let [a, b, w] of [
        [-25, 0, 52],
        [-14, -3, 31],
        [-8, -5, 13],
        [-33, 3, 11],
      ])
        rect(bg, x + a, y + b, w, 3, phase < 2 ? (b < 3 ? cloud : shade) : y > 40 ? cloud : shade);
    }
    const near = ["#ffd89c","#8ccde4","#fdaa76","#ffc668","#f9c784","#ffcd96"][phase];
    const far = ["#bce3e0","#b1eeff","#ffb386","#ff9799","#78bfdb","#edacb1"][phase];
    for (let layer = 0; layer < 3; layer++) {
      for (let x = -3; x < 256;) {
        let w = 8 + rand(14),
          y = 103 + layer * 11 - rand(22) + R(11 * sin((x / 256) * PI));
        let color = city[layer];
        rect(bg, x, y, w, 156 - y, color);
        if (rand(2)) {
          rect(bg, x + 2, y - 3, w - 6, 3, color);
          rect(bg, x + 4, y - 8, 1, 7, color);
        }
        for (let i = x + 2; i < x + w - 2; i += 4)
          for (let j = y + 4; j < 143; j += 6)
            if (!rand(3) && !(phase === 4 && (i+j)%3) && !(phase === 5 && (i+j)%2))
              rect(bg, i, j, 2, 3, layer === 2 ? near : far);
        x += w + 1;
      }
    }
    rect(bg, 0, 134, 256, 22, "#39304e");
    rect(bg, 0, 134, 256, 2, "#ffb278");
    rect(bg, 0, 136, 256, 3, "#9b5665");
    rect(bg, 0, 139, 256, 2, "#302940");
    for (let x of [6, 244]) {
      rect(bg, x, 129, 9, 5, "#2e2743");
      rect(bg, x - 1, 127, 11, 2, "#413357");
      for (let i = -2; i <= 2; i++) {
        let l = 9 + rand(12);
        for (let y = 0; y < l; y++) rect(bg, x + 3 + i * y * 0.29, 127 - y, 2, 1, "#312a49");
        oval(bg, x + 4 + i * l * 0.29, 127 - l, 2, 4, "#312a49");
      }
    }
  }
  const camp = scene === "camp";
  const scenic = scene === "wild" || scene === "falls" || scene === "forest";
  let animate = camp ? paintCamp(sky, phase, {rect, oval, star, mix, step}, themes[phase]) : null;
  // The landscape previews share the time-colored city sleeve spine.
  if (!camp) skyline();
  const art = document.createElement("canvas");
  art.width = 288;
  art.height = 192;
  const a = art.getContext("2d");
  a.imageSmoothingEnabled = false;
  function block(x, y, w, h, k) {
    rect(a, x, y, w, h, k);
  }

  block(47, 44, 114, 114, "#161321");
  block(44, 40, 114, 114, "#a75b5d");
  block(43, 38, 114, 114, rim);
  block(45, 40, 110, 110, ink);
  if (camp) a.drawImage(sky, 46, 41);
  else a.drawImage(sky, 0, 0, 132, 132, 46, 41, 108, 108);
  block(48, 41, 1, 108, "#ffb683");
  block(50, 41, 1, 108, "#33213b");
  const glyph = {
    M: ["10001","11011","10101","10101","10001","10001","10001"],
    O: ["01110","10001","10001","10001","10001","10001","01110"],
    R: ["11110","10001","10001","11110","10100","10010","10001"],
    N: ["10001","11001","11001","10101","10011","10011","10001"],
    E: ["11111","10000","10000","11110","10000","10000","11111"],
    V: ["10001","10001","10001","10001","10001","01010","00100"],
    L: ["10000","10000","10000","10000","10000","10000","11111"],
    A: ["01110","10001","10001","11111","10001","10001","10001"],
    T: ["11111","00100","00100","00100","00100","00100","00100"],
    W: ["10001","10001","10001","10101","10101","11011","10001"],
    D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  };
  function stamp() {
    for (let [n, ch] of [...word].entries())
      glyph[ch].forEach((row, j) =>
        [...row].forEach((v, i) => {
          if (v === "1") block(57 + n * 12 + 2 * i, 50 + j * 2, 2, 2, type);
        }),
      );
    block(57, 68, 31, 1, lemon);
    block(90, 68, 3, 1, lemon);
  }
  if (scenic) animate = landscape(scene, phase, art, stamp, {rect, oval, star, themes});
  else stamp();
  for (let [x, y] of [
    [135, 55],
    [114, 86],
    [65, 75],
    [102, 103],
  ])
    if (!camp && !scenic && phase >= 2) star(a, x, y, rim, 1);
  block(51, 134, 103, 15, "#2b223e");
  block(51, 134, 103, 1, accent);
  for (let j = 0; j < 21; j++)
    block(58 + j * 2, 138, 1 + (j % 2), 3 + ((j * 13) % 5), j % 3 ? rim : "#e79488");
  for (let i = 0; i < 3; i++) oval(a, 128 + 9 * i, 142, 3, 3, [lemon, coral, mint][i]);
  return { art, animate };
}

function carton(p){
 const f=step(3.13,4.02,p);
 return [R(-10*(1-f)),R(106*(1-f)-1*sin(PI*clamp((p-3.89)/.32)))];
}
function page(g,old,next,p,zoom){
 const W=108;
 g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';
 if(p<=0||p>=1){g.drawImage(p<=0?old:next,0,0,W,W);return}
 // The fold passes diagonally from the upper-right corner to the spine.
 const t=.22*p+.78*smooth(p),slant=.36*(1-t)**1.25+.045*sin(PI*t);
 const tilt=-Math.atan(slant),dist=W*(1-t),arc=sin(PI*t);
 const radius=7.6*arc,shadow=16*arc,lim=2*W;
 g.save();g.beginPath();g.rect(0,0,W,W);g.clip();
 g.drawImage(next,0,0,W,W);
 g.save();g.translate(dist,0);g.rotate(tilt);
 let cast=g.createLinearGradient(0,0,shadow+.001,0);
 cast.addColorStop(0,'rgba(22,12,34,.5)');cast.addColorStop(.32,'rgba(22,12,34,.22)');cast.addColorStop(1,'rgba(22,12,34,0)');
 g.fillStyle=cast;g.fillRect(0,-lim,shadow,2*lim);
 g.restore();
 g.save();g.beginPath();g.moveTo(0,0);g.lineTo(dist,0);g.lineTo(dist+slant*W,W);g.lineTo(0,W);g.closePath();g.clip();g.drawImage(old,0,0,W,W);g.restore();
 // Work in a coordinate system aligned with the crease. Mirror the free side
 // into the old page, leaving the sleeve's rigid binding and record in place.
 g.save();g.translate(dist,0);g.rotate(tilt);g.beginPath();g.rect(-lim,-lim,lim+.05,2*lim);g.clip();
 const reverse=()=>{g.scale(-1,1);g.rotate(-tilt);g.translate(-dist,0)};
 g.save();reverse();g.fillStyle='#f9ebcf';g.shadowColor='rgba(15,9,21,.58)';g.shadowBlur=zoom*(2+arc*4);g.shadowOffsetX=-zoom*arc*2;g.shadowOffsetY=zoom*arc*3;
 g.fillRect(0,0,W,W);g.shadowColor='transparent';g.globalAlpha=.13;g.drawImage(old,0,0,W,W);g.globalAlpha=1;
 g.strokeStyle='#fff5de';g.lineWidth=.8;g.strokeRect(0,0,W,W);g.restore();
 // Restrict highlights to the folded paper, even before the whole edge lifts.
 g.save();reverse();g.beginPath();g.rect(0,0,W,W);g.clip();
 g.translate(dist,0);g.rotate(tilt);g.scale(-1,1);
 let curl=g.createLinearGradient(-max(1,radius*4),0,0,0);
 for(let [offset,color] of [[0,'#c9a98914'],[.45,'#74514836'],[.78,'#fff9e885'],[.91,'#fffcf4c4'],[1,'#8e715a99']])curl.addColorStop(offset,color);
 g.fillStyle=curl;g.fillRect(-lim,-lim,lim,2*lim);g.restore();
 g.restore();g.restore()
}

function printAlbum(g, album, x, y, zoom) {
  g.save();
  g.translate(x, y);
  page(g, album.before ?? album.image, album.image, album.progress, zoom);
  rect(g, 2, 0, 1, 108, "#ffdea3");
  rect(g, 4, 0, 1, 108, ink);
  g.restore();
}

function drawCase(g,s,p,arm){
 const [dx,dy]=carton(p);
 const y = dy + R(17*(1-step(2.9,3.06,p)));
 g.drawImage(s.art,-32+dx,-32+y);
 if(s.album && p < 5.3) printAlbum(g, s.album, 14+dx, 9+y, 1);
 if(p<=2.14||p>=4.94)return;
 const out=step(2.14,2.52,p),back=step(4.53,4.94,p),grab=step(2.54,3.06,p),pull=step(3.13,4.02,p),release=step(4.19,4.62,p);
 const q=out-back,turn=step(2.35,2.83,p)-release;
 const A=[192-68*turn,49+3*turn],
 B=[181-76*turn+10*release,6+63*grab-52*pull-3*release],
 C=[147-42*turn+27*release,8+86*grab-86*pull],
 D=[mix(106,132+dx,grab)-19*sin(PI*grab)+43*release,mix(29,18+dy,grab)+11*release-12*sin(PI*release)];
 const path=[];
 for(let i=0;i<=60;i++){
 const u=i/60,v=1-u;
 const pt=[0,1].map(j=>mix(arm[i][j]+[96,1][j],A[j]*v**3+3*B[j]*v*v*u+3*C[j]*v*u*u+D[j]*u**3,q));

 // Slide along the outside of the projected groove, including during recoil.
 const radius = hypot((pt[0]-160)/52, (pt[1]-70)/34);
 if (radius < 1) {
   pt[0] = 160 + (pt[0]-160)/radius;
   pt[1] = 70 + (pt[1]-70)/radius;
 }
 path.push([...pt,mix(arm[i][2],3+1.5*v**5+2*u**9,q)]);
 }
 const hook=step(2.77,3.08,p)-step(4.19,4.41,p);
 for(let i=1;i<=16;i++){const a=i/16*PI*.93;path.push([path[60][0]-hook*(9-9*cos(a)),path[60][1]-hook*(14*sin(a)+5*i/16),path[60][2]-hook*(2.5-2*(i/16)**6)])}
 // Anchor the base to the rim even when the sleeve is in front of it.
 const [ax,ay] = path[0];
 const norm = hypot((ax-160)/47, (ay-70)/29);
 for(let i=1;i<=8;i++){
   path.unshift([mix(ax,160+(ax-160)/norm,i/8),mix(ay,70+(ay-70)/norm,i/8),4]);
 }
 for(let k of [1,0])for(let i=k?5:0;i<path.length;i++){
 const [x,y,r]=path[i]; oval(g,R(x),R(y),R(r)+k,R(r)+k,k?rim:ink)}
 if(p>4&&p<4.4)star(g,103,10,lemon,R(3*sin(PI*(p-4)/.4)));
}
export function createVinylArt(canvas, poses) {
  const output = canvas.getContext("2d");
  output.imageSmoothingEnabled = false;
  const layer = document.createElement("canvas");
  layer.width = 224;
  layer.height = 128;
  const g = layer.getContext("2d", { willReadFrequently: true });
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = 128;
  const c = sprite.getContext("2d");
  const box = (...a) => rect(c, ...a),
    dot = (...a) => oval(c, ...a);

  let arm = [],
    notes = [],
    time = 0,
    blink = 1.18,
    nextNote = 4.2;
  const duration = 5.32;
  function faceClosed() {
    return time - blink >= 0 && time - blink < 0.14;
  }
  function note(x, y, k, kind) {
    x = R(x);
    y = R(y);
    box(x + 2, y - 7, 1, 8, k);
    dot(x, y, 2, 1, k);
    if (kind === 0) box(x - 1, y, 2, 1, "#91577b");
    if (kind === 2) {
      box(x + 3, y - 6, 2, 2, k);
      box(x + 5, y - 5, 1, 3, k);
    }
  }

  return function draw(t, angle, dt, lift, sleeve) {
    const p = t >= 5.85 ? duration : max(0, t - 0.53);
    time += dt;
    if (time > blink + 0.15) blink = time + 3 + Math.random() * 5;

    if (p === duration && lift === 0 && dt > 0 && time > nextNote) {
      let n = {
        x: 85,
        y: 47,
        phase: Math.random() * 3,
        start: time,
        color: rim,
        kind: floor(Math.random() * 3),
      };
      notes.push(n);
      if (Math.random() < 0.42)
        notes.push({ ...n, x: 96, y: 43, start: time + 0.42, color: lemon, kind: (n.kind + 1) % 3 });
      nextNote = time + 5 + Math.random() * 7;
    }
    notes = notes.filter((n) => time - n.start < 2.6);

    c.clearRect(0, 0, 128, 128);
    const charge = step(0.24, 0.74, p) - step(0.77, 1.05, p),
      flight = sin(PI * clamp((p - 0.73) / 1.21)),
      squish = sin(PI * clamp((p - 1.77) / 0.56)),
      disc = step(1.19, 2.14, p),
      reach = step(1.82, 2.81, p),
      drop = step(5.01, 5.24, p),
      raised = smooth(lift) * drop;
    let x = 64,
      y = R(mix(88, 69, disc) - flight * 32 + charge * 6 + squish * 6 + sin(time * 2.35) * (1 - disc));
    const w = R(mix(23, 48, disc) + charge * 6 + squish * 4 - 4 * flight),
      h = R(mix(17, 30, disc) - 6 * charge - 5 * squish + flight * 5),
      thick = R(5 * disc);
    let closed = faceClosed() || charge > 0.65 || squish > 0.76,
      show = step(1.64, 2.25, p);

    // A flexible tail grows from the back rim. Its tip descends independently.
    arm = [];
    const A = [x + (0.74 + 0.16 * reach) * w, y - (0.52 - 0.31 * reach) * h],
      B = [mix(x + w + 8, 137, reach), y - 15 - 8 * reach - 5 * raised],
      C = [mix(x + w + 6, 111, reach) - 7 * raised, mix(y - 17, 2, reach) - 10 * raised],
      D = [mix(x + w + 11, 96, reach) + 10 * raised,
        mix(y - 12 + sin(time * 4) * 3, 44 + drop * 18, reach) - 25 * raised];
    for (let i = 0; i <= 60; i++) {
      const u = i / 60,
        v = 1 - u,
        point = [0, 1].map((j) =>
          R(A[j] * v ** 3 + 3 * B[j] * v * v * u + 3 * C[j] * v * u * u + D[j] * u ** 3),
        );
      arm.push([...point, R(mix(5, 2.5, reach) + 2 * u ** 7 + 1.6 * v ** 5)]);
    }
    function tail(from, to) {
      for (let j of [1, 0])
        for (let i = from; i <= to; i++) {
          const [a, b, r] = arm[i];
          dot(a, b, r + j, r + j, j ? rim : ink);
        }
    }
    if(p<=2.14||p>=4.94)tail(0, 60);
    dot(x, y + thick, w + 1, h + 1, rim);
    dot(x, y, w + 1, h + 1, rim);
    dot(x, y + thick, w, h, ink);
    if (thick > 2) {
      dot(x, y + thick - 2, w, h, "#4e425f");
      dot(x, y + thick - 3, w, h, "#29243c");
    }
    dot(x, y, w, h, ink);
    const ca = cos(angle),
      sa = sin(angle),
      ratio = h / w;
    if (show > 0) {
      const radius = R(w * show);
      for (let j = -h; j <= h; j++)
        for (let i = -w; i <= w; i++) {
          let z = j / ratio,
            r = hypot(i, z);
          if (r > radius - 0.45) continue;
          let a = atan2(z, i),
            phi = a - angle,
            shine = max(0, cos(2 * a + 1.57)) ** 6,
            gloss = max(0, cos(2 * phi - 0.55)) ** 12;
          let k = ink;
          if (r > 19) {
            let groove = floor((r + 1.1 * sin(phi)) % 4) === 0;
            let light = shine * 0.78 + gloss * 0.43;
            k =
              light > 0.79
                ? groove
                  ? "#9c8296"
                  : "#645572"
                : light > 0.52
                  ? groove
                    ? "#756582"
                    : "#473f5d"
                  : light > 0.24
                    ? groove
                      ? "#554963"
                      : "#322f48"
                    : groove
                      ? "#3a354e"
                      : ink;
            if (r > w - 2) k = "#1c1b29";
            if (r > 39 && r < 43 && cos(phi * 3) > 0.992) k = "#ba8c80";
          } else if (r > 17) k = coral;
          else if (r > 15.5) k = lemon;
          box(x + i, y + j, 1, 1, k);
        }
    }
    if (disc < 0.75) {
      box(x - 12, y - h + 4, 7, 2, "#49496a");
      box(x - 15, y - h + 6, 3, 2, "#49496a");
    }
    // Project the eyes and mouth onto the disc, with no interpolated edges.
    const scale = mix(1, ratio, disc),
      size = 1 - 0.12 * disc;
    for (let j = -12; j <= 12; j++)
      for (let i = -15; i <= 15; i++) {
        let u = R((i * ca + (j / scale) * sa) / size),
          v = R((-i * sa + (j / scale) * ca) / size);
        let k = null;
        if (closed ? abs(abs(u) - 7) <= 3 && v === -1 : abs(abs(u) - 7) <= 1 && v >= -5 && v <= 1) k = rim;
        if (abs(abs(u) - 10) < 2 && v === 3) k = "#ef8d83";
        if ((abs(u) <= 2 && (v === 4 || v === 5)) || (abs(u) === 3 && (v === 3 || v === 4))) k = coral;
        if (k) box(x + i, y + j, 1, 1, k);
      }
    if (reach > 0.08 && (p<=2.14||p>=4.94)) {
      tail(16, 60);
      for (let i = 11; i <= 16; i++) dot(arm[i][0], arm[i][1], arm[i][2], arm[i][2], ink);
      let [ex, ey] = arm[60];
      if (p>=5.01) {
        box(ex - 4, ey + 2, 3, 6, rim);
        box(ex - 3, ey + 3, 1, 4, ink);
        box(ex - 5, ey + 7, 3, 2, coral);
        box(ex - 3, ey - 2, 7, 4, lemon);
        box(ex - 3, ey, 7, 2, coral);
        box(ex - 1, ey - 1, 3, 1, rim);
      }
    }
    if (p > 5.21 && p < 5.32) star(c, 86, 66, rim, 2);
    for (let n of notes) {
      let t = (time - n.start) / 2.6;
      if (t < 0 || t >= 1) continue;
      c.globalAlpha = step(0, 0.1, t) * (1 - step(0.7, 1, t));
      note(n.x + 7 * sin(t * 4 + n.phase), n.y - 36 * t, n.color, n.kind);
      c.globalAlpha = 1;
    }

    g.clearRect(0, 0, 224, 128);
    g.drawImage(sprite, R(6 + 90 * step(.32, 2.23, p)), 1);
    drawCase(g,sleeve,p,arm);
    if(p>=5.3 && !sleeve.album)sleeve.animate?.(g, lift===1?0:dt);
    // Only the photograph needs extra resolution. Keep the disc on its original grid.
    const zoom = sleeve.album ? 3 : 1;
    if (canvas.width !== 224 * zoom) {
      canvas.width = 224 * zoom;
      canvas.height = 128 * zoom;
      output.imageSmoothingEnabled = false;
      output.setTransform(zoom, 0, 0, zoom, 0, 0);
    }
    output.clearRect(0, 0, 224, 128);
    if (t < 1.38 && poses?.length) {
      const down = step(.26, 1.31, t);
      const pose = poses[min(poses.length - 1, R(5 * down))];
      output.drawImage(pose, 48 + R(9 * down), R(127 * down - 4 * sin(PI * clamp(t / .3))));
    }
    const entryScale = .43 + .57 * step(.18, 1.32, t);
    output.drawImage(layer, R(70 * (1-entryScale)), R(105 * (1-entryScale) + 17 * (1-step(.26,1.32,t))), R(224*entryScale), R(128*entryScale));
    if (sleeve.album && p >= 5.3) printAlbum(output, sleeve.album, 14, 9, zoom);
    return arm;
  };
}
