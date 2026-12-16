# PomoChibi

Windows 11 桌面像素小精靈原型。程式以 Tauri 2、Rust 與 TypeScript/Vite 建置，角色視窗使用透明背景。

## Windows 11 安裝與移除

需要 x64 Windows 11 和 Microsoft Edge WebView2 Runtime。從系統匣結束小精靈，再開啟 `PomoChibi_版本_x64-setup.exe`。安裝程式只為目前帳號安裝，位置是 `%LOCALAPPDATA%\Programs\PomoChibi`，之後可從開始功能表啟動。安裝程式不會自動下載執行環境。

- **更新或修復**　直接執行新版或同版安裝檔，會保留設定以及「自動暫離與喚回」的同意狀態。
- **解除安裝**　從系統匣結束程式，開啟 Windows「設定 → 應用程式 → 已安裝的應用程式」，找到 PomoChibi，選「解除安裝」。
  - 預設勾選「同時刪除本機設定與快取」。專注與休息時間、提醒、暫離情境與文字、角色位置及隱私設定都會刪除，無法從程式復原。
  - 取消勾選會保留一般設定，包含自訂暫離文字及閒置門檻。快取仍會清除，重裝後要重新同意才會啟用「自動暫離與喚回」。若先前已在程式內確認「清除所有資料」，該要求仍會執行。

正式安裝版與開發版預設共用 `%LOCALAPPDATA%\com.pomochibi.desktop`。完整清除會一併移除這個資料夾內的開發版 WebView2 資料。要分開驗收，請使用下方的 PomoChibi-Test 安裝檔。

### 建置與驗收安裝檔

啟用專案環境後，在 PowerShell 執行以下指令。NSIS 工具與安裝檔分別放在 `.tools/cargo-target/.tauri/` 和 `.tools/cargo-target/release/bundle/nsis/`。

```powershell
# 選用。獨立的測試安裝版，使用 com.pomochibi.installtest 和 PomoChibi-Test 捷徑
npx tauri build --config '{"identifier":"com.pomochibi.installtest","productName":"PomoChibi-Test"}'

# 一般版本。以下測試使用這次打包產生的範本
npx tauri build
.\scripts\test-installer.ps1
```

測試腳本用隨機名稱建立暫時的安裝目錄、開始功能表捷徑、登錄項目與測試資料。無介面移除 `/S` 會保留一般設定，只有明確加上 `/DELETEAPPDATA` 才刪除。更新用的 `/UPDATE` 保留整份資料。

## 專案隔離

Node.js/npm、npm 套件與快取、Cargo crates 與編譯產物都放在本 repo 的 `.tools` 或專案目錄中。啟用腳本只修改目前 PowerShell 工作階段的環境變數，不會安裝全域 npm/Cargo 套件或改動系統 PATH。Rustup 與 MSVC Build Tools 使用電腦上既有安裝。

初次設定需將 Windows Node runtime 放在 `.tools/node`。目前開發環境已放入 Node 26.15.0 的本機副本；`.tools` 不納入 Git。

## 開發環境

- Windows 11、Rustup 與 MSVC Build Tools。
- PowerShell：

```powershell
. .\scripts\activate.ps1
npm ci
```

## 執行

```powershell
npm run tauri dev
```

右鍵點擊小精靈可切換狀態、隱藏或結束程式。隱藏後可從 Windows 通知區域恢復。

程式開啟時是休息狀態。沒有開始循環時，手動切到專注會依設定的專注時間倒數，時間到自動回到休息；休息沒有時間上限。開始循環時一律從專注開始；專注中停止循環，剩下的時間會繼續倒數。

設定都保存在本機（`%LOCALAPPDATA%\com.pomochibi.desktop`），不會上傳。「設定 › 清除所有資料」會刪除全部設定並重新啟動程式。

在「設定 → 暫離情境」選擇並儲存，再切換至暫離。手動與自動暫離使用相同的情境。

- 預設會播放探頭動畫並舉牌，文字可自訂，最多 20 字。
- 洗澡會在拉上浴簾並貼好「在洗澡非禮勿視」後停留。
- 吃飯和煮飯分別循環播放換碗與煎蛋裝盤，直到結束暫離。

暫離時透明視窗覆蓋主螢幕。右鍵可結束暫離，啟用「自動暫離與喚回」後也可移動滑鼠或按鍵喚回。

### 開發版快速測試

執行 `npm run tauri dev` 後，右鍵點擊小精靈，選擇「開發測試」。正式版不提供這個選單。

- 「喝水提醒」、「走動提醒」、「同時提醒」可立即試播，包含計時中的專注時段。試播不改動提醒排程。
- 四個暫離選項只套用一次，回來後沿用原本儲存的情境。
- 「強制專注」和「強制休息」在循環中會提前結束目前時段，依設定開始下一時段。選擇相同狀態會保留剩餘時間。
- 休息中可按「下一個休息動作」。播放提醒或系統啟用減少動態效果時，這個選項會停用。

## 原型說明

角色使用 Ryder OC 測試素材（128 px 像素畫），依《角色素材包規格》整理成素材包 `public/packs/ryder/`（`manifest.json` 加上影格圖片），啟動時載入並檢查。循環設定會保留，重開程式後需手動開始循環。螢幕位置校正以目前 Tauri 顯示器資訊為準。原型完成前不要視為正式發佈版本。
