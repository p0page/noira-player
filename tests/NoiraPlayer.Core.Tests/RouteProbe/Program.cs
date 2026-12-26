using System.Text.Json;
using NoiraPlayer.App.Services;
using NoiraPlayer.App.Storage;
using NoiraPlayer.App.Web;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Storage;
using Windows.Security.Credentials;
using Windows.Storage;

// Dedicated process. Keep secrets on stdin and in memory. Emit only fixed stage names and indices.
var stage = "setup";
var category = "";
EmbySession? cleanup = null;
static void Require(bool condition)
{
    if (!condition) throw new InvalidOperationException();
}
static string Field(JsonElement obj, string key) => obj.GetProperty(key).GetString()!;
static async Task Logout(EmbySession session)
{
    using var http = EmbyClientFactory.CreateValidationClient();
    http.Timeout = TimeSpan.FromSeconds(15);
    using var request = new HttpRequestMessage(HttpMethod.Post, session.ServerUrl + "/Sessions/Logout");
    EmbyAuthorization.Apply(request, EmbyClientFactory.CreateOptions(session), session);
    using var reply = await http.SendAsync(request);
    Require(reply.IsSuccessStatusCode);
}

// Dispose after the failure handler has had a chance to log out its local session.
await using var server = args is ["loopback"] ? new Loopback() : null;
try
{
    bool live = args is ["live"];
    Require(live || args is ["loopback"]);
    string username, password;
    string[] urls;
    if (server != null)
    {
        await server.StartAsync();
        username = "viewer";
        password = "synthetic";
        urls = ["main", "b", "c", "d", "e"];
        urls = urls.Select(route => server.Base + "/" + route).ToArray();
    }
    else
    {
        using var doc = await JsonDocument.ParseAsync(Console.OpenStandardInput());
        var config = doc.RootElement;
        username = Field(config, "username");
        password = Field(config, "password");
        urls = config.GetProperty("urls").EnumerateArray().Select(e => ServerRoutes.Normalize(e.GetString())).ToArray();
        Require(urls.Length >= 2 && urls.Distinct().Count() == urls.Length && urls.All(u => new Uri(u).Scheme == "https"));
    }

    var vault = new PasswordVault();
    var store = new ApplicationDataSessionStore(new ApplicationDataContainer(), vault);
    using var transport = EmbyMetadataTransport.CreateDefault();
    var bridge = new NoiraWebBridge(store, transport);
    int sequence = 0, notices = 0;
    SessionRecovery.Shared.Expired += _ => Interlocked.Increment(ref notices);
    async Task<JsonElement> Send(string type, object payload, string? expectedError = null, NoiraWebBridge? via = null)
    {
        const string origin = "https://app.noira.local";
        var json = JsonSerializer.Serialize(new { id = (++sequence).ToString(), type, payload });
        var reply = await (via ?? bridge).HandleAsync(origin, new Uri(origin), json);
        using var parsed = JsonDocument.Parse(reply.ResponseJson);
        var root = parsed.RootElement;
        if (expectedError != null)
        {
            Require(!root.GetProperty("ok").GetBoolean() && Field(root.GetProperty("error"), "code") == expectedError);
            return default;
        }

        if (!root.GetProperty("ok").GetBoolean())
        {
            // The host pre-classifies these failures. Never log response bodies,
            // identifiers, addresses or the server's own error strings.
            category = Field(root.GetProperty("error"), "code") switch
            {
                "login-tls" or "route-tls" or "session-tls" => "tls",
                "login-timeout" or "route-identity-timeout" or "route-account-timeout" or "session-timeout" => "timeout",
                "server-mismatch" or "route-mismatch" or "route-confirm" => "identity",
                "login-credentials" or "route-account-denied" or "access-denied" or "parental-control" => "denied",
                "server-expired" => "expired",
                "route-redirect" => "redirect",
                "login-connection" or "route-identity" or "route-account" or "session-unavailable" => "unavailable",
                _ => ""
            };
            throw new InvalidOperationException();
        }
        return root.GetProperty("result").Clone();
    }

    var state = await Send("auth.bootstrap", new { });
    string Revision() => Field(state, "revision");
    string Scope() => Field(state.GetProperty("session"), "scope");
    JsonElement Routes() => state.GetProperty("servers")[0].GetProperty("routes");
    stage = "first-login";
    // Match the real first-login request. In particular there is no saveOnly property.
    state = await Send("auth.login", new { serverUrl = urls[0], username, password, revision = Revision() });
    var original = cleanup = await store.LoadAsync() ?? throw new InvalidOperationException();
    var account = Field(state, "activeServerId");
    var scope = Scope();
    Require(scope.Length > 0 && Routes().GetArrayLength() == 1);
    var routeIds = new List<string> { Field(Routes()[0], "id") };
    var path = "Users/" + Uri.EscapeDataString(original.UserId) + "/Views";
    HashSet<string>? libraries = null;
    async Task Verify(int index)
    {
        var session = await store.LoadAsync() ?? throw new InvalidOperationException();
        Require(vault.Items.Count == 1 && session.LocalAccountId == account && session.UserId == original.UserId &&
                session.AccessToken == cleanup!.AccessToken && session.ServerUrl == urls[index] && Scope() == scope);
        var result = await Send("emby.get", new { scope, path });
        Require(result.GetProperty("status").GetInt32() == 200);
        using var views = JsonDocument.Parse(Field(result, "body"));
        var ids = views.RootElement.GetProperty("Items").EnumerateArray().Select(i => Field(i, "Id")).ToHashSet();
        libraries ??= ids;
        Require(ids.Count > 0 && libraries.SetEquals(ids));
    }

    await Verify(0);
    Console.WriteLine(stage);
    for (var i = 1; i < urls.Length; i++)
    {
        stage = "add-" + i;
        var alias = "route" + i;
        state = await Send("servers.change", new { action = "route-add", serverId = account,
            revision = Revision(), routeUrl = urls[i], alias });
        Require(Routes().GetArrayLength() == i + 1 && (await store.LoadAsync())?.ServerUrl == urls[0]);
        routeIds.Add(Field(Routes().EnumerateArray().Single(r => Field(r, "alias") == alias), "id"));
        Console.WriteLine(stage);
    }
    foreach (var i in Enumerable.Range(1, urls.Length - 1).Append(0))
    {
        stage = "select-" + i;
        state = await Send("servers.change", new { action = "route-select", serverId = account,
            revision = Revision(), routeId = routeIds[i] });
        await Verify(i);
        Console.WriteLine(stage);
    }

    if (server != null)
    {
        stage = "reject";
        var count = server.PrimaryViews;
        foreach (var (route, error) in new[] { ("foreign", "route-mismatch"), ("unknown", "route-confirm"),
            ("restricted", "parental-control"), ("forbidden", "access-denied"), ("denied", "route-account-denied") })
        {
            await Send("servers.change", new { action = "route-add", serverId = account, revision = Revision(),
                routeUrl = server.Base + "/" + route, alias = route }, error);
            Require(notices == 0 && server.PrimaryViews == count + (route == "denied" ? 1 : 0));
        }
        var prior = Revision();
        state = await Send("auth.bootstrap", new { });
        Require(Revision() == prior && Routes().GetArrayLength() == urls.Length);
        await Verify(0);
        Console.WriteLine(stage);

        stage = "expiry";
        // A new WebView opens the saved route first. A failed read is not proof of expiry.
        bridge = new NoiraWebBridge(store, transport);
        state = await Send("auth.bootstrap", new { });
        scope = Scope();
        server.OfflineRoute = "main";
        var offline = await Send("emby.get", new { scope, path });
        Require(offline.GetProperty("status").GetInt32() == 503 && bridge.PendingExpiry() == null && notices == 0);
        server.OfflineRoute = null;
        await Verify(0);
        await Logout(original);
        cleanup = null;
        await Send("emby.get", new { scope, path }, "server-expired");
        Require(SpinWait.SpinUntil(() => Volatile.Read(ref notices) == 1, 1000) && bridge.PendingExpiry()?.Scope == scope);
        Console.WriteLine(stage);

        stage = "renew";
        bridge = new NoiraWebBridge(store, transport);
        var snapshot = await Send("auth.bootstrap", new { });
        Require(Field(snapshot, "reauthServerId") == account && Field(snapshot, "activeServerId") == "" &&
            snapshot.GetProperty("servers")[0].GetProperty("expired").GetBoolean());
        state = await Send("auth.login", new { serverUrl = urls[0], username, password, serverId = account,
            saveOnly = false, revision = Field(snapshot, "revision") });
        cleanup = await store.LoadAsync() ?? throw new InvalidOperationException();
        Require(cleanup.AccessToken != original.AccessToken && Scope() != scope && Field(state, "activeServerId") == account &&
                Routes().EnumerateArray().Select(r => Field(r, "id")).SequenceEqual(routeIds));
        await Send("emby.get", new { scope, path }, "stale-session");
        scope = Scope();
        var renewed = Revision();
        server.OfflineRoute = "b";
        await Send("servers.change", new { action = "route-select", serverId = account,
            revision = renewed, routeId = routeIds[1] }, "route-account");
        state = await Send("auth.bootstrap", new { });
        Require(Revision() == renewed && notices == 1 && bridge.PendingExpiry() == null);
        await Verify(0);
        server.OfflineRoute = null;
        Console.WriteLine(stage);
    }
    // Live verification ends after returning to main. The in-memory test vault dies with
    // this process; never revoke any session on a shared QA server.
    if (live) return 0;

    // A second install shares the fake vault, but starts with only Session.Current.
    // Bootstrap must migrate the credential before binding the first route scope.
    stage = "legacy-route";
    var sessionToClose = cleanup ?? throw new InvalidOperationException();
    var primaryCredential = vault.Items.Single();
    var settings = new ApplicationDataContainer();
    var migrated = new ApplicationDataSessionStore(settings, vault);
    await migrated.SaveAsync(sessionToClose);
    var legacy = await migrated.LoadAsync() ?? throw new InvalidOperationException();
    Require(legacy.LocalAccountId.Length == 0 && legacy.SharesLoginWith(sessionToClose) &&
        settings.Values.ContainsKey("Session.Current") && vault.Items.Count == 2);
    var migratedBridge = new NoiraWebBridge(migrated, transport);
    state = await Send("auth.bootstrap", new { }, via: migratedBridge);
    var migratedId = Field(state, "activeServerId");
    var migratedScope = Scope();
    Require(!settings.Values.ContainsKey("Session.Current") && Guid.TryParseExact(migratedId, "N", out _) &&
        migratedId != account && migratedScope.Length > 0 && Routes().GetArrayLength() == 1);
    state = await Send("servers.change", new { action = "route-add", serverId = migratedId,
        revision = Revision(), routeUrl = urls[1], alias = "secondary" }, via: migratedBridge);
    var alternate = Routes().EnumerateArray().Single(r => Field(r, "alias") == "secondary");
    state = await Send("servers.change", new { action = "route-select", serverId = migratedId,
        revision = Revision(), routeId = Field(alternate, "id") }, via: migratedBridge);
    var reopened = new ApplicationDataSessionStore(settings, vault);
    var switched = await reopened.LoadAsync() ?? throw new InvalidOperationException();
    Require(Scope() == migratedScope && switched.LocalAccountId == migratedId &&
        switched.ServerUrl == urls[1] && switched.SharesLoginWith(sessionToClose) &&
        (await store.LoadAsync())?.ServerUrl == urls[0] && vault.Items.Count == 2);
    Console.WriteLine(stage);

    stage = "logout";
    cleanup = null;
    await Logout(sessionToClose);
    Require(server != null && server.Verified && notices == 1);
    Console.WriteLine(stage);

    // The denied alternate must expire only the migrated account. Removing its
    // credentials must leave the original install and its vault entry intact.
    stage = "isolated-expiry";
    var ticket = SessionRecovery.Shared.Capture(migratedId);
    Require(await SessionValidation.CheckAsync(ticket, switched, reopened) == SessionRecovery.Result.Expired);
    Require(SpinWait.SpinUntil(() => Volatile.Read(ref notices) == 2, 1000) &&
        migratedBridge.PendingExpiry()?.Scope == migratedScope && await migrated.LoadAsync() == null &&
        !SessionRecovery.Shared.IsExpired(account) && bridge.PendingExpiry() == null);
    await reopened.ClearAsync();
    var unaffected = await store.LoadAsync() ?? throw new InvalidOperationException();
    Require(ReferenceEquals(vault.Items.Single(), primaryCredential) && unaffected.LocalAccountId == account &&
        unaffected.ServerUrl == urls[0] && unaffected.SharesLoginWith(sessionToClose));
    Console.WriteLine(stage);
    return 0;
}
catch
{
    // Never print raw server errors, session data, responses or exception messages.
    Console.WriteLine("failed-" + stage + (category == "" ? "" : " " + category));
    if (args is ["loopback"] && cleanup != null)
    {
        try { await Logout(cleanup); Console.WriteLine("cleanup"); }
        catch { Console.WriteLine("failed-cleanup"); }
    }
    return 1;
}
