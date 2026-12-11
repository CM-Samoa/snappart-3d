param(
  [Parameter(Mandatory = $true)][ValidateSet('Open', 'Save')][string]$Kind,
  [Parameter(Mandatory = $true)][string]$FilePath
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$title = if ($Kind -eq 'Open') { 'SnapPart Import' } else { 'SnapPart Export' }
$buttonName = if ($Kind -eq 'Open') { 'Open' } else { 'Save' }
$dialog = $null

foreach ($i in 1..80) {
  $windows = $root.FindAll(
    [System.Windows.Automation.TreeScope]::Children,
    (New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Window))
  )
  foreach ($window in $windows) {
    $name = $window.Current.Name
    if ($name -eq $title -or $name -eq 'Open' -or $name -eq 'Save As' -or $name -eq 'Save') {
      $dialog = $window
      break
    }
  }
  if ($dialog) { break }
  Start-Sleep -Milliseconds 250
}

if (-not $dialog) {
  $seen = @()
  $windows = $root.FindAll(
    [System.Windows.Automation.TreeScope]::Children,
    (New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Window))
  )
  foreach ($window in $windows) { $seen += $window.Current.Name }
  throw "The $title dialog did not open. Windows: $($seen -join ' | ')"
}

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
if (-not $target) { throw 'The file name box was not found.' }

$value = $target.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$value.SetValue($FilePath)
Start-Sleep -Milliseconds 200

$button = $null
$buttons = $dialog.FindAll(
  [System.Windows.Automation.TreeScope]::Descendants,
  (New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button))
)
foreach ($item in $buttons) {
  if ($item.Current.Name -eq $buttonName) { $button = $item; break }
}
if (-not $button) { throw "The $buttonName button was not found." }
$invoke = $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
$invoke.Invoke()
Write-Output "dialog-$Kind $FilePath"
