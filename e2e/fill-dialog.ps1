param(
  [Parameter(Mandatory = $true)][ValidateSet('Open', 'Save')][string]$Kind,
  [Parameter(Mandatory = $true)][string]$FilePath
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class SnapDialogWin {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWnd, EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, string lParam);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, System.UIntPtr extra);
  public static void ClickAt(int x, int y) {
    SetCursorPos(x, y);
    mouse_event(0x0002, 0, 0, 0, System.UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, System.UIntPtr.Zero);
  }
  public static void SetText(IntPtr hWnd, string text) { SendMessage(hWnd, 0x000C, IntPtr.Zero, text); }
  public static IntPtr FindId(IntPtr parent, int id) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(parent, (hWnd, lParam) => {
      if (GetDlgCtrlID(hWnd) == id) { found = hWnd; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static void ClickHwnd(IntPtr hWnd) { PostMessage(hWnd, 0x00F5, IntPtr.Zero, IntPtr.Zero); }
  public static List<string> MatchClasses = new List<string>();
  public static IntPtr FindButton(IntPtr parent, string title) {
    IntPtr found = IntPtr.Zero;
    MatchClasses.Clear();
    EnumChildWindows(parent, (hWnd, lParam) => {
      var text = TextOf(hWnd).Replace("&", "");
      if (text != title) return true;
      var klass = ClassOf(hWnd);
      MatchClasses.Add(klass);
      if (klass == "Button") found = hWnd;
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static IntPtr RootOf(IntPtr hWnd) {
    var root = GetAncestor(hWnd, 2);
    return root == IntPtr.Zero ? hWnd : root;
  }
  public static List<string> Titles = new List<string>();
  public static List<string> Classes = new List<string>();
  public static List<IntPtr> Handles = new List<IntPtr>();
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
  public static void Refresh() {
    Titles.Clear();
    Classes.Clear();
    Handles.Clear();
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      var text = TextOf(hWnd);
      var klass = ClassOf(hWnd);
      if (text.Length == 0 && klass != "#32770") return true;
      Handles.Add(hWnd);
      Titles.Add(text);
      Classes.Add(klass);
      return true;
    }, IntPtr.Zero);
  }
}
"@

$title = if ($Kind -eq 'Open') { 'SnapPart Import' } else { 'SnapPart Export' }
$buttonName = if ($Kind -eq 'Open') { 'Open' } else { 'Save' }
$want = if ($Kind -eq 'Open') { @('SnapPart Import', 'Open') } else { @('SnapPart Export', 'Save As', 'Save') }

$dialogHandle = [IntPtr]::Zero
$seen = @()
foreach ($i in 1..80) {
  [SnapDialogWin]::Refresh()
  $seen = @()
  $fallback = [IntPtr]::Zero
  for ($n = 0; $n -lt [SnapDialogWin]::Titles.Count; $n++) {
    $windowTitle = [SnapDialogWin]::Titles[$n]
    $windowClass = [SnapDialogWin]::Classes[$n]
    $seen += ('{0} [{1}]' -f $windowTitle, $windowClass)
    if ($windowTitle -eq $title) { $dialogHandle = [SnapDialogWin]::Handles[$n]; break }
    if ($fallback -eq [IntPtr]::Zero -and (($windowClass -eq '#32770' -and $windowTitle) -or ($want -contains $windowTitle))) {
      $fallback = [SnapDialogWin]::Handles[$n]
    }
  }
  if ($dialogHandle -eq [IntPtr]::Zero) { $dialogHandle = $fallback }
  if ($dialogHandle -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 250
}

if ($dialogHandle -eq [IntPtr]::Zero) {
  throw "The $title dialog did not open. Windows: $($seen -join ' | ')"
}

$dialogHandle = [SnapDialogWin]::RootOf($dialogHandle)
[SnapDialogWin]::SetForegroundWindow($dialogHandle) | Out-Null
$dialog = [System.Windows.Automation.AutomationElement]::FromHandle($dialogHandle)
$edits = $dialog.FindAll(
  [System.Windows.Automation.TreeScope]::Descendants,
  (New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Edit))
)
$target = $null
foreach ($edit in $edits) {
  if ($edit.Current.Name -match 'File name') { $target = $edit; break }
}
if (-not $target -and $edits.Count -gt 0) { $target = $edits.Item($edits.Count - 1) }
if (-not $target) { throw "The file name box was not found in '$([SnapDialogWin]::TextOf($dialogHandle))'." }

$value = $target.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$value.SetValue($FilePath)
Start-Sleep -Milliseconds 300
$best = $null
$bestY = -1
[SnapDialogWin]::Refresh()
for ($n = 0; $n -lt [SnapDialogWin]::Handles.Count; $n++) {
  $window = [System.Windows.Automation.AutomationElement]::FromHandle([SnapDialogWin]::Handles[$n])
  foreach ($typeName in @('Button', 'SplitButton')) {
    $buttons = $window.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      (New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::$typeName))
    )
    foreach ($item in $buttons) {
      $label = ($item.Current.Name -replace '&', '').Trim()
      if ($label -ne $buttonName) { continue }
      $y = [int]$item.Current.BoundingRectangle.Y
      if ($y -gt $bestY) { $bestY = $y; $best = $item }
    }
  }
}
if (-not $best) { throw "The $buttonName button was not found on screen." }
$rect = $best.Current.BoundingRectangle
[SnapDialogWin]::ClickAt([int]($rect.X + $rect.Width / 2), [int]($rect.Y + $rect.Height / 2))
Write-Output "dialog-$Kind $FilePath y=$bestY"
exit 0
