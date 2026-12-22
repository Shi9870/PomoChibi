import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

// 設定 shows package.json's version; the installer and Windows use tauri.conf.json's.
test("the version on screen is the version that gets installed", () => {
  const shown = read("../package.json").version;
  // A release (0.1.0) or a pre-release (0.1.0-beta.1), which NSIS and the updater accept.
  assert.match(shown, /^\d+\.\d+\.\d+(-(alpha|beta|rc)\.\d+)?$/);
  assert.equal(read("../src-tauri/tauri.conf.json").version, shown);
  const cargo = readFileSync(new URL("../src-tauri/Cargo.toml", import.meta.url), "utf8");
  assert.equal(cargo.match(/^version = "(.+)"$/m)[1], shown);
});
