# updates

這個分支只放 `latest.json`，給已安裝的 PomoChibi 檢查更新用（「設定 → 更新」）。程式從
`https://raw.githubusercontent.com/Shi9870/PomoChibi/updates/latest.json` 讀取。

- 只在 GitHub Release 的安裝檔上傳完成後才更新 `latest.json`。
- `latest.json` 用 `node scripts/make-latest-json.mjs 說明檔.txt` 產生（在主分支）。
- 不要放其他檔案，也不要合併到主分支。
