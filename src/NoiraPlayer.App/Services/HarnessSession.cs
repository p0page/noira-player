#if DEBUG
using System;
using System.IO;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Input;
using Windows.Storage;

namespace NoiraPlayer.App.Services
{
    // Only synthetic loopback fixtures and local seek comparison run in Debug.
    internal static class HarnessSession
    {
        private static string? _trace;
        private static bool _started;
        public static bool Active => _trace != null;
        public static EmbySession? Session { get; private set; }
        public static bool FailNavigation { get; private set; }
        public static bool LocalSeek { get; private set; }
        public static bool Replaying { get; private set; }
        public static long ExpectedResume { get; set; }
        public static bool Controls { get; private set; }
        public static string Item { get; private set; } = "";
        public static string Source { get; private set; } = "";
        public static long[] SeekTargets { get; private set; } = Array.Empty<long>();
        private static string _title = "";
        private static ushort _labPort;

        public static void Initialize(string arguments)
        {
            var parts = (arguments ?? "").Split(':');
            if (parts.Length != 4 || parts[0] != "noira-fixture" ||
                !Guid.TryParseExact(parts[1], "N", out var run) ||
                !ushort.TryParse(parts[2], out var port) || port < 1024) return;
            var seek = parts[3] == "seek";
            if (!seek && parts[3] is not ("normal" or "navigation" or "controls")) return;
            _trace = Path.Combine(ApplicationData.Current.LocalFolder.Path, $"fixture-{run:N}.log");
            Controls = parts[3] == "controls";
            FailNavigation = parts[3] == "navigation";
            if (seek)
            {
                Mark("cold-start");
                try
                {
                    using var doc = JsonDocument.Parse(File.ReadAllBytes(Path.ChangeExtension(_trace, "target.json")));
                    var target = doc.RootElement;
                    Item = Field(target, "itemId");
                    Source = Field(target, "sourceId");
                    _labPort = port;
                    var plan = target.GetProperty("seekTargets");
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
                    _title = Field(target, "name");
                    LocalSeek = System.Text.RegularExpressions.Regex.IsMatch(Item, @"\A[a-zA-Z0-9_-]{1,128}\z")
                        && Source.Length > 0 && _title.Length > 0 && _title.Length <= 250;
                }
                catch (Exception) { LocalSeek = false; }
                if (!LocalSeek) Mark("target-failed");
                return;
            }
            Session = new EmbySession {
                ServerUrl = $"http://127.0.0.1:{port}", UserId = "fixture",
                UserName = "Fixture", AccessToken = "local-fixture"
            };
            Mark("cold-start");
        }

        // The only credential this diagnostic accepts is a one-shot, protected local lab secret.
        public static async Task ConnectLabAsync()
        {
            if (!LocalSeek || _labPort == 0 || Session != null || _trace == null) return;
            var file = Path.ChangeExtension(_trace, "login");
            try
            {
                var bytes = File.ReadAllBytes(file);
                File.Delete(file);
                var protector = new Windows.Security.Cryptography.DataProtection.DataProtectionProvider();
                var input = Windows.Security.Cryptography.CryptographicBuffer.CreateFromByteArray(bytes);
                var clear = await protector.UnprotectAsync(input);
                var password = Windows.Security.Cryptography.CryptographicBuffer.ConvertBinaryToString(
                    Windows.Security.Cryptography.BinaryStringEncoding.Utf8, clear);
                if (!System.Text.RegularExpressions.Regex.IsMatch(password, @"\A[A-F0-9]{64}\z"))
                    throw new InvalidDataException();
                var endpoint = new EmbySession { ServerUrl = $"http://127.0.0.1:{_labPort}/emby" };
                using var client = EmbyClientFactory.CreateValidationClient();
                Session = await EmbyClientFactory.Create(client, endpoint).AuthenticateAsync("NoiraXbox", password);
                Mark("lab-authenticated");
            }
            catch (Exception)
            {
                Mark("lab-login-failed");
                throw;
            }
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
                if (LocalSeek)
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
                    if (!await WaitForScriptAsync(core, input +
                        "if(!b||b.readOnly||b.dataset.focused!=='true')return false;" +
                        "Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(b,\"" +
                        JsonEncodedText.Encode(_title) + "\");b.dispatchEvent(new Event('input',{bubbles:true}));return true;"))
                    { Mark("search-edit-failed"); return; }
                    if (!await WaitForScriptAsync(core, input +
                        "if(!b||b.readOnly||b.dataset.focused!=='true'||!b.value)return false;" +
                        "for(const type of ['keydown','keyup'])b.dispatchEvent(new KeyboardEvent(type,{key:'Enter',bubbles:true,cancelable:true}));return true;"))
                    { Mark("search-submit-failed"); return; }
                    Mark("search");
                }
                var card = LocalSeek ? ".media-card[data-item-id=\"" + Item + "\"]" : ".media-card[data-item-id=fixture]";
                if (!await WaitForScriptAsync(core, "const b=document.querySelector('" + card + "');" +
                    "if(!b||b.disabled||!b.getClientRects().length)return false;b.focus();b.click();return true;"))
                {
                    if (LocalSeek)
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
                else Mark(LocalSeek ? "selection-failed" : "missing-control");
            }
            catch (Exception ex) { Mark("driver-failed " + ex.GetType().Name); }
        }

        private static async Task<bool> PlayDetailsAsync(CoreWebView2 core)
        {
            const string click = "if(!b||!b.getClientRects().length)return false;b.focus();b.click();return true;";
            const string play = "const b=document.querySelector('.details-layout:not([inert]) .details-page__play:enabled');";
            if (!LocalSeek) return await WaitForScriptAsync(core, play + click);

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
                        if (!Replaying && Controls)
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
