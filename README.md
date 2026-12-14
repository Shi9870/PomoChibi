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

在「設定 → 暫離情境」選擇並儲存，再切換至暫離。手動與自動暫離使用相同的情境。

- 預設會播放探頭動畫並舉牌，文字可自訂，最多 20 字。
- 洗澡會在拉上浴簾並貼好「在洗澡非禮勿視」後停留。
- 吃飯和煮飯分別循環播放換碗與煎蛋裝盤，直到結束暫離。

暫離時透明視窗覆蓋主螢幕。右鍵可結束暫離，啟用「自動暫離與喚回」後也可移動滑鼠或按鍵喚回。

目前是技術原型：角色使用 Ryder OC 測試素材（128 px 像素畫，位於 `public/assets/desktop` 與 `public/assets/away`），狀態不會計時或保存；螢幕位置校正以目前 Tauri 顯示器資訊為準。原型完成前不要視為正式發佈版本。