using System;
using System.Net;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

internal sealed class ReleaseCheck : IDisposable {
    const string Asset = "https://github.com/RafaelAlvizo/MonexusDesktop/releases/latest/download/Monexus-Workspace-Setup-x64.exe";
    static readonly Regex Published = new Regex(@"^/RafaelAlvizo/MonexusDesktop/releases/download/v(\d+\.\d+\.\d+)/Monexus-Workspace-Setup-x64\.exe$");
    readonly HttpClient client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(12) };
    Task<string> pending;
    DateTime checkedAt;
    string available = "";

    internal static string Newer(Uri location, Version installed) {
        if (location == null || !location.IsAbsoluteUri || location.Scheme != "https" || location.Host != "github.com") return "";
        var match = Published.Match(location.AbsolutePath);
        Version version;
        return match.Success && Version.TryParse(match.Groups[1].Value, out version) && version > installed ? version.ToString() : "";
    }
    internal Task<string> Check() {
        if (pending != null && !pending.IsCompleted) return pending;
        if (DateTime.UtcNow - checkedAt < TimeSpan.FromSeconds(20)) return Task.FromResult(available);
        checkedAt = DateTime.UtcNow;
        return pending = Fetch();
    }
    async Task<string> Fetch() {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        try {
            using (var request = new HttpRequestMessage(HttpMethod.Head, Asset)) {
                request.Headers.UserAgent.ParseAdd("MonexusWorkspace/" + BuildVersion.Value);
                using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead)) {
                    if ((int)response.StatusCode >= 300 && (int)response.StatusCode <= 399)
                        available = Newer(response.Headers.Location, new Version(BuildVersion.Value));
                }
            }
        } catch (HttpRequestException) {} catch (OperationCanceledException) {}
        return available;
    }
    public void Dispose() { client.Dispose(); }
}
