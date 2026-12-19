param(
    [string]$ExecutableName = 'RealityScan',
    [ValidateRange(1, 120)][int]$TimeoutSeconds = 45
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$session = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
$names = @('RealityScan', 'RealityCapture', $ExecutableName) | Select-Object -Unique
$requested = [System.Collections.Generic.HashSet[int]]::new()
$deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
$announced = $false

do {
    $instances = @(Get-Process -Name $names -ErrorAction SilentlyContinue |
        Where-Object { $_.SessionId -eq $session })
    if (!$instances.Count) { exit 0 }
    if (!$announced) {
        Write-Output 'RealityScanの終了を待っています。保存確認が表示された場合は保存してください。'
        $announced = $true
    }
    foreach ($instance in $instances) {
        if ($instance.MainWindowHandle -eq [IntPtr]::Zero -or $requested.Contains($instance.Id)) { continue }
        try {
            if ($instance.CloseMainWindow()) { [void]$requested.Add($instance.Id) }
        } catch [System.InvalidOperationException] {
            if (!$instance.HasExited) { throw }
        }
    }
    Start-Sleep -Milliseconds 250
} while ([DateTime]::UtcNow -lt $deadline)

exit 1
