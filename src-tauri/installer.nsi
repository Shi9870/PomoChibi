; Windows 11 / current user. Tauri embeds all application assets in one exe.
Unicode true
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2
RequestExecutionLevel user
SetCompressor /SOLID lzma
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define NAME "{{product_name}}"
!define EXE "{{main_binary_name}}.exe"
!define BUNDLEID "{{bundle_id}}"
!define DATA "$LOCALAPPDATA\${BUNDLEID}"
!define PROFILE "${DATA}\EBWebView"
!define STORE "${PROFILE}\Default\Local Storage"
!define GENERATION "${DATA}\consent-generation"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${NAME}"
!define RUNTIME "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "${NAME}"
OutFile "{{out_file}}"
InstallDir "$LOCALAPPDATA\Programs\${NAME}"
VIProductVersion "{{version_with_build}}"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "FileDescription" "${NAME} 安裝程式"
VIAddVersionKey "FileVersion" "{{version}}"
VIAddVersionKey "LegalCopyright" "{{copyright}}"
!define MUI_ICON "{{tauri_dir}}\icons\icon.ico"
!define MUI_UNICON "{{tauri_dir}}\icons\icon.ico"
!define MUI_WELCOMEPAGE_TITLE "安裝 ${NAME} {{version}}"
!define MUI_WELCOMEPAGE_TEXT "將為目前的 Windows 使用者安裝桌面小精靈，並在開始功能表建立捷徑。下一步可以選擇安裝位置。$\r$\n$\r$\n如已安裝，將在原本的位置直接更新或修復，保留原本的設定與隱私選擇。$\r$\n$\r$\n請先從系統匣結束小精靈，再繼續安裝。"
!insertmacro MUI_PAGE_WELCOME
; The folder is chosen once. Updates and repairs stay where it is.
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipDirectory
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckDirectory
!define MUI_DIRECTORYPAGE_TEXT_TOP "選擇安裝資料夾，之後更新會裝在同一個位置。請選目前帳號可以寫入的資料夾；Program Files 需要系統管理員權限，不能使用。"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION RunApp
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_TEXT "開啟安裝資料夾"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION OpenInstallFolder
!insertmacro MUI_PAGE_FINISH
UninstPage custom un.Options un.ReadOptions
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "TradChinese"

Var Installed

; A new install goes to the chosen folder (InstallDir, or /D= when silent).
; An earlier install is updated or repaired where it is, whatever /D= says.
Function .onInit
  SetShellVarContext current
  SetRegView 64
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
    ${If} ${FileExists} "$0\${EXE}"
      StrCpy $Installed 1
    ${EndIf}
  ${EndIf}
FunctionEnd

Function SkipDirectory
  ${If} $Installed == 1
    Abort
  ${EndIf}
FunctionEnd

; Not a drive's root, and a folder this account can write to. Leaves $R0 at
; 1 when the folder is usable. Creates the folder, as installing would.
Function TestDirectory
  StrCpy $R0 0
  StrLen $1 $INSTDIR
  IntCmp $1 3 done done
  ClearErrors
  CreateDirectory "$INSTDIR"
  FileOpen $0 "$INSTDIR\.pomochibi-write-test" w
  IfErrors done
  FileClose $0
  Delete "$INSTDIR\.pomochibi-write-test"
  StrCpy $R0 1
  done:
FunctionEnd

Function CheckDirectory
  Call TestDirectory
  ${If} $R0 != 1
    MessageBox MB_ICONEXCLAMATION "無法安裝到這個位置。請選擇目前帳號可以寫入的資料夾（不要直接選磁碟根目錄或 Program Files）。"
    Abort
  ${EndIf}
FunctionEnd

; After an update or repair the app opens without its opening animation.
Function RunApp
  ${If} $Installed == 1
    Exec '"$INSTDIR\${EXE}" --after-update'
  ${Else}
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
FunctionEnd

Function OpenInstallFolder
  ExecShell "open" "$INSTDIR"
FunctionEnd

; A running executable cannot be opened for writing. Do not stop processes.
; The in-app update starts this installer just before the app quits, so wait
; up to 5 seconds for it to close before asking.
!macro RequireClosed
  IfFileExists "$INSTDIR\${EXE}" 0 closed
  StrCpy $9 0
  retry:
  ClearErrors
  FileOpen $0 "$INSTDIR\${EXE}" a
  IfErrors 0 opened
    IntOp $9 $9 + 1
    IntCmp $9 10 running 0 running
    Sleep 500
    Goto retry
  running:
    MessageBox MB_ICONEXCLAMATION "請先從系統匣結束 ${NAME}，再試一次。" /SD IDOK
    Abort
  opened:
  FileClose $0
  closed:
!macroend

Section Install
  ; Silent installs skip the folder page: check /D= here too.
  Call TestDirectory
  ${If} $R0 != 1
    MessageBox MB_ICONSTOP "無法安裝到 $INSTDIR，請選擇目前帳號可以寫入的資料夾。" /SD IDOK
    Abort
  ${EndIf}
  !insertmacro RequireClosed
  ; Check the existing runtime without downloading software or requesting elevation.
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\${RUNTIME}" "pv"
  ${If} $0 == ""
    ReadRegStr $0 HKCU "SOFTWARE\${RUNTIME}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    MessageBox MB_ICONSTOP "請先安裝 Microsoft Edge WebView2 Runtime，再重新執行安裝程式。" /SD IDOK
    Abort
  ${EndIf}

  SetOutPath "$INSTDIR"
  SetOverwrite on
  File "/oname=${EXE}" "{{main_binary_path}}"
  ClearErrors
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "{{version}}"
  WriteRegStr HKCU "${KEY}" "Publisher" "{{manufacturer}}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" {{estimated_size}}
  IfErrors 0 +2
    Abort "無法完成安裝，請檢查使用者資料夾的權限後重試。"
SectionEnd

Var DeleteSettings
Var Checkbox
Var Update

; $INSTDIR is the folder the uninstaller is in, wherever it was installed.
Function un.onInit
  SetShellVarContext current
  SetRegView 64
  StrCpy $DeleteSettings ${BST_CHECKED}
  ${un.GetParameters} $0
  ${un.GetOptions} $0 "/UPDATE" $1
  ${Unless} ${Errors}
    StrCpy $Update 1
  ${EndUnless}
  ; Noninteractive uninstall retains preferences unless deletion is explicit.
  IfSilent 0 done
    StrCpy $DeleteSettings ${BST_UNCHECKED}
    ${un.GetOptions} $0 "/DELETEAPPDATA" $1
    ${Unless} ${Errors}
      StrCpy $DeleteSettings ${BST_CHECKED}
    ${EndUnless}
  done:
FunctionEnd

Function un.Options
  !insertmacro MUI_HEADER_TEXT "移除 ${NAME}" "請先從系統匣結束小精靈，再確認要保留的資料。"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 20u "將移除目前帳號的小精靈與開始功能表捷徑。"
  Pop $0
  ${If} $Update == 1
    ${NSD_CreateLabel} 0 28u 100% 32u "更新期間會保留所有設定與隱私選擇。"
    Pop $0
  ${Else}
    ${NSD_CreateCheckbox} 0 22u 100% 16u "同時刪除本機設定與快取"
    Pop $Checkbox
    ${NSD_SetState} $Checkbox $DeleteSettings
    ${NSD_CreateLabel} 10u 44u 95% 35u "包含專注與休息時間、提醒、暫離情境與文字、角色位置及隱私設定。刪除後無法復原。"
    Pop $0
    ${NSD_CreateLabel} 0 86u 100% 46u "取消勾選可保留一般設定。聲音設定、自訂音效副本與快取仍會清除。重裝後需重新同意自動暫離與播放相關權限。"
    Pop $0
  ${EndIf}
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:解除安裝"
  nsDialogs::Show
FunctionEnd

Function un.ReadOptions
  ${If} $Update != 1
    ${NSD_GetState} $Checkbox $DeleteSettings
  ${EndIf}
FunctionEnd

; Never descend through a junction or symlink, including in the profile.
!macro CheckPath path
  System::Call 'kernel32::GetFileAttributesW(w "${path}") i .r8'
  ${If} $8 != -1
    IntOp $8 $8 & 0x400
    ${If} $8 != 0
      Call un.DataError
    ${EndIf}
  ${EndIf}
!macroend

Function un.DataError
  MessageBox MB_ICONSTOP "無法安全清理本機資料。請關閉所有版本的小精靈，檢查資料夾權限與連結後重試。" /SD IDOK
  Abort
FunctionEnd

; Prune only EBWebView. When retaining settings, skip the entire LevelDB
; directory as one unit. Never parse, copy, or edit individual database files.
Function un.Prune
  Exch $0
  Push $1
  Push $2
  Push $3
  !insertmacro CheckPath "$0"
  ${If} $DeleteSettings == ${BST_UNCHECKED}
  ${AndIf} $0 == "${STORE}"
    Goto done
  ${EndIf}
  ClearErrors
  FindFirst $1 $2 "$0\*"
  IfErrors 0 loop
    Call un.DataError
  loop:
    StrCmp $2 "" finished
    StrCmp $2 "." next
    StrCmp $2 ".." next
    StrCpy $3 "$0\$2"
    !insertmacro CheckPath "$3"
    IfFileExists "$3\*" directory
      ClearErrors
      Delete "$3"
      IfErrors 0 next
        Call un.DataError
    directory:
      Push $3
      Call un.Prune
    next:
      FindNext $1 $2
      Goto loop
  finished:
  FindClose $1
  ${If} $DeleteSettings == ${BST_UNCHECKED}
    StrCmp $0 "${PROFILE}" done
    StrCmp $0 "${PROFILE}\Default" done
  ${EndIf}
  ClearErrors
  RMDir "$0"
  IfErrors 0 done
    Call un.DataError
  done:
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function un.CleanProfile
  !insertmacro CheckPath "${DATA}"
  !insertmacro CheckPath "${GENERATION}"
  !insertmacro CheckPath "${PROFILE}"
  !insertmacro CheckPath "${PROFILE}\Default"
  !insertmacro CheckPath "${STORE}"
  !insertmacro CheckPath "${STORE}\leveldb"
  !insertmacro CheckPath "${STORE}\leveldb\LOCK"
  ; Another copy (including a dev build) may be using the shared profile.
  IfFileExists "${STORE}\leveldb\LOCK" 0 unlocked
    System::Call 'kernel32::CreateFileW(w "${STORE}\leveldb\LOCK", i 0x80000000, i 0, p 0, i 3, i 0, p 0) p .r0'
    ${If} $0 == -1
      Call un.DataError
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  unlocked:
  ; A pending "clear all" request takes precedence over retaining settings.
  IfFileExists "${DATA}\clear-data.pending" 0 +2
    StrCpy $DeleteSettings ${BST_CHECKED}
  ${If} $DeleteSettings == ${BST_UNCHECKED}
  ${AndIf} ${FileExists} "${STORE}\*"
    StrCpy $1 0
    ClearErrors
    IfFileExists "${GENERATION}" 0 advance
      FileOpen $0 "${GENERATION}" r
      FileRead $0 $1
      FileClose $0
      IfErrors failed
    advance:
    IntOp $1 $1 + 1
    ${If} $1 <= 0
      Goto failed
    ${EndIf}
    FileOpen $0 "${GENERATION}" w
    FileWrite $0 "$1"
    FileClose $0
    IfErrors failed
  ${EndIf}
  IfFileExists "${PROFILE}\*" 0 cleaned
    Push "${PROFILE}"
    Call un.Prune
  cleaned:
  ${If} $DeleteSettings == ${BST_CHECKED}
    ClearErrors
    Delete "${GENERATION}"
    Delete "${DATA}\clear-data.pending"
    IfErrors failed
    RMDir "${DATA}" ; only if empty, never delete artwork or other files
  ${EndIf}
  Return
  failed:
    Call un.DataError
FunctionEnd

Section Uninstall
  !insertmacro RequireClosed
  ${If} $Update != 1
    Call un.CleanProfile
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${NAME}"
    ${If} $0 == '"$INSTDIR\${EXE}"'
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${NAME}"
    ${EndIf}
  ${EndIf}
  ClearErrors
  Delete "$INSTDIR\${EXE}"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  Delete "$INSTDIR\uninstall.exe"
  IfErrors 0 +2
    Abort "無法移除小精靈，請關閉程式後重試。"
  DeleteRegKey HKCU "${KEY}"
  RMDir "$INSTDIR"
SectionEnd
