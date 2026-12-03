using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;
using System.Net;
using System.Web.Script.Serialization;
using System.Security.Cryptography;
using System.Linq;
using System.Collections.Generic;

[assembly: AssemblyFileVersion(BuildVersion.Value + ".0")]
[assembly: AssemblyProduct("Monexus Workspace Installer")]
internal static class Setup {
    const string Product="Monexus Workspace",Version=BuildVersion.Value,Id="Monexus.Workspace";
    static readonly string Root=InstallPaths.Root;
    static readonly string Shortcut=InstallerShortcuts.PathFor(Environment.SpecialFolder.Programs, Product+".lnk");
    static readonly string InstalledApp=Path.Combine(Root, "app-"+Version, "Monexus.exe");
    const string UninstallKey=InstallPaths.UninstallKey;
    [DllImport("shell32.dll")] static extern void SHChangeNotify(int eventId,uint flags,IntPtr item1,IntPtr item2);
    static readonly string UpdateShortcut=InstallerShortcuts.PathFor(Environment.SpecialFolder.DesktopDirectory, "Update Monexus Workspace.lnk");
    static readonly string DesktopShortcut=InstallerShortcuts.PathFor(Environment.SpecialFolder.DesktopDirectory, Product+".lnk");
    const string InstallerName = "Monexus-Workspace-Setup-x64.exe";
    static Version InstallerVersion(string path) {
        if (String.IsNullOrEmpty(path) || !File.Exists(path)) return null;
        var info = FileVersionInfo.GetVersionInfo(path);
        if (info.ProductName != "Monexus Workspace Installer") return null;
        return new Version(info.FileMajorPart, info.FileMinorPart, info.FileBuildPart);
    }
    static WebClient GitHubClient() {
        var client = new WebClient();
        client.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.BypassCache);
        client.Headers["User-Agent"] = "MonexusWorkspace/" + Version;
        client.Headers[HttpRequestHeader.CacheControl] = "no-cache";
        return client;
    }
    static Version InstalledVersion() {
        using (var key = Registry.CurrentUser.OpenSubKey(UninstallKey)) {
            Version installed;
            if (key != null && System.Version.TryParse(key.GetValue("DisplayVersion") as string, out installed) &&
                File.Exists(Path.Combine(Root, "app-" + installed, "Monexus.exe"))) return installed;
        }
        throw new InvalidDataException("Could not verify the installed workspace. Run the latest Monexus installer to repair it.");
    }
    static Version FolderVersion(string directory) {
        string name = Path.GetFileName(directory);
        Version version;
        if (!name.StartsWith("app-", StringComparison.OrdinalIgnoreCase) ||
            !System.Version.TryParse(name.Substring(4), out version) || version.Build < 0 || version.Revision >= 0 ||
            name.Substring(4) != version.ToString()) return null;
        return version;
    }
    static bool IsInstallRoot(string directory) {
        return String.Equals(directory, Root, StringComparison.OrdinalIgnoreCase) ||
            String.Equals(directory, InstallPaths.LocalRoot, StringComparison.OrdinalIgnoreCase);
    }
    static Version RunningVersion(string[] args) {
        string caller = args.SingleOrDefault(a => a.StartsWith("/running:"));
        Version running = caller == null ? null : new Version(caller.Substring(9));
        // Older hosts and the desktop update shortcut both start us with just /update.
        foreach (var process in Process.GetProcessesByName("Monexus")) using (process) {
            try {
                if (process.SessionId != Process.GetCurrentProcess().SessionId) continue;
                string directory = Path.GetDirectoryName(process.MainModule.FileName);
                var version = IsInstallRoot(Path.GetDirectoryName(directory)) ? FolderVersion(directory) : null;
                if (version == null) throw new InvalidDataException("Could not verify the version of the open Monexus window. Quit Monexus and check again from the update shortcut.");
                if (running == null || version < running) running = version;
            } catch (InvalidOperationException) { if (!process.HasExited) throw; }
        }
        return running;
    }
    enum UpdateAction { Install, Switch, Current }
    static Dictionary<string, object> ReadRelease(WebClient web, string release, out Version version) {
        var json = web.DownloadString("https://api.github.com/repos/RafaelAlvizo/MonexusDesktop/releases/" + release);
        var metadata = new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(json);
        string tag = (string)metadata["tag_name"];
        if (!System.Text.RegularExpressions.Regex.IsMatch(tag, @"^v\d+\.\d+\.\d+$") ||
            !System.Version.TryParse(tag.Substring(1), out version))
            throw new InvalidDataException("Unexpected release version.");
        return metadata;
    }
    static UpdateAction CompareVersions(Version published, Version asset, Version installed, Version running, Version offered) {
        if (asset != published || (offered != null && published < offered))
            throw new InvalidDataException("GitHub returned conflicting release versions. Please check again.");
        if (running != null && running > installed)
            throw new InvalidDataException("The open workspace is newer than the registered installation. Run the latest installer to repair it.");
        if (published < installed)
            throw new InvalidDataException("Installed version " + installed + " is newer than the published release " + published + ".");
        if (published > installed) return UpdateAction.Install;
        if (running != null && running < installed) return UpdateAction.Switch;
        return UpdateAction.Current;
    }
    static void ShowUpdate(string[] args) {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        try {
            var installed = InstalledVersion();
            var running = RunningVersion(args);
            string confirmed = args.SingleOrDefault(a => a.StartsWith("/confirmed:"));
            var offered = confirmed == null ? null : new Version(confirmed.Substring(11));
            Version available;
            string download;
            using (var web = GitHubClient()) {
                var release = ReadRelease(web, "latest", out available);
                // Cross-check before declaring the workspace current or discarding a newer offer.
                Version publishedAsset = available;
                if (available <= installed || (offered != null && available < offered)) {
                    using (var check = new ReleaseCheck()) publishedAsset = check.Latest().GetAwaiter().GetResult();
                    if (publishedAsset > available)
                        release = ReadRelease(web, "tags/v" + publishedAsset, out available);
                }
                var action = CompareVersions(available, publishedAsset, installed, running, offered);
                if (action == UpdateAction.Current) {
                    MessageBox.Show("Monexus " + installed + " is up to date.", Product);
                    return;
                }
                if (action == UpdateAction.Switch) {
                    if (MessageBox.Show("Monexus " + running + " is open. Save your work and switch to installed version " + installed + "?",
                        Product, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes) {
                        string app = WithInstallerLock(() => {
                            var current = InstalledVersion();
                            CloseInstalledApps();
                            return Path.Combine(Root, "app-" + current, "Monexus.exe");
                        });
                        InstallPaths.StartInstalledExecutable(app, "");
                    }
                    return;
                }
                var assets = (System.Collections.IEnumerable)release["assets"];
                var asset = assets.Cast<Dictionary<string,object>>().Single(a => (string)a["name"] == InstallerName);
                string expected = Convert.ToString(asset["digest"]);
                if (!System.Text.RegularExpressions.Regex.IsMatch(expected, "^sha256:[0-9a-f]{64}$"))
                    throw new InvalidDataException("The release has no installer checksum.");
                if (offered != available && MessageBox.Show("Install Monexus " + available + "?", Product, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
                var folder = Directory.CreateDirectory(Path.Combine(InstallPaths.EnsureRoot(), "Updates", available.ToString()));
                download = Path.Combine(folder.FullName, InstallerName);
                string temp = Path.Combine(folder.FullName, Guid.NewGuid().ToString("N") + ".exe");
                try {
                    web.DownloadFile("https://github.com/RafaelAlvizo/MonexusDesktop/releases/download/v" + available + "/" + InstallerName, temp);
                    string digest = "sha256:" + BitConverter.ToString(Digest(temp)).Replace("-", "").ToLowerInvariant();
                    if (digest != expected || InstallerVersion(temp) != available) throw new InvalidDataException("Release verification failed.");
                    if (File.Exists(download)) File.Replace(temp, download, null); else File.Move(temp, download);
                } finally { if (File.Exists(temp)) File.Delete(temp); }
            }
            InstallPaths.StartInstalledExecutable(download, "/quiet /relaunch /wait:" + Process.GetCurrentProcess().Id);
        } catch (Exception error) {
            if (MessageBox.Show(error.Message + "\n\nChoose a local update installer?", Product,
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
            using (var picker = new OpenFileDialog { Filter = "Monexus installer (*.exe)|*.exe" }) {
                if (picker.ShowDialog() != DialogResult.OK) return;
                var found = InstallerVersion(picker.FileName);
                // A matching installer can repair a missing workspace or redirect an old shortcut.
                if (found == null) { MessageBox.Show("Choose a Monexus Workspace installer.", Product); return; }
                using (var key = Registry.CurrentUser.OpenSubKey(UninstallKey)) {
                    Version registered;
                    if (key != null && System.Version.TryParse(key.GetValue("DisplayVersion") as string, out registered) && found < registered) {
                        MessageBox.Show("Choose a Monexus installer for version " + registered + " or newer.", Product); return;
                    }
                }
                if (MessageBox.Show("Install newest version?", Product, MessageBoxButtons.YesNo) == DialogResult.Yes)
                    InstallPaths.StartInstalledExecutable(picker.FileName, "/quiet /relaunch /wait:" + Process.GetCurrentProcess().Id);
            }
        }
    }
    static void CloseInstalledApps() {
        // The registered quit event also reaches a hidden tray window. Older versions only hide on WM_CLOSE.
        foreach (string name in new[] { "Monexus", "Monexus.Invites" }) {
            foreach (var process in Process.GetProcessesByName(name)) using (process) {
                try {
                    if (process.SessionId != Process.GetCurrentProcess().SessionId) continue;
                    string executable = process.MainModule.FileName;
                    string directory = Path.GetDirectoryName(executable);
                    if (!IsInstallRoot(Path.GetDirectoryName(directory)) || FolderVersion(directory) == null) continue;
                    bool signaled = InstallPaths.SignalQuit(name);
                    if (!signaled || !process.WaitForExit(28000)) {
                        process.CloseMainWindow();
                        if (!process.WaitForExit(2000)) process.Kill();
                    }
                    if (!process.WaitForExit(10000)) throw new IOException("Windows could not close the installed workspace.");
                } catch (InvalidOperationException) { if (!process.HasExited) throw; }
            }
        }
    }
    static string[] PayloadNames(){using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))using(var z=new ZipArchive(s,ZipArchiveMode.Read)){var names=new System.Collections.Generic.List<string>();foreach(var e in z.Entries)names.Add(e.FullName.Replace('/','\\'));return names.ToArray();}}
    static byte[] Digest(string path) {
        using(var input=File.OpenRead(path))using(var hash=SHA256.Create())return hash.ComputeHash(input);
    }
    static void CopyTree(string source,string target,bool staging) {
        InstallPaths.CheckOrdinary(source);
        Directory.CreateDirectory(target);
        InstallPaths.CheckOrdinary(target);
        foreach(var file in Directory.GetFiles(source)) {
            InstallPaths.CheckOrdinary(file);
            string dest=Path.Combine(target,Path.GetFileName(file));
            if(File.Exists(dest)) {
                InstallPaths.CheckOrdinary(dest);
                if(Digest(file).SequenceEqual(Digest(dest)))continue;
                if(!staging)throw new IOException("A different file already exists in the destination: "+dest);
            }
            File.Copy(file,dest,staging);
            if(!Digest(file).SequenceEqual(Digest(dest)))throw new IOException("Migration could not verify "+file);
        }
        foreach(var dir in Directory.GetDirectories(source))CopyTree(dir,Path.Combine(target,Path.GetFileName(dir)),staging);
    }
    static void MigrateDirectory(string source,string dest,List<Action> cleanup) {
        if(!Directory.Exists(source))return;
        // Only remove the legacy tree after publishing and verifying the copy.
        if(!Directory.Exists(dest)) {
            var staging=dest+".migrating";
            CopyTree(source,staging,true);
            Directory.Move(staging,dest);
        } else CopyTree(source,dest,false);
        cleanup.Add(delegate { Directory.Delete(source,true); });
    }
    static List<Action> MigrateLegacy() {
        var cleanup=new List<Action>();
        var oldRoot=InstallPaths.LocalRoot;
        if(Root==oldRoot)return cleanup;
        var oldData=InstallPaths.LocalData;
        if(Directory.Exists(oldData)) {
            InstallPaths.CheckOrdinary(oldData);
            MigrateDirectory(Path.Combine(oldData,"WebView"),InstallPaths.Profile,cleanup);
            cleanup.Add(delegate { if(Directory.GetFileSystemEntries(oldData).Length==0)Directory.Delete(oldData); });
        }
        if(!Directory.Exists(oldRoot))return cleanup;
        InstallPaths.CheckOrdinary(oldRoot);
        foreach(var dir in Directory.GetDirectories(oldRoot,"app-*")) {
            var name=Path.GetFileName(dir);
            if(System.Text.RegularExpressions.Regex.IsMatch(name,@"^app-\d+\.\d+\.\d+$") && File.Exists(Path.Combine(dir,"Monexus.exe")))
                MigrateDirectory(dir,Path.Combine(Root,name),cleanup);
        }
        var oldSetup=Path.Combine(oldRoot,"MonexusSetup.exe");
        if(InstallerVersion(oldSetup)!=null)cleanup.Add(delegate { File.Delete(oldSetup); });
        cleanup.Add(delegate { if(Directory.GetFileSystemEntries(oldRoot).Length==0)Directory.Delete(oldRoot); });
        return cleanup;
    }
    static string WithInstallerLock(Func<string> operation) {
        using (var guard = new System.Threading.Mutex(false, InstallPaths.InstallerMutex)) {
            bool acquired;
            try { acquired = guard.WaitOne(0); } catch (System.Threading.AbandonedMutexException) { acquired = true; }
            if (!acquired) throw new IOException("Another Monexus installer is already running. Finish that setup, then retry.");
            try { return operation(); } finally { guard.ReleaseMutex(); }
        }
    }

    static void RedirectPreviousLaunchers(string root, Version current, string temp, Stack<Action> rollback) {
        string replacement = Path.Combine(temp, "PreviousLauncher.exe");
        foreach (string directory in Directory.GetDirectories(root, "app-*")) {
            var previous = FolderVersion(directory);
            if (previous == null || previous >= current) continue;
            string executable = Path.Combine(directory, "Monexus.exe");
            if (!File.Exists(executable)) continue;
            InstallPaths.CheckOrdinary(directory);
            InstallPaths.CheckOrdinary(executable);
            string assembly;
            try { assembly = AssemblyName.GetAssemblyName(executable).Name; }
            catch (BadImageFormatException) { continue; }
            if (assembly != "Monexus" && assembly != "Monexus.PreviousLauncher") continue;
            using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("previous-launcher"))
            using (var output = File.Create(replacement)) source.CopyTo(output);
            string backup = Path.Combine(temp, "previous-" + previous + ".exe");
            File.Replace(replacement, executable, backup);
            rollback.Push(() => File.Replace(backup, executable, null));
        }
    }

    internal static string Install(SetupOptions options, DesktopReport report, Action<int,string> changed) {
        return WithInstallerLock(() => InstallFiles(options, report, (step, text) => { report.Write(text); changed(step, text); }));
    }

    static void PrepareAppDirectory(string directory, string root, Stack<Action> rollback) {
        if (!String.Equals(directory, root, StringComparison.OrdinalIgnoreCase))
            PrepareAppDirectory(Path.GetDirectoryName(directory), root, rollback);
        if (!Directory.Exists(directory)) {
            Directory.CreateDirectory(directory);
            rollback.Push(() => Directory.Delete(directory, false));
        }
        InstallPaths.CheckOrdinary(directory);
    }

    static string InstallFiles(SetupOptions options, DesktopReport report, Action<int,string> progress) {
        progress(0, "Checking your installation folder and running apps.");
        bool upgraded = false;
        using (var key = Registry.CurrentUser.OpenSubKey(UninstallKey)) {
            report.Write("Requested action: " + options.Action + "; previously installed version: " + (key == null ? "none" : Convert.ToString(key.GetValue("DisplayVersion"))));
            Version existing;
            upgraded = key != null && System.Version.TryParse(key.GetValue("DisplayVersion") as string, out existing) && existing < new Version(Version);
            if (key != null && System.Version.TryParse(key.GetValue("DisplayVersion") as string, out existing) && existing > new Version(Version))
                throw new IOException("A newer version is already installed. Use the latest Monexus installer.");
        }
        InstallPaths.EnsureRoot();
        var temp=Path.Combine(Root,"Staging-"+Guid.NewGuid().ToString("N"));
        var staged = Path.Combine(temp, "app");
        var backups = Path.Combine(temp, "backup");
        var versionDir = Path.Combine(Root, "app-" + Version);
        var rollback = new Stack<Action>();
        bool keepBackup = false;
        string installingFile = null;
        try {
            Directory.CreateDirectory(staged);
            using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))
            using(var z=new ZipArchive(s,ZipArchiveMode.Read)) z.ExtractToDirectory(staged);
            progress(1, "Checking Microsoft Edge WebView2.");
            WebViewPrerequisite.EnsureInstalled(staged, text => progress(1, text), report.Write);
            CloseInstalledApps();
            var cleanup=MigrateLegacy();
            progress(2, "Installing and verifying workspace files.");
            using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))
            using(var zip=new ZipArchive(s,ZipArchiveMode.Read))
            using(var hash=SHA256.Create()) {
                foreach(var entry in zip.Entries) {
                    if (entry.Name.Length == 0) continue;
                    string name=entry.FullName.Replace('/','\\');
                    string src=Path.Combine(staged,name), dest=Path.Combine(versionDir,name);
                    installingFile = dest;
                    string backup=Path.Combine(backups,name);
                    PrepareAppDirectory(Path.GetDirectoryName(dest),versionDir,rollback);
                    if (File.Exists(dest)) {
                        InstallPaths.CheckOrdinary(dest);
                        Directory.CreateDirectory(Path.GetDirectoryName(backup));
                        File.Replace(src,dest,backup);
                        rollback.Push(() => File.Replace(backup,dest,null));
                    } else {
                        File.Move(src,dest);
                        rollback.Push(() => File.Delete(dest));
                    }
                    using(var original=entry.Open())
                        if (!Digest(dest).SequenceEqual(hash.ComputeHash(original))) throw new IOException("File verification failed for "+name+".");
                }
            }
            installingFile = null;
            report.Write("Verified the SHA-256 hashes of the installed package files in " + versionDir);
            // Keep the verified payload if registration fails, but restore any previous launchers.
            rollback.Clear();
            RedirectPreviousLaunchers(Root, new Version(Version), temp, rollback);
            progress(3, "Registering Monexus and applying your shortcut choices.");
            string exe=Path.Combine(versionDir,"Monexus.exe"),setup=Path.Combine(Root,"MonexusSetup.exe");
            if(!String.Equals(Application.ExecutablePath,setup,StringComparison.OrdinalIgnoreCase)) {
                string next=Path.Combine(temp,"NextSetup.exe");
                File.Copy(Application.ExecutablePath,next);
                if(File.Exists(setup)) File.Replace(next,setup,null); else File.Move(next,setup);
            }
            var missing = new List<string>();
            if (!InstallerShortcuts.TryCreate(Shortcut, exe, "", Product, Id)) missing.Add("Start menu shortcut");
            ApplyShortcut(DesktopShortcut, options.Desktop, exe, "", "Monexus Workspace", Id, missing);
            ApplyShortcut(UpdateShortcut, options.UpdateDesktop, setup, "/update", "Update Monexus Workspace", null, missing);
            using(var k=Registry.CurrentUser.CreateSubKey(@"Software\Classes\AppUserModelId\"+Id)){k.SetValue("DisplayName",Product);k.SetValue("CustomActivator","{DC295354-75BA-4CEC-849B-1768E030278B}");k.SetValue("IconUri",Path.Combine(versionDir,"Monexus.png"));}
            using(var k=Registry.CurrentUser.CreateSubKey(@"Software\Classes\monexus-workspace")){k.SetValue("","URL:Monexus Workspace");k.SetValue("URL Protocol","");using(var action=k.CreateSubKey(@"shell\open\command"))action.SetValue("","\""+exe+"\" \"%1\"");}
            using(var k=Registry.CurrentUser.CreateSubKey(UninstallKey)){
                if (upgraded) k.SetValue("UpdatedTo", Version);
                k.SetValue("PackageFolder", Path.GetDirectoryName(Application.ExecutablePath));
                k.SetValue("DisplayName",Product);k.SetValue("DisplayVersion",Version);k.SetValue("UpdateSource",setup);k.SetValue("Publisher","Monexus");k.SetValue("DisplayIcon",exe);k.SetValue("InstallLocation",Root);k.SetValue("UninstallString","\""+setup+"\" /uninstall");
                k.SetValue("DesktopShortcut",options.Desktop ? 1 : 0);k.SetValue("UpdateShortcut",options.UpdateDesktop ? 1 : 0);
            }
            rollback.Clear();
            if (InstallPaths.InviteStartupEnabled()) {
                try { InstallPaths.ConfigureInviteStartup(Path.Combine(versionDir, "Monexus.Invites.exe")); }
                catch (Exception error) { report.Failure(error); }
            }
            foreach(var finish in cleanup) {
                try { finish(); } catch(IOException ex) { report.Write("Legacy cleanup: " + ex.Message); }
                catch(UnauthorizedAccessException ex) { report.Write("Legacy cleanup: " + ex.Message); }
            }
            SHChangeNotify(0x08000000,0,IntPtr.Zero,IntPtr.Zero);
            return missing.Count == 0 ? "" : "Windows could not apply these shortcut choices: " + String.Join(", ", missing) + ".";
        } catch {
            if (installingFile != null) report.Write("Package file being installed: " + installingFile);
            while (rollback.Count > 0) {
                try { rollback.Pop()(); }
                catch (Exception error) { keepBackup = true; report.Write("Restore failed: " + error.Message + ". Backup: " + backups); }
            }
            throw;
        } finally {
            // An unfinished Windows prerequisite installer can still hold a staging file.
            try { if (!keepBackup && Directory.Exists(temp)) Directory.Delete(temp, true); }
            catch (IOException) {}
            catch (UnauthorizedAccessException) {}
        }
    }
    static void ApplyShortcut(string path, bool wanted, string target, string arguments, string label, string appId, List<string> missing) {
        if (File.Exists(path) && !InstallerShortcuts.IsMonexusLink(path,Root)) {
            if (wanted) missing.Add(label);
            return;
        }
        if (wanted) {
            if (!InstallerShortcuts.TryCreate(path,target,arguments,label,appId)) missing.Add(label);
        } else if (File.Exists(path)) {
            try { File.Delete(path); }
            catch (IOException) { missing.Add(label); } catch (UnauthorizedAccessException) { missing.Add(label); }
        }
    }
    static void Uninstall(){
        CloseInstalledApps();
        InstallPaths.ConfigureInviteStartup(null);
        PluginLibrary.RemoveFiles();
        var app=Path.Combine(Root,"app-"+Version);
        foreach(var name in PayloadNames()){var f=Path.Combine(app,name);if(File.Exists(f))File.Delete(f);}
        if(Directory.Exists(app)){var dirs=Directory.GetDirectories(app,"*",SearchOption.AllDirectories);Array.Sort(dirs,(a,b)=>b.Length.CompareTo(a.Length));foreach(var d in dirs)if(Directory.GetFileSystemEntries(d).Length==0)Directory.Delete(d);if(Directory.GetFileSystemEntries(app).Length==0)Directory.Delete(app);}
        if(File.Exists(UpdateShortcut) && InstallerShortcuts.IsMonexusLink(UpdateShortcut,Root))File.Delete(UpdateShortcut);
        if(File.Exists(DesktopShortcut) && InstallerShortcuts.IsMonexusLink(DesktopShortcut,Root))File.Delete(DesktopShortcut);
        if(File.Exists(Shortcut))File.Delete(Shortcut);Registry.CurrentUser.DeleteSubKeyTree(UninstallKey,false);Registry.CurrentUser.DeleteSubKeyTree(@"Software\Classes\AppUserModelId\"+Id,false);Registry.CurrentUser.DeleteSubKeyTree(@"Software\Classes\monexus-workspace",false);
        var installedSetup=Path.Combine(Root,"MonexusSetup.exe");if(File.Exists(installedSetup)&&!String.Equals(installedSetup,Application.ExecutablePath,StringComparison.OrdinalIgnoreCase))File.Delete(installedSetup);
        if(Directory.Exists(Root)&&Directory.GetFileSystemEntries(Root).Length==0)Directory.Delete(Root);
    }
    [STAThread] static int Main(string[] args){
        bool silent=Array.Exists(args,a=>a.Equals("/quiet",StringComparison.OrdinalIgnoreCase)),remove=Array.Exists(args,a=>a.Equals("/uninstall",StringComparison.OrdinalIgnoreCase));
        Application.EnableVisualStyles();
        if(Array.Exists(args,a=>a.Equals("/update",StringComparison.OrdinalIgnoreCase))){
            bool first;
            using(var guard=new System.Threading.Mutex(true, @"Local\Monexus.UpdateCheck",out first)) { if(first) ShowUpdate(args); }
            return 0;
        }
        bool reopen = Array.IndexOf(args, "/relaunch") >= 0;
        if (!remove && !silent) using (var installed = Registry.CurrentUser.OpenSubKey(UninstallKey)) {
            Version previous;
            if (installed != null && System.Version.TryParse(installed.GetValue("DisplayVersion") as string, out previous) && previous < new Version(Version)) {
                if (MessageBox.Show("Install newest version?", Product, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
                silent = true; reopen = true;
            }
        }
        if(remove&&!silent&&MessageBox.Show("Uninstall Monexus Workspace for this user?",Product,MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return 0;
        try{
            if(remove&&String.Equals(Application.ExecutablePath,Path.Combine(Root,"MonexusSetup.exe"),StringComparison.OrdinalIgnoreCase)){
                string helper=Path.Combine(Root,"Monexus-Uninstall-"+Guid.NewGuid().ToString("N")+".exe");File.Copy(Application.ExecutablePath,helper);
                Process.Start(helper,"/uninstall /quiet /wait:"+Process.GetCurrentProcess().Id);return 0;
            }
            foreach(string a in args)if(a.StartsWith("/wait:")){int pid;if(Int32.TryParse(a.Substring(6),out pid))try{using(var previous=Process.GetProcessById(pid))if(!previous.WaitForExit(30000))throw new IOException("The previous installer is still running.");}catch(ArgumentException){}}
            if (remove) { WithInstallerLock(() => { Uninstall(); return ""; }); return 0; }
            var options = new SetupOptions(args, silent, UpdateShortcut);
            var report = DesktopReport.Create("Setup");
            if (!silent) using (var wizard = new SetupWizard(options, report, InstalledApp)) {
                Application.Run(wizard);
                return wizard.Result;
            }
            try {
                string note = Install(options, report, (step, detail) => {});
                report.Write("Installation verified. " + note);
                if (reopen) InstallPaths.StartInstalledExecutable(InstalledApp, report.LaunchArgument);
                if (note.Length != 0) Console.Error.WriteLine(note);
            } catch (Exception error) {
                report.Failure(error); Console.Error.WriteLine("Setup report: " + report.FileName); throw;
            }
            return 0;
        }catch(Exception e){if(!silent || reopen)MessageBox.Show(e.Message,Product,MessageBoxButtons.OK,MessageBoxIcon.Error);else Console.Error.WriteLine(e.Message);return 1;}
    }
}
