import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const vite = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
const tauri = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));

const ports = [...vite.matchAll(/\bport:\s*(\d+)/g)].map((m) => Number(m[1]));
const devPort = Number(new URL(tauri.build.devUrl).port);

test("the window opens the page this project's Vite serves", () => {
  assert.equal(ports[0], devPort);
});

test("the dev build stays off 1420 and 1421, which the pomodoro app's dev build uses", () => {
  assert.equal(ports.length, 2);
  for (const port of ports) assert.ok(port !== 1420 && port !== 1421, `port ${port}`);
  assert.equal(ports[1], ports[0] + 1);
});
