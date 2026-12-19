param(
    [Parameter(Mandatory)][int]$TargetId,
    [Parameter(Mandatory)][string]$ProjectName,
    [ValidateSet('region','ground','mesh','save')][string]$Tool,
    [switch]$DefaultViews,
    [switch]$Solid,
    [switch]$Texture
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class ScanWindow {
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint source, uint target, bool attach);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32.dll")] public static extern bool SetPhysicalCursorPos(int x, int y);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out RECT bounds);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
    private delegate bool EnumChild(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr window, EnumChild callback, IntPtr parameter);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out RECT bounds, int size);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr info);
    [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr info);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPhysicalPoint(POINT point);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    public static RECT Frame(IntPtr window) {
        RECT bounds;
        if (DwmGetWindowAttribute(window, 9, out bounds, Marshal.SizeOf(typeof(RECT))) != 0)
            GetWindowRect(window, out bounds);
        return bounds;
    }
    public static RECT[] ScenePanes(IntPtr window) {
        List<RECT> result = new List<RECT>();
        IntPtr oldContext = SetThreadDpiAwarenessContext(new IntPtr(-4));
        try {
            EnumChildWindows(window, (child, ignored) => {
                int id = GetDlgCtrlID(child);
                RECT bounds;
                if (id >= 8192 && id < 8224 && IsWindowVisible(child) && GetWindowRect(child, out bounds) &&
                    bounds.Right - bounds.Left > 100 && bounds.Bottom - bounds.Top > 100)
                    result.Add(bounds);
                return true;
            }, IntPtr.Zero);
        } finally {
            if (oldContext != IntPtr.Zero) SetThreadDpiAwarenessContext(oldContext);
        }
        return result.ToArray();
    }
    public static uint OwnerAt(int x, int y) {
        uint processId;
        GetWindowThreadProcessId(WindowFromPhysicalPoint(new POINT { X = x, Y = y }), out processId);
        return processId;
    }
    public static void Activate(IntPtr target) {
        if (GetForegroundWindow() == target) return;
        SetForegroundWindow(target);
        if (GetForegroundWindow() == target) return;
        uint ignored;
        var foreground = GetWindowThreadProcessId(GetForegroundWindow(), out ignored);
        var current = GetCurrentThreadId();
        if (foreground == 0 || foreground == current || !AttachThreadInput(current, foreground, true)) return;
        try {
            BringWindowToTop(target);
            SetForegroundWindow(target);
        } finally {
            AttachThreadInput(current, foreground, false);
        }
    }
    public static bool RibbonAt(int x, int y, int maxHeight) {
        var window = WindowFromPhysicalPoint(new POINT { X = x, Y = y });
        RECT bounds;
        return GetWindowRect(window, out bounds) && bounds.Bottom - bounds.Top <= maxHeight;
    }
}
"@

function Get-ScanWindow {
    $process = Get-Process -Id $TargetId -ErrorAction SilentlyContinue
    if ($null -eq $process -or $process.ProcessName -notin @('RealityScan','RealityCapture')) {
        throw 'RealityScan が閉じています。'
    }
    if ($process.MainWindowHandle -ne [IntPtr]::Zero -and
        $process.MainWindowTitle.StartsWith($ProjectName, [StringComparison]::OrdinalIgnoreCase)) {
        return $process.MainWindowHandle
    }
}

function Find-Control($root, [string]$pattern, [bool]$tabOnly = $false) {
    $controls = $root.FindAll(
        [System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.Condition]::TrueCondition
    )
    foreach ($item in $controls) {
        try {
            $info = $item.Current
            if ($info.IsOffscreen -or !$info.IsEnabled -or $info.Name -notmatch $pattern) { continue }
            if ($tabOnly) {
                if ($info.ControlType -ne [System.Windows.Automation.ControlType]::TabItem) { continue }
            } elseif ($info.ControlType -notin @(
                [System.Windows.Automation.ControlType]::Button,
                [System.Windows.Automation.ControlType]::SplitButton,
                [System.Windows.Automation.ControlType]::RadioButton,
                [System.Windows.Automation.ControlType]::MenuItem
            )) { continue }
            if (!$info.BoundingRectangle.IsEmpty) { $item }
        } catch [System.Windows.Automation.ElementNotAvailableException] {}
    }
}

function Click-ScanPoint([int]$x, [int]$y, [IntPtr]$handle) {
    if ([ScanWindow]::GetForegroundWindow() -ne $handle) { return $false }
    if ([ScanWindow]::OwnerAt($x, $y) -ne $TargetId) { return $false }
    if (![ScanWindow]::SetPhysicalCursorPos($x, $y)) { return $false }
    [ScanWindow]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    [ScanWindow]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    return $true
}

function Click-Control($item, [IntPtr]$handle) {
    if ($null -eq $item) { return $false }
    $bounds = $item.Current.BoundingRectangle
    # Click the main half of a split button, away from the dropdown arrow.
    return Click-ScanPoint ($bounds.Left + $bounds.Width * 0.40) ($bounds.Top + $bounds.Height * 0.50) $handle
}

function Get-ViewRows([IntPtr]$handle) {
    $panes = [ScanWindow]::ScenePanes($handle)
    # 1+2+2 has a full-height list, plus two panes in each of two rows.
    $rows = @($panes | Group-Object -Property { [Math]::Round($_.Top / 12) } | ForEach-Object {
        $pair = @($_.Group | Sort-Object Left | Select-Object -Last 2)
        if ($pair.Count -eq 2) { [pscustomobject]@{ Top = $pair[0].Top; Pair = $pair } }
    } | Sort-Object Top)
    if ($rows.Count -eq 2 -and [Math]::Abs($rows[0].Pair[0].Left - $rows[1].Pair[0].Left) -lt 24 -and
        [Math]::Abs($rows[0].Pair[1].Left - $rows[1].Pair[1].Left) -lt 24) { $rows }
}

function Set-SolidRenderMode($root, [IntPtr]$handle) {
    $pattern = if ($Texture) { '^(Color\s*/\s*Texture|Color|Texture|カラー.?テクスチャ)$' } else { '^(Solid(?: Mode)?|ソリッド|立体)$' }
    $stockRibbon = $false
    $render = Find-Control $root $pattern | Select-Object -First 1
    if (!$render) {
        $view = Find-Control $root '^(VIEW|表示|ビュー)$' $true |
            Sort-Object { $_.Current.BoundingRectangle.Right } -Descending | Select-Object -First 1
        $opened = Click-Control $view $handle
        if (!$opened) {
            $frame = [ScanWindow]::Frame($handle)
            $scale = [Math]::Max(1, [ScanWindow]::GetDpiForWindow($handle) / 96)
            $opened = Click-ScanPoint ($frame.Left + 711 * $scale) ($frame.Top + 48 * $scale) $handle
            $stockRibbon = $opened
        }
        if ($opened) {
            Start-Sleep -Milliseconds 250
            $render = Find-Control $root $pattern | Select-Object -First 1
        }
    }
    if (Click-Control $render $handle) { return $true }
    if ($stockRibbon) {
        # The collapsed stock ribbon exposes no UI Automation element for Solid.
        $x = [int]($frame.Left + 957 * $scale)
        $rowY = if ($Texture) { 130 } else { 105 }
        $y = [int]($frame.Top + $rowY * $scale)
        if (![ScanWindow]::RibbonAt($x, $y, (160 * $scale))) {
            if (!(Click-ScanPoint ($frame.Left + 711 * $scale) ($frame.Top + 48 * $scale) $handle)) { return $false }
            Start-Sleep -Milliseconds 300
        }
        if ([ScanWindow]::RibbonAt($x, $y, (160 * $scale))) {
            return (Click-ScanPoint $x $y $handle)
        }
    }
    return $false
}

function Set-DefaultViews($root, [IntPtr]$handle, [bool]$useSolid) {
    $scale = [Math]::Max(1, [ScanWindow]::GetDpiForWindow($handle) / 96)
    $rows = @(Get-ViewRows $handle)
    if ($rows.Count -ne 2) {
        $layout = Find-Control $root '^1\s*\+\s*2\s*\+\s*2(?:\s+(?:Layout|レイアウト))?$' |
            Select-Object -First 1
        if (!(Click-Control $layout $handle)) {
            # With the stock ribbon, the sixth layout button is in the title bar.
            $frame = [ScanWindow]::Frame($handle)
            if (!(Click-ScanPoint ($frame.Left + 169 * $scale) ($frame.Top + 14 * $scale) $handle)) {
                throw '1+2+2 レイアウトを選べませんでした。'
            }
        }
        Start-Sleep -Milliseconds 400
        $rows = @(Get-ViewRows $handle)
        if ($rows.Count -ne 2) { throw '4つの表示枠を検出できませんでした。' }
    }
    foreach ($row in $rows) {
        foreach ($pane in $row.Pair) {
            # The Aspect menu opens while the button is held; 3Ds is the fifth row.
            $x = [int]($pane.Right - 31 * $scale)
            $y = [int]($pane.Top + 17 * $scale)
            $targetY = $y + [int](58 * $scale)
            if ([ScanWindow]::GetForegroundWindow() -ne $handle -or
                [ScanWindow]::OwnerAt($x, $y) -ne $TargetId -or
                ![ScanWindow]::SetPhysicalCursorPos($x, $y)) {
                throw '3Dsの切り替え中にRealityScanが前面から外れました。'
            }
            [ScanWindow]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
            try {
                Start-Sleep -Milliseconds 120
                [void][ScanWindow]::SetPhysicalCursorPos($x, $targetY)
                Start-Sleep -Milliseconds 110
            } finally {
                [ScanWindow]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
            }
            Start-Sleep -Milliseconds 180
        }
    }
    $views = @(
        @{ Bounds = $rows[0].Pair[0]; Keys = @(4, 0) },
        @{ Bounds = $rows[1].Pair[0]; Keys = @(6) },
        @{ Bounds = $rows[1].Pair[1]; Keys = @(2) },
        @{ Bounds = $rows[0].Pair[1]; Keys = @(4) }
    )
    foreach ($view in $views) {
        $bounds = $view.Bounds
        if (!(Click-ScanPoint ($bounds.Right - 48 * $scale) ($bounds.Bottom - 45 * $scale) $handle)) {
            throw '軸方向を設定する表示枠を選べませんでした。'
        }
        Start-Sleep -Milliseconds 120
        foreach ($number in $view.Keys) {
            $key = [byte](0x60 + $number)
            [ScanWindow]::keybd_event($key, 0, 0, [UIntPtr]::Zero)
            [ScanWindow]::keybd_event($key, 0, 2, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 80
        }
        if ($useSolid -and !(Set-SolidRenderMode $root $handle)) {
            throw '3DビューのSolid表示に切り替えられませんでした。'
        }
    }
}

if ($Tool -eq 'save' -and !(Get-Process -Id $TargetId -ErrorAction SilentlyContinue)) { exit 0 }
$deadline = [DateTime]::UtcNow.AddSeconds(18)
do {
    $handle = Get-ScanWindow
    if ($handle) { break }
    Start-Sleep -Milliseconds 250
} while ([DateTime]::UtcNow -lt $deadline)
if (!$handle) { throw 'RealityScan のプロジェクト画面を確認できませんでした。' }

if ([ScanWindow]::IsIconic($handle)) { [void][ScanWindow]::ShowWindowAsync($handle, 9) }
if ($Solid) { [void][ScanWindow]::ShowWindowAsync($handle, 3) }
[ScanWindow]::Activate($handle)
Start-Sleep -Milliseconds 180
if ([ScanWindow]::GetForegroundWindow() -ne $handle) {
    throw 'RealityScan を前面にできませんでした。'
}
if ($Tool -eq 'save') {
    [System.Windows.Forms.SendKeys]::SendWait('^s')
    $deadline = [DateTime]::UtcNow.AddSeconds(12)
    do {
        Start-Sleep -Milliseconds 250
        $process = Get-Process -Id $TargetId -ErrorAction SilentlyContinue
        if ($process -and $process.MainWindowHandle -eq $handle -and
            $process.MainWindowTitle.StartsWith($ProjectName, [StringComparison]::OrdinalIgnoreCase) -and
            !$process.MainWindowTitle.Contains('*')) { exit 0 }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw '範囲調整プロジェクトの保存を確認できませんでした。'
}

$root = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
$viewFailed = $false
if ($DefaultViews) {
    try { Set-DefaultViews $root $handle ($Solid -or $Tool -eq 'mesh') } catch {
        $viewFailed = $true
        Write-Warning $_.Exception.Message
    }
}
if (($Solid -or $Tool -eq 'mesh') -and (!$DefaultViews -or $viewFailed)) {
    if (!(Set-SolidRenderMode $root $handle)) {
        $viewFailed = $true
        Write-Warning '表示モードは SCENE 3D → VIEW で切り替えられます。'
    }
}
if ($Tool -eq 'mesh') {
    if ($viewFailed) { exit 2 }
    exit 0
}
if ($Tool -eq 'region') {
    Write-Output '再構成範囲のボックスの辺をクリックして調整してください。'
    if ($viewFailed) { exit 2 }
    exit 0
}
$target = @{
    ground = '^(Set Ground Plane|床面を設定|地面を設定)$'
}[$Tool]
$button = Find-Control $root $target | Select-Object -First 1
if (!$button) {
    # Scene 3D is the rightmost contextual TOOLS tab in RealityScan.
    $tools = Find-Control $root '^(TOOLS|ツール)$' $true |
        Sort-Object { $_.Current.BoundingRectangle.Right } -Descending | Select-Object -First 1
    if (Click-Control $tools $handle) {
        Start-Sleep -Milliseconds 250
        $button = Find-Control $root $target | Select-Object -First 1
        if (!$button) {
            $desktop = [System.Windows.Automation.AutomationElement]::RootElement
            $sameProcess = [System.Windows.Automation.PropertyCondition]::new(
                [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $TargetId)
            foreach ($popup in $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $sameProcess)) {
                $button = Find-Control $popup $target | Select-Object -First 1
                if ($button) { break }
            }
        }
    }
}
if (Click-Control $button $handle) { if ($viewFailed) { exit 2 }; exit 0 }
throw '目的の RealityScan ツールを開けませんでした。'
