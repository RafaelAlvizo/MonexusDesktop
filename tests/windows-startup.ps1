param([Parameter(Mandatory=$true)][string]$App, [string]$InstalledSetupReport)
$ErrorActionPreference = 'Stop'
$appFile = Get-Item -LiteralPath $App
$testDir = Join-Path ([IO.Path]::GetTempPath()) ('Monexus-window-test-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $testDir
$source = Join-Path $testDir 'HoldBrowser.cs'
$holderExe = Join-Path $testDir 'HoldBrowser.exe'
@'
using System;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
class HoldBrowser {
    [STAThread] static void Main() {
        using (var form = new Form())
        using (var browser = new WebView2()) {
            form.ShowInTaskbar = false;
            form.Opacity = 0;
            form.Controls.Add(browser);
            form.Shown += async delegate {
                try {
                    var env = await CoreWebView2Environment.CreateAsync();
                    await browser.EnsureCoreWebView2Async(env);
                    File.WriteAllText("ready", "ready");
                } catch (Exception error) { File.WriteAllText("failure", error.ToString()); form.Close(); }
            };
            Application.Run(form);
        }
    }
}
'@ | Set-Content -LiteralPath $source -Encoding UTF8
$core = Join-Path $testDir 'Microsoft.Web.WebView2.Core.dll'
$forms = Join-Path $testDir 'Microsoft.Web.WebView2.WinForms.dll'
foreach ($name in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll') {
    Copy-Item -LiteralPath (Join-Path $appFile.DirectoryName $name) -Destination $testDir
}
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $compiler /nologo /target:winexe /platform:x64 "/out:$holderExe" "/r:$core" "/r:$forms" /r:System.Windows.Forms.dll $source
if ($LASTEXITCODE) { throw 'Could not compile the browser fixture.' }
$previousFolder = $env:WEBVIEW2_USER_DATA_FOLDER
$previousArguments = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $testDir 'profile'
$holder = Start-Process $holderExe -WorkingDirectory $testDir -WindowStyle Hidden -PassThru
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(35)
    while (!(Test-Path (Join-Path $testDir 'ready'))) {
        if ($holder.HasExited -or [DateTime]::UtcNow -gt $deadline) { throw "Browser fixture failed to start in $testDir" }
        Start-Sleep -Milliseconds 200
    }
    $name = 'Monexus-Setup-' + [Guid]::NewGuid().ToString('N')
    $log = Join-Path ([IO.Path]::GetTempPath()) ($name + '.txt')
    Set-Content -LiteralPath $log 'Installer handoff test'
    $probe = Start-Process $appFile.FullName -ArgumentList "/verify-startup /report:$name" -WindowStyle Hidden -PassThru
    if (!$probe.WaitForExit(65000)) { $probe.Kill(); throw 'Startup recovery timed out.' }
    $result = Get-Content -Raw -LiteralPath $log
    if ($probe.ExitCode -ne 0 -or $result -notmatch '0x8007139F' -or $result -notmatch 'Retrying the same selected profile' -or
        $result -notmatch 'host scaling: Windows-scaled' -or $result -notmatch 'Browser controller opened') {
        throw "Workspace failed the controller recovery check. $result"
    }
    Write-Output 'Controller conflict reproduced and workspace rendered with the same profile.'

    if ($InstalledSetupReport) {
        $receipt = Get-Item -LiteralPath $InstalledSetupReport
        $launch = Start-Process $appFile.FullName -ArgumentList ("/report:" + $receipt.BaseName) -WindowStyle Hidden -PassThru
        $deadline = [DateTime]::UtcNow.AddSeconds(40)
        do {
            Start-Sleep -Milliseconds 250
            $text = [IO.File]::ReadAllText($receipt.FullName)
        } while ($text -notmatch 'Workspace page loaded' -and [DateTime]::UtcNow -lt $deadline)
        if ($text -notmatch 'Workspace page loaded' -or $text -notmatch 'Retrying the same selected profile' -or
            $text -notmatch 'WebView2 runtime: ' -or $text -notmatch 'Opening the workspace page in process (\d+)\.') {
            throw "Installed app did not recover and load its workspace. $text"
        }
        $window = Get-Process -Id ([int]$Matches[1])
        if ($window.Path -ne $appFile.FullName) { throw 'Unexpected first-launch process.' }
        $window.Kill()
        $null = $window.WaitForExit(5000)
        $setting = Get-ItemProperty 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/MonexusWorkspace'
        if ($setting.WindowsScaling -ne 1) { throw 'The installed app did not remember the working mode.' }
        Write-Output 'Normal first launch recovered, loaded the workspace and updated the installer report.'
    }

    # A different browser configuration keeps this profile incompatible in both modes.
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--disable-smooth-scrolling'
    $name = 'Monexus-Setup-' + [Guid]::NewGuid().ToString('N')
    $log = Join-Path ([IO.Path]::GetTempPath()) ($name + '.txt')
    Set-Content -LiteralPath $log 'Unresolved startup test'
    $failed = Start-Process $appFile.FullName -ArgumentList "/verify-startup /report:$name" -WindowStyle Hidden -PassThru
    if (!$failed.WaitForExit(65000)) { $failed.Kill(); throw 'Unresolved startup did not terminate.' }
    $result = Get-Content -Raw -LiteralPath $log
    if ($failed.ExitCode -eq 0 -or ([regex]::Matches($result,'Retrying the same selected profile')).Count -ne 1 -or
        $result -notmatch 'still refused the profile in the alternate scaling mode') { throw "Missing failure diagnostics. $result" }
    Write-Output 'Persistent conflict stopped after a single mode switch and recorded the cause and attempts.'
} finally {
    $env:WEBVIEW2_USER_DATA_FOLDER = $previousFolder
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $previousArguments
    if (!$holder.HasExited) { $holder.Kill(); $null = $holder.WaitForExit(5000) }
    $holder.Dispose()
}
