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

小精靈右鍵選單可切換狀態、隱藏或結束程式；Windows 通知區域圖示可重新顯示小精靈。暫離時透明視窗覆蓋主螢幕，滑鼠移動或鍵盤輸入會離開暫離，且觸發喚回的輸入由小精靈視窗接收。

目前是技術原型：角色以 SVG 方塊素材暫代，狀態不會計時或保存；螢幕位置校正以目前 Tauri 顯示器資訊為準。原型完成前不要視為正式發佈版本。