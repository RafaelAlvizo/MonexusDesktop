param(
    [Parameter(Mandatory=$true)][string]$Installer,
    [Parameter(Mandatory=$true)][string]$InstallRoot,
    [switch]$BeforeUpgrade
)
$ErrorActionPreference = 'Stop'
$installerFile = Get-Item -LiteralPath $Installer
$assembly = [Reflection.Assembly]::LoadFile($installerFile.FullName)
$flags = [Reflection.BindingFlags]'NonPublic,Static'
$setup = $assembly.GetType('Setup')
$oldApp = Join-Path $InstallRoot 'app-1.4.19/Monexus.exe'
if ($BeforeUpgrade) {
    $previousProfile = $env:WEBVIEW2_USER_DATA_FOLDER
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path ([IO.Path]::GetTempPath()) ('Monexus-old-' + [guid]::NewGuid().ToString('N'))
    $legacy = Start-Process -FilePath $oldApp -ArgumentList '/verify-startup' -WindowStyle Hidden -PassThru
    try {
        $running = $setup.GetMethod('RunningVersion', $flags).Invoke($null, (, [string[]]@()))
        if ($running -ne [version]'1.4.19') { throw "A legacy /update request reported $running for an open 1.4.19 workspace." }
        Write-Output 'Detected the real 1.4.19 process with no caller version argument.'
    } finally {
        if (!$legacy.WaitForExit(65000)) { $legacy.Kill() }
        $env:WEBVIEW2_USER_DATA_FOLDER = $previousProfile
    }
    return
}
$compare = $setup.GetMethod('CompareVersions', $flags)
$version = $installerFile.VersionInfo.FileVersionRaw.ToString(3)
$old = [version]'1.4.19'
$latest = [version]'1.5.7'
foreach ($case in @(
    @{ values = @($latest, $latest, $old, $old, $null); action = 'Install' },
    @{ values = @($latest, $latest, $latest, $old, $null); action = 'Switch' },
    @{ values = @($latest, $latest, $latest, $latest, $null); action = 'Current' },
    @{ values = @($latest, $latest, $latest, $null, $null); action = 'Current' },
    @{ values = @($old, $latest, $old, $old, $null); action = 'Error' },
    @{ values = @($old, $old, $old, $old, $latest); action = 'Error' },
    @{ values = @($old, $old, $latest, $null, $null); action = 'Error' }
)) {
    try { $result = $compare.Invoke($null, $case.values).ToString() }
    catch {
        if ($_.Exception.GetBaseException() -isnot [IO.InvalidDataException]) { throw }
        $result = 'Error'
    }
    if ($result -ne $case.action) { throw "Update check returned $result, expected $($case.action)." }
}
Write-Output 'Update checks distinguish an old installation, an old window, a current workspace and conflicting release data.'

$currentApp = Join-Path $InstallRoot "app-$version/Monexus.exe"
$temp = Join-Path ([IO.Path]::GetTempPath()) ('Monexus-pin-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $temp
$shell = New-Object -ComObject WScript.Shell
$reportName = 'Monexus-Setup-' + [guid]::NewGuid().ToString('N')
$report = Join-Path ([IO.Path]::GetTempPath()) ($reportName + '.txt')
Set-Content -LiteralPath $report 'Shortcut upgrade check'
$pin = $shell.CreateShortcut((Join-Path $temp 'Old Monexus shortcut.lnk'))
$pin.TargetPath = $oldApp
$pin.WorkingDirectory = Split-Path $oldApp
$pin.Arguments = "/verify-startup /report:$reportName"
$pin.Save()
$previousProfile = $env:WEBVIEW2_USER_DATA_FOLDER
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $temp 'profile'
try {
    Start-Process -FilePath $pin.FullName -WindowStyle Hidden
    $deadline = [DateTime]::UtcNow.AddSeconds(65)
    do {
        Start-Sleep -Milliseconds 200
        $details = Get-Content -Raw -LiteralPath $report
    } until ($details.Contains("Verified workspace startup for $currentApp") -or [DateTime]::UtcNow -ge $deadline)
    if (!$details.Contains("Verified workspace startup for $currentApp")) { throw "Shortcut verification failed. $details" }
    Write-Output "The 1.4.19 shortcut opened Monexus $version and forwarded its startup arguments."
} finally {
    $env:WEBVIEW2_USER_DATA_FOLDER = $previousProfile
}
