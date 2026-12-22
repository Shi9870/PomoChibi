# 開發待辦 48 的實測工具：看影片時，Windows 會回報什麼？
#
# 用法（Windows PowerShell 5.1，不是 PowerShell 7）：
#   powershell -ExecutionPolicy Bypass -File scripts\media-probe.ps1
# 先把要測的東西播起來（例如 YouTube 影片），再回到這個視窗輸入情境名稱，
# 按 Enter 後不要碰鍵盤滑鼠，它會取樣 10 秒。輸入空白直接 Enter 就結束。
# 結果同時寫進 %TEMP%\pomochibi-media-probe.log。
#
# 只讀這幾樣，不讀影片或歌曲標題、網址、視窗標題：
#   - 閒置秒數（GetLastInputInfo，和自動暫離用的相同）
#   - 系統執行狀態（CallNtPowerInformation SystemExecutionState）：
#     有沒有程式要求「螢幕保持開啟」（ES_DISPLAY_REQUIRED）
#   - 全螢幕狀態（SHQueryUserNotificationState）
#   - 媒體工作階段（GSMTC）：來源程式代號、播放狀態、媒體類型

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class PomoProbe {
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("kernel32.dll")] static extern uint GetTickCount();
  [DllImport("powrprof.dll")] static extern uint CallNtPowerInformation(int level, IntPtr input, uint inputLength, out uint output, uint outputLength);
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
  public static double IdleSeconds() {
    var info = new LASTINPUTINFO(); info.cbSize = (uint)Marshal.SizeOf(info);
    GetLastInputInfo(ref info);
    return (GetTickCount() - info.dwTime) / 1000.0;
  }
  // SystemExecutionState = 16. Returns uint.MaxValue if the call fails.
  public static uint ExecutionState() {
    uint state;
    return CallNtPowerInformation(16, IntPtr.Zero, 0, out state, 4) == 0 ? state : uint.MaxValue;
  }
  public static int NotificationState() { int s; return SHQueryUserNotificationState(out s) == 0 ? s : -1; }
}
"@

# WinRT from Windows PowerShell: wait for an IAsyncOperation<T>.
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-WinRt($operation, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  $task.Wait(-1) | Out-Null
  $task.Result
}
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$manager = Wait-WinRt ($managerType::RequestAsync()) $managerType

$notificationNames = @{ 1 = '鎖定或螢幕保護'; 2 = '全螢幕程式'; 3 = 'D3D 全螢幕'; 4 = '簡報模式'; 5 = '一般'; 6 = '安靜時間'; 7 = '全螢幕 App' }

function Get-Sample {
  $state = [PomoProbe]::ExecutionState()
  $flags = @()
  if ($state -eq [uint32]::MaxValue) { $flags = @('讀取失敗') } else {
    if ($state -band 0x2) { $flags += '螢幕保持開啟' }
    if ($state -band 0x1) { $flags += '系統保持運作' }
    if ($state -band 0x40) { $flags += '離開模式' }
    if ($flags.Count -eq 0) { $flags = @('無') }
  }
  $notify = [PomoProbe]::NotificationState()
  $sessions = @($manager.GetSessions() | ForEach-Object {
    $info = $_.GetPlaybackInfo()
    $type = if ($info.PlaybackType) { $info.PlaybackType } else { '未提供' }
    '{0}：{1}／{2}' -f $_.SourceAppUserModelId, $info.PlaybackStatus, $type
  })
  [pscustomobject]@{
    閒置秒 = [math]::Round([PomoProbe]::IdleSeconds(), 1)
    執行狀態 = ('0x{0:X} {1}' -f $state, ($flags -join '、'))
    全螢幕 = $(if ($notificationNames.ContainsKey($notify)) { $notificationNames[$notify] } else { "$notify" })
    媒體 = $(if ($sessions.Count) { $sessions -join '； ' } else { '沒有工作階段' })
  }
}

$log = Join-Path $env:TEMP 'pomochibi-media-probe.log'
"=== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') 開始 ===" | Out-File $log -Append -Encoding utf8
Write-Host "結果也會寫進 $log"
while ($true) {
  $label = Read-Host "`n情境名稱（例如「YouTube 影片」；直接 Enter 結束）"
  if ([string]::IsNullOrWhiteSpace($label)) { break }
  Write-Host '取樣 10 秒，請不要碰鍵盤滑鼠…'
  for ($i = 0; $i -lt 5; $i++) {
    Start-Sleep -Seconds 2
    $sample = Get-Sample
    $line = '[{0}] 閒置 {1}s | {2} | {3} | {4}' -f $label, $sample.閒置秒, $sample.執行狀態, $sample.全螢幕, $sample.媒體
    Write-Host $line
    $line | Out-File $log -Append -Encoding utf8
  }
}
"=== 結束 ===" | Out-File $log -Append -Encoding utf8
