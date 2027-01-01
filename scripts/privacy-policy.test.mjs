import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("the complete privacy policy is an offline, read-only document", () => {
  const page = read("public/privacy.html");
  assert.doesNotMatch(page, /<(?:script|form|input|label|button|select|textarea|summary|details|iframe|a|link|img)\b|\s(?:contenteditable|hidden|src|href)\b/i);
  assert.match(page, /default-src 'none'/);
  for (const topic of ["自動暫離與喚回", "游標與視窗", "讀取播放狀態", "讀取歌曲資訊", "讀取媒體封面", "番茄鐘整合", "連網與更新", "本機資料", "解除安裝", "適用範圍與回報"]) {
    assert.ok(page.includes(topic), topic);
  }
  assert.deepEqual(JSON.parse(read("src-tauri/capabilities/default.json")).windows, ["main"]);
});

test("privacy is a document, privacy settings are a separate menu item", () => {
  const app = read("index.html");
  assert.match(app, /data-settings-page="privacy">隱私權設定<\/button>/);
  assert.match(app, /id="open-policy"[^>]*>隱私權<\/button>/);
  assert.doesNotMatch(app, /id="(?:privacy-guide|jump-guide|album-privacy|idle-note|playback-art-note)"/);
  const permissions = app.match(/<form id="privacy-settings-form">[\s\S]*?<\/form>/)[0];
  assert.doesNotMatch(permissions, /<p(?![^>]*\bhidden\b)/);
  assert.match(app, /請先同意讀取媒體封面。未同意時沿用原本的風景。/);
});
