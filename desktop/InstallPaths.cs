using System;
using System.Diagnostics;
using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Win32;

internal static class InstallPaths {
    // Exit code used only by the staged host's /check-webview prerequisite check.
    internal const int RuntimeMissing = 20;
    static readonly SecurityIdentifier User = WindowsIdentity.GetCurrent().User;
    internal static readonly string InstallerMutex = @"Local\MonexusWorkspaceInstaller-" + User.Value;
    internal const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\MonexusWorkspace";
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    internal static readonly string LocalRoot = Path.Combine(Local, "Programs", "Monexus Workspace");
    internal static readonly string LocalData = Path.Combine(Local, "Monexus");
    internal static readonly string Root = FindRoot();
    internal static readonly string Profile = Path.Combine(Root == LocalRoot ? LocalData : Root, "WebView");
    internal static readonly string SeparateProfile = Path.Combine(Path.GetDirectoryName(Profile), "StartupHelp", "SeparateProfile");

    internal static bool HasFolderOverride() { return FolderOverrideSource() != null; }
    internal static string FolderOverrideSource() {
        if (!String.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER"))) return "WEBVIEW2_USER_DATA_FOLDER";
        try {
            foreach (var hive in new[] { RegistryHive.CurrentUser, RegistryHive.LocalMachine })
                foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
                    using (var root = RegistryKey.OpenBaseKey(hive, view))
                    using (var key = root.OpenSubKey(@"Software\Policies\Microsoft\Edge\WebView2\UserDataFolder")) {
                        if (key == null) continue;
                        foreach (var app in new[] { "Monexus.Workspace", "Monexus.exe", "*" })
                            if (!String.IsNullOrEmpty(key.GetValue(app) as string)) return hive + " " + view + " UserDataFolder for " + app;
                    }
        } catch (System.Security.SecurityException) { return "Windows policy access restricted"; }
        catch (UnauthorizedAccessException) { return "Windows policy access restricted"; }
        return null;
    }

    internal static string SelectedProfile() {
        if (HasFolderOverride()) return Profile;
        using (var key = Registry.CurrentUser.OpenSubKey(UninstallKey)) {
            if (key != null && Equals(key.GetValue("UseSeparateProfile"), 1)) return SeparateProfile;
        }
        return File.Exists(Profile + "-Recovery.active") ? Profile + "-Recovery" : Profile;
    }

    internal static string QuitEvent(string name) { return @"Local\" + name + ".Quit." + User.Value; }
    internal static bool SignalQuit(string name) {
        System.Threading.EventWaitHandle signal;
        if (System.Threading.EventWaitHandle.TryOpenExisting(QuitEvent(name), out signal)) using (signal) return signal.Set();
        return false;
    }
    const string StartupKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string InviteStartupName = "Monexus Meeting Invitations";
    internal static bool InviteStartupEnabled() {
        try {
            using (var key = Registry.CurrentUser.OpenSubKey(StartupKey)) {
                return key != null && key.GetValue(InviteStartupName) is string;
            }
        } catch (System.Security.SecurityException) {} catch (UnauthorizedAccessException) {} catch (IOException) {}
        return false;
    }
    internal static void ConfigureInviteStartup(string executable) {
        using (var key = Registry.CurrentUser.CreateSubKey(StartupKey)) {
            if (executable == null) key.DeleteValue(InviteStartupName, false);
            else key.SetValue(InviteStartupName, "\"" + executable + "\"");
        }
    }
    internal static void StartInstalledExecutable(string executable, string arguments) {
        using (Process.Start(new ProcessStartInfo(executable, arguments) {
            UseShellExecute = false,
            WorkingDirectory = Path.GetDirectoryName(executable)
        })) {}
    }

    static string FindRoot() {
        using (var key = Registry.CurrentUser.OpenSubKey(UninstallKey)) {
            var registered = key == null ? null : key.GetValue("InstallLocation") as string;
            var priorRoot = Path.Combine(@"D:\Monexus", User.Value);
            if (String.Equals(registered, priorRoot, StringComparison.OrdinalIgnoreCase) && Directory.Exists(priorRoot))
                return priorRoot;
        }
        return LocalRoot;
    }

    internal static string EnsureRoot() {
        if (Root == LocalRoot) {
            Directory.CreateDirectory(Root);
            CheckOrdinary(Root);
            return Root;
        }
        CheckOrdinary(Path.GetDirectoryName(Root));
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(true,false);
        security.SetOwner(User);
        foreach (var sid in new [] { User, new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null),
                new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid,null) })
            security.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        Directory.CreateDirectory(Root,security);
        CheckOrdinary(Root);
        if (!User.Equals(Directory.GetAccessControl(Root).GetOwner(typeof(SecurityIdentifier))))
            throw new IOException("This Monexus folder belongs to another Windows account.");
        return Root;
    }
    internal static void CheckOrdinary(string path) {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("Monexus cannot migrate a linked folder or file: "+path);
    }
}
