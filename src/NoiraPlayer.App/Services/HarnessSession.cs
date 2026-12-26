#if DEBUG
using System;
using System.IO;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using NoiraPlayer.App.Storage;
using Microsoft.Web.WebView2.Core;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Contracts;
using NoiraPlayer.Core.Input;
using Windows.Storage;

namespace NoiraPlayer.App.Services
{
    // Process lifetime only. Remote targets contain catalog keys, never scripts, URLs or credentials.
    internal static class HarnessSession
    {
        private static string? _trace;
        private static bool _started;
        public static bool TestRoute { get; private set; }
        public static bool Active => _trace != null;
        public static EmbySession? Session { get; private set; }
        public static bool FailNavigation { get; private set; }
        public static bool Discover { get; private set; }
        public static string Scenario { get; private set; } = "";
        public static bool Remote { get; private set; }
        public static bool Replaying { get; private set; }
        public static long ExpectedResume { get; set; }
        public static bool Controls { get; private set; }
        public static string Item { get; private set; } = "";
        public static string Source { get; private set; } = "";
        public static long[] SeekTargets { get; private set; } = Array.Empty<long>();
        public static long LastTestTicks { get; private set; }
        private static string _title = "";
        private static int _offset = -1;

        // Dev Portal supplies a one-shot login to a separate Xbox test identity.
        // Never add the launch file to the app package or the remote selection.
        public static string? ConsoleSearch => Remote && _consoleAddress != null ? _title : null;
        private static string? _consoleAddress;
        private static string? _consolePassword;

        public static void Initialize(string arguments)
        {
            var package = Windows.ApplicationModel.Package.Current.Id.Name;
            if (package is not ("Noira.Integration" or "Noira.XboxIntegration")) return;
            if (package == "Noira.XboxIntegration")
            {
                var path = Path.Combine(ApplicationData.Current.LocalFolder.Path, "integration.json");
                if (!File.Exists(path)) return;
                var bytes = File.ReadAllBytes(path);
                File.Delete(path);
                using var doc = JsonDocument.Parse(bytes);
                var data = doc.RootElement;
                if (!Guid.TryParseExact(Field(data, "run"), "N", out var id) ||
                    !System.Net.IPAddress.TryParse(Field(data, "address"), out var ip) ||
                    !data.GetProperty("port").TryGetUInt16(out var serverPort) || serverPort < 1024) return;
                var octets = ip.GetAddressBytes();
                if (octets.Length != 4 || !(octets[0] == 10 || octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31 ||
                    octets[0] == 192 && octets[1] == 168)) return;
                _consoleAddress = ip.ToString();
                _consolePassword = Field(data, "password");
                var targetPath = Path.Combine(ApplicationData.Current.LocalFolder.Path, $"fixture-{id:N}.target.json");
                File.WriteAllText(targetPath, data.GetProperty("selection").GetRawText());
                arguments = $"noira-fixture:{id:N}:{serverPort}:remote:lab";
            }
            var parts = (arguments ?? "").Split(':');
            if (parts.Length != 5 || parts[4] is not ("none" or "qa" or "lab") ||
                (parts[4] == "qa" && (package != "Noira.Integration" || parts[3] is not ("discover" or "hdr" or "remote"))) ||
                (parts[4] == "lab" && parts[3] != "remote") ||
                parts[0] != "noira-fixture" ||
                !Guid.TryParseExact(parts[1], "N", out var run) ||
                !ushort.TryParse(parts[2], out var port) || port < 1024 ||
                (parts[3] != "normal" && parts[3] != "navigation" && parts[3] != "discover" &&
                 parts[3] != "hdr" && parts[3] != "remote" && parts[3] != "controls")) return;
            _qaLogin = parts[4] == "qa";
            if (parts[4] != "none") _labPort = port;
            Controls = parts[3] == "controls";
            _trace = Path.Combine(ApplicationData.Current.LocalFolder.Path, $"fixture-{run:N}.log");
            FailNavigation = parts[3] == "navigation";
            Discover = parts[3] == "discover" || parts[3] == "hdr";
            if (parts[3] == "hdr") _offset = port - 1024;
            if (Discover)
            {
                Mark("cold-start");
                return;
            }
            if (parts[3] == "remote")
            {
                Mark("cold-start");
                try
                {
                    using var doc = JsonDocument.Parse(File.ReadAllBytes(Path.ChangeExtension(_trace, "target.json")));
                    var target = doc.RootElement;
                    Item = Field(target, "itemId");
                    Source = Field(target, "sourceId");
                    // A slow validated route change can extend a successful playback beyond 90s.
                    // Bound it by capture time plus the ten-second seek. MainPage verifies server progress.
                    if (target.TryGetProperty("lastTestTicks", out var ticks) && ticks.TryGetInt64(out var last) &&
                        last > 0 && last < TimeSpan.FromSeconds(Field(target,"scenario") == "soak" ? 840 : 205).Ticks) LastTestTicks = last;
                    if ((_consoleAddress != null || Windows.ApplicationModel.Package.Current.Id.Name == "Noira.Integration")
                        && target.TryGetProperty("seekTargets", out var plan))
                    {
                        if (plan.GetArrayLength() is < 2 or > 24) throw new InvalidDataException();
                        var targets = new long[plan.GetArrayLength()];
                        var index = 0;
                        foreach (var entry in plan.EnumerateArray())
                        {
                            var tick = entry.GetInt64();
                            if (tick <= 0 || tick > TimeSpan.FromMinutes(10).Ticks) throw new InvalidDataException();
                            targets[index++] = tick;
                        }
                        SeekTargets = targets;
                    }
                    if (Windows.ApplicationModel.Package.Current.Id.Name == "Noira.Integration" &&
                        Field(target,"scenario") is "tracks" or "soak") Scenario = Field(target, "scenario");
                    _title = Field(target, "name");
                    Remote = System.Text.RegularExpressions.Regex.IsMatch(Item, @"\A[a-zA-Z0-9_-]{1,128}\z")
                        && Source.Length > 0 && _title.Length > 0 && _title.Length <= 250;
                }
                catch (Exception) { Remote = false; }
                if (!Remote) Mark("target-failed");
                return;
            }
            Session = new EmbySession {
                ServerUrl = $"http://127.0.0.1:{port}", UserId = "fixture",
                UserName = "Fixture", AccessToken = "local-fixture"
            };
            Mark("cold-start");
        }

        // Local Emby uses the packaged app's real HTTP and auth client. Only the
        // dedicated debug identity may consume the one-shot user-protected login.
        public static bool RequiresLogin => _labPort != 0;
        private static ushort _labPort;
        private static bool _qaLogin;

        public static async Task ConnectLabAsync()
        {
            if ((!Remote && !Discover) || _labPort == 0 || Session != null || _trace == null) return;
            var file = Path.ChangeExtension(_trace, "login");
            try
            {
                if (_consoleAddress != null)
                {
                    var secret = _consolePassword;
                    _consolePassword = null;
                    if (string.IsNullOrEmpty(secret)) throw new InvalidDataException();
                    await AuthenticateAsync($"http://{_consoleAddress}:{_labPort}/emby", "NoiraXbox", secret, false);
                    return;
                }
                var bytes = File.ReadAllBytes(file);
                File.Delete(file);
                var protector = new Windows.Security.Cryptography.DataProtection.DataProtectionProvider();
                var input = Windows.Security.Cryptography.CryptographicBuffer.CreateFromByteArray(bytes);
                var clear = await protector.UnprotectAsync(input);
                var password = Windows.Security.Cryptography.CryptographicBuffer.ConvertBinaryToString(
                    Windows.Security.Cryptography.BinaryStringEncoding.Utf8, clear);
                if (!_qaLogin)
                {
                    if (!System.Text.RegularExpressions.Regex.IsMatch(password, @"\A[A-F0-9]{64}\z"))
                        throw new InvalidDataException();
                    await AuthenticateAsync($"http://127.0.0.1:{_labPort}/emby", "NoiraLab", password, false);
                    return;
                }
                using var payload = JsonDocument.Parse(password);
                var data = payload.RootElement;
                var address = Field(data, "serverUrl");
                if (Path.GetFileNameWithoutExtension(file) != "fixture-" + Field(data,"run") ||
                    !Uri.TryCreate(address, UriKind.Absolute, out var url) || url.Scheme != Uri.UriSchemeHttps ||
                    url.UserInfo.Length != 0 || url.Query.Length != 0 || url.Fragment.Length != 0)
                    throw new InvalidDataException();
                await AuthenticateAsync(address, Field(data,"username"), Field(data,"password"), true);
                if (Field(data, "alternate") is { Length: > 0 } alternate)
                    await AddAlternateAsync(alternate);
            }
            catch (Exception e)
            {
                // Log a fixed transport classification, never a URL or server exception text.
                var transport = e is HttpRequestException http ? " " + http.HttpRequestError : "";
                Mark($"{(_qaLogin ? "qa" : "lab")}-login-failed {e.GetType().Name} 0x{e.HResult:X8}{transport}");
                throw;
            }
        }

        private static async Task AddAlternateAsync(string alternate)
        {
            if (Session == null || !Uri.TryCreate(alternate, UriKind.Absolute, out var url) ||
                url.Scheme != Uri.UriSchemeHttps || url.UserInfo.Length != 0 || url.Query.Length != 0 ||
                url.Fragment.Length != 0) throw new InvalidDataException();
            var store = new ApplicationDataSessionStore();
            store.BeginRouteTest(Session);
            var directory = new Wire.BootstrapResult { Session = null };
            store.Describe(directory);
            using var http = EmbyClientFactory.CreateValidationClient();
            using var client = EmbyClientFactory.CreateValidationClient();
            using var timeout = new System.Threading.CancellationTokenSource(TimeSpan.FromSeconds(30));
            var plan = await store.PrepareRouteAsync(new Wire.ServerChange
            {
                Action = "route-add", ServerId = Session.LocalAccountId, Revision = directory.Revision ?? throw new InvalidDataException(),
                RouteUrl = alternate, Alias = "QA"
            }, http, async candidate =>
            {
                await EmbyClientFactory.Create(client, candidate).GetUserViewsAsync(candidate, timeout.Token, requireItems: true);
            }, timeout.Token);
            plan.Commit();
            TestRoute = true;
            Mark("route-added");
        }

        private static async Task AuthenticateAsync(string address, string user, string password, bool qa)
        {
            var endpoint = new EmbySession { ServerUrl = address };
            using var client = EmbyClientFactory.CreateValidationClient();
            Session = await EmbyClientFactory.Create(client, endpoint).AuthenticateAsync(user, password);
            Mark(qa ? "qa-authenticated" : "lab-authenticated");
        }

        // Read only catalog metadata, never PlaybackInfo, streams, or watch-state endpoints.
        public static async Task DiscoverAsync()
        {
            try
            {
                var session = _qaLogin ? Session : await new ApplicationDataSessionStore().LoadAsync();
                if (session == null) { Mark("session-missing"); return; }
                using var http = EmbyClientFactory.CreateValidationClient();
                http.Timeout = TimeSpan.FromSeconds(15);
                var url = session.ServerUrl.TrimEnd('/') + "/Users/" + Uri.EscapeDataString(session.UserId) +
                    "/Items?Recursive=true&IncludeItemTypes=Movie&Fields=MediaSources,MediaStreams,UserData&EnableImages=false&Limit=40&Filters=IsUnplayed&EnableUserData=true";
                if (_offset >= 0) url += "&SortBy=CommunityRating&SortOrder=Descending&StartIndex=" + _offset;
                using var request = new HttpRequestMessage(HttpMethod.Get, url);
                EmbyAuthorization.Apply(request, EmbyClientFactory.CreateOptions(session), session);
                using var response = await http.SendAsync(request);
                if (!response.IsSuccessStatusCode) { Mark("catalog-http-" + (int)response.StatusCode); return; }
                using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                using var output = new MemoryStream();
                using var writer = new Utf8JsonWriter(output);
                writer.WriteStartArray();
                var eligible = 0; var withStreams = 0; var lookups = 0;
                using var budget = new System.Threading.CancellationTokenSource(TimeSpan.FromSeconds(24));
                foreach (var item in doc.RootElement.GetProperty("Items").EnumerateArray())
                {
                    if (!item.TryGetProperty("UserData", out var user) || user.ValueKind != JsonValueKind.Object ||
                        !user.TryGetProperty("PlaybackPositionTicks", out var pos) || pos.GetInt64() != 0 ||
                        !user.TryGetProperty("Played", out var played) || played.ValueKind != JsonValueKind.False) continue;
                    eligible++;
                    if (_offset >= 0 && eligible > 32) break;
                    var detail = item;
                    if (lookups < (_offset >= 0 ? 32 : 10) && !budget.IsCancellationRequested &&
                        (!item.TryGetProperty("MediaSources", out var available) || available.ValueKind!=JsonValueKind.Array ||
                         available.GetArrayLength()==0 || !available[0].TryGetProperty("MediaStreams", out var tracks) ||
                         tracks.ValueKind!=JsonValueKind.Array || tracks.GetArrayLength()==0))
                    {
                        lookups++;
                        try
                        {
                            var path = session.ServerUrl.TrimEnd('/') + "/Users/" + Uri.EscapeDataString(session.UserId) +
                                "/Items/" + Uri.EscapeDataString(Field(item,"Id")) + "?Fields=MediaSources,MediaStreams,UserData";
                            using var query = new HttpRequestMessage(HttpMethod.Get, path);
                            EmbyAuthorization.Apply(query, EmbyClientFactory.CreateOptions(session), session);
                            using var result = await http.SendAsync(query, budget.Token);
                            if (!result.IsSuccessStatusCode) continue;
                            using var metadata = JsonDocument.Parse(await result.Content.ReadAsStringAsync());
                            detail = metadata.RootElement.Clone();
                            if (Field(detail,"Id") != Field(item,"Id")) continue;
                        }
                        catch (OperationCanceledException) { break; }
                        catch (HttpRequestException) { continue; }
                    }
                    if (!detail.TryGetProperty("MediaSources", out var sources) || sources.ValueKind != JsonValueKind.Array ||
                        sources.GetArrayLength()==0) continue;
                    foreach (var source in sources.EnumerateArray())
                    {
                        if (!source.TryGetProperty("MediaStreams", out var streams) || streams.ValueKind != JsonValueKind.Array || streams.GetArrayLength()==0)
                        {
                            if (sources.GetArrayLength()!=1 || !detail.TryGetProperty("MediaStreams", out streams) ||
                                streams.ValueKind!=JsonValueKind.Array || streams.GetArrayLength()==0) continue;
                        }
                        withStreams++;
                        var audio = 0; var subs = 0; var width = 0; var codec = ""; var range = "";
                        var transfer = ""; var primaries = ""; var dvHint = false; var hdrHint = false;
                        foreach (var stream in streams.EnumerateArray())
                        {
                            switch (Field(stream, "Type"))
                            {
                                case "Audio": audio++; break;
                                case "Subtitle": subs++; break;
                                case "Video" when width == 0:
                                    codec = Field(stream, "Codec");
                                    range = Field(stream, "VideoRangeType");
                                    if (range == "") range = Field(stream, "VideoRange");
                                    transfer = Field(stream, "ColorTransfer");
                                    primaries = Field(stream, "ColorPrimaries");
                                    hdrHint = System.Text.RegularExpressions.Regex.IsMatch(
                                        Field(source,"Name")+" "+Field(stream,"DisplayTitle")+" "+Field(source,"Path"),
                                        @"(?i)\b(HDR(10)?|HLG)\b");
                                    dvHint = System.Text.RegularExpressions.Regex.IsMatch(
                                        Field(source,"Name")+" "+Field(stream,"DisplayTitle")+" "+range+" "+Field(stream,"ExtendedVideoSubTypeDescription"),
                                        @"(?i)\b(DV|DoVi|Dolby[ ._-]?Vision)\b");
                                    if (stream.TryGetProperty("Width", out var w) && w.ValueKind == JsonValueKind.Number)
                                        width = w.GetInt32();
                                    break;
                            }
                        }
                        if (width<=0 || audio==0 || Field(source,"Id")=="" || Field(item,"Id")=="") continue;
                        writer.WriteStartObject();
                        writer.WriteString("name", Field(item,"Name"));
                        writer.WriteString("itemId", Field(item,"Id"));
                        writer.WriteString("sourceId", Field(source,"Id"));
                        writer.WriteString("codec",codec);
                        writer.WriteString("range",range);
                        writer.WriteString("transfer",transfer);
                        writer.WriteString("primaries",primaries);
                        writer.WriteBoolean("dvHint",dvHint);
                        writer.WriteBoolean("hdrHint",hdrHint);
                        writer.WriteNumber("width",width);
                        writer.WriteNumber("audio",audio);
                        writer.WriteNumber("subtitles",subs);
                        writer.WriteEndObject();
                    }
                }
                writer.WriteEndArray();
                writer.Flush();
                Mark($"selection-counts {doc.RootElement.GetProperty("Items").GetArrayLength()} {eligible} {withStreams}");
                File.WriteAllBytes(Path.ChangeExtension(_trace!, "candidates.json"), output.ToArray());
                Mark("catalog-ready");
            }
            catch (Exception ex) { Mark("catalog-failed " + ex.GetType().Name); }
        }

        private static string Field(JsonElement value, string name) =>
            value.TryGetProperty(name, out var field) && field.ValueKind == JsonValueKind.String
                ? field.GetString() ?? "" : "";

        public static void Mark(string stage)
        {
            if (_trace == null) return;
            try { File.AppendAllText(_trace, $"{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()} {stage}\n"); }
            catch (IOException) { /* The runner treats a missing trace as incomplete. */ }
        }

        public static async Task DriveAsync(CoreWebView2 core)
        {
            if (_started) return;
            _started = true;
            try
            {
                Mark("web-ready");
                if (Remote)
                {
                    if (!await WaitForScriptAsync(core, "const b=document.querySelector('[data-focus-key=\"guide:search\"]:enabled');if(!b)return false;b.click();return true;"))
                    {
                        // Never log the contents of the form, server URL or account name.
                        var state = await core.ExecuteScriptAsync(
                            "(() => {const root=document.querySelector('.app-root');" +
                            "if (!root) return 'missing-root';" +
                            "switch(root.dataset.auth) {" +
                            "case 'login':return 'login';" +
                            "case 'loading':return root.querySelector('[role=alert]')?'bootstrap-error':'loading';" +
                            "case 'browse':return root.querySelector('[data-focus-key=\"guide:search\"]')?'disabled':'no-guide';" +
                            "default:return 'unknown';}})()");
                        Mark("search-entry-failed " + state);
                        return;
                    }
                    Mark("search-entry");
                    // DOM focus alone does not engage the Web input. Click the visible field to
                    // adopt it in the focus runtime, then wait for the controlled edit to commit.
                    const string input = "const b=document.querySelector('.search-page input[data-focus-key=\"search-input\"]');";
                    if (!await WaitForScriptAsync(core, input +
                        "if(!b||!b.getClientRects().length)return false;b.focus();b.click();return true;"))
                    { Mark("search-field-failed"); return; }
                    if (ConsoleSearch != null)
                    {
                        // Xbox search is a read-only DOM field. The host supplies the edit result.
                        if (!await WaitForScriptAsync(core, input + "return !!b && b.readOnly && !!b.value;"))
                        { Mark("search-edit-failed"); return; }
                    }
                    else
                    {
                        if (!await WaitForScriptAsync(core, input +
                            "if(!b||b.readOnly||b.dataset.focused!=='true')return false;" +
                            "Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(b,\"" +
                            JsonEncodedText.Encode(_title) + "\");b.dispatchEvent(new Event('input',{bubbles:true}));return true;"))
                        { Mark("search-edit-failed"); return; }
                        if (!await WaitForScriptAsync(core, input +
                            "if(!b||b.readOnly||b.dataset.focused!=='true'||!b.value)return false;" +
                            "for(const type of ['keydown','keyup'])b.dispatchEvent(new KeyboardEvent(type,{key:'Enter',bubbles:true,cancelable:true}));return true;"))
                        { Mark("search-submit-failed"); return; }
                    }
                    Mark("search");
                }
                var card = Remote ? ".media-card[data-item-id=\"" + Item + "\"]" : ".media-card[data-item-id=fixture]";
                if (!await WaitForScriptAsync(core, "const b=document.querySelector('" + card + "');" +
                    "if(!b||b.disabled||!b.getClientRects().length)return false;b.focus();b.click();return true;"))
                {
                    if (Remote)
                    {
                        // Record only structural state. Never put the query, titles or server in the trace.
                        var reason = await core.ExecuteScriptAsync(
                            "(() => {const p=document.querySelector('.search-page');" +
                            "if(!p)return 'not-search';if(p.querySelector('[role=alert]'))return 'request-error';" +
                            "if(p.matches('[aria-busy=true]'))return 'loading';" +
                            "if(!p.querySelector('input')?.value)return 'no-query';" +
                            "return 'cards-'+p.querySelectorAll('.media-card').length;})()");
                        Mark("search-state " + reason);
                    }
                    Mark("missing-control");
                    return;
                }
                Mark("card-click");
                if (await PlayDetailsAsync(core)) Mark("play-click");
                else Mark(Remote ? "selection-failed" : "missing-control");
            }
            catch (Exception ex) { Mark("driver-failed " + ex.GetType().Name); }
        }

        private static async Task<bool> PlayDetailsAsync(CoreWebView2 core)
        {
            const string click = "if(!b||!b.getClientRects().length)return false;b.focus();b.click();return true;";
            const string play = "const b=document.querySelector('.details-layout:not([inert]) .details-page__play:enabled');";
            if (!Remote) return await WaitForScriptAsync(core, play + click);

            // Use the actual source picker on both launches. Compare IDs as values, never as selectors.
            var target = "const id=\"" + JsonEncodedText.Encode(Source) + "\";";
            return await WaitForScriptAsync(core,
                "const b=document.querySelector('[data-focus-key=\"details-action:source\"]:enabled');" + click)
                && await WaitForScriptAsync(core, target +
                    "const choices=[...document.querySelectorAll('.details-panel .details-choice:enabled')]" +
                    ".filter(x=>x.dataset.sourceId===id);if(choices.length!==1)return false;const b=choices[0];" + click)
                && await WaitForScriptAsync(core, target + play + "if(b?.dataset.sourceId!==id)return false;" + click);
        }

        private static async Task<bool> WaitForScriptAsync(CoreWebView2 core, string body)
        {
            for (var i = 0; i < 150; i++)
            {
                if (await core.ExecuteScriptAsync("(() => {" + body + "})()") == "true") return true;
                await Task.Delay(100);
            }
            return false;
        }

        public static async Task CheckReturnAsync(CoreWebView2 core, Action<InputEnvelope> postInput)
        {
            if (!Active) return;
            try
            {
                for (var i = 0; i < 20; i++)
                {
                    await Task.Delay(100);
                    if (await core.ExecuteScriptAsync("document.activeElement?.matches('.details-page__play:enabled[data-focused=true]')") == "true")
                    {
                        Mark("return-focus");
                        // A resumed title has Restart between Play and Favorite.
                        var restart = await core.ExecuteScriptAsync("!!document.querySelector('.details-restart:enabled')") == "true";
                        var expected = restart ? "details-action:restart" : "details-action:favorite";
                        var now = Environment.TickCount64;
                        postInput(new InputEnvelope(now, InputCommand.MoveRight, InputPhase.Pressed, InputDeviceKind.Gamepad, now));
                        postInput(new InputEnvelope(now + 1, InputCommand.MoveRight, InputPhase.Released, InputDeviceKind.Gamepad, now));
                        await Task.Delay(400);
                        var ok = await core.ExecuteScriptAsync(
                            "(() => {const a=document.activeElement,r=a.getBoundingClientRect();" +
                            "return a.dataset.focusKey==='" + expected + "' && a.dataset.focused==='true' &&" +
                            "document.querySelectorAll('[data-focus-key][data-focused=true]').length===1 &&" +
                            "a.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()");
                        if (ok != "true") { Mark("return-key-failed"); return; }
                        Mark("return-key " + expected);
                        if (!Replaying && (Controls || Remote) && SeekTargets.Length == 0)
                        {
                            // Allow the real details read-back to run before the second launch.
                            await Task.Delay(5200);
                            if (ExpectedResume <= 0) { Mark("snapshot-failed"); return; }
                            Replaying = true;
                            Mark("replay " + ExpectedResume);
                            if (!await PlayDetailsAsync(core))
                                Mark("replay-failed");
                            return;
                        }
                        Mark("returned");
                        return;
                    }
                }
                Mark("return-focus-failed");
            }
            catch (Exception ex) { Mark("return-failed " + ex.GetType().Name); }
        }
    }
}
#endif
