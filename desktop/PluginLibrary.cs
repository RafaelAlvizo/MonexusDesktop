using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

internal sealed class PluginLibrary : IDisposable {
    internal const string Key = @"Software\Monexus\PerformanceBuddy";
    internal static readonly string Folder = Path.Combine(InstallPaths.LocalData, "Plugins", "PerformanceBuddy");
    readonly Control host;
    readonly Action changed;
    internal event Action DetailsRequested;
    Process worker;
    bool busy, disposed;
    string installed = "", startupError = "";
    bool enabled, floating = true;
    int minutes = 5;

    internal PluginLibrary(Control host, Action changed) {
        this.host=host; this.changed=changed;
        using (var key=Registry.CurrentUser.OpenSubKey(Key)) if (key != null) {
            string digest=Convert.ToString(key.GetValue("Installed"));
            if (Regex.IsMatch(digest, "^[A-F0-9]{64}$") && File.Exists(Binary(digest))) installed=digest;
            enabled = installed != "" && Equals(key.GetValue("Enabled"), 1);
            floating = !Equals(key.GetValue("Floating"), 0);
            int savedMinutes;
            if (Int32.TryParse(Convert.ToString(key.GetValue("Minutes")), out savedMinutes)) minutes=Math.Max(1,Math.Min(60,savedMinutes));
        }
    }
    static string Binary(string hash) { return Path.Combine(Folder,hash+".exe"); }
    static string Digest(byte[] bytes) {
        using (var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","");
    }
    internal object State(string error = "") {
        return new { kind="plugin_state", installed=installed!="", enabled, floating, minutes, busy, error=String.IsNullOrEmpty(error) ? startupError : error,
            update=installed!="" && installed!=BuddyPackage.Hash };
    }
    void Save() {
        using (var key=Registry.CurrentUser.CreateSubKey(Key)) {
            key.SetValue("Installed",installed); key.SetValue("Enabled",enabled?1:0);
            key.SetValue("Floating",floating?1:0); key.SetValue("Minutes",minutes);
        }
    }
    void SendConfig() { worker.StandardInput.WriteLine(minutes + (floating?" buddy":" quiet")); }
    internal void Restore() {
        try { Start(); }
        catch (Exception error) {
            enabled=false; startupError=error.Message;
            if(installed!="") Save();
        }
    }
    void Start() {
        if (disposed || !enabled || installed=="") return;
        if (worker!=null && !worker.HasExited) { SendConfig(); return; }
        if (worker!=null) worker.Dispose();
        worker=null;
        if (Digest(File.ReadAllBytes(Binary(installed)))!=installed)
            throw new IOException("The installed plugin failed verification. Remove and reinstall it.");
        var process=new Process { StartInfo=new ProcessStartInfo(Binary(installed)) {
            WorkingDirectory=Folder, UseShellExecute=false, RedirectStandardInput=true,
            RedirectStandardOutput=true, CreateNoWindow=true } };
        process.OutputDataReceived+=(s,e)=>{
            if (e.Data=="details" && !disposed && host.IsHandleCreated)
                host.BeginInvoke(new Action(()=>{ if (!disposed && worker==process && DetailsRequested!=null) DetailsRequested(); }));
            if (e.Data=="hidden" && !disposed && host.IsHandleCreated)
                host.BeginInvoke(new Action(()=>{ if (!disposed && worker==process) { floating=false; Save(); changed(); } }));
        };
        process.EnableRaisingEvents=true;
        process.Exited+=(s,e)=>{
            if (!disposed && host.IsHandleCreated) host.BeginInvoke(new Action(()=>{
                if (!disposed && worker==process) { enabled=false; Stop(); Save(); changed(); }
            }));
        };
        try {
            process.Start(); worker=process; process.BeginOutputReadLine(); SendConfig();
        } catch { if(worker==process) Stop(); else process.Dispose(); throw; }
    }
    void Stop() {
        var process=worker; worker=null;
        if (process==null) return;
        using(process) if (!process.HasExited) {
            process.StandardInput.Close();
            if (!process.WaitForExit(1800)) { process.Kill(); process.WaitForExit(1500); }
        }
    }
    async Task Install() {
        var url="https://github.com/RafaelAlvizo/MonexusDesktop/releases/download/v"+BuildVersion.Value+"/Monexus-Performance-Buddy.exe";
        byte[] bytes=null;
        // Local and offline builds can keep the matching optional asset next to setup.
        string local=null;
        using (var key=Registry.CurrentUser.OpenSubKey(InstallPaths.UninstallKey)) {
            string source=key==null ? null : key.GetValue("PackageFolder") as string;
            if (!String.IsNullOrEmpty(source)) local=Path.Combine(source,"Monexus-Performance-Buddy.exe");
        }
        if (local!=null && File.Exists(local) && new FileInfo(local).Length<=4*1024*1024) {
            byte[] candidate=File.ReadAllBytes(local);
            if (Digest(candidate)==BuddyPackage.Hash) bytes=candidate;
        }
        if (bytes==null) {
            using (var client=new HttpClient { Timeout=TimeSpan.FromSeconds(60), MaxResponseContentBufferSize=4*1024*1024 }) {
                System.Net.ServicePointManager.SecurityProtocol |= System.Net.SecurityProtocolType.Tls12;
                client.DefaultRequestHeaders.UserAgent.ParseAdd("Monexus-Workspace/"+BuildVersion.Value);
                bytes=await client.GetByteArrayAsync(url);
            }
        }
        if (disposed) return;
        if (Digest(bytes)!=BuddyPackage.Hash) throw new IOException("The plugin download failed verification.");
        Directory.CreateDirectory(Folder);
        InstallPaths.CheckOrdinary(Folder);
        string target=Binary(BuddyPackage.Hash);
        string temp=Path.Combine(Folder,Guid.NewGuid().ToString("N")+".tmp");
        try {
            File.WriteAllBytes(temp,bytes);
            if (!File.Exists(target)) File.Move(temp,target);
            else if (Digest(File.ReadAllBytes(target))!=BuddyPackage.Hash) throw new IOException("Remove and reinstall the damaged plugin.");
        } finally { if(File.Exists(temp)) File.Delete(temp); }
        string old=installed;
        Stop();
        installed=BuddyPackage.Hash;
        if (old=="") enabled=true;
        Save(); Start();
        if (old!="" && old!=installed) File.Delete(Binary(old));
    }
    internal async Task Change(string action, int interval, bool show) {
        if (busy || disposed || action=="status") return;
        startupError=""; busy=true; changed();
        try {
            if (action=="install") { await Install(); return; }
            if (installed=="") throw new IOException("Install Performance Buddy first.");
            switch(action) {
                case "remove":
                    Stop(); RemoveFiles(); installed=""; enabled=false; floating=true; minutes=5; break;
                case "enable": enabled=true; Start(); Save(); break;
                case "disable": Stop(); enabled=false; Save(); break;
                case "configure":
                    if (interval<1 || interval>60) throw new ArgumentException("Choose an interval from 1 to 60 minutes.");
                    floating=show; minutes=interval; Save(); if(enabled) Start(); break;
                case "review": if(enabled) { Start(); worker.StandardInput.WriteLine("review"); } break;
                default: throw new ArgumentException("Unknown plugin action.");
            }
        } catch {
            if(worker==null && enabled && installed!="") { enabled=false; Save(); }
            throw;
        } finally { busy=false; }
    }
    internal static void RemoveFiles() {
        if (Directory.Exists(Folder)) {
            InstallPaths.CheckOrdinary(Folder);
            foreach (var file in Directory.GetFiles(Folder))
                if (Regex.IsMatch(Path.GetFileName(file),@"^([A-F0-9]{64}\.exe|[a-f0-9]{32}\.tmp)$")) File.Delete(file);
            if (Directory.GetFileSystemEntries(Folder).Length==0) Directory.Delete(Folder);
        }
        Registry.CurrentUser.DeleteSubKeyTree(Key,false);
    }
    public void Dispose() { disposed=true; Stop(); }
}
