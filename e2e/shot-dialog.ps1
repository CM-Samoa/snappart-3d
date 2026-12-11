param(
  [Parameter(Mandatory = $true)][ValidateSet('Open', 'Save')][string]$Kind,
  [Parameter(Mandatory = $true)][string]$Shot
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class SnapShotWin {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWnd, EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public static string TextOf(IntPtr hWnd) {
    var sb = new StringBuilder(512);
    GetWindowText(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
  public static string ClassOf(IntPtr hWnd) {
    var sb = new StringBuilder(256);
    GetClassName(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
  public static IntPtr FindTitle(string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      if (TextOf(hWnd) == title) { found = hWnd; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static IntPtr FindChild(IntPtr parent, string title) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(parent, (hWnd, lParam) => {
      var text = TextOf(hWnd).Replace("&", "");
      if (text == title && ClassOf(hWnd) == "Button") { found = hWnd; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@

$title = if ($Kind -eq 'Open') { 'SnapPart Import' } else { 'SnapPart Export' }
$hwnd = [IntPtr]::Zero
foreach ($i in 1..80) {
  $hwnd = [SnapShotWin]::FindTitle($title)
  if ($hwnd -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 250
}
if ($hwnd -eq [IntPtr]::Zero) { throw "The $title dialog did not open." }

$rect = New-Object SnapShotWin+RECT
[SnapShotWin]::GetWindowRect($hwnd, [ref]$rect) | Out-Null
$width = [Math]::Max(1, $rect.Right - $rect.Left)
$height = [Math]::Max(1, $rect.Bottom - $rect.Top)
$bitmap = New-Object System.Drawing.Bitmap $width, $height
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, (New-Object System.Drawing.Size $width, $height))
$dir = Split-Path -Parent $Shot
if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
$bitmap.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$bitmap.Dispose()

$cancel = [SnapShotWin]::FindChild($hwnd, 'Cancel')
if ($cancel -ne [IntPtr]::Zero) {
  [SnapShotWin]::PostMessage($cancel, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
}
Start-Sleep -Milliseconds 300
if ([SnapShotWin]::FindTitle($title) -ne [IntPtr]::Zero) {
  [SnapShotWin]::SetForegroundWindow($hwnd) | Out-Null
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
}
Write-Output "dialog-shot $title $Shot ${width}x${height}"
