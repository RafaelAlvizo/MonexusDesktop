using System;
using System.IO;
using System.Security;
using Microsoft.Win32;

internal sealed class DesktopReport {
    internal readonly string FileName;
    internal string LaunchArgument { get { return FileName == null ? "" : "/report:" + Path.GetFileNameWithoutExtension(FileName); } }
    static string[] Folders() {
        return new[] { Path.Combine(Path.GetDirectoryName(InstallPaths.Profile), "Setup logs"), Path.GetTempPath() };
    }
    DesktopReport(string path) { FileName = path; }
    internal static DesktopReport LatestStartup() {
        FileInfo newest = null;
        foreach (string folder in Folders()) {
            try {
                foreach (var file in new DirectoryInfo(folder).EnumerateFiles("Monexus-Startup-*.txt"))
                    if (newest == null || file.LastWriteTimeUtc > newest.LastWriteTimeUtc) newest = file;
            } catch (IOException) {} catch (UnauthorizedAccessException) {} catch (SecurityException) {}
        }
        return newest == null ? null : new DesktopReport(newest.FullName);
    }

    internal static DesktopReport Create(string kind) {
        string name = "Monexus-" + kind + "-" + Guid.NewGuid().ToString("N") + ".txt";
        foreach (string folder in Folders()) {
            try {
                Directory.CreateDirectory(folder);
                string path = Path.Combine(folder, name);
                using (var output = new StreamWriter(new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.Read))) {
                    output.WriteLine("Monexus Workspace " + BuildVersion.Value + " | " + DateTimeOffset.Now.ToString("u"));
                    output.WriteLine("Windows " + WindowsBuild() + " | " + (Environment.Is64BitProcess ? "x64" : "x86"));
                    output.WriteLine("Install folder: " + InstallPaths.Root);
                    output.WriteLine("WebView2 user data override: " + (InstallPaths.FolderOverrideSource() ?? "none"));
                    foreach (string key in new[] { "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS" })
                        output.WriteLine(key + ": " + (String.IsNullOrEmpty(Environment.GetEnvironmentVariable(key)) ? "unset" : "configured"));
                }
                return new DesktopReport(path);
            } catch (IOException) {} catch (UnauthorizedAccessException) {} catch (SecurityException) {}
        }
        return new DesktopReport(null);
    }

    static string WindowsBuild() {
        try {
            using (var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion"))
                if (key != null) return key.GetValue("CurrentBuildNumber") + "." + key.GetValue("UBR");
        } catch (SecurityException) {} catch (UnauthorizedAccessException) {} catch (IOException) {}
        return Environment.OSVersion.Version.ToString();
    }

    internal static DesktopReport FromArguments(string[] args) {
        foreach (string arg in args) {
            foreach (string kind in new[] { "Monexus-Setup-", "Monexus-Startup-" }) {
                string prefix = "/report:" + kind;
                Guid id;
                if (!arg.StartsWith(prefix, StringComparison.Ordinal) || !Guid.TryParseExact(arg.Substring(prefix.Length), "N", out id)) continue;
                foreach (string folder in Folders()) {
                    string path = Path.Combine(folder, kind + id.ToString("N") + ".txt");
                    if (File.Exists(path)) return new DesktopReport(path);
                }
            }
        }
        return null;
    }

    internal void Write(string message) {
        if (FileName == null) return;
        try { File.AppendAllText(FileName, DateTime.Now.ToString("HH:mm:ss.fff") + "  " + message + Environment.NewLine); }
        catch (IOException) {} catch (UnauthorizedAccessException) {} catch (SecurityException) {}
    }
    internal void Failure(Exception error) {
        Write("Failed (0x" + error.GetBaseException().HResult.ToString("X8") + ") " + error);
    }
    internal void Open() {
        InstallPaths.StartInstalledExecutable(Path.Combine(Environment.SystemDirectory, "notepad.exe"), "\"" + FileName + "\"");
    }
}
