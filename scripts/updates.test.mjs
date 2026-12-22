import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AUTO_CHECK_KEY, autoCheckEnabled, createUpdates, saveAutoCheck, statusText } from "../src/updates.ts";

function storage(values = {}) {
  const map = new Map(Object.entries(values));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

function fixture({ result = null, fails = false, installFails = false, development = false } = {}) {
  const notices = [];
  const progress = [];
  let checks = 0;
  let installs = 0;
  const update = result && {
    version: result,
    notes: "修正",
    async install(onProgress) {
      installs += 1;
      onProgress(null);
      onProgress(0.5);
      progress.push("done");
      if (installFails) throw new Error("signature");
    },
  };
  const updates = createUpdates({
    currentVersion: "0.1.0-beta.1",
    development,
    async check() {
      checks += 1;
      if (fails) throw new Error("offline");
      return update;
    },
    notify: (text) => notices.push(text),
  });
  return { updates, notices, progress, get checks() { return checks; }, get installs() { return installs; } };
}

test("the automatic check is on until the user turns it off", () => {
  globalThis.localStorage = storage();
  assert.equal(autoCheckEnabled(), true);
  saveAutoCheck(false);
  assert.equal(localStorage.getItem(AUTO_CHECK_KEY), "off");
  assert.equal(autoCheckEnabled(), false);
  saveAutoCheck(true);
  assert.equal(localStorage.getItem(AUTO_CHECK_KEY), null);
  assert.equal(autoCheckEnabled(), true);
});

test("a check reports the latest version, a new one, or a failure", async () => {
  globalThis.localStorage = storage();
  assert.equal((await fixture().updates.checkNow()).kind, "latest");
  const found = await fixture({ result: "0.1.0-beta.2" }).updates.checkNow();
  assert.equal(found.kind, "available");
  assert.match(statusText(found), /0\.1\.0-beta\.2/);
  const failed = await fixture({ fails: true }).updates.checkNow();
  assert.equal(failed.kind, "failed");
  assert.match(statusText(failed), /網路/);
});

test("a check already running is not repeated", async () => {
  globalThis.localStorage = storage();
  const f = fixture();
  await Promise.all([f.updates.checkNow(), f.updates.checkNow()]);
  assert.equal(f.checks, 1);
});

test("the startup check only speaks when a new version is out", async () => {
  globalThis.localStorage = storage();
  const quiet = fixture();
  await quiet.updates.checkAtStartup();
  assert.equal(quiet.checks, 1);
  assert.deepEqual(quiet.notices, []);

  const offline = fixture({ fails: true });
  await offline.updates.checkAtStartup();
  assert.deepEqual(offline.notices, []);

  const found = fixture({ result: "0.1.0-beta.2" });
  await found.updates.checkAtStartup();
  assert.equal(found.notices.length, 1);
  assert.match(found.notices[0], /0\.1\.0-beta\.2.*設定 › 更新/);
});

test("no startup check when turned off, or in a developer build", async () => {
  globalThis.localStorage = storage({ [AUTO_CHECK_KEY]: "off" });
  const off = fixture({ result: "0.1.0-beta.2" });
  await off.updates.checkAtStartup();
  assert.equal(off.checks, 0);

  globalThis.localStorage = storage();
  const dev = fixture({ result: "0.1.0-beta.2", development: true });
  await dev.updates.checkAtStartup();
  assert.equal(dev.checks, 0);
});

test("installing shows progress, and a failure can be tried again", async () => {
  globalThis.localStorage = storage();
  const f = fixture({ result: "0.1.0-beta.2", installFails: true });
  const seen = [];
  f.updates.onChange((state) => seen.push(statusText(state)));
  await f.updates.checkNow();
  await f.updates.install();
  assert.ok(seen.includes("正在下載新版本…"));
  assert.ok(seen.includes("正在下載新版本… 50%"));
  assert.equal(f.updates.state.kind, "install-failed");
  assert.match(f.notices.at(-1), /更新失敗/);
  await f.updates.install();
  assert.equal(f.installs, 2);
});

test("nothing installs without a found update, or in a developer build", async () => {
  globalThis.localStorage = storage();
  const none = fixture();
  await none.updates.install();
  assert.equal(none.installs, 0);

  const dev = fixture({ result: "0.1.0-beta.2", development: true });
  await dev.updates.checkNow();
  await dev.updates.install();
  assert.equal(dev.installs, 0);
});

test("updates are signed and come from the project's update branch", () => {
  const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  const updater = config.plugins.updater;
  assert.equal(config.bundle.createUpdaterArtifacts, true);
  // Only the public key belongs in the repository.
  assert.match(Buffer.from(updater.pubkey, "base64").toString(), /^untrusted comment: minisign public key/);
  assert.deepEqual(updater.endpoints, ["https://raw.githubusercontent.com/Shi9870/PomoChibi/updates/latest.json"]);
  // The installer's own pages show, so nothing installs unseen.
  assert.equal(updater.windows.installMode, "basicUi");
});

test("latest.json names the release's installer and carries its signature", async () => {
  const { installerName, latestJson } = await import("./make-latest-json.mjs");
  const json = latestJson({ version: "0.1.0-beta.2", notes: " 修正\n", signature: "dW50cnVzdGVk\n", date: new Date("2026-12-22T12:00:00.123Z") });
  assert.deepEqual(json, {
    version: "0.1.0-beta.2",
    notes: "修正",
    pub_date: "2026-12-22T12:00:00Z",
    platforms: {
      "windows-x86_64": { signature: "dW50cnVzdGVk", url: "https://github.com/Shi9870/PomoChibi/releases/download/v0.1.0-beta.2/PomoChibi_0.1.0-beta.2_x64-setup.exe" },
      "windows-x86_64-nsis": { signature: "dW50cnVzdGVk", url: "https://github.com/Shi9870/PomoChibi/releases/download/v0.1.0-beta.2/PomoChibi_0.1.0-beta.2_x64-setup.exe" },
    },
  });
  assert.equal(installerName("0.1.0-beta.1"), "PomoChibi_0.1.0-beta.1_x64-setup.exe");
  assert.throws(() => latestJson({ version: "beta", notes: "x", signature: "a" }), /version/);
  assert.throws(() => latestJson({ version: "0.1.0", notes: "  ", signature: "a" }), /notes/);
  assert.throws(() => latestJson({ version: "0.1.0", notes: "x", signature: "untrusted comment: x" }), /signature/);
});
