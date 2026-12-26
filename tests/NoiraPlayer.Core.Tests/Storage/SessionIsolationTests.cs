using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using NoiraPlayer.Core.Storage;
using System.Text.Json;
using NoiraPlayer.Core.Contracts;
using System.Threading.Tasks;
using NoiraPlayer.App.Storage;
using NoiraPlayer.App.ViewModels;
using NoiraPlayer.App.Web;
using NoiraPlayer.Core.Emby;
using Windows.Security.Credentials;
using Windows.Storage;
using Xunit;

namespace NoiraPlayer.Core.Tests.Storage;

public sealed class SessionIsolationTests
{
    private readonly ApplicationDataContainer _settings = new();
    private readonly PasswordVault _vault = new();
    private ApplicationDataSessionStore Store => new(_settings, _vault);
    private static EmbySession Account(string server) => new()
    {
        ServerUrl = "https://" + server + ".test", UserId = "same", UserName = server, AccessToken = server + "-token"
    };

    private static async Task<JsonElement> BootstrapAsync(NoiraWebBridge bridge)
    {
        const string source = "https://shell.invalid/";
        var reply = await bridge.HandleAsync(source, new Uri(source),
            """{"id":"test","type":"auth.bootstrap","payload":{}}""");
        var response = JsonSerializer.Deserialize<JsonElement>(reply.ResponseJson);
        Assert.True(response.GetProperty("ok").GetBoolean());
        return response.GetProperty("result");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task First_bootstrap_binds_the_migrated_account_before_progress_and_expiry(bool switchRoute)
    {
        await Store.SaveAsync(Account("home"));
        var bridge = new NoiraWebBridge(Store);
        var initial = await BootstrapAsync(bridge);
        var scope = initial.GetProperty("session").GetProperty("scope").GetString();
        var id = initial.GetProperty("activeServerId").GetString()!;
        Assert.NotEmpty(id);
        Assert.Equal(id, Store.ActiveAccount()!.LocalAccountId);
        if (switchRoute)
        {
            var directory = await DirectoryAsync();
            var change = new Wire.ServerChange { ServerId = id, Revision = directory.Revision!,
                Action = "route-edit", RouteId = directory.Servers![0].Routes![0].Id, RouteUrl = "https://edge.test" };
            using var http = new HttpClient(new IdentityHandler());
            (await Store.PrepareRouteAsync(change, http, AcceptFixtureAccount, default)).Commit();
        }
        var playback = Store.ActiveAccount()!;
        var recovery = SessionRecovery.Shared;
        try
        {
            var ticket = recovery.Capture(id);
            var result = await recovery.VerifyAsync(ticket,
                () => throw new HttpRequestException(null, null, System.Net.HttpStatusCode.Unauthorized),
                () => Store.ExpireIfCurrent(ticket, playback));
            Assert.Equal(SessionRecovery.Result.Expired, result);
            Assert.Null(Store.ActiveAccount());
            Assert.Null(bridge.RefreshRoute(playback));
            Assert.Equal(id, bridge.PendingExpiry()!.ServerId);
            Assert.Equal(scope, bridge.PendingExpiry()!.Scope);
            await bridge.RememberStopAsync(new Wire.HostPlaybackReturnedEvent
                { ItemId = "item", MediaSourceId = "cut", PositionTicks = 411 }, Task.FromResult("unknown"));
            var expired = await DirectoryAsync();
            var login = Login("home", expired.Revision!);
            login.ServerId = id;
            login.ServerUrl = playback.ServerUrl;
            playback.AccessToken = "renewed";
            Store.SaveProfile(playback, login);
            var renewed = await BootstrapAsync(bridge);
            Assert.Null(bridge.PendingExpiry());
            var session = renewed.GetProperty("session");
            Assert.NotEqual(scope, session.GetProperty("scope").GetString());
            Assert.Equal(switchRoute ? "https://edge.test" : "https://home.test", session.GetProperty("serverUrl").GetString());
            Assert.Equal(411, session.GetProperty("localStop").GetProperty("positionTicks").GetInt64());
        }
        finally { recovery.Invalidate(id); }
    }

    [Theory]
    [InlineData(401, false, "login-credentials")]
    [InlineData(401, true, "parental-control")]
    [InlineData(403, true, "parental-control")]
    [InlineData(403, false, "access-denied")]
    public async Task Login_distinguishes_restrictions_from_bad_credentials(int status, bool restricted, string code)
    {
        var handler = new TestHttpMessageHandler(_ =>
        {
            var response = new HttpResponseMessage((System.Net.HttpStatusCode)status);
            if (restricted) response.Headers.Add("X-Application-Error-Code", "ParentalControl");
            return response;
        });
        var login = new LoginViewModel(Store, _ => new HttpClient(handler), () => "fixture")
            { ServerUrl = "https://home.test", UserName = "fixture" };
        Assert.False(await login.ConnectAsync());
        Assert.Equal(1, handler.RequestCount);
        Assert.Equal(code, login.ErrorCode);
        Assert.Null(await Store.LoadAsync());
    }

    [Fact]
    public async Task RenewalRejectsEditedEndpointAndStaleRevisionBeforeSendingCredentials()
    {
        Store.SaveProfile(Account("home"), Login("home", (await DirectoryAsync()).Revision!));
        var saved = await DirectoryAsync();
        var form = Login("other", saved.Revision!);
        form.ServerId = saved.ActiveServerId;
        Assert.Equal("server-mismatch", Assert.Throws<ServerProblem>(() => Store.RenewalTarget(form)).Code);
        form.ServerUrl = Account("home").ServerUrl;
        Assert.Equal(form.ServerUrl, Store.RenewalTarget(form).Url);
        Store.Change("expire", saved.ActiveServerId!, null, saved.Revision!);
        Assert.Equal("server-changed", Assert.Throws<ServerProblem>(() => Store.RenewalTarget(form)).Code);
    }

    private async Task<Wire.BootstrapResult> DirectoryAsync()
    {
        var session = await Store.LoadAsync();
        var result = new Wire.BootstrapResult
        {
            Session = session == null ? null : new Wire.SessionBootstrap
            {
                UserId = session.UserId, UserName = session.UserName, ServerUrl = session.ServerUrl
            }
        };
        Store.Describe(result);
        return result;
    }

    private static Wire.LoginPayload Login(string name, string revision, bool saveOnly = false) => new()
    {
        ServerUrl = Account(name).ServerUrl, Username = name, Password = "", Revision = revision, SaveOnly = saveOnly
    };

    private sealed class IdentityHandler : HttpMessageHandler
    {
        public int Calls;
        public string Id = "fixture";
        public string? OfflineHost;
        public string? TlsFailureHost;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Calls++;
            Assert.EndsWith("/System/Info/Public", request.RequestUri!.AbsolutePath);
            Assert.DoesNotContain("token", request.Headers.ToString(), StringComparison.OrdinalIgnoreCase);
            Assert.Null(request.Headers.Authorization);
            if (request.RequestUri.Host == TlsFailureHost)
                throw new HttpRequestException(HttpRequestError.SecureConnectionError);
            if (request.RequestUri.Host == OfflineHost)
                return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.ServiceUnavailable));
            return Task.FromResult(new HttpResponseMessage
            {
                Content = new StringContent("{\"Id\":\"" + Id + "\",\"ServerName\":\"Other name\"}")
            });
        }
    }

    [Theory]
    [InlineData("cut", true)]
    [InlineData("", false)]
    public async Task Scoped_resume_requires_a_version_and_keeps_it_in_the_native_handoff(string version, bool valid)
    {
        await Store.SaveAsync(Account("home"));
        var bridge = new NoiraWebBridge(Store);
        var snapshot = await BootstrapAsync(bridge);
        var scope = snapshot.GetProperty("session").GetProperty("scope").GetString();
        const string source = "https://shell.invalid/";
        var payload = new { scope, itemId = "film", startPositionTicks = 810, mediaSourceId = version,
            requireMediaSource = true };
        var reply = await bridge.HandleAsync(source, new Uri(source),
            JsonSerializer.Serialize(new { id = "resume", type = "playback.nativePlayItem", payload }));
        var result = JsonSerializer.Deserialize<JsonElement>(reply.ResponseJson);
        Assert.Equal(valid, result.GetProperty("ok").GetBoolean());
        if (!valid)
        {
            Assert.Null(reply.PlaybackRequest);
            Assert.Equal("invalid-playback-request", result.GetProperty("error").GetProperty("code").GetString());
            return;
        }
        Assert.NotNull(reply.PlaybackRequest);
        Assert.True(reply.PlaybackRequest.RequireMediaSource);
        Assert.Equal(version, reply.PlaybackRequest.MediaSourceId);
        Assert.Equal(810, reply.PlaybackRequest.StartPositionTicks);
    }

    [Theory]
    [InlineData(401, 200, "route-account-denied")]
    [InlineData(401, 401, "server-expired")]
    [InlineData(403, 0, "access-denied")]
    public async Task Route_change_checks_the_actual_HTTP_destinations_before_expiring_the_account(
        int candidateStatus, int originalStatus, string expected)
    {
        // Use the real WebBridge, transport, token headers and recovery coordinator.
        // Separate prefixes make a probe of B instead of A observable on the wire.
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        var origin = "http://" + listener.LocalEndpoint;
        var account = Account("home");
        account.EmbyServerId = "fixture";
        account.ServerUrl = origin + "/a";
        var login = Login("home", (await DirectoryAsync()).Revision!);
        login.ServerUrl = account.ServerUrl;
        Store.SaveProfile(account, login);
        var bridge = new NoiraWebBridge(Store);
        var initial = await BootstrapAsync(bridge);
        var id = initial.GetProperty("activeServerId").GetString()!;
        const string source = "https://shell.invalid/";
        try
        {
            var payload = new { action = "route-add", serverId = id, revision = initial.GetProperty("revision"),
                routeUrl = origin + "/b", alias = "backup" };
            var change = bridge.HandleAsync(source, new Uri(source),
                JsonSerializer.Serialize(new { id = "add", type = "servers.change", payload }));
            await RespondAsync("/b/System/Info/Public", 200, """{"Id":"fixture"}""", authenticated: false);
            await RespondAsync("/b/Users/same/Views", candidateStatus, "");
            if (originalStatus != 0) await RespondAsync("/a/Users/same/Views", originalStatus, """{"Items":[]}""");
            var reply = await change.WaitAsync(deadline.Token);
            var result = JsonSerializer.Deserialize<JsonElement>(reply.ResponseJson);
            Assert.False(result.GetProperty("ok").GetBoolean());
            Assert.Equal(expected, result.GetProperty("error").GetProperty("code").GetString());
            Assert.False(listener.Pending());
            Assert.Equal(originalStatus == 401, Store.ActiveAccount() == null);
            Assert.Equal(originalStatus == 401, bridge.PendingExpiry() != null);
            var server = Assert.Single((await DirectoryAsync()).Servers!);
            Assert.Equal(account.ServerUrl, Assert.Single(server.Routes!).Url);
        }
        finally { SessionRecovery.Shared.Invalidate(id); }

        async Task RespondAsync(string path, int status, string body, bool authenticated = true)
        {
            using var connection = await listener.AcceptTcpClientAsync(deadline.Token);
            var stream = connection.GetStream();
            using var reader = new StreamReader(stream, Encoding.ASCII, leaveOpen: true);
            var request = await reader.ReadLineAsync(deadline.Token);
            Assert.StartsWith("GET ", request);
            var target = request!.Split(' ')[1];
            Assert.Equal(path, authenticated ? target.Split('?')[0] : target);
            var hasToken = false;
            while (await reader.ReadLineAsync(deadline.Token) is { Length: > 0 } header)
            {
                if (!authenticated)
                {
                    Assert.False(header.StartsWith("Authorization:", StringComparison.OrdinalIgnoreCase));
                    Assert.False(header.StartsWith("X-Emby-Authorization:", StringComparison.OrdinalIgnoreCase));
                    Assert.False(header.StartsWith("Cookie:", StringComparison.OrdinalIgnoreCase));
                }
                if (!header.StartsWith("X-Emby-Token:", StringComparison.OrdinalIgnoreCase)) continue;
                Assert.False(hasToken);
                Assert.Equal(account.AccessToken, header.Split(':', 2)[1].Trim());
                hasToken = true;
            }
            Assert.Equal(authenticated, hasToken);
            var response = $"HTTP/1.1 {status} Test\r\nContent-Length: {body.Length}\r\nConnection: close\r\n\r\n{body}";
            await stream.WriteAsync(Encoding.ASCII.GetBytes(response), deadline.Token);
        }
    }

    [Fact]
    public async Task MissingIdentityRequiresExactDestinationAndNeverOverridesKnownConflict()
    {
        var original = Account("home");
        original.EmbyServerId = "fixture";
        Store.SaveProfile(original, Login("home", (await DirectoryAsync()).Revision!));
        var saved = await DirectoryAsync();
        var add = new Wire.ServerChange { ServerId = saved.ActiveServerId, Revision = saved.Revision!,
            Action = "route-add", RouteUrl = "https://edge.test" };
        var sent = 0;
        async Task<ApplicationDataSessionStore.RoutePlan> Prepare(string id)
        {
            using var http = new HttpClient(new IdentityHandler { Id = id });
            return await Store.PrepareRouteAsync(add, http, _ => { sent++; return Task.CompletedTask; }, default);
        }
        Assert.Equal("route-confirm", (await Assert.ThrowsAsync<ServerProblem>(() => Prepare(""))).Code);
        add.ConfirmedUrl = "https://other.test";
        Assert.Equal("route-confirm", (await Assert.ThrowsAsync<ServerProblem>(() => Prepare(""))).Code);
        add.ConfirmedUrl = add.RouteUrl;
        Assert.Equal("route-mismatch", (await Assert.ThrowsAsync<ServerProblem>(() => Prepare("different"))).Code);
        Assert.Equal(0, sent);
        (await Prepare("")).Commit();
        Assert.Equal(1, sent);
        Assert.Equal("fixture", (await Store.LoadAsync())!.EmbyServerId);
    }

    [Fact]
    public async Task The_confirmed_destination_is_compared_as_a_URL_including_the_prefix_and_port()
    {
        Store.SaveProfile(Account("home"), Login("home", (await DirectoryAsync()).Revision!));
        var saved = await DirectoryAsync();
        var add = new Wire.ServerChange { ServerId = saved.ActiveServerId, Revision = saved.Revision!,
            Action = "route-add", RouteUrl = "https://edge.test:9443/%65mby" };
        var sent = 0;
        async Task Prepare(string confirmed)
        {
            add.ConfirmedUrl = confirmed;
            using var http = new HttpClient(new IdentityHandler { Id = "" });
            await Store.PrepareRouteAsync(add, http, _ => { sent++; return Task.CompletedTask; }, default);
        }
        Assert.Equal("route-confirm", (await Assert.ThrowsAsync<ServerProblem>(() => Prepare("https://edge.test/emby"))).Code);
        Assert.Equal("route-confirm", (await Assert.ThrowsAsync<ServerProblem>(() => Prepare("https://edge.test:9443/other"))).Code);
        Assert.Equal(0, sent);
        await Prepare(add.RouteUrl);
        Assert.Equal(1, sent);
    }

    [Theory]
    [InlineData(false, "access-denied")]
    [InlineData(true, "parental-control")]
    public async Task A_restricted_public_identity_never_sends_the_shared_token(bool restricted, string code)
    {
        var original = Account("home");
        original.EmbyServerId = "fixture";
        Store.SaveProfile(original, Login("home", (await DirectoryAsync()).Revision!));
        var saved = await DirectoryAsync();
        var add = new Wire.ServerChange { ServerId = saved.ActiveServerId, Revision = saved.Revision!,
            Action = "route-add", RouteUrl = "https://edge.test" };
        var handler = new TestHttpMessageHandler(_ =>
        {
            var response = new HttpResponseMessage(System.Net.HttpStatusCode.Forbidden);
            if (restricted) response.Headers.Add("X-Application-Error-Code", "ParentalControl");
            return response;
        });
        using var http = new HttpClient(handler);
        var problem = await Assert.ThrowsAsync<ServerProblem>(() =>
            Store.PrepareRouteAsync(add, http, _ => throw new InvalidOperationException(), default));
        Assert.Equal(1, handler.RequestCount);
        Assert.Equal(code, problem.Code);
        Assert.Equal(saved.Revision, (await DirectoryAsync()).Revision);
    }

    private static Task AcceptFixtureAccount(EmbySession _) => Task.CompletedTask;

    [Fact]
    public async Task Routes_share_one_vault_entry_and_publish_only_on_confirmed_switch()
    {
        var initial = Account("home");
        initial.EmbyServerId = "fixture";
        Store.SaveProfile(initial, Login("home", (await DirectoryAsync()).Revision!), "Library");
        var saved = await DirectoryAsync();
        var server = Assert.Single(saved.Servers!);
        Assert.Equal(1, server.Number);
        var handler = new IdentityHandler();
        using var message = JsonDocument.Parse(File.ReadAllText(Path.Combine(
            AppContext.BaseDirectory, "Contracts", "route.json")));
        var edit = Wire.ReadServerChange(message.RootElement);
        Assert.Equal("route-edit", edit.Action);
        Assert.Equal("https://edge.example.test/emby", edit.RouteUrl);
        edit.ServerId = server.Id;
        edit.Revision = saved.Revision!;
        edit.Action = "route-add";
        edit.Alias = "";
        int accountsChecked = 0;
        using (var http = new HttpClient(handler, false))
        {
            var added = await Store.PrepareRouteAsync(edit, http, candidate =>
            {
                accountsChecked++;
                Assert.Equal(1, handler.Calls);
                Assert.Equal(edit.RouteUrl, candidate.ServerUrl);
                Assert.Equal(initial.AccessToken, candidate.AccessToken);
                return Task.CompletedTask;
            }, default);
            Assert.Equal(1, accountsChecked);
            Assert.False(added.ChangesActiveRoute);
            Assert.Single(Assert.Single((await DirectoryAsync()).Servers!).Routes!);
            added.Commit();
        }
        Assert.Equal(1, handler.Calls);
        var pair = await DirectoryAsync();
        var routes = Assert.Single(pair.Servers!).Routes!;
        Assert.Equal(2, routes.Count);
        Assert.Equal(initial.ServerUrl, pair.Session!.ServerUrl);
        edit.Revision = pair.Revision!;
        edit.RouteId = routes[1].Id;
        edit.Action = "route-select";
        handler.Id = "wrong";
        using (var http = new HttpClient(handler, false))
            await Assert.ThrowsAsync<ServerProblem>(() => Store.PrepareRouteAsync(edit, http, AcceptFixtureAccount, default));
        Assert.Equal(pair.Revision, (await DirectoryAsync()).Revision);
        handler.Id = "fixture";
        using var validation = new HttpClient(handler, false);
        var plan = await Store.PrepareRouteAsync(edit, validation, AcceptFixtureAccount, default);
        Assert.Equal(edit.RouteUrl, plan.Session!.ServerUrl);
        Assert.Equal(initial.ServerUrl, (await Store.LoadAsync())!.ServerUrl);
        plan.Commit();
        Assert.Throws<ServerProblem>(plan.Commit);
        var changed = await DirectoryAsync();
        var selected = Assert.Single(changed.Servers!);
        Assert.Equal("Library", selected.ServerName);
        Assert.Equal(server.IconSeed, selected.IconSeed);
        Assert.Equal(edit.RouteUrl, selected.ServerUrl);
        Assert.Equal(initial.AccessToken, (await Store.LoadAsync())!.AccessToken);
        Assert.Single(_vault.Items);
        Assert.DoesNotContain(initial.AccessToken, Wire.ReplyAuthBootstrap("fixture", changed));
        edit.Action = "route-remove";
        edit.Revision = changed.Revision!;
        edit.ReplacementId = routes[0].Id;
        using var remove = new HttpClient(handler, false);
        (await Store.PrepareRouteAsync(edit, remove, AcceptFixtureAccount, default)).Commit();
        Assert.Equal(initial.ServerUrl, (await Store.LoadAsync())!.ServerUrl);
        Assert.Single((await DirectoryAsync()).Servers![0].Routes!);
    }

    [Fact]
    public async Task Adding_a_backup_validates_before_saving_and_allows_switching_when_the_original_is_offline()
    {
        Store.SaveProfile(Account("home"), Login("home", (await DirectoryAsync()).Revision!));
        var directory = await DirectoryAsync();
        var server = Assert.Single(directory.Servers!);
        var change = new Wire.ServerChange
        {
            Action = "route-add", Revision = directory.Revision!, ServerId = server.Id,
            RouteUrl = "https://backup.test"
        };
        var identity = new IdentityHandler();
        using (var http = new HttpClient(identity, false))
            await Assert.ThrowsAsync<HttpRequestException>(() => Store.PrepareRouteAsync(change, http,
                _ => throw new HttpRequestException("Fixture account was denied."), default));
        var unchanged = await DirectoryAsync();
        Assert.Equal(directory.Revision, unchanged.Revision);
        Assert.Single(Assert.Single(unchanged.Servers!).Routes!);
        Assert.Empty((await Store.LoadAsync())!.EmbyServerId);

        using (var http = new HttpClient(identity, false))
            (await Store.PrepareRouteAsync(change, http, AcceptFixtureAccount, default)).Commit();
        Assert.Equal("fixture", (await Store.LoadAsync())!.EmbyServerId);
        identity.OfflineHost = "home.test";
        var saved = await DirectoryAsync();
        change.Revision = saved.Revision!;
        change.RouteId = Assert.Single(saved.Servers!).Routes![1].Id;
        change.Action = "route-select";
        using (var http = new HttpClient(identity, false))
            (await Store.PrepareRouteAsync(change, http, AcceptFixtureAccount, default)).Commit();
        Assert.Equal(change.RouteUrl, (await Store.LoadAsync())!.ServerUrl);
    }

    [Fact]
    public async Task Offline_original_without_identity_requires_consent_and_checks_the_backup_account()
    {
        var home = Account("home");
        Store.SaveProfile(home, Login("home", (await DirectoryAsync()).Revision!));
        var saved = await DirectoryAsync();
        var change = new Wire.ServerChange
        {
            Action = "route-add", Revision = saved.Revision!, ServerId = saved.ActiveServerId!,
            RouteUrl = "https://edge.test/emby"
        };
        var identity = new IdentityHandler { OfflineHost = "home.test" };
        int checkedAccounts = 0;
        async Task<ApplicationDataSessionStore.RoutePlan> Prepare()
        {
            using var http = new HttpClient(identity, false);
            return await Store.PrepareRouteAsync(change, http, candidate =>
            {
                checkedAccounts++;
                Assert.Equal(home.AccessToken, candidate.AccessToken);
                Assert.Equal(change.RouteUrl, candidate.ServerUrl);
                return Task.CompletedTask;
            }, default);
        }
        Assert.Equal("route-confirm", (await Assert.ThrowsAsync<ServerProblem>(Prepare)).Code);
        change.ConfirmedUrl = "https://unrelated.test";
        Assert.Equal("route-confirm", (await Assert.ThrowsAsync<ServerProblem>(Prepare)).Code);
        Assert.Equal(0, checkedAccounts);
        Assert.Equal(saved.Revision, (await DirectoryAsync()).Revision);

        change.ConfirmedUrl = change.RouteUrl;
        var plan = await Prepare();
        Assert.Equal(1, checkedAccounts);
        Assert.Equal(saved.Revision, (await DirectoryAsync()).Revision);
        plan.Commit();
        Assert.Equal(home.ServerUrl, (await Store.LoadAsync())!.ServerUrl);
        Assert.Empty((await Store.LoadAsync())!.EmbyServerId);
        var pair = await DirectoryAsync();
        change.Action = "route-select";
        change.Revision = pair.Revision!;
        change.RouteId = Assert.Single(pair.Servers!).Routes![1].Id;
        (await Prepare()).Commit();
        Assert.Equal(2, checkedAccounts);
        Assert.Equal(change.RouteUrl, (await Store.LoadAsync())!.ServerUrl);
    }

    [Fact]
    public async Task Editing_inactive_route_checks_exact_new_address_and_preserves_catalog_on_rejection()
    {
        var home = Account("home");
        home.EmbyServerId = "fixture";
        Store.SaveProfile(home, Login("home", (await DirectoryAsync()).Revision!));
        var saved = await DirectoryAsync();
        var change = new Wire.ServerChange { Action = "route-add", Revision = saved.Revision!,
            ServerId = saved.ActiveServerId!, RouteUrl = "https://edge.test" };
        var handler = new IdentityHandler();
        using (var http = new HttpClient(handler, false))
            (await Store.PrepareRouteAsync(change, http, AcceptFixtureAccount, default)).Commit();
        var pair = await DirectoryAsync();
        change.Action = "route-edit";
        change.Revision = pair.Revision!;
        change.RouteId = Assert.Single(pair.Servers!).Routes![1].Id;
        change.RouteUrl = "https://other.test:9443/emby";
        int accountsChecked = 0;
        Task Reject(EmbySession candidate)
        {
            accountsChecked++;
            Assert.Equal(change.RouteUrl, candidate.ServerUrl);
            Assert.Equal(home.UserId, candidate.UserId);
            Assert.Equal(home.AccessToken, candidate.AccessToken);
            throw new HttpRequestException("Denied", null, System.Net.HttpStatusCode.Unauthorized);
        }

        handler.TlsFailureHost = "other.test";
        using (var http = new HttpClient(handler, false))
            Assert.Equal("route-tls", (await Assert.ThrowsAsync<ServerProblem>(
                () => Store.PrepareRouteAsync(change, http, Reject, default))).Code);
        Assert.Equal(0, accountsChecked);
        handler.TlsFailureHost = null;
        using (var http = new HttpClient(handler, false))
            await Assert.ThrowsAsync<HttpRequestException>(() => Store.PrepareRouteAsync(change, http, Reject, default));
        Assert.Equal(1, accountsChecked);
        var unchanged = await DirectoryAsync();
        Assert.Equal(pair.Revision, unchanged.Revision);
        Assert.Equal("https://edge.test", Assert.Single(unchanged.Servers!).Routes![1].Url);
        Assert.Equal(home.ServerUrl, unchanged.Session!.ServerUrl);
        Assert.Single(_vault.Items);
    }

    [Fact]
    public async Task Legacy_server_keeps_number_and_seed_after_route_edit_and_renewal()
    {
        await Store.SaveAsync(Account("legacy"));
        var saved = await DirectoryAsync();
        var server = Assert.Single(saved.Servers!);
        var route = Assert.Single(server.Routes!);
        var edit = new Wire.ServerChange
        {
            Action = "route-edit", ServerId = server.Id, Revision = saved.Revision!,
            RouteId = route.Id, RouteUrl = "https://other.test/emby/", Alias = "Fast"
        };
        var handler = new IdentityHandler();
        using var http = new HttpClient(handler, false);
        (await Store.PrepareRouteAsync(edit, http, AcceptFixtureAccount, default)).Commit();
        Assert.Equal(2, handler.Calls);
        var next = await DirectoryAsync();
        var renewed = Account("legacy");
        renewed.ServerUrl = "https://other.test/emby";
        renewed.AccessToken = "new-token";
        Store.SaveProfile(renewed, Login("legacy", next.Revision!));
        var result = Assert.Single((await DirectoryAsync()).Servers!);
        Assert.Equal(server.Number, result.Number);
        Assert.Equal(server.IconSeed, result.IconSeed);
        Assert.Equal("Fast", Assert.Single(result.Routes!).Alias);
        Assert.Equal("new-token", Assert.Single(_vault.Items).Password);
    }

    [Theory]
    [InlineData("file:///data")]
    [InlineData("https://user@host.test")]
    [InlineData("https://host.test/?key=value")]
    [InlineData("https://host.test/#end")]
    [InlineData("https://host.test:0")]
    [InlineData("https://host.test/white space")]
    public void Unsafe_addresses_are_rejected(string address) =>
        Assert.Throws<RouteProblem>(() => ServerRoutes.Normalize(address));

    [Fact]
    public void Routes_reject_duplicate_endpoints_and_require_explicit_replacement()
    {
        var first = new Wire.ServerRoute { Id = "a", Url = "https://a.test", Alias = "" };
        var second = new Wire.ServerRoute { Id = "b", Url = "https://b.test", Alias = "" };
        var plan = new ServerRoutes(first.Url, [first]);
        var remove = new Wire.ServerChange { Action = "route-remove", Revision = "", RouteId = "a" };
        Assert.Throws<RouteProblem>(() => plan.Change(remove));
        Assert.Throws<RouteProblem>(() => plan.Change(new Wire.ServerChange
            { Action = "route-add", Revision = "", RouteUrl = "https://A.test:443/" }));
        var pair = new ServerRoutes(first.Url, [first, second]);
        Assert.Throws<RouteProblem>(() => pair.Change(remove));
        remove.ReplacementId = "a";
        Assert.Throws<RouteProblem>(() => pair.Change(remove));
        remove.ReplacementId = "b";
        Assert.Equal(second.Url, pair.Change(remove).Current);
        Assert.Equal(first.Url, pair.Current);
    }

    [Fact]
    public void Redacted_server_selection_preserves_revision_and_id()
    {
        using var message = JsonDocument.Parse(File.ReadAllText(Path.Combine(
            AppContext.BaseDirectory, "Contracts", "servers.json")));
        Assert.Equal(Wire.ServersChange, message.RootElement.GetProperty("type").GetString());
        var request = Wire.ReadServerChange(message.RootElement);
        Assert.Equal("select", request.Action);
        Assert.Equal("fixture-secondary", request.ServerId);
        Assert.Equal("fixture-directory", request.Revision);
    }

    [Fact]
    public async Task Upgrade_save_only_switch_and_remove_preserve_the_correct_server_identity()
    {
        await Store.SaveAsync(Account("first"));
        var old = await DirectoryAsync();
        var first = Assert.Single(old.Servers!);
        Assert.Equal(first.Id, old.ActiveServerId);
        Assert.False(_settings.Values.ContainsKey("Session.Current"));
        Store.SaveProfile(Account("second"), Login("second", old.Revision!, true));
        var pair = await DirectoryAsync();
        var second = pair.Servers![1];
        Assert.NotEqual(first.IconSeed, second.IconSeed);
        Assert.Equal(first.Id, pair.ActiveServerId);
        Assert.Equal("first-token", (await Store.LoadAsync())?.AccessToken);
        Assert.Equal("second-token", Store.Candidate(second.Id, pair.Revision!)?.AccessToken);
        Assert.DoesNotContain("-token", Wire.ReplyAuthBootstrap("test", pair));
        Assert.Throws<ServerProblem>(() => Store.Change("clear", null, null, old.Revision!));
        Store.Change("select", second.Id, null, pair.Revision!);
        Assert.Equal("second-token", (await Store.LoadAsync())?.AccessToken);
        Store.Change("remove", second.Id, null, (await DirectoryAsync()).Revision!);
        var remainder = await DirectoryAsync();
        Assert.Null(remainder.Session);
        Assert.Equal(first.IconSeed, Assert.Single(remainder.Servers!).IconSeed);
        Assert.Equal("first-token", Assert.Single(_vault.Items).Password);
        Store.Change("clear", null, null, remainder.Revision!);
        Assert.Empty(_vault.Items);
        Assert.Empty((await DirectoryAsync()).Servers!);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Inactive_account_missing_from_the_vault_is_expired_in_the_next_snapshot(bool withActiveAccount)
    {
        if (withActiveAccount)
            Store.SaveProfile(Account("home"), Login("home", (await DirectoryAsync()).Revision!));
        Store.SaveProfile(Account("away"), Login("away", (await DirectoryAsync()).Revision!, saveOnly: true));
        var before = await DirectoryAsync();
        Assert.DoesNotContain(before.Servers!, server => server.Expired);
        _vault.Remove(Assert.Single(_vault.Items, entry => entry.Password == "away-token"));
        var after = await DirectoryAsync();
        var missing = Assert.Single(after.Servers!, server => server.UserName == "away");
        Assert.True(missing.Expired);
        Assert.Equal(before.ActiveServerId, after.ActiveServerId);
        Assert.Equal(before.Revision, after.Revision);
        if (withActiveAccount)
            Assert.False(Assert.Single(after.Servers!, server => server.UserName == "home").Expired);
    }

    [Fact]
    public async Task Cold_start_remembers_only_the_selected_expired_account_without_granting_a_session()
    {
        Store.SaveProfile(Account("away"), Login("away", (await DirectoryAsync()).Revision!));
        var away = await DirectoryAsync();
        Store.SaveProfile(Account("home"), Login("home", away.Revision!));
        var home = await DirectoryAsync();
        Store.Change("expire", away.ActiveServerId, null, home.Revision!);
        var stillActive = await DirectoryAsync();
        Assert.Null(stillActive.ReauthServerId);
        Assert.Equal(home.ActiveServerId, stillActive.ActiveServerId);

        Store.Change("expire", home.ActiveServerId, null, stillActive.Revision!);
        var snapshot = await BootstrapAsync(new NoiraWebBridge(Store));
        Assert.Equal(home.ActiveServerId, snapshot.GetProperty("reauthServerId").GetString());
        Assert.Equal("", snapshot.GetProperty("activeServerId").GetString());
        Assert.Equal(JsonValueKind.Null, snapshot.GetProperty("session").ValueKind);
        Assert.Null(await Store.LoadAsync());
        var revision = snapshot.GetProperty("revision").GetString()!;
        Assert.Null(Store.Candidate(home.ActiveServerId!, revision));
        Store.Change("remove", home.ActiveServerId, null, revision);
        var remaining = await DirectoryAsync();
        Assert.Null(remaining.ReauthServerId);
        Assert.Null(remaining.Session);
        Assert.True(Assert.Single(remaining.Servers!).Expired);
    }

    [Fact]
    public async Task Saving_a_renewal_without_entering_does_not_reactivate_an_expired_selection()
    {
        Store.SaveProfile(Account("home"), Login("home", (await DirectoryAsync()).Revision!));
        var home = await DirectoryAsync();
        Store.Change("expire", home.ActiveServerId, null, home.Revision!);
        var expired = await DirectoryAsync();
        Assert.Equal(home.ActiveServerId, expired.ReauthServerId);
        var form = Login("home", expired.Revision!, saveOnly: true);
        form.ServerId = home.ActiveServerId;
        Store.SaveProfile(Account("home"), form);
        var saved = await DirectoryAsync();
        Assert.Null(saved.ReauthServerId);
        Assert.Null(saved.Session);
        Assert.False(Assert.Single(saved.Servers!).Expired);
    }

    [Fact]
    public async Task Expiry_rename_and_targeted_reauthentication_keep_seed_and_replace_only_the_same_account()
    {
        var empty = await DirectoryAsync();
        Store.SaveProfile(Account("home"), Login("home", empty.Revision!));
        var home = await DirectoryAsync();
        var first = Assert.Single(home.Servers!);
        Store.Change("rename", first.Id, "Library", home.Revision!);
        Store.Change("expire", first.Id, null, (await DirectoryAsync()).Revision!);
        var expired = await DirectoryAsync();
        Assert.True(Assert.Single(expired.Servers!).Expired);
        Assert.Equal(first.Id, expired.ReauthServerId);
        Assert.Null(Store.Candidate(first.Id, expired.Revision!));
        var form = Login("home", expired.Revision!);
        form.ServerId = first.Id;
        Assert.Throws<ServerProblem>(() => Store.SaveProfile(Account("other"), form));
        var renewed = Account("home");
        renewed.AccessToken = "renewed-token";
        Store.SaveProfile(renewed, form);
        Assert.Null((await DirectoryAsync()).ReauthServerId);
        var updated = Assert.Single((await DirectoryAsync()).Servers!);
        Assert.Equal(first.Id, updated.Id);
        Assert.Equal(first.IconSeed, updated.IconSeed);
        Assert.Equal("Library", updated.Alias);
        Assert.False(updated.Expired);
        Assert.Equal("renewed-token", Assert.Single(_vault.Items).Password);
    }

    [Fact]
    public async Task Failed_vault_write_cannot_publish_a_new_active_server()
    {
        await Store.SaveAsync(Account("home"));
        var initial = await DirectoryAsync();
        _vault.RejectAdd = true;
        Assert.NotNull(Record.Exception(() => Store.SaveProfile(Account("other"), Login("other", initial.Revision!))));
        Assert.Equal(initial.Revision, (await DirectoryAsync()).Revision);
        Assert.Equal("home-token", (await Store.LoadAsync())?.AccessToken);
        Assert.Single(_vault.Items);
    }

    [Fact]
    public async Task Reused_user_ids_do_not_match_a_different_server_or_installation()
    {
        await Store.SaveAsync(Account("first"));
        var current = Assert.IsType<ApplicationDataCompositeValue>(_settings.Values["Session.Current"]);
        Assert.DoesNotContain("first-token", current.Values);
        current["Session.ServerUrl"] = "https://second.test";
        Assert.Null(await Store.LoadAsync());
        current["Session.ServerUrl"] = "https://first.test";
        current["Session.UserId"] = "other";
        Assert.Null(await Store.LoadAsync());
        current["Session.UserId"] = "same";
        Assert.Equal("first-token", (await Store.LoadAsync())?.AccessToken);
        var other = new ApplicationDataSessionStore(new ApplicationDataContainer(), _vault);
        await other.SaveAsync(Account("second"));
        await Store.ClearAsync();
        Assert.Equal("second-token", (await other.LoadAsync())?.AccessToken);
        Assert.Single(_vault.Items);
    }

    [Fact]
    public async Task Legacy_unbound_token_is_never_reused_and_is_cleaned_up_at_sign_in()
    {
        _settings.Values["Session.ServerUrl"] = "https://second.test";
        _settings.Values["Session.UserId"] = "same";
        _vault.Add(new PasswordCredential("NoiraPlayer.Session", "same", "first-token"));
        Assert.Null(await Store.LoadAsync());
        await Store.SaveAsync(Account("second"));
        Assert.Equal("second-token", Assert.Single(_vault.Items).Password);
        Assert.False(_settings.Values.ContainsKey("Session.UserId"));
        await Store.SaveAsync(Account("third"));
        Assert.Equal("third-token", Assert.Single(_vault.Items).Password);
        Assert.Equal("https://third.test", (await Store.LoadAsync())?.ServerUrl);
    }

    [Theory]
    [InlineData("https://name:pass@server.test")]
    [InlineData("https://server.test?token=sample")]
    [InlineData("https://server.test/#secret")]
    [InlineData("http://name:pass@nas")]
    [InlineData("ftp://nas")]
    public async Task Invalid_credentials_or_endpoint_cannot_replace_the_current_session(string url)
    {
        await Store.SaveAsync(Account("first"));
        var changed = Account("second");
        changed.ServerUrl = url;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Store.SaveAsync(changed));
        Assert.Equal("first-token", (await Store.LoadAsync())?.AccessToken);
    }

    [Fact]
    public async Task Explicit_HTTP_session_cannot_be_reused_for_HTTPS()
    {
        var account = Account("nas");
        account.ServerUrl = "http://nas:8096/emby";
        await Store.SaveAsync(account);
        Assert.Equal(account.ServerUrl, (await Store.LoadAsync())?.ServerUrl);
        var current = Assert.IsType<ApplicationDataCompositeValue>(_settings.Values["Session.Current"]);
        current["Session.ServerUrl"] = "https://nas:8096/emby";
        Assert.Null(await Store.LoadAsync());
        await Store.ClearAsync();
        Assert.Null(await Store.LoadAsync());
    }

    [Fact]
    public async Task Failed_switch_must_not_send_first_token_to_second_server()
    {
        await Store.SaveAsync(Account("first"));
        _vault.RejectRemoval = _vault.RejectAdd = true;
        Assert.NotNull(await Record.ExceptionAsync(() => Store.SaveAsync(Account("second"))));
        var loaded = await Store.LoadAsync();
        Assert.Equal("https://first.test", loaded?.ServerUrl);
        Assert.Equal("first-token", loaded?.AccessToken);
    }

    [Fact]
    public async Task Interrupted_cleanup_never_selects_an_uncommitted_credential()
    {
        await Store.SaveAsync(Account("first"));
        _vault.RejectRemoval = true;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Store.SaveAsync(Account("second")));
        Assert.Equal("first-token", (await Store.LoadAsync())?.AccessToken);
        _vault.RejectRemoval = false;
        await Store.SaveAsync(Account("third"));
        Assert.Equal("third-token", Assert.Single(_vault.Items).Password);
    }

    [Fact]
    public async Task Failed_sign_out_is_reported_and_retry_clears_the_session()
    {
        await Store.SaveAsync(Account("first"));
        _vault.RejectRemoval = true;
        Assert.NotNull(await Record.ExceptionAsync(() => Store.ClearAsync()));
        _vault.RejectRemoval = false;
        await Store.ClearAsync();
        Assert.Null(await Store.LoadAsync());
        Assert.Empty(_vault.Items);
    }
}
