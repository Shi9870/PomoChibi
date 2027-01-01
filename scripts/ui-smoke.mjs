// Interface smoke test: builds the page twice (release and development),
// serves each with a stand-in for Tauri, and drives it in headless Microsoft
// Edge at the desktop window's size (320 × 280). Covers click-through, the
// state buttons, the menu, settings navigation, away, and clearing data.
//
//   npm run test:ui
//
// Uses its own temporary folders and Edge profile; nothing is saved to the
// real app data. Set EDGE_PATH if Edge is not in its default place.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isPomoPixel } from "../src/dragHit.ts";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const VERSION = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const work = mkdtempSync(join(tmpdir(), "pomochibi-ui-"));
const failures = [];

// --- Build ------------------------------------------------------------------

function build(outDir, development) {
  const args = [join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "warn"];
  if (development) args.push("--mode", "development");
  const env = { ...process.env, NODE_ENV: development ? "development" : "production" };
  const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`vite build failed (${development ? "development" : "release"})`);
}

// --- Stand-in for Tauri -----------------------------------------------------

// One 1920 × 1080 monitor, the window at (100, 100). Commands are logged in
// window.__cmds, click-through calls in window.__ignore, and event listeners
// in window.__listeners so the test can fire Tauri events. The Windows idle
// time is whatever the test puts in window.__idleMs.
const TAURI_STUB = `<script>
// How the app was started (lib.rs): the test sets it for the next load.
window.pomoConsentGeneration = 0;
window.pomoLaunch = sessionStorage.getItem("__launch") || undefined;
window.pomoStartedByPomodoro = sessionStorage.getItem("__withPomodoro") === "1";
window.__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
  transformCallback(cb) { const id = Math.random(); window["_" + id] = cb; return id; },
  unregisterCallback() {},
  invoke(cmd, args) {
    const mon = { name: "m", size: { width: 1920, height: 1080 }, position: { x: 0, y: 0 },
      workArea: { size: { width: 1920, height: 1040 }, position: { x: 0, y: 0 } }, scaleFactor: 1 };
    const replies = { "plugin:window|primary_monitor": mon, "plugin:window|available_monitors": [mon],
      "plugin:window|outer_position": window.__pos || { x: 100, y: 100 }, "plugin:window|inner_size": { width: 320, height: 280 },
      "plugin:window|outer_size": { width: 320, height: 280 }, "plugin:window|scale_factor": 1,
      "plugin:window|is_visible": true, get_idle_duration_ms: window.__idleMs || 0,
      // Whether a program keeps the display on (a video playing on screen).
      song_details: window.__song ?? null,
      playing_music: window.__playing === "browser" && !args?.browsers ? null : window.__playing ?? null,
      display_required: !!window.__displayRequired,
      // What the update server announces: nothing unless the test sets one.
      "plugin:updater|check": window.__update || null,
      // The foreground window: ours unless the test says another one took over.
      foreground_window: window.__foreground || [1, true] };
    (window.__cmds = window.__cmds || []).push(cmd);
    if (cmd === "open_privacy_policy" && window.__policyFail) return Promise.reject("unavailable");
    if (cmd === "album_art") return window.__art?.(args) ?? Promise.resolve(new Uint8Array([0]).buffer);
    if (cmd === "login_enabled") return Promise.resolve(window.__loginEnabled === true);
    if (cmd === "set_login_enabled") {
      if (window.__loginFail) return Promise.reject("denied");
      window.__loginEnabled = args.enabled;
      return Promise.resolve(args.enabled);
    }
    if (cmd === "clear_all_data") sessionStorage.setItem("__cleared", "1");
    if (cmd === "plugin:window|set_position" && window.__trackPos) window.__pos = (args.value.toJSON?.() ?? args.value).Physical;
    if (cmd === "plugin:window|set_size" || cmd === "plugin:window|set_position") (window.__geometry = window.__geometry || []).push(cmd.split("|")[1] + " " + JSON.stringify(args.value));
    if (cmd === "uninstall" && window.__uninstallError) return Promise.reject(window.__uninstallError);
    if (cmd === "set_pomodoro_follow") window.__followSent = args.enabled;
    if (cmd === "set_click_through") { (window.__ignore = window.__ignore || []).push(args.enabled); return Promise.resolve(null); }
    if (cmd === "plugin:event|listen") { (window.__listeners = window.__listeners || {})[args.event] = args.handler; return Promise.resolve(1); }
    return Promise.resolve(cmd in replies ? replies[cmd] : null);
  },
};
window.addEventListener("error", (e) => fetch("/err?" + encodeURIComponent(e.message)));
window.addEventListener("unhandledrejection", (e) => fetch("/err?" + encodeURIComponent(String(e.reason))));
// Anything the content security policy blocks would be blocked in the app too.
document.addEventListener("securitypolicyviolation", (e) => fetch("/err?" + encodeURIComponent("CSP blocked " + e.blockedURI + " (" + e.effectiveDirective + ")")));
</script>`;

// The app's own content security policy (tauri.conf.json), so the page here
// can load no more than it can in the app. Only the stand-in above is added.
const STUB_HASH = createHash("sha256").update(TAURI_STUB.slice("<script>".length, -"</script>".length)).digest("base64");
const CSP = Object.entries({
  ...JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8")).app.security.csp,
  "script-src": `'self' 'sha256-${STUB_HASH}'`,
}).map(([name, value]) => `${name} ${value}`).join("; ");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".apng": "image/apng", ".svg": "image/svg+xml" };

function serve(dir) {
  const log = { requests: [], problems: [] };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    log.requests.push(url.pathname);
    if (url.pathname === "/err") {
      log.problems.push(`page error: ${url.search.slice(1) && decodeURIComponent(url.search.slice(1))}`);
      res.end();
      return;
    }
    const file = normalize(join(dir, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)));
    if (!file.startsWith(dir) || !existsSync(file)) {
      if (url.pathname !== "/favicon.ico") log.problems.push(`404 ${url.pathname}`);
      res.writeHead(404).end();
      return;
    }
    let body = readFileSync(file);
    const headers = { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" };
    // These files never change during one build. Avoid re-requesting hundreds
    // of sprites on every launch over the loopback HTTP server. Keep both
    // preloads uncached so the per-navigation request checks below still run.
    if (file.endsWith(".png") && !url.pathname.endsWith("/rest/00.png")) {
      headers["Cache-Control"] = "private, max-age=3600, immutable";
    }
    if (file.endsWith("index.html")) {
      body = body.toString("utf8").replace("<head>", "<head>" + TAURI_STUB);
      headers["Content-Security-Policy"] = CSP;
    }
    headers["Content-Length"] = Buffer.byteLength(body);
    res.writeHead(200, headers).end(body);
  });
  return new Promise((ready) => server.listen(0, "127.0.0.1", () => ready({ server, log, port: server.address().port })));
}

// --- Edge over the DevTools protocol ---------------------------------------

function edgePath() {
  const candidates = [process.env.EDGE_PATH,
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe"];
  const found = candidates.find((path) => path && existsSync(path));
  if (!found) throw new Error("Microsoft Edge not found; set EDGE_PATH");
  return found;
}

async function launchEdge() {
  const profile = join(work, "edge-profile");
  const edge = spawn(edgePath(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    // Keep gradient rounding stable across repeated canvas readbacks.
    "--disable-accelerated-2d-canvas",
    // Keep the isolated renderer running even if Edge opens another tab.
    "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding", "--disable-features=CalculateNativeWinOcclusion",
    "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const port = readFileSync(portFile, "utf8").split("\n")[0].trim();
  let pages = [];
  for (let i = 0; i < 50 && pages.length === 0; i++) {
    try {
      pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === "page");
    } catch { /* not up yet */ }
    if (pages.length === 0) await sleep(100);
  }
  const socket = new WebSocket(pages[0].webSocketDebuggerUrl);
  await new Promise((open, fail) => { socket.onopen = open; socket.onerror = fail; });
  let id = 0;
  const waiting = new Map();
  socket.onmessage = (message) => {
    const reply = JSON.parse(message.data);
    if (reply.id && waiting.has(reply.id)) {
      waiting.get(reply.id)(reply);
      waiting.delete(reply.id);
    }
  };
  const call = (method, params = {}) => new Promise((done) => {
    id += 1;
    waiting.set(id, done);
    socket.send(JSON.stringify({ id, method, params }));
  });
  // Only the Edge this script started: ask it to quit, then end its process
  // tree, then anything still running with this run's own profile folder
  // (Edge can hand work to processes outside the tree it was started with).
  const close = async () => {
    const exited = new Promise((done) => edge.once("exit", done));
    await Promise.race([call("Browser.close"), sleep(2000)]);
    socket.close();
    await Promise.race([exited, sleep(3000)]);
    spawnSync("taskkill", ["/PID", String(edge.pid), "/T", "/F"], { stdio: "ignore" });
    spawnSync("powershell", ["-NoProfile", "-Command",
      `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${profile}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
    { stdio: "ignore" });
  };
  return { call, close };
}

// --- The checks -------------------------------------------------------------

// Helpers defined in the page (again after each reload).
const PAGE_HELPERS = `
  window.q = (s) => document.querySelector(s);
  window.menuButtons = () => [...document.querySelectorAll('#context-menu button')].map((b) => b.textContent);
  window.clickMenu = (label) => [...document.querySelectorAll('#context-menu button')].find((b) => b.textContent === label).click();
  // 暫離 › opens the scene list; pick a scene there (the saved one by default).
  window.clickAway = (profile) => { clickMenu('暫離 ›'); q(profile ? '.context-submenu [data-away-profile=' + profile + ']' : '.context-submenu [aria-checked=true]').click(); };
  window.submenuButtons = () => [...document.querySelectorAll('.context-submenu button')].map((b) => b.textContent + (b.getAttribute('aria-checked') === 'true' ? '*' : ''));
  window.rightClick = () => window.dispatchEvent(new MouseEvent('contextmenu', { clientX: 150, clientY: 120, bubbles: true, cancelable: true }));
  window.alphaCount = (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; };
  window.petPixels = () => alphaCount(q('#pet-canvas'));
  // A point on the pet: opaque with a 3 px ring, or the top-right corner,
  // which is transparent in every desktop frame (so animation cannot cover it).
  // Scaled to the pet's shown size (設定 › 外觀).
  window.petPoint = (opaque, ryderOnly = false) => {
    const isPomo = ${isPomoPixel.toString()};
    const c = q('#pet-canvas'), r = c.getBoundingClientRect(), k = r.width / 128;
    if (!opaque) return { x: r.left + 123.5 * k, y: r.top + 4.5 * k };
    const d = c.getContext('2d').getImageData(0, 0, 128, 128).data;
    const a = (x, y) => (x < 0 || y < 0 || x > 127 || y > 127 ? 0 : d[(y * 128 + x) * 4 + 3]);
    const solid = (x, y) => { for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (!a(x + i, y + j)) return false; return true; };
    // In duo frames the first opaque patch may be Pomo, who stretches in place.
    for (let y = 64; y < 128; y++) for (let i = 0; i < 50; i++) {
      const x = ryderOnly ? 64 + (i % 2 ? (i + 1) / 2 : -i / 2) : 40 + i;
      if (solid(x, y) && !(ryderOnly && isPomo(d, x, y))) return { x: r.left + (x + 0.5) * k, y: r.top + (y + 0.5) * k };
    }
    return null;
  };
  // Like the native watcher: report the cursor only while it is over the window.
  window.setCursor = (p) => { const id = (window.__listeners || {})['cursor-over-window'];
    if (id !== undefined && p.x >= 0 && p.y >= 0 && p.x < innerWidth && p.y < innerHeight) window['_' + id]({ event: 'cursor-over-window', id: 1, payload: [p.x, p.y] }); };
  window.emitTauri = (name, payload = null) => { const id = (window.__listeners || {})[name]; if (id === undefined) return false; window['_' + id]({ event: name, id: 2, payload }); return true; };
  window.petHash = () => { const d = q('#pet-canvas').getContext('2d').getImageData(0, 0, 128, 128).data; let h = 0; for (let i = 0; i < d.length; i += 7) h = (h * 31 + d[i]) | 0; return h; };
  // Distinct pet images seen over a while (an animation shows several).
  window.petVariety = async (ms) => { const seen = new Set(); const end = performance.now() + ms;
    while (performance.now() < end) { seen.add(petHash()); await new Promise((r) => setTimeout(r, 100)); } return seen.size; };
  // The same for the full-screen away canvas.
  window.awayHash = () => { const c = q('#away-story-frame'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0; return h; };
  window.awayVariety = async (ms) => { const seen = new Set(); const end = performance.now() + ms;
    while (performance.now() < end) { seen.add(awayHash()); await new Promise((r) => setTimeout(r, 100)); } return seen.size; };
  window.lastIgnore = () => (window.__ignore || []).slice(-1)[0];
  window.shown = (s) => getComputedStyle(q(s)).visibility === 'visible';
  window.centre = (s) => { const r = q(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  window.lastGeometry = () => (window.__geometry || []).slice(-2).join(' | ');
  window.sizeChoices = () => [...document.querySelectorAll('input[name=pet-size]')].map((i) => i.parentElement).map((c) => c.textContent + (c.querySelector('input').checked ? '*' : '')).join(',');
  window.petFloor = () => Math.round(innerHeight - q('#pet-canvas').getBoundingClientRect().bottom);
`;

async function runPage(call, port, name) {
  const js = async (expression) => {
    const { result } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    return result?.result?.value;
  };
  // Asks again until the answer matches or the time is up, so a slow machine
  // does not fail a check that only needed a moment longer.
  const check = async (label, expression, expected, timeoutMs = 3000) => {
    const deadline = Date.now() + timeoutMs;
    let got;
    let ok = false;
    do {
      got = await js(expression).catch(() => undefined);
      ok = JSON.stringify(got) === JSON.stringify(expected);
      if (!ok) await sleep(100);
    } while (!ok && Date.now() < deadline);
    console.log(`${ok ? "ok  " : "FAIL"} ${label} -> ${JSON.stringify(got)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`);
    if (!ok) failures.push(`${name}: ${label}`);
  };
  const mouse = async (type, point) => {
    if (!point) { console.log(`FAIL no point to send ${type} to`); failures.push(`${name}: no point for ${type}`); return; }
    const { x, y } = point;
    await call("Input.dispatchMouseEvent", { type, x, y, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }) });
  };
  const key = async (keyName, code, windowsVirtualKeyCode) => {
    await call("Input.dispatchKeyEvent", { type: "keyDown", key: keyName, code, windowsVirtualKeyCode });
    await call("Input.dispatchKeyEvent", { type: "keyUp", key: keyName, code, windowsVirtualKeyCode });
    await sleep(400);
  };
  const escape = () => key("Escape", "Escape", 27);
  // Waits for each step to show rather than a fixed time, for a busy machine.
  const waitFor = async (expression, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await js(expression).catch(() => false)) return true;
      await sleep(100);
    }
    return false;
  };
  const openSettings = async (page) => {
    await js("rightClick()"); await waitFor("!q('#context-menu').hidden");
    await js("clickMenu('設定')"); await waitFor("q('#settings-home').open");
    await sleep(100);
    if (page) {
      await js(`q('[data-settings-page=${page}]').click()`);
      await waitFor("document.querySelector('dialog[open]') && !q('#settings-home').open");
      await sleep(200);
    }
  };
  const canvasDrawn = (selector, min) => `alphaCount(q('${selector}')) > ${min}`;

  console.log(`== ${name}`);
  // Hidden tabs can defer dialog close events and stall settings navigation.
  await call("Page.bringToFront");
  await call("Page.navigate", { url: `http://127.0.0.1:${port}/index.html` });
  await sleep(2000);
  await js(PAGE_HELPERS);
  for (let i = 0; i < 50 && !(await js("petPixels() > 500")); i++) await sleep(200);

  // Start-up and click-through.
  await check("starts in rest", "q('#scene').dataset.mode + '/' + q('#cycle-timer').hidden", "rest/true");
  await check("pet is drawn", "petPixels() > 500", true);
  await check("state label", "q('#state-name').textContent", "休息中");
  await check("starts letting clicks through", "JSON.stringify(window.__ignore)", "[true]");
  await js("setCursor(petPoint(true))"); await sleep(400);
  await check("cursor over the pet takes input", "lastIgnore() + '/' + q('#scene').dataset.hover", "false/true");
  const clear = JSON.parse(await js("JSON.stringify(petPoint(false))"));
  await js(`setCursor(${JSON.stringify(clear)})`);
  await mouse("mouseMoved", clear); await sleep(400);
  await check("transparent pixel of the pet lets clicks through", "lastIgnore()", true);
  await mouse("mousePressed", clear); await mouse("mouseReleased", clear);
  await check("no drag from a transparent pixel", "(window.__cmds || []).includes('plugin:window|start_dragging')", false);
  await js("setCursor((() => { const r = q('#status-label').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })())"); await sleep(400);
  await check("status label takes input", "lastIgnore()", false);
  await check("desktop actions ready for clicks", "q('#pet-canvas').dataset.framesReady", "true", 20000);
  const solid = JSON.parse(await js("JSON.stringify(petPoint(true))"));
  await js(`setCursor(${JSON.stringify(solid)})`);
  await mouse("mouseMoved", solid); await mouse("mousePressed", solid); await mouse("mouseReleased", solid);
  const reaction = "q('#scene').dataset.reaction || ''";
  const tap = async point => {
    await mouse("mouseMoved", point);
    await mouse("mousePressed", point);
    await mouse("mouseReleased", point);
  };
  await check("Ryder waves", reaction, "wave");
  await tap(solid);
  await check("Ryder scratches on repeat", reaction, "scratch");
  await check("click ends without dragging", "q('.drag-art').hidden", true, 3000);
  const dragTo = async (x,y) => call("Input.dispatchMouseEvent", {type:"mouseMoved",x,y,buttons:1,button:"left"});
  const beforePull = await js("window.__geometry.length");
  // In joint clips Pomo may be on the chair or airborne. Find the dark
  // centre surrounded by a cream outline, then use real pointer events.
  const locateBuddy = `(() => {
    const c = q('.drag-art').hidden ? q('#pet-canvas') : q('.drag-art');
    const b = c.getBoundingClientRect(), w = c.width, h = c.height;
    const pixels = c.getContext('2d').getImageData(0,0,w,h).data;
    let best = 0, point = null;
    for (let y=8; y<h-7; y+=2) for (let x=9; x<w-8; x+=2) {
      let ink=0, edge=0;
      for(let j=y-8; j<=y+7; j++) for(let i=x-9; i<=x+8; i++) {
        const k=(j*w+i)*4;
        if(pixels[k+3]!==255) continue;
        const rgb=pixels[k]*65536+pixels[k+1]*256+pixels[k+2];
        if(rgb===0x1c1b29) ink++;
        if(rgb===0xffeacc) edge++;
      }
      if(ink>=68 && edge>=12 && ink+edge>best) {
        best=ink+edge;
        point={x:b.x+x*b.width/w,y:b.y+y*b.height/h};
      }
    }
    return point;
  })()`;
  const findBuddy = async () => {
    for(let i=0;i<80;i++) {
      const point=await js(locateBuddy);
      if(point) return point;
      await sleep(80);
    }
    throw new Error("Pomo not visible for interaction");
  };
  await tap(await findBuddy());
  await check("Pomo bounces", reaction, "bounce");
  await tap(await findBuddy());
  await check("Pomo puffs on repeat", reaction, "puff");
  const buddy = await findBuddy();
  await mouse("mouseMoved",buddy);await mouse("mousePressed",buddy);
  await dragTo(buddy.x+88,buddy.y-90);
  await check("Pomo stretches without moving the desktop", "q('#scene').dataset.grab + '/' + (alphaCount(q('.drag-art'))>500)", "pomo/true");
  await mouse("mouseReleased",{x:buddy.x+88,y:buddy.y-90});
  await check("Pomo returns and normal animation resumes", "q('.drag-art').hidden",true,2000);
  await check("only the companion stretched", "window.__geometry.length", beforePull);
  await mouse("mouseMoved",solid);await mouse("mousePressed",solid);
  await dragTo(solid.x+20,solid.y-5);
  await check("Ryder grabs the window", "q('#scene').dataset.grab + '/' + lastIgnore()", "ryder/false");
  await sleep(220);
  // Deliver one upward sample per rendered frame, including the last one.
  for (let i=1; i<=5; i++) {
    await dragTo(solid.x+20, solid.y-5-16*i);
    await js("new Promise(resolve => requestAnimationFrame(() => resolve(true)))");
  }
  await mouse("mouseReleased",{x:solid.x+20,y:solid.y-85});
  await check("upward throw opens Pomo's canopy", "q('.drag-art').dataset.canopy", "open",1500);
  await check("landing restores the desktop", "q('.drag-art').hidden && !q('#scene').dataset.grab",true,4000);
  await check("Ryder moved the desktop window", "window.__geometry.slice(" + beforePull + ").some(g=>g.startsWith('set_position'))",true);

  // Start close enough to the top-left that a short throw crosses both edges.
  await js("window.__pos={x:-80,y:-32};window.__trackPos=true");
  const grabPoint = await js("petPoint(true, true)");
  await mouse("mouseMoved",grabPoint); await mouse("mousePressed",grabPoint);
  await dragTo(grabPoint.x-80,grabPoint.y-30);
  await check("throw is bounded at the work area", "window.__pos.x + '/' + window.__pos.y", "-96/-48");
  await mouse("mouseReleased",{x:grabPoint.x-80,y:grabPoint.y-30});
  await check("landing stays reachable", "q('.drag-art').hidden && window.__pos.x>=-96 && window.__pos.y>=-48", true, 6000);
  const again = await js("petPoint(true, true)");
  const origin = await js("window.__pos");
  await mouse("mouseMoved",again); await mouse("mousePressed",again);
  await dragTo(again.x+35,again.y+20);
  await check("corner drag grabbed Ryder", "q('#scene').dataset.grab", "ryder");
  await check("can drag back from the corner", "window.__pos.x + '/' + window.__pos.y", (origin.x+35)+"/"+(origin.y+20));
  await mouse("mouseReleased",{x:again.x+35,y:again.y+20});
  await check("second landing", "q('.drag-art').hidden",true,4000);
  await js("delete window.__trackPos;delete window.__pos");

  await js("setCursor({ x: 5, y: 5 })");
  await mouse("mouseMoved", { x: 5, y: 5 }); await sleep(300);
  await check("empty corner lets clicks through", "lastIgnore()", true);
  await js("rightClick()"); await sleep(300);
  await check("open menu takes all input", "q('#context-menu').hidden + '/' + lastIgnore()", "false/false");
  await js("document.body.click()"); await sleep(300);
  await check("closing the menu lets clicks through again", "q('#context-menu').hidden + '/' + lastIgnore()", "true/true");

  // A right click first opens the menu. It must handle outside clicks even
  // when the user has not selected 設定 yet.
  await js("rightClick()"); await waitFor("!q('#context-menu').hidden");
  await js("clickMenu('暫離 ›')"); await waitFor("!q('.context-submenu').hidden");
  await js("window.dispatchEvent(new Event('blur'))");
  await check("blur dismisses both menu levels and restores click-through", "q('#context-menu').hidden + '/' + q('.context-submenu').hidden + '/' + lastIgnore()", "true/true/true");
  await js("document.body.click();rightClick()"); await waitFor("!q('#context-menu').hidden");
  await sleep(350);
  await js("window.__foreground = [9, false]");
  await check("a foreground switch without blur closes the menu", "q('#context-menu').hidden", true);
  await js("document.body.click();window.__foreground = undefined");
  await sleep(300);
  await openSettings();
  await js("window.__foreground = [2, false]");
  await check("a switch before the first 250 ms tick closes settings", "q('#settings-home').open", false);
  await js("window.dispatchEvent(new Event('blur'));window.__foreground = undefined");
  await sleep(400);
  const pollCount = await js("window.__cmds.filter(c => c === 'foreground_window').length");
  await sleep(550);
  await check("no foreground queries with menus and dialogs closed", "window.__cmds.filter(c => c === 'foreground_window').length", pollCount);

  // Menu: no button bar, the cycle starts and stops from here.
  await check("no button bar under the pet", "document.querySelectorAll('.state-controls, [data-state]').length", 0);
  await js("rightClick()"); await sleep(300);
  await check("menu items", "menuButtons()", ["開始循環", "狀態 ›", "暫離 ›", "設定", ...(name === "dev" ? ["開發測試 ›"] : []), "隱藏小精靈", "結束程式"]);
  await js("document.body.click()"); await sleep(200);
  await check("click outside closes menu", "q('#context-menu').hidden", true);
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('開始循環')"); await sleep(1200);
  await check("開始循環 starts with focus", "q('#scene').dataset.mode + '/' + q('#context-menu').hidden + '/' + q('#cycle-timer').hidden + '/' + /^(49|50):/.test(q('#cycle-timer').textContent)", "focus/true/false/true");
  await tap(JSON.parse(await js("JSON.stringify(petPoint(true))")));
  await check("quiet focus reaction", reaction, "shh");
  const sleepy = await js("(()=>{const b=q('#pet-canvas').getBoundingClientRect();return {x:b.x+63,y:b.y+3}})()");
  await tap(sleepy);
  await check("sleeping Pomo rolls", reaction, "roll");
  await js("rightClick()"); await sleep(300);
  await check("menu interrupts the reaction", reaction, "");
  await js("setCursor({ x: 5, y: 5 })");
  await mouse("mouseMoved", { x: 5, y: 5 });
  await check("during the cycle the menu offers to stop it, with the time left", "menuButtons()[0]", "停止循環專注剩 50 分");
  await js("clickMenu(menuButtons()[0])"); await sleep(300);
  await check("停止循環 goes back to rest, no countdown", "q('#scene').dataset.mode + '/' + q('#state-name').textContent + '/' + q('#cycle-timer').hidden", "rest/休息中/true");

  // 狀態 ›, outside a cycle: 遊戲中 is a way of resting.
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('狀態 ›')"); await sleep(300);
  await check("狀態 › lists rest and the game, rest marked", "submenuButtons()", ["休息中*", "遊戲中", "聽音樂中"]);
  await js("[...document.querySelectorAll('.context-submenu button')].find((b) => b.textContent === '遊戲中').click()"); await sleep(400);
  await check("遊戲中 names itself and plays the game", "q('#state-name').textContent + '/' + q('#pet-canvas').getAttribute('aria-label') + '/' + q('#context-menu').hidden", "遊戲中/打遊戲中的小精靈/true");
  await check("the game moves", "petVariety(1500).then((n) => n > 1)", true);
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('狀態 ›')"); await sleep(300);
  await check("now 遊戲中 is the marked one", "submenuButtons().join(',')", "休息中,遊戲中*,聽音樂中");
  await js("[...document.querySelectorAll('#context-menu button')].find((b) => b.textContent === '暫離 ›').dispatchEvent(new PointerEvent('pointerenter'))"); await sleep(300);
  await check("pointing at 暫離 › opens nothing: the 狀態 list stays", "submenuButtons().join(',') + '/' + q('.context-submenu').getAttribute('aria-label')", "休息中,遊戲中*,聽音樂中/狀態");
  await js("clickMenu('暫離 ›')"); await sleep(300);
  await check("a click on 暫離 › swaps the list", "submenuButtons()[0] + '/' + q('.context-submenu').getAttribute('aria-label')", "預設*/暫離情境");
  await js("clickMenu('暫離 ›')"); await sleep(200);
  await check("a second click puts it away, the menu stays", "q('.context-submenu').hidden + '/' + q('#context-menu').hidden", "true/false");
  await js("document.body.click()"); await sleep(200);
  const selectActivity = async label => {
    await js("rightClick()"); await waitFor("!q('#context-menu').hidden");
    await js("clickMenu('狀態 ›')"); await waitFor("!q('.context-submenu').hidden");
    await js(`[...document.querySelectorAll('.context-submenu button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
  };
  await selectActivity("聽音樂中");
  await check("vinyl replaces Ryder", "q('#state-name').textContent + '/' + q('#pet-canvas').hidden + '/' + q('.vinyl-art').hidden", "聽音樂中/true/false");
  await check("Pomo becomes a disc", "q('.vinyl-art').getContext('2d').getImageData(160,70,1,1).data[3]", 255, 5500);
  await check("tail becomes the needle after unpacking", "q('.vinyl-art').getContext('2d').getImageData(187,70,1,1).data.join(',')", "255,129,82,255", 11000);
  await sleep(400);
  const vinylPoint = async (x,y) => js(`(()=>{const b=q('.vinyl-art').getBoundingClientRect();return {x:b.x+b.width*${x}/224,y:b.y+b.height*${y}/128}})()`);
  const nativeDrags = "window.__cmds.filter(c=>c==='plugin:window|start_dragging').length";
  const beforeVinyl = await js(nativeDrags);
  const edge = await vinylPoint(160,92), turn = await vinylPoint(136,86);
  await mouse("mouseMoved",edge); await mouse("mousePressed",edge);
  await dragTo(turn.x,turn.y);
  await check("vinyl responds to the outer ring", "q('.vinyl-art').style.cursor", "grabbing");
  await mouse("mouseReleased",turn);
  await check("spinning does not move the window", nativeDrags, beforeVinyl);
  const hub = await vinylPoint(160,70);
  await mouse("mousePressed",hub); await dragTo(hub.x+9,hub.y);
  await mouse("mouseReleased",{x:hub.x+9,y:hub.y});
  await check("centre moves the window", nativeDrags, beforeVinyl+1);
  await selectActivity("休息中");
  await check("sleeve closes before returning to rest", "q('.vinyl-art').hidden && !q('#pet-canvas').hidden", true, 6000);
  await call("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"reduce"}]});
  await selectActivity("聽音樂中");
  await check("reduced motion holds a still vinyl", "(async()=>{let c=q('.vinyl-art'),v=c.toDataURL();await new Promise(r=>setTimeout(r,350));return !c.hidden && v===c.toDataURL()})()", true);
  await call("Emulation.setEmulatedMedia",{features:[]});
  await mouse("mouseMoved",{x:5,y:5});
  await js("setCursor({x:5,y:5})");
  // City sleeve: change only the sleeve while the record is already out.
  const coverKey = "localStorage.getItem('pomo-chibi.city-cover.v1')";
  const sceneKey = "localStorage.getItem('pomo-chibi.cover-scene.v1')";
  const pickScene = scene => js(`q('#cover-scene').value='${scene}';q('#cover-scene').dispatchEvent(new Event('change'))`);
  const pickCover = choice => js(`q('#city-cover').value='${choice}';q('#city-cover').dispatchEvent(new Event('change'))`);
  const skyPixel = "q('.vinyl-art').getContext('2d').getImageData(25,14,1,1).data.join(',')";
  await js("rightClick()"); await waitFor("!q('#context-menu').hidden");
  await check("vinyl has music shortcut", "menuButtons().includes('音樂與唱片')", true);
  await js("clickMenu('音樂與唱片')"); await sleep(350);
  await check("shortcut opens the separate music panel", "q('#music-settings').open && !q('#appearance-settings').open && q('#context-menu').hidden", true);
  await check("only one album preview", "document.querySelectorAll('#music-settings canvas').length", 1);
  await check("city follows local time by default", "q('#city-cover').value", "auto");
  const originalSky = await js(skyPixel);
  const skies = new Set();
  for (const id of ["morning", "noon", "dusk", "evening", "night", "dawn"]) {
    await pickCover(id);
    skies.add(await js(skyPixel));
    await check(id + " sleeve matches thumbnail", skyPixel + " === q('#city-sample').getContext('2d').getImageData(17,10,1,1).data.join(',')", true);
  }
  await check("six distinct skies", String(skies.size), 6);
  await check("city preview not persisted", coverKey, null);
  await pickScene("camp");
  await check("switching scene preserves time", "q('#city-cover').value", "dawn");
  const campSkies = new Set();
  for (const id of ["morning", "noon", "dusk", "evening", "night", "dawn"]) {
    await pickCover(id);
    campSkies.add(await js(skyPixel));
    await check(id + " camp matches thumbnail", skyPixel + " === q('#city-sample').getContext('2d').getImageData(17,10,1,1).data.join(',')", true);
  }
  await check("camp has six skies", String(campSkies.size), 6);
  await pickCover("night");
  await check("time changes preserve camp", "q('#cover-scene').value", "camp");
  const landscapes = new Set();
  for (const scene of ["wild", "falls", "forest"]) {
    await pickScene(scene);
    await check(scene + " preserves fixed time", "q('#city-cover').value", "night");
    for (const id of ["morning", "noon", "dusk", "evening", "dawn", "night"]) {
      await pickCover(id);
      await check(scene + " " + id + " matches preview", skyPixel + " === q('#city-sample').getContext('2d').getImageData(17,10,1,1).data.join(',')", true);
      landscapes.add(await js("q('#city-sample').toDataURL()"));
    }
  }
  await check("18 different landscapes", String(landscapes.size), 18);
  // Stub PNGs only. This test never touches real media sessions.
  await pickScene("album");
  await check("album disables time without changing it", "[q('#city-cover').disabled,q('#city-cover').value,q('#cover-tip').hidden]", [true,"night",true]);
  await js("q('#cover-time').focus()");
  await check("time tooltip on focus", "q('#cover-tip').hidden", false);
  await check("album without permission shows only the fallback notice", "[!q('#album-privacy') && !q('#cover-note').hidden,q('#cover-note').textContent]", [true,"請先同意讀取媒體封面。未同意時沿用原本的風景。"]);
  await js("q('#music-settings-cancel').click()");
  await waitFor("q('#settings-home').open");
  await js("q('[data-settings-page=privacy]').click()");
  await waitFor("q('#privacy-settings').open");
  await check("privacy fits after the preview window shrinks", "(() => {const r=q('#privacy-settings').getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight && q('#privacy-settings-title').getBoundingClientRect().top>=r.top})()", true);
  await check("privacy settings contain only controls and conditional alerts", "[q('#privacy-settings-title').textContent, !!q('#privacy-settings :is(details,section,p:not([hidden]))')]", ["隱私權設定",false]);
  await check("privacy fits the narrow panel", "q('#privacy-settings').scrollWidth<=q('#privacy-settings').clientWidth",true);
  await js("q('#playback-art').click()");
  await check("album draft does not read media", "window.__cmds.includes('album_art')", false);
  await js(`window.__art=async function(args){
    if(!window.__shade)return new Uint8Array([0]).buffer;
    if(args.known===String(window.__shade).repeat(16))return new ArrayBuffer(0);
    const c=document.createElement("canvas");c.width=64;c.height=32;
    const g=c.getContext("2d");g.fillStyle=window.__shade===1?"#ff0000":"#00ff00";g.fillRect(16,0,32,32);
    const binary=await (await new Promise(r=>c.toBlob(r))).arrayBuffer();
    let data=new Uint8Array(8+binary.byteLength);data.fill(window.__shade*17,0,8);data.set(new Uint8Array(binary),8);
    return data.buffer;
  };window.__shade=1;q('#privacy-settings-form').requestSubmit()`);
  await waitFor("!q('#privacy-settings').open");
  await check("grant alone does not reopen the music page or change scene", "!q('#music-settings').open && !window.__cmds.includes('album_art') && !"+sceneKey, true);
  await openSettings("music");
  await pickCover("night"); await pickScene("album");
  await check("saved consent removes permission prompt", "q('#cover-note').hidden",true);
  const albumPixel = "q('.vinyl-art').getContext('2d').getImageData(84,84,1,1).data.join(',')";
  await check("center crop on original art",albumPixel,"255,0,0,255",6000);
  await check("art alone does not read status or title", "window.__cmds.some(c=>['song_details','playing_music'].includes(c))",false);
  await js("window.__shade=2");
  await check("page settles on the next image",albumPixel,"0,255,0,255",5000);
  await js("window.__shade=0");
  await check("no image restores previous scenery","q('.vinyl-art').width===224 && "+skyPixel+"===q('#city-sample').getContext('2d').getImageData(17,10,1,1).data.join(',')",true,4500);
  await js("window.__shade=1");
  await check("image returns after a miss",albumPixel,"255,0,0,255",4000);
  await pickScene("forest");
  await check("scene change clears artwork and restores time", "!q('#city-cover').disabled && q('#city-cover').value==='night' && q('.vinyl-art').width===224",true);
  await check("scene preview not persisted", sceneKey, null);
  await js("q('#music-settings-cancel').click()"); await sleep(400);
  await check("city preview cancelled", skyPixel, originalSky);
  await check("cancel focuses music on home", "document.activeElement.dataset.settingsPage", "music");
  await js("q('[data-settings-page=music]').click()"); await waitFor("q('#music-settings').open");
  await pickScene("forest"); await pickCover("night");
  await escape(); await waitFor("q('#settings-home').open");
  await check("Esc restores the previous sleeve", skyPixel, originalSky);
  await check("Esc discards music edits", sceneKey, null);
  await js("q('#settings-home-close').click()"); await sleep(350);
  // Only change the isolated page's clock, never Windows.
  await js("window.realHours = Date.prototype.getHours; Date.prototype.getHours = () => window.testHour");
  try {
    await js("window.testHour = 22");
    await check("automatic night while visible", skyPixel, [...skies][4], 12500);
    await js("window.testHour = 6");
    await check("automatic morning while visible", skyPixel, [...skies][0], 12500);
  } finally {
    await js("Date.prototype.getHours = window.realHours");
  }

  // A cycle puts it aside: no 狀態 during one, and plain rest after it.
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('開始循環')"); await sleep(600);
  await js("rightClick()"); await sleep(300);
  await check("focus takes over vinyl immediately", "q('.vinyl-art').hidden && !q('#pet-canvas').hidden", true);
  await check("no 狀態 during a cycle", "menuButtons().includes('狀態 ›')", false);
  await js("clickMenu(menuButtons()[0])"); await sleep(300);
  await check("after the cycle it is plain rest again", "q('#state-name').textContent", "休息中");

  await openSettings("privacy");
  await check("only artwork was granted", "q('#playback-art').checked && q('#playback-all').indeterminate", true);
  await js("q('#playback-art').click();q('#privacy-settings-form').requestSubmit()"); await sleep(300);
  // Playback consent is independent of idle monitoring, including "select all".
  const selections = "[q('#playback-all').checked,q('#playback-all').indeterminate,q('#playback-status').checked,q('#playback-details').checked,q('#activity-wake-consent').checked]";
  const grants = "localStorage.getItem('pomo-chibi.playback-consent.v1')";
  await openSettings("privacy");
  await check("playback starts off", selections, [false,false,false,false,false]);
  await js("q('#playback-all').click()");
  await check("browser excluded from select all", "q('#playback-browsers').checked", false);
  await check("playback select all leaves idle alone", selections, [true,false,true,true,false]);
  await check("select all includes artwork", "q('#playback-art').checked", true);
  await js("q('#playback-art').click();q('#playback-details').click()");
  await check("playback shows a mixed choice", selections, [false,true,true,false,false]);
  await check("playback edits wait for Save", grants, null);
  await js("q('#privacy-settings-form').requestSubmit()"); await sleep(300);
  await check("playback status alone saved", grants, "0:status");
  await openSettings("privacy");
  await check("playback selection restored", selections, [false,true,true,false,false]);
  await js("q('#playback-all').click();q('#privacy-settings-cancel').click()");
  await waitFor("q('#settings-home').open");
  await check("cancelling playback edits keeps saved consent", grants, "0:status");
  await js("q('[data-settings-page=privacy]').click()"); await waitFor("q('#privacy-settings').open");
  await check("cancel discards unsaved playback edits", selections, [false,true,true,false,false]);
  await js("q('#playback-details').click();q('#playback-status').click();q('#privacy-settings-form').requestSubmit()"); await sleep(300);
  await check("playback details alone saved", grants, "0:details");
  await openSettings("privacy");
  await js("q('#playback-all').click();q('#privacy-settings-form').requestSubmit()"); await sleep(300);
  await check("all playback choices saved", grants, "0:both+art1");
  await openSettings("privacy");
  await js("q('#playback-all').click();q('#privacy-settings-form').requestSubmit()"); await sleep(300);
  await check("revoking both removes the playback grant", grants, null);

  await js("window.__playing='spotify'");
  await openSettings("privacy");
  await js("q('#playback-status').click();q('#playback-delay').value='2';q('#privacy-settings-form').requestSubmit()");
  await check("playback waits before switching", "q('#state-name').textContent", "休息中");
  await check("playback switches to vinyl", "q('#state-name').textContent", "聽音樂中", 6500);
  await js("rightClick()"); await waitFor("!q('#context-menu').hidden");
  await js("clickMenu('開始循環')"); await sleep(500);
  const musicPollCount = "window.__cmds.filter(c=>c==='playing_music').length";
  const beforeFocus = await js(musicPollCount);
  await sleep(1500);
  await check("playback polling stops for focus", musicPollCount, beforeFocus);
  await check("focus hides automatic vinyl", "q('.vinyl-art').hidden", true);
  await js("rightClick()"); await waitFor("!q('#context-menu').hidden");
  await js("clickMenu(menuButtons()[0])");
  await check("playback rechecks after cycle", "q('#state-name').textContent", "聽音樂中", 6500);
  await js("window.__playing='browser'");
  await check("playback ignores browser by default", "q('#state-name').textContent", "休息中", 5500);
  await openSettings("privacy");
  await check("playback delay saved", "q('#playback-delay').value", "2");
  await js("q('#playback-browsers').click();q('#privacy-settings-form').requestSubmit()");
  await check("playback browser opt in", "q('#state-name').textContent", "聽音樂中", 6500);
  await openSettings("privacy");
  await js("q('#playback-status').click();q('#privacy-settings-form').requestSubmit()");
  await check("playback revocation restores rest", "q('#state-name').textContent", "休息中");
  await js("window.__playing=null");
  await sleep(900);

  // Automatic pause: inspect the coral tip and a patch of grooves away from the face.
  await openSettings("privacy");
  await js("window.__playing='spotify';q('#playback-status').click();q('#playback-delay').value='30';q('#privacy-settings-form').requestSubmit()");
  const needleAt = (x,y) => `q('.vinyl-art').getContext('2d').getImageData(${x},${y},1,1).data.join(',')`;
  const grooves = "q('.vinyl-art').getContext('2d').getImageData(128,59,12,20).data.join(',')";
  await check("vinyl initial needle contact", needleAt(187,70), "255,129,82,255", 11000);
  await sleep(900);
  await js("window.__playing='paused'");
  await check("vinyl lifts the tip", needleAt(197,45), "255,129,82,255", 3500);
  await sleep(1600);
  const stoppedGrooves = await js(grooves);
  await sleep(400);
  await check("vinyl grooves stop", grooves + " === " + JSON.stringify(stoppedGrooves), true, 0);
  await js("window.__playing='spotify'");
  await check("vinyl drops the tip without replaying entry", needleAt(187,70), "255,129,82,255", 3000);
  const resumedGrooves = await js(grooves);
  await sleep(400);
  await check("vinyl grooves turn again", grooves + " !== " + JSON.stringify(resumedGrooves), true);
  await openSettings("privacy");
  await js("window.__playing=null;q('#playback-status').click();q('#privacy-settings-form').requestSubmit()");
  await sleep(900);

  // Manual privacy shortcut: click through the actual hit target without authorizing.
  const beforeDetails = await js("window.__cmds.filter(c=>c==='song_details').length");
  await selectActivity("聽音樂中");
  await sleep(600);
  await js("q('#scene').dataset.hover='true'");
  await check("manual vinyl offers a privacy shortcut", "!q('#song-privacy').hidden", true);
  const shortcutPoint = await js("(() => {const r=q('#song-privacy').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
  for (const type of ["mouseMoved","mousePressed","mouseReleased"]) {
    await call("Input.dispatchMouseEvent", { type, ...shortcutPoint, button:"left", clickCount:1 });
  }
  await check("privacy opens at playback", "q('#privacy-settings').open && document.activeElement===q('#playback-all') && q('#playback-all').getBoundingClientRect().bottom < innerHeight", true);
  await check("shortcut grants nothing", "!q('#playback-status').checked && !q('#playback-details').checked", true);
  await check("shortcut never requests metadata", "window.__cmds.filter(c=>c==='song_details').length", beforeDetails);
  await call("Input.dispatchMouseEvent", { type:"mouseMoved", x:1, y:1 });
  await js("q('#privacy-settings-cancel').click()");
  await waitFor("q('#settings-home').open");
  await js("q('#settings-home-close').click();q('#scene').dataset.hover='false'");
  await sleep(350);
  await check("shortcut hides on leave", "q('#song-privacy').hidden", true);
  await js("q('#scene').dataset.hover='true'");
  await check("shortcut returns after cancel", "!q('#song-privacy').hidden", true);
  await js("q('#song-privacy').click()");
  await waitFor("q('#privacy-settings').open");

  // Song card: exercise manual mode with details-only consent.
  await js("q('#playback-details').click();q('#privacy-settings-form').requestSubmit()");
  await sleep(350);
  await js("window.__song=['<b>測試</b> 很長很長的虛構歌名 — Dusk at the lake','測試作者']");
  const statusReads = await js("window.__cmds.filter(c=>c==='playing_music').length");
  await sleep(600);
  await js("q('#scene').dataset.hover='true'");
  await check("song title is plain text", "q('.song-title').textContent===window.__song[0] && !q('.song-title b')", true);
  await check("authorized vinyl hides the shortcut", "q('#song-privacy').hidden", true);
  await check("song artist visible", "q('.song-artist').textContent", "測試作者");
  await check("song long title scrolls", "q('.song-track').getAnimations().length", 1);
  await check("song repeat is plain text and hidden from screen readers",
    "q('.song-repeat').textContent===window.__song[0] && !q('.song-repeat b') && q('.song-repeat').ariaHidden==='true'", true);

  // Simulate the end of the pet's hover grace shortly before the first lap ends.
  await js(`{
    const a = q('.song-track').getAnimations()[0];
    a.currentTime = a.effect.getTiming().duration - 1300;
    q('#scene').dataset.hover = 'false';
  }`);
  await sleep(350);
  await check("song stays visible for the rest of the first lap", "!q('#song-info').hidden", true);
  await check("song closes when the first lap ends", "q('#song-info').hidden", true, 3500);

  // Only one pixel too wide: still traverse a full title, with no jump on wrap.
  await js("q('#scene').dataset.hover='true'");
  await check("song reopens on hover", "!q('#song-info').hidden", true);
  await js(`{
    const probe = q('.song-title').cloneNode(false);
    probe.textContent = '星空散步';
    q('.song-track').append(probe);
    q('.song-clip').style.width = (probe.getBoundingClientRect().width - 1) + 'px';
    window.__song = [probe.textContent, '測試作者'];
    probe.remove();
    q('#scene').dataset.hover='true';
  }`);
  await check("song barely overflows", "q('.song-repeat').textContent", "星空散步", 5000);
  await check("song full lap and seamless wrap", `(() => {
    const clip = q('.song-clip'), title = q('.song-title'), copy = q('.song-repeat');
    const a = q('.song-track').getAnimations()[0];
    clip.dispatchEvent(new PointerEvent('pointerenter'));
    const paused = a.playState === 'paused';
    const duration = a.effect.getTiming().duration;
    const left = node => node.getBoundingClientRect().left;
    a.currentTime = 0;
    const start = left(title), distance = left(copy) - start;
    const width = title.getBoundingClientRect().width;
    a.currentTime = duration / 2;
    const halfway = start - left(title);
    a.currentTime = duration - 1;
    const last = left(copy);
    a.currentTime = duration;
    const seam = Math.abs(left(title) - last);
    clip.dispatchEvent(new PointerEvent('pointerleave'));
    return paused && a.playState === 'running' && distance > width &&
      Math.abs(width - clip.getBoundingClientRect().width - 1) < 0.1 &&
      Math.abs(halfway - distance / 2) < 0.1 && seam < 0.1;
  })()`, true);
  await call("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
  await check("song reduced motion", "q('.song-track').getAnimations().length", 0);
  await check("song reduced motion hides repeat", "q('.song-repeat').textContent", "");
  await js("q('.song-clip').style.width=''");
  await call("Emulation.setEmulatedMedia",{features:[]});
  await js("window.__song=['雨',''];q('#scene').dataset.hover='true'");
  await check("song short title updates", "q('.song-title').textContent", "雨", 5000);
  await check("song no scroll for short title", "q('.song-track').getAnimations().length", 0);
  await check("song details alone never poll status", "window.__cmds.filter(c=>c==='playing_music').length", statusReads);
  await openSettings("privacy");
  await js("q('#playback-details').click();q('#privacy-settings-form').requestSubmit()");
  await check("song revocation clears text", "q('#song-info').hidden && !q('.song-title').title && !q('.song-track').textContent.trim()", true);
  await sleep(350);
  await selectActivity("休息中");
  await sleep(1200);

  // Sound preferences and a local, generated 100 ms WAV. No real file access.
  await openSettings("sound");
  const soundOpen = "q('#sound-settings').open && !q('#sound-settings fieldset').disabled";
  await check("sound page is ready", soundOpen, true);
  await check("volume, timing and quiet defaults",
    "[q('#sound-volume').value,q('#timer-sound').checked,q('#sound-water input').checked,q('#sound-movement input').checked]", ["70",true,false,false]);
  await js(`{
    window.testSound = (seconds, name) => {
      const rate = 8000, n = seconds * rate, data = new ArrayBuffer(44 + n), v = new DataView(data);
      for(const [offset,str] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"data"]])
        [...str].forEach((ch,j)=>v.setUint8(offset+j,ch.charCodeAt(0)));
      for(const [i,x] of [[4,36+n],[16,16],[24,rate],[28,rate],[40,n]]) v.setUint32(i,x,true);
      for(const [i,x] of [[20,1],[22,1],[32,1],[34,8]]) v.setUint16(i,x,true);
      new Uint8Array(data,44).fill(128);
      const input=q('#sound-water input[type=file]'), dt=new DataTransfer();
      dt.items.add(new File([data],name,{type:'audio/wav'}));
      input.files=dt.files;input.dispatchEvent(new Event('change'));
    };
    q('#sound-volume').value='31';q('#sound-volume').dispatchEvent(new Event('input'));
    q('#sound-water input').click(); testSound(6,'long.wav');
  }`);
  await check("long clip rejected", "q('#sound-settings [role=alert]').textContent.includes('5 秒')", true);
  await js("testSound(.1,'<i>水</i>.wav')");
  await check("file name stays literal", "q('#sound-water .tone-file p')?.textContent", "<i>水</i>.wav");
  await js("q('#sound-settings form').requestSubmit()");
  await check("save sound page", "q('#sound-settings').open", false);
  await sleep(350);
  await openSettings("sound"); await waitFor(soundOpen);
  await check("saved custom tone and common volume", "q('#sound-water select').value + '/' + q('#sound-volume').value", "自訂…/31");
  await js("q('#sound-reset').click();q('#sound-cancel').click()");
  await waitFor("q('#settings-home').open");
  await js("q('[data-settings-page=sound]').click()"); await waitFor(soundOpen);
  await check("cancel discards reset", "q('#sound-water select').selectedIndex", 4);
  await js("q('#sound-water .tone-file button:last-child').click()");
  await check("remove restores built-in", "q('#sound-water select').selectedIndex", 1);
  await js("q('#sound-reset').click();q('#sound-settings form').requestSubmit()");
  await waitFor("!q('#sound-settings').open"); await sleep(350);

  // Settings navigation.
  await openSettings();
  await check("settings home opens", "q('#settings-home').open", true);
  await js("q('[data-settings-page=cycle]').click()"); await sleep(300);
  await check("cycle page opens from home", "q('#settings-home').open + '/' + q('#cycle-settings').open", "false/true");
  await js("q('#cycle-settings [data-settings-back]').click()"); await sleep(400);
  await check("‹ 返回 goes back to home, on the page it left", "q('#cycle-settings').open + '/' + q('#settings-home').open + '/' + document.activeElement.dataset.settingsPage", "false/true/cycle");
  await js("q('[data-settings-page=cycle]').click()"); await sleep(400);
  await escape();
  await check("Esc on a page goes back to home", "q('#cycle-settings').open + '/' + q('#settings-home').open", "false/true");
  await escape();
  await check("Esc on home closes the settings", "q('#settings-home').open + '/' + lastIgnore()", "false/true");

  // Clicking another window, or outside the panel, closes the settings unsaved.
  await openSettings();
  await check("opening the settings takes the window's focus", "(window.__cmds || []).includes('plugin:window|set_focus')", true);
  await check("the settings stay open while our window is in front", "q('#settings-home').open", true, 0);
  await sleep(600);
  await check("…and keep asking which window is in front", "(window.__cmds || []).filter((c) => c === 'foreground_window').length > 1", true);
  await js("window.__foreground = [2, false]"); await sleep(600);
  await check("another window taking the focus closes the settings", "document.querySelectorAll('dialog[open]').length + '/' + lastIgnore()", "0/true");
  await js("window.__foreground = undefined");
  await openSettings();
  await js("window.dispatchEvent(new Event('blur'))"); await sleep(300);
  await check("the page losing focus closes them too", "document.querySelectorAll('dialog[open]').length", 0);
  await openSettings("cycle");
  await js("q('#focus-duration').value = '7'"); 
  await js("(() => { const d = q('#cycle-settings'), b = d.getBoundingClientRect(); d.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: b.left + b.width / 2, clientY: b.top + 3 })); })()"); await sleep(300);
  await check("a click on the panel's own edge keeps it open", "q('#cycle-settings').open", true);
  await js("(() => { const d = q('#cycle-settings'), b = d.getBoundingClientRect(); d.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: b.left + b.width / 2, clientY: b.bottom + 4 })); })()"); await sleep(300);
  await check("a click outside the panel closes it, unsaved, without the home page", "document.querySelectorAll('dialog[open]').length + '/' + JSON.parse(localStorage.getItem('pomo-chibi.cycle-settings.v1') || '{}').focusMinutes", "0/undefined");

  // Cycle.
  await openSettings("cycle");
  await check("cycle fields filled", "q('#focus-duration').value + '/' + q('#rest-duration').value + '/' + q('#cycle-toggle').textContent", "50/10/開始循環");
  await js("q('#focus-duration').value = '2'; q('#cycle-toggle').click()"); await sleep(1200);
  await check("cycle starts with focus", "q('#scene').dataset.mode + '/' + q('#cycle-settings').open + '/' + q('#cycle-timer').hidden + '/' + q('#cycle-timer').textContent.slice(0, 2)", "focus/false/false/01");
  await js("rightClick()"); await sleep(300);
  await check("the menu follows the cycle started in settings", "menuButtons()[0]", "停止循環專注剩 2 分");
  await js("document.body.click()"); await sleep(200);

  // Reminders: 取消 goes back without saving.
  await openSettings("reminders");
  await check("reminder page", "q('#reminder-settings').open + '/' + q('#water-reminder-interval').disabled", "true/true");
  await js("q('#water-reminder-enabled').click()");
  await check("enabling unlocks interval", "q('#water-reminder-interval').disabled", false);
  await js("q('#reminder-settings-cancel').click()"); await sleep(400);
  await check("取消 goes back to home without saving", "q('#reminder-settings').open + '/' + q('#settings-home').open + '/' + localStorage.getItem('pomo-chibi.reminder-settings.v1')", "false/true/null");
  await js("q('#settings-home-close').click()"); await sleep(300);

  // Appearance: the pet's size, tried on the pet itself. The window grows
  // upward for the panel and follows the size, keeping the pet's feet put.
  const followWindow = async () => {
    const height = await js("(() => { const s = (window.__geometry || []).filter((g) => g.startsWith('set_size')).pop(); return s ? JSON.parse(s.slice(9)).Logical.height : 280; })()");
    await call("Emulation.setDeviceMetricsOverride", { width: 320, height, deviceScaleFactor: 1, mobile: false }); await sleep(400);
    return height;
  };
  const panelClear = "(() => { const d = q('#appearance-settings').getBoundingClientRect(), l = q('#status-label').getBoundingClientRect(); return Math.round(d.top) + '/' + (d.bottom <= l.top); })()";
  const floor = await js("petFloor()");
  // Low on the screen, so the panel fits above the pet.
  await js("window.__pos = { x: 100, y: 600 }");
  await openSettings("appearance"); await sleep(300);
  const opened = await followWindow();
  await check("appearance has no cover fields", "q('#appearance-settings #cover-scene') === null && q('#startup-intro-preview').textContent === '試播開場'", true);
  await check("appearance page, standard chosen, window grown for the panel", "q('#appearance-settings').open + '/' + sizeChoices() + '/' + (innerHeight > 400)", "true/小,標準*,大/true");
  await check("the panel sits above the pet", panelClear, "8/true");
  await check("the pet's feet have not moved", "petFloor()", floor);
  await js("document.querySelectorAll('.size-option')[2].click()"); await sleep(300);
  await check("choosing 大 resizes the pet at once, not yet saved", "q('#pet-canvas').getBoundingClientRect().width + '/' + localStorage.getItem('pomo-chibi.pet-size.v1')", "160/null");
  await check("the window grows by the same amount", `${await followWindow()} - ${opened}`, 32);
  await check("大: the panel still clears the pet, feet in place", `${panelClear} + '/' + petFloor()`, `8/true/${floor}`);
  await js("q('#appearance-settings-cancel').click()"); await sleep(400);
  await check("取消 puts the size and window back", "q('#settings-home').open + '/' + q('#pet-canvas').getBoundingClientRect().width + '/' + localStorage.getItem('pomo-chibi.pet-size.v1') + '/' + lastGeometry().split(' | ').filter((g) => g.startsWith('set_size')).pop()",
    'true/128/null/set_size {"Logical":{"width":320,"height":280}}');
  await followWindow();
  await js("q('#settings-home-close').click()"); await sleep(300);
  for (const [index, size, height] of [[0, 96, 248], [2, 160, 312]]) {
    await openSettings("appearance"); await sleep(300);
    await followWindow();
    await js(`document.querySelectorAll('.size-option')[${index}].click()`); await sleep(300);
    await js("q('#appearance-settings-form').requestSubmit()"); await sleep(400);
    await check(`${size}: saved and shown, the window back to the pet's size`, "q('#appearance-settings').open + '/' + q('#pet-canvas').getBoundingClientRect().width + '/' + localStorage.getItem('pomo-chibi.pet-size.v1') + '/' + lastGeometry().split(' | ').filter((g) => g.startsWith('set_size')).pop()",
      `false/${size}/${size}/set_size {"Logical":{"width":320,"height":${height}}}`);
    await followWindow();
    await check(`${size}: the feet stay as far from the bottom edge`, "petFloor()", floor);
    await check(`${size}: speech stays inside the window`, "q('#speech').getBoundingClientRect().bottom <= innerHeight", true);
    await js("setCursor(petPoint(true))"); await sleep(300);
    await check(`${size}: the pet takes input`, "lastIgnore()", false);
    const corner = JSON.parse(await js("JSON.stringify(petPoint(false))"));
    await js(`setCursor(${JSON.stringify(corner)})`);
    await mouse("mouseMoved", corner); await sleep(300);
    await check(`${size}: its transparent corner lets clicks through`, "lastIgnore()", true);
  }
  // Near the top of the screen there is no room above: the panel goes below
  // the pet, and the pet stays where it was.
  await js("window.__pos = { x: 100, y: 100 }");
  await openSettings("appearance"); await sleep(300);
  await followWindow();
  await check("near the top, the panel goes below the pet", "q('#scene').dataset.panelSide + '/' + (q('#appearance-settings').getBoundingClientRect().top >= q('#pet-canvas').getBoundingClientRect().bottom) + '/' + Math.round(innerHeight - q('#appearance-settings').getBoundingClientRect().bottom)", "below/true/8");
  await check("below: the window's top stays, so the feet keep their place", "Math.round(q('#pet-canvas').getBoundingClientRect().bottom)", 312 - floor);
  await check("below: the pet is still 160 and the panel inside the window", "q('#pet-canvas').getBoundingClientRect().width + '/' + (q('#appearance-settings').getBoundingClientRect().bottom <= innerHeight)", "160/true");
  await escape(); await followWindow();
  await check("closing gives the room back", "q('#scene').dataset.panelSide + '/' + innerHeight + '/' + petFloor()", `/312/${floor}`);
  await js("q('#settings-home-close').click()"); await sleep(300);
  // Parked against the left edge: the panel stays in the part on screen.
  // Low against the bottom edge, part of the window is off screen, so the
  // panel first shows squeezed; the room made for it is still its full height.
  await js("window.__pos = { x: 100, y: 900 }; window.__trackPos = true");
  await openSettings("appearance"); await sleep(300);
  await followWindow();
  await check("at the bottom edge, the whole panel fits above the pet", "(() => { const d = q('#appearance-settings'); return q('#scene').dataset.panelSide + '/' + (d.scrollHeight <= d.clientHeight) + '/' + (d.getBoundingClientRect().bottom <= q('#status-label').getBoundingClientRect().top); })()", "above/true/true");
  await escape(); await followWindow();
  await js("q('#settings-home-close').click()"); await sleep(300);
  await js("window.__trackPos = false");
  await js("window.__pos = { x: -120, y: 600 }");
  await openSettings("appearance"); await sleep(300);
  await followWindow();
  await check("at the left edge, the panel stays on screen", "(() => { const d = q('#appearance-settings').getBoundingClientRect(); return (d.left >= 120) + '/' + (d.right <= innerWidth) + '/' + (d.top >= 0); })()", "true/true/true");
  await escape(); await followWindow();
  await js("q('#settings-home-close').click()"); await sleep(300);
  await js("window.__pos = { x: 100, y: 600 }");

  await openSettings("appearance"); await sleep(300);
  await js("document.querySelectorAll('.size-option')[1].click()"); await sleep(300);
  await escape();
  await check("Esc also puts the size back", "q('#settings-home').open + '/' + q('#pet-canvas').getBoundingClientRect().width", "true/160");
  await js("q('[data-settings-page=appearance]').click()"); await sleep(400);
  await js("document.querySelectorAll('.size-option')[1].click(); q('#appearance-settings-form').requestSubmit()"); await sleep(400);
  await followWindow();
  await check("back to standard", "q('#pet-canvas').getBoundingClientRect().width + '/' + petFloor() + '/' + innerHeight", `128/${floor}/280`);

  await openSettings("music"); await sleep(350);
  await pickCover("night");
  await js("q('#music-settings-form').requestSubmit()"); await waitFor("q('#settings-home').open");
  await js("q('#settings-home-close').click()"); await sleep(400);
  await check("fixed cover saved", coverKey, "night");
  await openSettings("music"); await sleep(350);
  await check("fixed cover restored", "q('#city-cover').value", "night");
  await pickScene("camp");
  await js("q('#music-settings-form').requestSubmit()"); await waitFor("q('#settings-home').open");
  await js("q('#settings-home-close').click()"); await sleep(400);
  await check("camp saved independently", sceneKey + " + '/' + " + coverKey, "camp/night");
  await openSettings("music"); await sleep(350);
  await check("scene restored", "q('#cover-scene').value", "camp");
  await pickCover("auto");
  await js("q('#music-settings-form').requestSubmit()"); await waitFor("q('#settings-home').open");
  await js("q('#settings-home-close').click()"); await sleep(400);
  await check("return to local time", coverKey, null);
  await check("local time preserves camp", sceneKey, "camp");
  await openSettings("music"); await sleep(350);
  await pickScene("city");
  await js("q('#music-settings-form').requestSubmit()"); await waitFor("q('#settings-home').open");
  await js("q('#settings-home-close').click()"); await sleep(400);
  await check("back to default city", sceneKey, null);

  // 平時顯示: 計時 by default; 極簡 and 完整 tried on the pet, saved or put back.
  const awayFrom = async () => { await js("setCursor({ x: 5, y: 5 })"); await mouse("mouseMoved", { x: 5, y: 5 }); };
  const speechSpot = JSON.parse(await js("JSON.stringify(centre('#speech'))"));
  await awayFrom();
  await check("計時 by default: the state shows, the everyday line does not", "q('#scene').dataset.info + '/' + shown('#status-label') + '/' + shown('#speech')", "timer/true/false");
  await js(`setCursor(${JSON.stringify(speechSpot)})`); await mouse("mouseMoved", speechSpot); await sleep(300);
  await check("the hidden line lets clicks through", "lastIgnore()", true);
  const petTop = await js("Math.round(q('#pet-canvas').getBoundingClientRect().top)");
  await openSettings("appearance"); await sleep(300);
  await followWindow();
  await check("外觀 offers the three, 計時 chosen", "[...document.querySelectorAll('input[name=info-mode]')].map((i) => i.parentElement.textContent + (i.checked ? '*' : '')).join(',') + '/' + q('input[name=info-mode]:checked').parentElement.title.slice(0, 4)", "極簡,計時*,完整/顯示狀態");
  await js("q('input[name=info-mode][value=full]').click()"); await sleep(400);
  await check("choosing 完整 shows the line at once", "q('#scene').dataset.info + '/' + shown('#speech') + '/' + q('input[name=info-mode]:checked').parentElement.title.slice(0, 4)", "full/true/顯示狀態");
  await js("q('#appearance-settings-cancel').click()"); await sleep(400); await followWindow();
  await check("取消 puts 計時 back", "q('#scene').dataset.info + '/' + localStorage.getItem('pomo-chibi.info-mode.v1')", "timer/timer");
  await js("q('[data-settings-page=appearance]').click()"); await sleep(400); await followWindow();
  await js("q('input[name=info-mode][value=minimal]').click(); q('#appearance-settings-form').requestSubmit()"); await sleep(400); await followWindow();
  await check("極簡 saved", "q('#scene').dataset.info + '/' + localStorage.getItem('pomo-chibi.info-mode.v1')", "minimal/minimal");
  await awayFrom();
  await check("極簡: a while after the pointer leaves, only the pet is left", "shown('#status-label') + '/' + shown('#speech')", "false/false", 9000);
  await check("極簡: the pet has not moved", "Math.round(q('#pet-canvas').getBoundingClientRect().top)", petTop);
  const labelSpot = JSON.parse(await js("JSON.stringify(centre('#status-label'))"));
  await js(`setCursor(${JSON.stringify(labelSpot)})`); await sleep(300);
  await check("極簡: the hidden state lets clicks through", "lastIgnore()", true);
  await js("setCursor(petPoint(true))"); await sleep(300);
  await check("極簡: over the pet, the state comes back", "shown('#status-label') + '/' + shown('#speech')", "true/false");
  await awayFrom();
  await check("極簡: hidden again once the pointer leaves", "shown('#status-label')", false, 9000);
  // The cycle is running, so the state changes by going away and back.
  await js("rightClick()"); await sleep(300);
  await js("clickAway()");
  await waitFor("q('#scene').dataset.mode === 'away' && q('#scene').dataset.transitioning !== 'true'", 15000);
  await escape(); await waitFor("q('#scene').dataset.mode !== 'away'");
  await check("極簡: back from away, the state peeks out without the pointer", "q('#scene').dataset.peek + '/' + shown('#status-label') + '/' + q('#state-name').textContent", "true/true/專注中");
  await openSettings("appearance"); await sleep(300); await followWindow();
  await js("q('input[name=info-mode][value=full]').click(); q('#appearance-settings-form').requestSubmit()"); await sleep(400); await followWindow();
  await check("完整 saved: the line shows again", "q('#scene').dataset.info + '/' + shown('#speech') + '/' + shown('#status-label')", "full/true/true");
  await openSettings("appearance"); await sleep(300); await followWindow();
  await js("q('input[name=info-mode][value=timer]').click(); q('#appearance-settings-form').requestSubmit()"); await sleep(400); await followWindow();
  await check("back to 計時", "q('#scene').dataset.info + '/' + shown('#speech')", "timer/false");

  // Login START: saving is explicit and independent of the intro preference.
  const loginPage = async () => { await openSettings("appearance"); await followWindow(); };
  const toggleLogin = async () => {
    await js("q('#login-start').click(); q('#appearance-settings-form').requestSubmit()");
    await sleep(400); await followWindow();
  };
  await loginPage();
  await check("login starts off", "!q('#login-start').disabled && !q('#login-start').checked", true);
  await js("q('#login-start').click(); q('#appearance-settings-cancel').click()");
  await sleep(400); await followWindow();
  await check("cancel never writes login", "window.__loginEnabled === undefined", true);
  await loginPage(); await toggleLogin();
  await check("login saved", "window.__loginEnabled && !q('#appearance-settings').open", true);
  await loginPage();
  await check("reopen reflects login", "q('#login-start').checked", true);
  await js("window.__loginFail = true"); await toggleLogin();
  await check("failed login change preserves preference", "q('#appearance-settings').open && !q('#login-error').hidden && q('#login-start').checked && window.__loginEnabled", true);
  await js("window.__loginFail = false"); await toggleLogin();
  await check("retry disables login", "window.__loginEnabled", false);

  // 啟動動畫: on by default; 預覽 plays it where the pet is and saves nothing.
  const introState = "(q('#scene').dataset.intro ?? 'none') + '/' + q('#startup-intro').hidden + '/' + getComputedStyle(q('.desktop-stage')).opacity";
  await openSettings("appearance"); await sleep(300); await followWindow();
  await check("啟動動畫 is on by default", "q('#startup-intro-enabled').checked", true);
  await js("q('#startup-intro-preview').click()");
  await check("預覽 plays it in place of the pet", introState, "playing/false/0");
  await check("the preview ends by itself and the pet comes back", introState, "none/true/1", 8000);
  await check("預覽 saved nothing", "localStorage.getItem('pomo-chibi.startup-intro.v1')", null);
  await js("q('#startup-intro-enabled').click(); q('#appearance-settings-form').requestSubmit()"); await sleep(400); await followWindow();
  await check("turned off and saved", "q('#appearance-settings').open + '/' + localStorage.getItem('pomo-chibi.startup-intro.v1')", "false/off");


  // One editor, reachable from settings while following and directly from 暫離 › when standalone.
  await openSettings();
  await check("settings offers notices without allowing scene changes", "[...document.querySelectorAll('[data-settings-page]')].map((b) => b.textContent).join(',')", "專注／休息循環,提醒,聲音,暫離告示,外觀,音樂與唱片,番茄鐘整合,隱私權設定,更新,清除所有資料,解除安裝");
  await escape();
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('暫離 ›')"); await sleep(300);
  await js("[...document.querySelectorAll('.context-submenu button')].pop().click()"); await sleep(500);
  await check("sign page", "q('#away-settings').open + '/' + q('#away-message-input').value + '/' + q('#away-message-count').textContent + '/' + q('#settings-home').open", "true/主人暫離中/5 / 20/false");
  await js("q('#away-message-input').value = '去倒水馬上回來'; q('#away-message-input').dispatchEvent(new Event('input')); q('#away-settings-form').requestSubmit()"); await sleep(300);
  await check("away message saved, the scene kept", "q('#away-message').textContent + '/' + localStorage.getItem('pomo-chibi.away-message.v1') + '/' + q('#away-settings').open + '/' + q('#settings-home').open + '/' + lastIgnore()", "去倒水馬上回來/去倒水馬上回來/false/false/true");
  await openSettings("notices");
  await check("settings reads the shortcut's sign", "q('#away-message-input').value", "去倒水馬上回來");
  await js("q('#away-message-input').value = '不儲存'; q('#away-settings [data-settings-back]').click()");
  await check("back returns to the notices button", "document.activeElement.dataset.settingsPage", "notices");
  await js("q('[data-settings-page=notices]').click()"); await waitFor("q('#away-settings').open");
  await check("back discarded edits", "q('#away-message-input').value", "去倒水馬上回來");
  await escape();
  await check("Esc from settings returns home", "q('#settings-home').open", true);
  await js("q('[data-settings-page=notices]').click()"); await waitFor("q('#away-settings').open");
  await check("the other scenes' notices show the pack's text as the hint",
    "[...document.querySelectorAll('[data-notice-scene]')].map((i) => i.placeholder + '=' + i.value).join(',') + '/' + document.activeElement.id",
    "在洗澡非禮勿視=,吃飯中，等我一下=,煮飯中，馬上回來=,如廁中，馬上回來=,開會中，請稍後=/away-message-input");
  await check("the whole page fits, down to 儲存", "(() => { const d = q('#away-settings'); d.scrollTop = d.scrollHeight; const b = q('#away-settings .primary-action').getBoundingClientRect(); return b.bottom <= innerHeight && b.top >= 0; })()", true);
  await js("q('#notice-input-eating').value = '吃拉麵中'; q('#notice-input-eating').dispatchEvent(new Event('input')); q('#away-settings-form').requestSubmit()"); await sleep(300);
  await check("a scene's notice is saved on its own", "localStorage.getItem('pomo-chibi.away-notices.v1') + '/' + localStorage.getItem('pomo-chibi.away-message.v1')", '{"eating":"吃拉麵中"}/去倒水馬上回來');

  // 暫離 › in the menu: the scenes open beside it and go away at once.
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('暫離 ›')"); await sleep(600);
  await check("暫離 › lists the scenes, the saved one marked", "submenuButtons()", ["預設*", "洗澡", "吃飯", "煮飯", "如廁", "開會中", "修改告示文字…"]);
  await check("the list sits beside the menu, inside the window", "(() => { const m = q('#context-menu').getBoundingClientRect(), s = q('.context-submenu').getBoundingClientRect(); return ((s.left >= m.right) || (s.right <= m.left)) + '/' + (s.left >= 0 && s.right <= innerWidth && s.bottom <= innerHeight); })()", "true/true");
  await check("each scene has its small picture", "[...document.querySelectorAll('.context-submenu canvas')].map((c) => alphaCount(c) > 500).join(',')", "true,true,true,true,true,true");
  await js("[...document.querySelectorAll('#context-menu button')].find((b) => b.textContent === '設定').dispatchEvent(new PointerEvent('pointerenter'))"); await sleep(200);
  await check("pointing at another item leaves the list open", "q('.context-submenu').hidden + '/' + q('#context-menu').hidden", "false/false");
  await js("[...document.querySelectorAll('.context-submenu button')].pop().click()"); await sleep(500);
  await check("shortcut does not show a back button", "q('#away-settings [data-settings-back]').getClientRects().length", 0);
  await check("shortcut reads the notice saved in settings", "q('#notice-input-eating').value", "吃拉麵中");
  await check("修改告示文字… opens the notice page", "q('#context-menu').hidden + '/' + q('#away-settings').open", "true/true");
  await escape();
  await check("Esc closes it, not back to a home page", "q('#away-settings').open + '/' + q('#settings-home').open", "false/false");
  await js("rightClick()"); await sleep(300);
  await js("clickAway('meeting')");
  await waitFor("q('#scene').dataset.mode === 'away' && q('#scene').dataset.transitioning !== 'true'",15000);
  await check("meeting selected", "q('#scene').dataset.awayProfile", "meeting");
  await sleep(5300);
  await check("meeting glass shows movement", "awayVariety(1400).then(n=>n>1)", true);
  await js("rightClick()");
  await check("meeting return", "q('#scene').dataset.awayReturning", "true");
  await check("meeting ended", "q('#scene').dataset.mode !== 'away'", true, 7500);
  await sleep(500);
  await js("rightClick()"); await sleep(350);
  await js("clickAway('eating')");
  await waitFor("q('#scene').dataset.mode === 'away' && q('#scene').dataset.transitioning !== 'true'", 15000);
  await check("choosing 吃飯 goes away with it and keeps the choice", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayProfile + '/' + localStorage.getItem('pomo-chibi.away-profile.v1')", "away/eating/eating");
  await js("rightClick()"); await waitFor("q('#scene').dataset.mode !== 'away'"); await sleep(600);
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('暫離 ›')"); await sleep(300);
  await check("next time 吃飯 is the marked one", "submenuButtons().join(',')", "預設,洗澡,吃飯*,煮飯,如廁,開會中,修改告示文字…");
  await js("[...document.querySelectorAll('.context-submenu button')].pop().click()"); await sleep(500);
  await check("the page now starts at 吃飯's notice", "document.activeElement.id + '/' + q('#notice-input-eating').value", "notice-input-eating/吃拉麵中");
  await escape();
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('暫離 ›')"); await sleep(300);
  await escape();
  await check("Esc in the list goes back to the menu, at 暫離 ›", "q('.context-submenu').hidden + '/' + q('#context-menu').hidden + '/' + document.activeElement.textContent", "true/false/暫離 ›");
  await js("clickMenu('暫離 ›')"); await sleep(300);
  await js("document.body.click()"); await sleep(200);
  await check("a click outside closes both", "q('#context-menu').hidden + '/' + q('.context-submenu').hidden", "true/true");

  // Near a screen edge neither side has room: the list takes the menu's place.
  await js("window.__savedPos = window.__pos; window.__pos = { x: -120, y: 600 }");
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('暫離 ›')"); await sleep(300);
  await check("no room beside: the list stands in the menu's place, 返回 first",
    "(() => { const m = q('#context-menu').getBoundingClientRect(), s = q('.context-submenu').getBoundingClientRect(); return submenuButtons()[0] + '/' + getComputedStyle(q('#context-menu')).visibility + '/' + (Math.round(s.left) === Math.round(m.left) && Math.round(s.width) === Math.round(m.width)) + '/' + (s.left >= 120 && s.right <= innerWidth && s.top >= 0 && s.bottom <= innerHeight); })()",
    "‹ 返回/hidden/true/true");
  await check("nothing of the menu shows around it", "(() => { const s = q('.context-submenu').getBoundingClientRect(); const at = document.elementFromPoint(s.left + 20, s.top + 12); return q('.context-submenu').contains(at); })()", true);
  await js("q('.context-submenu [data-submenu-back]').click()"); await sleep(200);
  await check("‹ 返回 shows the menu again, at 暫離 ›", "q('.context-submenu').hidden + '/' + getComputedStyle(q('#context-menu')).visibility + '/' + document.activeElement.textContent", "true/visible/暫離 ›");
  // A cycle is running here (no 狀態 ›), so 暫離 › again.
  await js("clickMenu('暫離 ›')"); await sleep(300);
  await check("it opens in the menu's place again", "submenuButtons()[0] + '/' + getComputedStyle(q('#context-menu')).visibility", "‹ 返回/hidden");
  await escape();
  await check("Esc in the list goes back to the menu", "q('.context-submenu').hidden + '/' + q('#context-menu').hidden + '/' + getComputedStyle(q('#context-menu')).visibility", "true/false/visible");
  await escape();
  await check("a second Esc closes the menu", "q('#context-menu').hidden", true);
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('暫離 ›')"); await sleep(300);
  await js("[...document.querySelectorAll('.context-submenu button')].pop().click()"); await sleep(500);
  await check("a choice in the list still works there", "q('#context-menu').hidden + '/' + q('#away-settings').open", "true/true");
  await escape();
  await js("window.__pos = window.__savedPos");

  // Going away and coming back.
  await js("rightClick()"); await sleep(300);
  await js("clickAway('default')"); await sleep(1000);
  await check("transition plays", "q('#scene').dataset.transitioning", "true");
  await check("away entrance takes all input", "lastIgnore()", false);
  await check("reaches away", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayStoryStatic + '/' + q('#scene').dataset.awayStorySign", "away/true/true", 15000);
  await check("cycle timer hidden while away", "q('#cycle-timer').hidden", true);
  await check("sign shows saved text", "q('#away-story-message').textContent", "去倒水馬上回來");
  // 23.4375% / 72.65625% / 53.125% × 15.625% of the frame: the blank sign.
  await check("sign placed on the blank sign", `(() => { const f = q('#away-story-sprite').getBoundingClientRect(), m = q('#away-story-message').getBoundingClientRect();
    const r = (v) => Math.round(v * 1000) / 1000;
    return [r((m.left - f.left) / f.width * 100), r((m.top - f.top) / f.height * 100), r(m.width / f.width * 100), r(m.height / f.height * 100)].join(','); })()`, "23.438,72.656,53.125,15.625");
  await check("away art drawn", canvasDrawn("#away-story-frame", 1000), true);
  if (name === "release") {
    await check("hint names Esc without consent", "q('.away-hint').textContent", "隱私喚回已關閉，請按右鍵或 Esc 結束暫離");
    await key("a", "KeyA", 65);
    await check("an ordinary key does not end away", "q('#scene').dataset.mode", "away");
    await escape(); await sleep(800);
    await check("Esc returns to focus", "q('#scene').dataset.mode + '/' + q('#cycle-timer').hidden", "focus/false");
  } else {
    await js("rightClick()"); await sleep(1200);
    await check("right click returns to focus", "q('#scene').dataset.mode + '/' + q('#cycle-timer').hidden", "focus/false");
  }
  await js("setCursor({ x: 5, y: 5 })");
  await mouse("mouseMoved", { x: 5, y: 5 }); await sleep(300);
  await check("back on the desktop clicks go through", "lastIgnore()", true);
  await js("rightClick()"); await sleep(300);
  await js("clickAway('toilet')");
  await waitFor("q('#scene').dataset.mode === 'away' && q('#scene').dataset.transitioning !== 'true'", 15000);
  await sleep(4600);
  await check("restroom holds its notice", "q('#scene').dataset.awayProfile + '/' + q('#scene').dataset.awayStoryStatic", "toilet/true");
  await js("rightClick()");
  await check("restroom plays its whole return full screen first, without the hint",
    "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayReturning + '/' + (q('#away-story-sprite').getClientRects().length > 0) + '/' + q('#cycle-timer').hidden + '/' + shown('.away-hint')", "away/true/true/true/false");
  await check("the return moves", "awayVariety(700).then((n) => n > 1)", true);
  await check("only then the pet is back on the desktop and focus counts again",
    "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayReturning + '/' + q('#cycle-timer').hidden", "focus/false/false", 5000);
  await check("focus draws again after returning", canvasDrawn("#pet-canvas", 500), true);

  if (name === "release") {
    // Hiding to the tray stops the animation; showing resumes it.
    await sleep(500);
    await check("pet animates", "petVariety(3000).then((n) => q('#scene').dataset.mode + '/' + (n > 1))", "focus/true");
    await js("rightClick()"); await sleep(300);
    await js("clickMenu('隱藏小精靈')"); await sleep(500);
    await check("hiding asks the window to hide", "(window.__cmds || []).includes('plugin:window|hide')", true);
    await check("hidden pet does not animate", "petVariety(2500)", 1);
    await js("emitTauri('companion-shown')"); await sleep(300);
    await check("tray show resumes the animation", "petVariety(3000).then((n) => n > 1)", true);

    // Automatic away: with bathing chosen, it still shows the neutral sign.
    await js("rightClick()"); await sleep(300);
    await js("clickAway('bathing')");
    await waitFor("q('#scene').dataset.mode === 'away' && q('#scene').dataset.transitioning !== 'true'", 15000);
    await escape(); await waitFor("q('#scene').dataset.mode !== 'away'"); await sleep(600);
    await openSettings("privacy");
    await js("q('#activity-wake-consent').click(); q('#activity-idle-threshold').value = '1'; q('#privacy-settings-form').requestSubmit()"); await sleep(300);
    // Two idle minutes, and two minutes since the monitor started, but a video keeps the display on.
    await js("window.__displayRequired = true; window.__idleMs = 120000; window.__realNow = Date.now.bind(Date); Date.now = () => window.__realNow() + 120000");
    await sleep(2500);
    await check("a video kept on screen holds automatic away back", "q('#scene').dataset.mode !== 'away'", true);
    // The video stops; two more idle minutes pass.
    await js("window.__displayRequired = false; window.__idleMs = 240000; Date.now = () => window.__realNow() + 240000");
    for (let i = 0; i < 30 && (await js("q('#scene').dataset.mode")) !== "away"; i++) await sleep(500);
    await check("automatic away shows the neutral sign, not bathing", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayProfile + '/' + q('#away-story-message').textContent", "away/default/我也不知道我家主人去哪了 QAQ");
    await js("window.__idleMs = 0"); await sleep(1000);
    await key("a", "KeyA", 65); await sleep(800);
    // (Moving the clock also ended the cycle's focus, so it comes back in rest.)
    await check("automatic wake returns with the neutral profile", "q('#scene').dataset.awayReturning + '/' + q('#scene').dataset.awayProfile", "true/default");
    await check("a key wakes it, and bathing is still the choice", "(q('#scene').dataset.mode !== 'away') + '/' + q('#scene').dataset.awayProfile + '/' + localStorage.getItem('pomo-chibi.away-profile.v1')", "true/bathing/bathing");
    await js("Date.now = window.__realNow");
  } else {
    // The developer menu.
    const devMenu = async (label) => {
      await js("rightClick()"); await sleep(300);
      await js("clickMenu('開發測試 ›')"); await sleep(300);
      if (label) await js(`clickMenu('${label}')`);
    };
    // Sample the actual canvas at a native pixel, irrespective of the screen scale.
    const colorAt = (id, x, y) => `(() => {
      const c=q('#'+${JSON.stringify(id)}), k=c.width/128;
      return [...c.getContext('2d').getImageData(Math.floor((${x}+.5)*k),Math.floor((${y}+.5)*k),1,1).data].join(',');
    })()`;
    await check("Pomo asleep in Ryder's hair", colorAt("pet-canvas", 64, 10), "28,27,41,255");
    await devMenu("波姆 · 煎焦了");
    await check("burnt preview enters cooking", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayProfile", "away/cooking");
    await check("Pomo cooks under the pan", colorAt("away-story-frame", 37, 118), "28,27,41,255");
    await check("the egg actually burns", colorAt("away-story-frame", 42, 88), "255,176,41,255", 7500);
    await escape();
    await check("burn preview exits", "q('#scene').dataset.mode", "focus", 5000);
    await devMenu("強制休息");
    await check("rest for plane preview", "q('#scene').dataset.mode", "rest");
    await devMenu("波姆 · 靠椅放空");
    await sleep(1800);
    await check("Pomo naps on Ryder's lap", colorAt("pet-canvas", 61, 78), "28,27,41,255", 3000);
    await devMenu("波姆 · 打遊戲");
    await sleep(5100);
    await check("Pomo sits on the armrest", colorAt("pet-canvas", 41, 90), "28,27,41,255", 4000);
    await devMenu("波姆 · 伸懶腰");
    await check("Pomo stretches alongside Ryder", colorAt("pet-canvas", 21, 100), "28,27,41,255", 4000);
    await devMenu("波姆 · 紙飛機");
    await check("Pomo starts on the left", colorAt("pet-canvas", 21, 118), "28,27,41,255");
    await devMenu("強制專注");
    await check("interrupting the chase restores focus", colorAt("pet-canvas", 64, 10), "28,27,41,255");
    await devMenu("暫離 · 煮飯"); await sleep(1500);
    await check("cooking scene preview", "q('#scene').dataset.mode", "away");
    await check("tray show ends away", "emitTauri('companion-shown')", true); await sleep(500);
    await check("tray wake uses the actual preview", "q('#scene').dataset.awayReturning + '/' + q('#scene').dataset.awayProfile", "true/cooking");
    await check("back from away via tray", "q('#scene').dataset.mode", "focus");
    await devMenu();
    await check("dev menu", "menuButtons()", [
      "‹ 返回主選單", "喝水提醒", "走動提醒", "同時提醒", "下一個休息動作", "遊戲變化動作",
      "波姆 · 打遊戲", "波姆 · 靠椅放空", "波姆 · 紙飛機", "波姆 · 伸懶腰", "波姆 · 煎焦了",
      "暫離 · 預設", "暫離 · 洗澡", "暫離 · 吃飯", "暫離 · 煮飯", "暫離 · 如廁", "暫離 · 開會中",
      "強制專注", "強制休息",
    ]);
    await check("following is switched in 設定, not the dev menu", "menuButtons().some((b) => b.includes('跟隨'))", false);
    await check("遊戲變化動作 only while 遊戲中", "[...document.querySelectorAll('#context-menu button')].find((b) => b.textContent === '遊戲變化動作').disabled", true);
    await js("clickMenu('喝水提醒')"); await sleep(300);
    await check("water reminder preview", "q('#scene').dataset.reminding + '/' + q('#speech').textContent", "true/喝口水吧！");
    await check("計時 still shows the reminder's text", "q('#scene').dataset.info + '/' + shown('#speech')", "timer/true");
    await js("q('#scene').dataset.info = 'minimal'"); await sleep(400);
    await check("極簡 still shows the reminder's text", "shown('#speech')", true);
    await js("q('#scene').dataset.info = 'timer'");
    await devMenu("強制專注"); await sleep(1200);
    await check("force focus in cycle", "q('#scene').dataset.mode + '/' + q('#scene').dataset.reminding", "focus/false");
    await devMenu("暫離 · 吃飯"); await sleep(1500);
    await check("eating scene preview", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayProfile", "away/eating");
    await check("eating scene drawn", canvasDrawn("#away-story-frame", 1000), true);
    await js("rightClick()"); await sleep(300);
    await check("eating returns even mid-loop", "q('#scene').dataset.awayReturning + '/' + q('#scene').dataset.awayProfile", "true/eating");
    await js("rightClick()");
    // The return is 1.9 s; a second right click ends it well before that.
    await check("a second right click skips the rest, and the saved profile is back", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayProfile", "focus/toilet", 700);

    // Following the pomodoro app, with its events as lib.rs passes them on.
    const pomodoro = (state, extra = {}) => js(`emitTauri('pomodoro-state', ${JSON.stringify({
      type: "state", state, remainingMs: 1_500_000, totalMs: 3_000_000, away: null, idlePaused: false, ...extra,
    })})`);
    await pomodoro("shortBreak"); await sleep(200);
    await check("a state before the link is ignored (the pet's own cycle still shows)", "q('#state-name').textContent", "專注中");
    await js("emitTauri('pomodoro-link', 'connected')");
    await pomodoro("paused"); await sleep(300);
    await check("following: the pomodoro app's pause and its time", "q('#state-name').textContent + '/' + q('#cycle-timer').textContent + '/' + q('#cycle-timer').hidden", "暫停中/25:00/false");
    await js("rightClick()"); await sleep(300);
    await check("following: the pet's own cycle and away are off, and say why",
      "[...document.querySelectorAll('#context-menu button')].filter((b) => b.disabled).map((b) => b.textContent).join(',')",
      "開始循環正在跟著番茄鐘,暫離 ›正在跟著番茄鐘");
    await check("following: no 狀態 menu", "menuButtons().includes('狀態 ›')", false);
    await js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await sleep(200);
    await pomodoro("focus"); await sleep(300);
    await openSettings("notices");
    await check("following: notices remain editable in focus", "q('#away-settings').open && !q('#settings-home').open", true);
    await js("q('#notice-input-eating').value = '🍅'.repeat(21); q('#notice-input-eating').dispatchEvent(new Event('input'))");
    await check("notice limit counts characters, not UTF-16 units", "q('#notice-input-eating').value", "🍅".repeat(20));
    await js("q('#away-message-input').value = '  '; q('#notice-input-eating').value = ''; q('#away-settings-form').requestSubmit()");
    await check("blank entries restore defaults", "localStorage.getItem('pomo-chibi.away-message.v1') + '/' + localStorage.getItem('pomo-chibi.away-notices.v1')", "主人暫離中/null");
    await openSettings("notices");
    await js("q('#away-message-input').value = '<b>去取書</b>'; q('#notice-input-eating').value = '吃麵中'; q('#away-settings-form').requestSubmit()");
    await check("following: saving leaves focus and the selected scene intact", "q('#state-name').textContent + '/' + q('#scene').dataset.mode + '/' + localStorage.getItem('pomo-chibi.away-profile.v1')", "專注中/focus/toilet");
    await pomodoro("longBreak", { remainingMs: 600_000 }); await sleep(300);
    await check("following: a long break", "q('#state-name').textContent + '/' + q('#scene').dataset.mode + '/' + q('#cycle-timer').textContent", "長休息/rest/10:00");

    // Away while following: the reason's scene full screen, put away by Esc.
    const awayFor = (reason, timeUp = false, extra = {}) => pomodoro("away", { away: { reason, timeUp }, remainingMs: 600_000, totalMs: 600_000, ...extra });
    const pet = "q('#state-name').textContent + '/' + q('#scene').dataset.mode + '/' + q('#pet-canvas').getAttribute('aria-label')";
    await js("window.__fill = CanvasRenderingContext2D.prototype.fillText; window.__mealDrawn = false; CanvasRenderingContext2D.prototype.fillText = function(...args) { if (args[0] === '吃麵中') window.__mealDrawn = true; return window.__fill.apply(this, args); }");
    await awayFor("meal");
    await waitFor("q('#scene').dataset.mode === 'away' && q('#scene').dataset.transitioning !== 'true'", 15000);
    await check("following: away shows the meal scene full screen, with how to put it away",
      "q('#scene').dataset.awayProfile + '/' + q('.away-hint').textContent", "eating/按右鍵或 Esc 收起畫面，再到番茄鐘按「我回來了」");
    await check("following: the scene is drawn", canvasDrawn("#away-story-frame", 1000), true);
    await check("following: meal draws the saved notice", "window.__mealDrawn", true, 6000);
    await js("CanvasRenderingContext2D.prototype.fillText = window.__fill; delete window.__fill");
    await key("a", "KeyA", 65); await sleep(300);
    await check("following: input does not end away", "q('#scene').dataset.mode", "away");
    await escape(); await sleep(800);
    await check("following: Esc puts the scene away; the pet waits on the desktop", pet, "暫離中/rest/等主人回來的小精靈");
    await check("following: the saved scene is untouched", "q('#scene').dataset.awayProfile", "toilet");
    await awayFor("meal", true, { remainingMs: 0 }); await sleep(300);
    await check("following: time up, it checks the time", pet, "時間到了/rest/看著錶等主人回來的小精靈");
    await awayFor("meal", false, { remainingMs: 300_000, totalMs: 900_000 }); await sleep(300);
    await check("following: more time, waiting again, never full screen", pet, "暫離中/rest/等主人回來的小精靈");
    await pomodoro("focus"); await sleep(300);
    await check("following: back, it waves first", pet, "暫離中/rest/揮手迎接主人回來的小精靈");
    await check("following: then focus", pet, "專注中/focus/專注閱讀中的小精靈", 4000);

    // An explicit other reason uses the local sign as plain text, never HTML.
    await awayFor("other");
    await waitFor("q('#scene').dataset.mode === 'away' && q('#scene').dataset.transitioning !== 'true'", 15000);
    await check("following: custom sign rendered literally", "q('#away-story-message').textContent + '/' + q('#away-story-message').childElementCount", "<b>去取書</b>/0");
    await pomodoro("focus");
    await waitFor("q('#scene').dataset.mode === 'focus'", 6000);

    // Back while the scene is still full screen: its return plays there.
    await awayFor("bathroom");
    await waitFor("q('#scene').dataset.mode === 'away' && q('#scene').dataset.transitioning !== 'true'", 15000);
    await pomodoro("paused"); await sleep(300);
    await check("following: back during the scene, its return plays full screen", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayReturning", "away/true");
    await check("following: then the latest state on the desktop", pet, "暫停中/focus/托腮暫停的小精靈", 5000);

    // The link gone during away: the scene closes.
    await awayFor("shower");
    await waitFor("q('#scene').dataset.mode === 'away' && q('#scene').dataset.transitioning !== 'true'", 15000);
    await js("emitTauri('pomodoro-link', 'searching')"); await sleep(800);
    await check("the link gone during away: back on the desktop, resting", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayReturning", "rest/false");
    await check("the link gone: the pet rests on its own, without its old cycle", "q('#state-name').textContent + '/' + q('#cycle-timer').hidden", "休息中/true");
    await js("rightClick()"); await sleep(300);
    await check("the menu is the pet's own again", "menuButtons().slice(0, 3).join(',')", "開始循環,狀態 ›,暫離 ›");
    await js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");

    // Asked to quit, a pet the user started only stops following.
    await js("emitTauri('pomodoro-link', 'connected')");
    await pomodoro("focus"); await sleep(300);
    const switches = () => js("window.__cmds.filter((c) => c === 'set_pomodoro_follow').length");
    const before = await switches();
    await js("emitTauri('pomodoro-quit'); emitTauri('pomodoro-link', 'off')"); await sleep(500);
    await check("asked to quit, a pet started by the user stays, on its own",
      "q('#state-name').textContent + '/' + window.__cmds.includes('quit_app')", "休息中/false");
    await check("…and following is switched off for this run", `${await switches()} - ${before}`, 1);

    // 設定 › 番茄鐘整合 says so, and follows the link while open.
    const pomodoroPage = "q('#pomodoro-follow').checked + '/' + q('#pomodoro-status').textContent + '/' + (q('#pomodoro-note').hidden ? '' : q('#pomodoro-note').textContent.slice(0, 12))";
    await openSettings("pomodoro");
    await check("番茄鐘整合: the saved switch, the link, and that this run stopped", pomodoroPage, "false/已關閉/番茄鐘關掉了桌面小精靈，");
    await check("番茄鐘整合 takes all input", "lastIgnore()", false);
    await js("emitTauri('pomodoro-asked')"); await sleep(200);
    await check("started again by the pomodoro app, it follows again", `${await switches()} - ${before}`, 2);
    await js("emitTauri('pomodoro-link', 'searching')"); await sleep(200);
    await check("the open page follows the link and the pomodoro app's ask", pomodoroPage, "false/等待番茄鐘啟動/番茄鐘要求跟隨：這次會跟");
    // Off on the switch, but the pomodoro app asked: it keeps following this run.
    await js("q('#pomodoro-settings-form').requestSubmit()"); await sleep(200);
    await check("saving without a change switches nothing", `${await switches()} - ${before}`, 2);
    await openSettings("pomodoro");
    await js("q('#pomodoro-follow').click(); q('#pomodoro-settings-form').requestSubmit()"); await sleep(200);
    await check("turned on and saved: kept, and following", "localStorage.getItem('pomo-chibi.follow-pomodoro.v1') + '/' + window.__followSent + '/' + q('#pomodoro-settings').open", "on/true/false");
    await openSettings("pomodoro");
    await js("q('#pomodoro-follow').click(); q('#pomodoro-settings-form').requestSubmit()"); await sleep(200);
    await check("turned off while asked: the pomodoro app's ask still holds this run", "localStorage.getItem('pomo-chibi.follow-pomodoro.v1') + '/' + window.__followSent", "null/true");
    await openSettings("pomodoro");
    await js("q('#pomodoro-follow').click(); q('#pomodoro-settings-cancel').click()"); await sleep(300);
    await check("取消 keeps the switch as it was, back on the home page", "localStorage.getItem('pomo-chibi.follow-pomodoro.v1') + '/' + q('#settings-home').open", "null/true");
    await js("q('#settings-home-close').click()"); await sleep(200);
    await js("emitTauri('pomodoro-link', 'off')"); await sleep(200);
  }

  // Started by hand or at sign-in (lib.rs sets pomoLaunch). Each start
  // reloads the page, so this comes after the checks that need a cycle.
  await js("localStorage.setItem('pomo-chibi.startup-intro.v1', 'off')");
  // Simulate fresh launches without forcing a hard reload of every sprite.
  let launchId = 0;
  // Wait for that document's own initialization, never the previous pet.
  const reloadReady = async () => {
    await js("window.__oldPage = true");
    await call("Page.navigate", { url: `http://127.0.0.1:${port}/index.html?launch=${++launchId}` });
    await call("Page.bringToFront");
    const ready = await waitFor("!window.__oldPage && document.readyState !== 'loading' && window.__cmds?.includes('pomodoro_link_status')", 10000);
    if (!ready) throw new Error(name + ": the new app did not initialize after reload");
    await js(PAGE_HELPERS);
  };
  const relaunch = async (kind) => {
    await js(kind ? `sessionStorage.setItem('__launch', '${kind}')` : "sessionStorage.removeItem('__launch')");
    await reloadReady();
  };
  await relaunch("launch");
  await check("turned off: started by hand, the pet shows at once", `${introState} + '/' + (petPixels() > 500)`, "none/true/1/true");
  await js("localStorage.removeItem('pomo-chibi.startup-intro.v1')");
  await relaunch("launch");
  await check("started by hand: the animation plays where the pet stands", `${introState} + '/' + q('#startup-intro').getBoundingClientRect().width`, "playing/false/0/320");
  await check("its logo stands on the pet's feet", "Math.round(q('#startup-intro').getBoundingClientRect().top + 141) === Math.round(q('#pet-canvas').getBoundingClientRect().bottom)", true);
  await js("setCursor(centre('#startup-intro'))"); await sleep(400);
  await check("the animation takes the click", "lastIgnore()", false);
  await mouse("mousePressed", JSON.parse(await js("JSON.stringify(centre('#startup-intro'))")));
  await mouse("mouseReleased", JSON.parse(await js("JSON.stringify(centre('#startup-intro'))")));
  await check("one click skips it, without a drag or the menu", `${introState} + '/' + window.__cmds.includes('plugin:window|start_dragging') + '/' + q('#context-menu').hidden`, "none/true/1/false/true", 1500);
  await js("setCursor({ x: 5, y: 5 })"); await sleep(300);
  await relaunch("launch");
  await check("uninterrupted intro starts", introState, "playing/false/0");
  await check("left alone, it ends by itself and the pet comes back", `${introState} + '/' + (petPixels() > 500)`, "none/true/1/true", 8000);
  await relaunch("cleared");
  await check("restarted after clearing data: it plays, as on a first start", introState, "playing/false/0");
  await relaunch("update");
  await check("reopened after an update: no animation", introState, "none/true/1");

  // Started by the pomodoro app: it follows at once, and quits when the link is gone.
  await js("sessionStorage.setItem('__withPomodoro', '1')");
  await relaunch(null);
  await check("started by the pomodoro app, it asks to follow", "window.__cmds.includes('set_pomodoro_follow')", true);
  await js("emitTauri('pomodoro-link', 'connected')"); await sleep(200);
  await check("…and stays while linked", "window.__cmds.includes('quit_app')", false);
  await openSettings("pomodoro");
  await check("番茄鐘整合: started by the pomodoro app, it says so", "q('#pomodoro-status').textContent + '/' + q('#pomodoro-note').textContent.slice(0, 9)", "已連線，正在跟隨/這次由番茄鐘啟動：");
  await js("q('#pomodoro-settings-cancel').click()"); await sleep(300);
  await js("q('#settings-home-close').click()"); await sleep(200);
  await js("emitTauri('pomodoro-link', 'searching')");
  const outroState = "(q('#scene').dataset.outro ?? 'none') + '/' + q('#exit-outro').hidden + '/' + getComputedStyle(q('.desktop-stage')).visibility + '/' + window.__cmds.includes('quit_app')";
  await check("the pomodoro app gone, the exit plays in the pet's place", outroState, "playing/false/hidden/false", 2000);
  await check("…as big as the opening, its logo on the pet's feet", "q('#exit-outro').getBoundingClientRect().width + '/' + (Math.round(q('#exit-outro').getBoundingClientRect().top + 141) === Math.round(q('#pet-canvas').getBoundingClientRect().bottom))", "320/true");
  await sleep(2000);
  await check("…and the app quits only once it has played (3 s)", "window.__cmds.includes('quit_app')", false);
  await check("…then it quits", "window.__cmds.includes('quit_app')", true, 2500);
  await relaunch(null);
  await js("emitTauri('pomodoro-quit'); emitTauri('pomodoro-quit'); emitTauri('pomodoro-link', 'off')");
  await check("asked to quit, a pet the pomodoro app started plays the exit", outroState, "playing/false/hidden/false", 2000);
  await check("…and quits, once", "window.__cmds.filter((c) => c === 'quit_app').length", 1, 4500);
  await sleep(500);
  await check("…not twice", "window.__cmds.filter((c) => c === 'quit_app').length", 1);
  // Hidden in the tray, nobody would see it: it quits at once.
  await relaunch(null);
  await js("rightClick()"); await sleep(300);
  await js("clickMenu('隱藏小精靈')"); await sleep(500);
  await js("emitTauri('pomodoro-quit')");
  await check("hidden, it quits without the exit", "(q('#scene').dataset.outro ?? 'none') + '/' + window.__cmds.includes('quit_app')", "none/true", 500);
  await js("sessionStorage.removeItem('__withPomodoro')");
  await relaunch(null);

  // Clear all data.
  await openSettings();
  await check("home names the version", "q('#app-version').textContent", name === "dev" ? `PomoChibi ${VERSION}（開發版）` : `PomoChibi ${VERSION}`);
  await check("privacy settings in list and policy in footer", "[q('.settings-home-options [data-settings-page=privacy]').textContent,q('#settings-home .dialog-actions #open-policy').textContent]", ["隱私權設定","隱私權"]);
  const grantsBeforePolicy = await js("JSON.stringify(localStorage)");
  const policyCalls = "window.__cmds.filter(c=>c==='open_privacy_policy').length";
  const previousCalls = await js(policyCalls);
  await js("window.__policyFail=true;q('#open-policy').click()");
  await check("failed policy open shows an error and allows retry", "!q('#policy-error').hidden && !q('#open-policy').disabled",true);
  await js("window.__policyFail=false;q('#open-policy').click();q('#open-policy').click()");
  await check("one separate window request per click, even on a double click",policyCalls,previousCalls+2);
  await check("policy never opens the settings form", "!q('#privacy-settings').open && q('#policy-error').hidden",true);
  await check("reading the policy leaves saved choices alone", "JSON.stringify(localStorage)",grantsBeforePolicy);

  // 解除安裝: a confirmation, then the app opens the uninstaller and quits.
  await js("q('[data-settings-page=uninstall]').click()"); await sleep(400);
  await check("uninstall page opens on cancel and takes all input", "q('#uninstall').open + '/' + document.activeElement.id + '/' + lastIgnore()", "true/uninstall-cancel/false");
  if (name === "dev") {
    await check("a developer build cannot uninstall", "q('#uninstall-confirm').disabled + '/' + q('#uninstall-confirm').textContent", "true/開發版不能解除安裝");
  } else {
    await js("window.__uninstallError = '找不到解除安裝程式'; q('#uninstall-confirm').click()"); await sleep(300);
    await check("if it cannot open the uninstaller, it says why and stays", "q('#uninstall').open + '/' + q('#uninstall-error').hidden + '/' + q('#uninstall-error').textContent + '/' + q('#uninstall-confirm').disabled", "true/false/找不到解除安裝程式/false");
    await js("window.__uninstallError = undefined; q('#uninstall-confirm').click()"); await sleep(300);
    await check("關閉並解除安裝 asks the app to open the uninstaller", "window.__cmds.filter((c) => c === 'uninstall').length + '/' + q('#uninstall-confirm').disabled", "2/true");
  }
  await js("q('#uninstall-cancel').click()"); await sleep(400);
  await check("cancel goes back to home", "q('#uninstall').open + '/' + q('#settings-home').open", "false/true");

  // 更新: a check now, what it found, and the startup check's setting.
  await js("q('[data-settings-page=update]').click()"); await sleep(400);
  await check("update page names the version, and checks at startup by default", "q('#update-settings').open + '/' + q('#update-current').textContent + '/' + q('#update-auto-check').checked", `true/目前版本：${VERSION}/true`);
  await check("update page takes all input", "lastIgnore()", false);
  await js("q('#update-check').click()"); await sleep(300);
  await check("no update: the latest version", "q('#update-status').textContent + '/' + q('#update-found').hidden + '/' + window.__cmds.includes('plugin:updater|check')", "目前已是最新版本。/true/true");
  await js("window.__update = { rid: 7, currentVersion: '" + VERSION + "', version: '9.0.0', body: '修正與新動作' }; q('#update-check').click()"); await sleep(300);
  await check("a new version shows its notes", "q('#update-found').hidden + '/' + q('#update-notes').textContent + '/' + q('#update-status').textContent.startsWith('有新版本 9.0.0')", "false/修正與新動作/true");
  if (name === "dev") {
    await check("a developer build cannot install", "q('#update-install').disabled + '/' + q('#update-install').textContent", "true/開發版不能安裝更新");
  } else {
    await js("q('#update-install').click()"); await sleep(300);
    await check("installing downloads through the plugin, with the buttons off", "window.__cmds.includes('plugin:updater|download_and_install') + '/' + q('#update-status').textContent + '/' + q('#update-install').disabled + '/' + q('#update-check').disabled", "true/正在下載新版本…/true/true");
    await check("installing says so in the bubble", "q('#scene').dataset.notice + '/' + q('#speech').textContent", "true/正在下載 9.0.0，完成後會開啟安裝程式。");
  }
  await js("window.__update = null; q('#update-auto-check').click(); q('#update-settings-form').requestSubmit()"); await sleep(300);
  await check("saving turns the startup check off and closes the settings", "q('#update-settings').open + '/' + q('#settings-home').open + '/' + localStorage.getItem('pomo-chibi.update-check.v1')", "false/false/off");
  await js("localStorage.setItem('pomo-chibi.playback-consent.v1', '0:both')");
  await openSettings();
  await js("q('[data-settings-page=clear-data]').click()"); await sleep(400);
  await check("clear dialog opens on cancel", "q('#clear-data').open + '/' + (document.activeElement && document.activeElement.id)", "true/clear-data-cancel");
  await check("clear dialog takes all input", "lastIgnore()", false);
  await js("q('#clear-data-cancel').click()"); await sleep(300);
  await check("cancel keeps playback consent", grants, "0:both");
  await check("cancel keeps the data and goes back to home", "q('#clear-data').open + '/' + q('#settings-home').open + '/' + (localStorage.length > 0)", "false/true/true");
  await js("q('[data-settings-page=clear-data]').click()"); await sleep(400);
  await js("localStorage.setItem('pomo-chibi.pet-size.v1', '160'); localStorage.setItem('pomo-chibi.info-mode.v1', 'minimal')");
  await js("q('#clear-data-confirm').click()"); await sleep(2000);
  await js(PAGE_HELPERS);
  await check("clearing returns the pet to the standard size", "q('#pet-canvas').getBoundingClientRect().width + '/' + localStorage.getItem('pomo-chibi.pet-size.v1')", "128/null");
  await check("clearing returns to 計時", "q('#scene').dataset.info + '/' + localStorage.getItem('pomo-chibi.info-mode.v1')", "timer/null");
  await check("clearing removes playback consent", grants, null);
  await check("clearing removes the notices of your own", "localStorage.getItem('pomo-chibi.away-notices.v1')", null);
  await check("confirm asks to clear, then the page starts over", "sessionStorage.getItem('__cleared') + '/' + q('#scene').dataset.mode + '/' + q('#clear-data').open + '/' + q('#away-message').textContent + '/' + localStorage.getItem('pomo-chibi.away-message.v1')", "1/rest/false/主人暫離中/null");
  await js("localStorage.clear()");

  if (name === "release") {
    // Reduced motion: away skips the storyboard and holds one frame.
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await js("sessionStorage.setItem('__launch', 'launch')");
    await reloadReady();
    await check("reduced motion: started by hand, the pet shows at once", "(q('#scene').dataset.intro ?? 'none') + '/' + q('#startup-intro').hidden", "none/true");
    await js("sessionStorage.setItem('__withPomodoro', '1')");
    await reloadReady();
    await js("emitTauri('pomodoro-quit')");
    await check("reduced motion: asked to quit, it quits without the exit", "(q('#scene').dataset.outro ?? 'none') + '/' + window.__cmds.includes('quit_app')", "none/true", 500);
    await js("sessionStorage.removeItem('__withPomodoro')");
    await reloadReady();
    await js("sessionStorage.removeItem('__launch')");
    const awayFrameHash = "(() => { const c = q('#away-story-frame'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0; return h; })()";
    const stillFor = `(async () => { const seen = new Set(); for (let i = 0; i < 15; i++) { seen.add(${awayFrameHash}); await new Promise((r) => setTimeout(r, 100)); } return seen.size; })()`;
    await js("rightClick()"); await sleep(300);
    await js("clickAway()"); await sleep(1500);
    await check("reduced motion: away holds the sign at once", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayStorySign + '/' + q('#away-story-message').textContent", "away/true/主人暫離中");
    await check("reduced motion: the sign does not move", stillFor, 1);
    await escape(); await sleep(800);
    await check("reduced motion: no return animation", "q('#scene').dataset.mode + '/' + (q('#scene').dataset.awayReturning === 'true')", "rest/false", 300);
    await js("rightClick()"); await sleep(300);
    await js("clickAway('bathing')"); await sleep(1500);
    await check("reduced motion: bathing holds one drawn frame", `q('#scene').dataset.mode + '/' + (${canvasDrawn("#away-story-frame", 1000)})`, "away/true");
    await check("reduced motion: bathing does not move", stillFor, 1);
    // Turning the setting off while away starts the scene at once.
    await call("Emulation.setEmulatedMedia", { features: [] });
    await check("motion back on: bathing plays again without leaving away", `${stillFor}.then((n) => n > 1)`, true);
    await escape(); await sleep(800);
    await check("bath plays its return full screen", "q('#scene').dataset.mode + '/' + q('#scene').dataset.awayReturning", "away/true");
    await waitFor("q('#scene').dataset.mode !== 'away'");
    // The same on the desktop.
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await check("reduced motion turned on: the pet stops", "petVariety(2000)", 1);
    await call("Emulation.setEmulatedMedia", { features: [] });
    await check("motion back on: the pet moves again without a state change", "petVariety(3000).then((n) => n > 1)", true);
    await js("localStorage.clear()");
  }
}

// --- Run --------------------------------------------------------------------

const targets = [
  { name: "release", dir: join(work, "release"), development: false },
  { name: "dev", dir: join(work, "dev"), development: true },
];
let edge = null;
const servers = [];
try {
  for (const target of targets) build(target.dir, target.development);
  edge = await launchEdge();
  await edge.call("Runtime.enable");
  await edge.call("Emulation.setDeviceMetricsOverride", { width: 320, height: 280, deviceScaleFactor: 1, mobile: false });
  for (const target of targets) {
    const served = await serve(target.dir);
    servers.push(served);
    await runPage(edge.call, served.port, target.name);
    const { requests, problems } = served.log;
    const count = (path) => requests.filter((request) => request === path).length;
    // index.html preloads these; each must be fetched once per page load, not again by the code.
    const pageLoads = count("/index.html");
    const loads = `${count("/packs/ryder/manifest.json")}/${count("/packs/ryder/rest/00.png")}`;
    const ok = loads === `${pageLoads}/${pageLoads}`;
    console.log(`${ok ? "ok  " : "FAIL"} ${target.name}: manifest and first frame each loaded once per page load -> ${loads} for ${pageLoads} loads`);
    if (!ok) failures.push(`${target.name}: preloads fetched again`);
    for (const problem of problems) console.log(`FAIL ${target.name}: ${problem}`);
    if (problems.length > 0) failures.push(`${target.name}: ${problems.length} page errors or missing files`);
  }
} finally {
  await edge?.close();
  for (const { server } of servers) server.close();
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch (error) {
    // Not a failed check: only a leftover temporary folder.
    console.warn(`Could not delete the temporary folder ${work} (${error.code}); it can be deleted by hand.`);
  }
}

console.log(failures.length === 0 ? "\nAll interface checks passed." : `\n${failures.length} failed:\n- ${failures.join("\n- ")}`);
process.exitCode = failures.length === 0 ? 0 : 1;
