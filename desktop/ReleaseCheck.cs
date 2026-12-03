using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

internal sealed class ReleaseCheck : IDisposable {
    const string Asset = "https://github.com/RafaelAlvizo/MonexusDesktop/releases/latest/download/Monexus-Workspace-Setup-x64.exe";
    static readonly Regex Published = new Regex(@"^/RafaelAlvizo/MonexusDesktop/releases/download/v(\d+\.\d+\.\d+)/Monexus-Workspace-Setup-x64\.exe$");
    readonly HttpClient client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(12) };
    Task<string> pending;
    DateTime checkedAt;
    string available = "";

    internal static Version PublishedVersion(Uri location) {
        Version version;
        if (location != null && location.IsAbsoluteUri && location.Scheme == "https" && location.IsDefaultPort && location.Host == "github.com") {
            var match = Published.Match(location.AbsolutePath);
            if (match.Success && Version.TryParse(match.Groups[1].Value, out version)) return version;
        }
        throw new InvalidDataException("GitHub did not identify a published Monexus installer.");
    }
    internal async Task<Version> Latest() {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        using (var request = new HttpRequestMessage(HttpMethod.Head, Asset)) {
            request.Headers.UserAgent.ParseAdd("MonexusWorkspace/" + BuildVersion.Value);
            request.Headers.CacheControl = new CacheControlHeaderValue { NoCache = true };
            using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead).ConfigureAwait(false)) {
                if ((int)response.StatusCode < 300 || (int)response.StatusCode >= 400)
                    throw new HttpRequestException("GitHub did not return the latest installer (HTTP " + (int)response.StatusCode + ").");
                return PublishedVersion(response.Headers.Location);
            }
        }
    }
    internal Task<string> Check() {
        if (pending != null && !pending.IsCompleted) return pending;
        if (DateTime.UtcNow - checkedAt < TimeSpan.FromSeconds(20)) return Task.FromResult(available);
        checkedAt = DateTime.UtcNow;
        return pending = Fetch();
    }
    async Task<string> Fetch() {
        try {
            var version = await Latest();
            available = version > new Version(BuildVersion.Value) ? version.ToString() : "";
        } catch (HttpRequestException) {} catch (OperationCanceledException) {} catch (InvalidDataException) {}
        return available;
    }
    public void Dispose() { client.Dispose(); }
}
