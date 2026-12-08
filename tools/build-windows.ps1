$ErrorActionPreference = 'Stop'
$rootPath = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$cache = Join-Path $rootPath '.build-tools'
$release = Join-Path $rootPath 'release'
$output = Join-Path $release 'build'
$stage = Join-Path $output ('app-' + [guid]::NewGuid().ToString('N'))
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
New-Item -ItemType Directory -Force -Path $cache,$stage | Out-Null
$sdkZip = Join-Path $cache 'webview2.zip'
$sdk = Join-Path $cache 'webview2'
if (!(Test-Path $sdkZip)) {
    Invoke-WebRequest -UseBasicParsing 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.2365.46/microsoft.web.webview2.1.0.2365.46.nupkg' -OutFile $sdkZip
}
$hash = [Security.Cryptography.SHA256]::Create()
$stream = [IO.File]::OpenRead($sdkZip)
try { $digest = [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','') } finally { $stream.Dispose(); $hash.Dispose() }
if ($digest -ne '1B0146D842344B8462520FB38AD8EFF46E52031C19B955376C227BEC619FAEFD') { throw 'WebView2 package checksum mismatch.' }
$bootstrapper = Join-Path $cache 'MicrosoftEdgeWebview2Setup.exe'
if (!(Test-Path -LiteralPath $bootstrapper)) {
    Invoke-WebRequest -UseBasicParsing 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $bootstrapper
}
# npm can inherit PowerShell 7's module search path when it starts Windows PowerShell.
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
$signature = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $bootstrapper
if ($signature.Status -ne 'Valid' -or
    $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) -ne 'Microsoft Corporation') {
    throw 'The WebView2 installer must have a valid Microsoft signature.'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (!(Test-Path (Join-Path $sdk 'lib\net45\Microsoft.Web.WebView2.Core.dll'))) { [IO.Compression.ZipFile]::ExtractToDirectory($sdkZip,$sdk) }
foreach ($dll in @('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll')) { Copy-Item (Join-Path $sdk "lib\net45\$dll") $stage }
Copy-Item (Join-Path $sdk 'runtimes\win-x64\native\WebView2Loader.dll') $stage
$license = Get-ChildItem -LiteralPath $sdk -Filter 'LICENSE*' -File | Select-Object -First 1
if ($license) { Copy-Item $license.FullName (Join-Path $stage 'WebView2-LICENSE.txt') }
Copy-Item (Join-Path $rootPath 'dist') (Join-Path $stage 'web') -Recurse
Copy-Item -LiteralPath (Join-Path $rootPath 'src/models/LICENSE.txt') -Destination (Join-Path $stage 'MediaPipe-LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $rootPath 'node_modules\@sapphi-red\web-noise-suppressor\LICENSE') -Destination (Join-Path $stage 'Noise-suppressor-LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $rootPath 'desktop\MeetingAudio-LICENSE.txt') -Destination $stage
$fontLicense = Join-Path $rootPath 'node_modules\@fontsource-variable\inter\LICENSE'
if (Test-Path $fontLicense) { Copy-Item $fontLicense (Join-Path $stage 'Inter-LICENSE.txt') }
$icon = Join-Path $rootPath 'desktop\icons\icon.ico'
Copy-Item (Join-Path $rootPath 'desktop\icons\icon.png') (Join-Path $stage 'Monexus.png')
$baseArgs = @('/nologo','/target:winexe','/platform:x64','/optimize+',"/win32icon:$icon",'/r:System.dll','/r:System.Core.dll','/r:System.Drawing.dll','/r:System.Windows.Forms.dll')
$winmd = Join-Path $env:WINDIR 'System32\WinMetadata'
$facade = Get-ChildItem (Join-Path $env:WINDIR 'Microsoft.NET\assembly\GAC_MSIL\System.Runtime\*\System.Runtime.dll') | Select-Object -First 1
$releaseVersion = if ($env:MONEXUS_RELEASE_VERSION) { $env:MONEXUS_RELEASE_VERSION } else { (Get-Content (Join-Path $rootPath 'package.json') -Raw | ConvertFrom-Json).version }
if ($releaseVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid release version' }
$versionSource = Join-Path $output ('version-' + [guid]::NewGuid().ToString('N') + '.cs')
[IO.File]::WriteAllText($versionSource, ('internal static class BuildVersion { public const string Value = "' + $releaseVersion + '"; }'))
# Ship the monitor independently. Only its expected checksum is compiled into the host.
$buddy = Join-Path $release 'Monexus-Performance-Buddy.exe'
$wpf = Join-Path $framework 'WPF'
& $compiler @baseArgs "/out:$buddy" "/r:$wpf\WindowsBase.dll" "/r:$wpf\PresentationCore.dll" "/r:$wpf\PresentationFramework.dll" '/r:System.Xaml.dll' "/resource:$rootPath\plugins\Review.xaml,review-layout" "/resource:$rootPath\plugins\RobotFrames.png,robot-frames" (Join-Path $rootPath 'plugins\PerformanceBuddy.cs') (Join-Path $rootPath 'plugins\BuddyFace.cs') (Join-Path $rootPath 'plugins\BuddyProcesses.cs')
if ($LASTEXITCODE -ne 0) { throw 'Performance Buddy compilation failed.' }
$hash = [Security.Cryptography.SHA256]::Create()
try { $buddyHash = [BitConverter]::ToString($hash.ComputeHash([IO.File]::ReadAllBytes($buddy))).Replace('-','') } finally { $hash.Dispose() }
$catalog = Join-Path $output ('catalog-' + [guid]::NewGuid().ToString('N') + '.cs')
[IO.File]::WriteAllText($catalog, ('internal static class BuddyPackage { public const string Hash = "' + $buddyHash + '"; }'))
$pluginHost = Join-Path $rootPath 'desktop\PluginLibrary.cs'
$hostArgs = @("/out:$stage\Monexus.exe",$versionSource,"/r:$stage\Microsoft.Web.WebView2.Core.dll","/r:$stage\Microsoft.Web.WebView2.WinForms.dll",'/r:System.Web.Extensions.dll',"/r:$framework\System.Runtime.WindowsRuntime.dll","/r:$($facade.FullName)","/r:$winmd\Windows.Foundation.winmd","/r:$winmd\Windows.UI.winmd","/r:$winmd\Windows.Data.winmd","/r:System.Security.dll","$rootPath\desktop\GmailInbox.cs","$rootPath\desktop\Host.cs")
& $compiler @baseArgs @hostArgs $catalog $pluginHost '/r:System.Net.Http.dll' (Join-Path $rootPath 'desktop\ReleaseCheck.cs') (Join-Path $rootPath 'desktop\DesktopReport.cs') (Join-Path $rootPath 'desktop\InstallPaths.cs') (Join-Path $rootPath 'desktop\PresenterControls.cs') (Join-Path $rootPath 'desktop\MeetingInvitation.cs') (Join-Path $rootPath 'desktop\MessageAlert.cs') (Join-Path $rootPath 'desktop\CloseChoice.cs')
if ($LASTEXITCODE -ne 0) { throw 'Windows host compilation failed.' }
Copy-Item (Join-Path $stage 'Monexus.exe') (Join-Path $stage 'Monexus.Invites.exe')
Add-Type -AssemblyName System.IO.Compression.FileSystem
$payload = Join-Path $output ('payload-' + [guid]::NewGuid().ToString('N') + '.zip')
[IO.Compression.ZipFile]::CreateFromDirectory($stage,$payload,[IO.Compression.CompressionLevel]::Optimal,$false)
$installer = Join-Path $release 'Monexus-Workspace-Setup-x64.exe'
$previousLauncher = Join-Path $output 'Monexus.PreviousLauncher.exe'
& $compiler @baseArgs "/out:$previousLauncher" $versionSource (Join-Path $rootPath 'desktop\PreviousLauncher.cs')
if ($LASTEXITCODE -ne 0) { throw 'Previous-version launcher compilation failed.' }
$setupArgs = @("/out:$installer",$versionSource,'/r:System.Web.Extensions.dll',"/resource:$payload,payload",'/r:Microsoft.CSharp.dll','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll',"$rootPath\desktop\Setup.cs")
& $compiler @baseArgs @setupArgs $catalog $pluginHost '/r:System.Net.Http.dll' "/resource:$bootstrapper,webview2-installer" "/resource:$previousLauncher,previous-launcher" "/win32manifest:$rootPath\desktop\setup.manifest" (Join-Path $rootPath 'desktop\ReleaseCheck.cs') (Join-Path $rootPath 'desktop\DesktopReport.cs') (Join-Path $rootPath 'desktop\InstallPaths.cs') (Join-Path $rootPath 'desktop\InstallerShortcuts.cs') (Join-Path $rootPath 'desktop\WebViewPrerequisite.cs') (Join-Path $rootPath 'desktop\SetupWizard.cs')
if ($LASTEXITCODE -ne 0) { throw 'Installer compilation failed.' }
Get-Item $installer | Select-Object FullName,Length
