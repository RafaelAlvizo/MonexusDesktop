using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;

internal static class WebViewPrerequisite {
    static int Run(string directory, string file, string arguments, int timeout, Action<string> output = null) {
        var start = new ProcessStartInfo(Path.Combine(directory, file), arguments) {
            WorkingDirectory = directory, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = output != null
        };
        using (var process = Process.Start(start)) {
            var captured = output == null ? null : process.StandardOutput.ReadToEndAsync();
            if (!process.WaitForExit(timeout))
                throw new IOException("Windows timed out running " + file + ". Restart Windows and run Monexus setup again.");
            if (captured != null && captured.Wait(1000) && !String.IsNullOrWhiteSpace(captured.Result)) output(captured.Result.Trim());
            return process.ExitCode;
        }
    }

    static bool Available(string directory, Action<string> log) {
        int result = Run(directory, "Monexus.exe", "/check-webview", 30000, log);
        if (result == 0) return true;
        if (result == InstallPaths.RuntimeMissing) return false;
        throw new IOException("Monexus could not check WebView2 on this PC. Windows returned 0x" + result.ToString("X8") + ".");
    }

    static void Install(string directory, Action<string> log) {
        const string file = "MicrosoftEdgeWebview2Setup.exe";
        using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("webview2-installer"))
        using (var target = new FileStream(Path.Combine(directory, file), FileMode.CreateNew, FileAccess.Write, FileShare.None))
            source.CopyTo(target);

        int result = Run(directory, file, "/silent /install", 600000);
        for (int attempt = 0; attempt < 5; attempt++) {
            if (Available(directory, log)) return;
            if (result != 0 || attempt == 4) break;
            Thread.Sleep(1000);
        }
        throw new IOException("Microsoft Edge WebView2 is still unavailable. Connect to the internet and run Monexus setup again. " +
            "If your PC is managed, ask IT to install the Evergreen WebView2 Runtime.\n\nMicrosoft installer code: 0x" + result.ToString("X8"));
    }

    internal static void EnsureInstalled(string directory, Action<string> progress, Action<string> log) {
        if (Available(directory, log)) return;
        string configuredRuntime = Environment.GetEnvironmentVariable("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER");
        if (!String.IsNullOrWhiteSpace(configuredRuntime))
            throw new IOException("Windows is configured to use a specific WebView2 runtime folder, but Monexus could not find a runtime there. " +
                "Ask IT to check WEBVIEW2_BROWSER_EXECUTABLE_FOLDER.\n\n" + configuredRuntime);
        progress("Downloading and installing Microsoft Edge WebView2. Keep this PC connected to the internet.");
        Install(directory, log);
    }
}
