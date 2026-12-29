# PomoChibi 桌面小精靈

PomoChibi 是 Windows 11 的像素桌面夥伴。讀書時，Ryder 會坐在桌前，波姆趴在他頭上打盹。休息時，波姆會咬住紙飛機飛走，讓 Ryder 在後面追。牠也會跟著喝水、伸懶腰和起身走動。可以離線使用，也可以只讓角色待在桌角。

![專注讀書](public/packs/ryder/focus/00.png) ![休息時玩遊戲](public/packs/ryder/rest-game/00.png) ![喝水提醒](public/packs/ryder/drink/21.png) ![起身走動](public/packs/ryder/walk-loop/14.png)

[使用指南](USER_GUIDE.md) · [隱私使用須知](PRIVACY.md) · [變更記錄](CHANGELOG.md) · [安全問題回報](SECURITY.md)

## 第一次使用

PomoChibi **0.1.0** 適用於 Windows 11 x64，需要 WebView2 Runtime。從 [GitHub 發布頁](https://github.com/Shi9870/PomoChibi/releases) 下載 `PomoChibi_0.1.0_x64-setup.exe`，安裝後從開始功能表開啟。已安裝 Beta 2 的使用者可從「設定 → 更新」升級，不用先移除舊版。

1. **擺好角色**　拖曳到喜歡的位置。所有操作都在角色身上的右鍵選單。
2. **開始專注**　右鍵選「開始循環」，先專注 50 分鐘，再休息 10 分鐘，自動交替。再按右鍵選「停止循環」回到休息。時長在「設定 → 專注／休息循環」調整。
3. **暫時離開**　右鍵選「暫離 ›」，從旁邊跳出的清單選情境，會暫停倒數並在主螢幕顯示暫離情境。回來時按右鍵或 Esc。暫離畫面無法鎖定電腦。

提醒與自動暫離預設關閉，均可從右鍵「設定」開啟。角色大小和平時顯示的資訊可在「設定 → 外觀」調整。有用番茄鐘（Study Assistant）的話，可以讓小精靈跟著它，或由它啟動，見[跟著番茄鐘](USER_GUIDE.md#跟著番茄鐘)。[安裝、操作與移除步驟](USER_GUIDE.md)包含重裝時如何保留設定。

## 從原始碼執行

專案使用 Tauri 2、Rust、TypeScript 與 Vite。請準備 Windows 11、Rustup、MSVC Build Tools，以及放在 `.tools/node` 的 Windows Node.js（目前使用 26.15.0）。`.tools` 不納入 Git。

在專案根目錄開啟 PowerShell。每次開新終端機請先執行第一行，讓 npm 快取、Cargo 套件與編譯產物留在專案內。第一次設定或鎖定檔變更時才需要執行 `npm ci`。

```powershell
. .\scripts\activate.ps1
npm ci
npm run tauri dev
```

`npm run tauri dev` 會自行啟動 Vite。若先前已執行 `npm run dev`，請在原本的終端機按 Ctrl+C 結束它，以免 1430 連接埠被占用。開發版用 1430 而不是 Tauri 慣用的 1420，所以可以和番茄鐘的開發版同時執行。

**資料隔離**　開發版使用自己的識別碼 `com.pomochibi.desktop.dev`，資料放在 `%LOCALAPPDATA%\com.pomochibi.desktop.dev`，可以和安裝版同時執行，各自只允許一個。要測試安裝、更新或解除安裝，請使用下方的 PomoChibi-Test 安裝檔，資料會放在 `%LOCALAPPDATA%\com.pomochibi.installtest`。

### 開發版快速測試

執行 `npm run tauri dev` 後，右鍵點擊小精靈，選擇「開發測試」。正式版不提供這個選單。

- 「喝水提醒」、「走動提醒」、「同時提醒」可立即試播，包含計時中的專注時段。試播不改動提醒排程。
- 休息時可按「波姆 · 紙飛機」或「波姆 · 伸懶腰」直接播放雙角色動作。「波姆 · 煎焦了」立即試播煮飯失手一輪，接著正常煎蛋，不改已儲存的暫離情境。跟隨番茄鐘時，這三項捷徑都會停用。
- 五個暫離選項只套用一次，會先全螢幕播完對應的回程動畫再回到桌面，保留原本儲存的情境。
- 「強制專注」和「強制休息」在循環中會提前結束目前時段，依設定開始下一時段。選擇相同狀態會保留剩餘時間。沒有循環時，「強制專注」會開始循環。
- 休息中可按「下一個休息動作」。播放提醒或系統啟用減少動態效果時，這個選項會停用。
- 「遊戲中」可按「遊戲變化動作」，在這一輪遊戲播完後馬上插入一段變化動作，不必等 20–60 秒。

**和番茄鐘一起測試**　跟隨在「設定 → 番茄鐘整合」打開。要模擬由番茄鐘啟動，先用 `npm run tauri dev` 建置一次並關掉，在一個終端機執行 `npm run dev`，再在另一個終端機執行 `.tools\cargo-target\debug\pomo-chibi.exe --with-pomodoro`。這樣啟動的小精靈在番茄鐘結束、關掉「桌面小精靈」或撤回同意時，會播完退場動畫後關閉。

### 自動測試

```powershell
npm test         # 狀態、計時、提醒、素材包等邏輯
npm run test:ui  # 介面：點擊穿透、選單、設定導覽、外觀、暫離、清除資料
```

`npm run test:ui` 會分別建置正式版與開發版的頁面，以模擬的 Tauri 介面在背景的 Microsoft Edge 中操作。視窗從桌面視窗的標準大小（320 × 280）開始，也會模擬調整角色大小後的視窗。電腦空閒時約需 3 分鐘，執行遊戲等吃重程式時會變慢，可能因此失敗。它使用自己的暫存資料夾，不會讀寫實際的設定。Edge 不在預設位置時，請設定 `EDGE_PATH`。

## 建置與驗收安裝檔

啟用專案環境後，在 PowerShell 7 執行以下指令。NSIS 工具與安裝檔分別放在 `.tools/cargo-target/.tauri/` 和 `.tools/cargo-target/release/bundle/nsis/`。

打包會同時為安裝檔產生更新用的簽章（`.sig`），所以要先指定更新簽章私鑰。私鑰放在 `%USERPROFILE%\.tauri\pomochibi-updater.key`，**不可放進專案或傳給別人**；遺失後，已安裝的版本就無法再透過程式內更新。

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE\.tauri\pomochibi-updater.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
# 選用。獨立的測試安裝版，使用 com.pomochibi.installtest 和 PomoChibi-Test 捷徑
npx tauri build --config '{"identifier":"com.pomochibi.installtest","productName":"PomoChibi-Test"}'

# 一般版本。以下測試使用這次打包產生的範本
npx tauri build
.\scripts\test-installer.ps1

# 選用。以已安裝的舊版執行檔測試升級，路徑依實際安裝位置調整
.\scripts\test-installer.ps1 -PreviousExe "$env:LOCALAPPDATA\Programs\PomoChibi\pomo-chibi.exe"
```

提供 `-PreviousExe` 時，腳本只會複製舊版執行檔，使用本次的安裝範本建立兩個測試套件，核對升級前後的版本、設定和新版檔案雜湊。它不會啟動小精靈或修改既有安裝。

測試腳本用隨機名稱建立暫時的安裝目錄、開始功能表捷徑、登錄項目與測試資料。無介面移除 `/S` 會保留一般設定，只有明確加上 `/DELETEAPPDATA` 才刪除。更新用的 `/UPDATE` 保留整份資料。

## 發佈新版

1. 在 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 和對應的 `package-lock.json`、`src-tauri/Cargo.lock` 使用同一個版本號（測試版用 `0.1.0-beta.2` 這種格式），並更新 `CHANGELOG.md`。`npm test` 會檢查上述版本是否一致。
2. 依上方步驟打包。
3. 在 GitHub 建立標籤為 `v版本號` 的 Release（測試版勾選 **Set as a pre-release**），上傳 `PomoChibi_版本_x64-setup.exe`，檔名不要改。
4. 把要顯示在「設定 → 更新」的說明寫進文字檔，執行 `node scripts/make-latest-json.mjs 說明檔.txt`，產生 `latest.json`。
5. 把 `latest.json` 提交到 `updates` 分支。已安裝的小精靈從 `https://raw.githubusercontent.com/Shi9870/PomoChibi/updates/latest.json` 讀取，GitHub 快取可能延遲幾分鐘。

`latest.json` 只在 Release 的安裝檔上傳完成後才更新，否則使用者會下載失敗。

## 角色素材

內建的 Ryder OC 使用 128 px 像素畫。角色動作、播放順序與影格位置收在 [角色素材清單](public/packs/ryder/manifest.json)，啟動時會載入並檢查。

程式圖示和啟動動畫是 Codex 繪製的像素畫（開發日記的 `角色素材草稿/app-icon-v3`）：

- `src-tauri/icons/` 由該資料夾的 `make-icons.ps1` 產生。16–64 px 用原圖，128 px 以上用 64 px 圖整數倍放大，像素保持清楚。系統匣使用 `tray-16/24/32.png`，依螢幕縮放挑選。
- [啟動動畫](public/intro/startup.apng)是 640 × 384、5 秒、只播一次的 APNG。開啟時依角色大小縮放（標準大小時原圖縮成一半，每格 4 px），播在角色的位置，播完淡出換成角色；程式從安裝程式帶 `--after-update` 開啟（更新後）時不播放，清除資料後自行重啟會播放。
