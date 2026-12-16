# PomoChibi

Windows 11 桌面像素小精靈原型。程式以 Tauri 2、Rust 與 TypeScript/Vite 建置，角色視窗使用透明背景。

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
