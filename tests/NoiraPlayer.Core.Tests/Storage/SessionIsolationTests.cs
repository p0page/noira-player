using System;
using System.IO;
using System.Net.Http;
using System.Threading;
using NoiraPlayer.Core.Storage;
using System.Text.Json;
using NoiraPlayer.Core.Contracts;
using System.Threading.Tasks;
using NoiraPlayer.App.Storage;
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
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Calls++;
            Assert.EndsWith("/System/Info/Public", request.RequestUri!.AbsolutePath);
            Assert.DoesNotContain("token", request.Headers.ToString(), StringComparison.OrdinalIgnoreCase);
            Assert.Null(request.Headers.Authorization);
            if (request.RequestUri.Host == OfflineHost)
                return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.ServiceUnavailable));
            return Task.FromResult(new HttpResponseMessage
            {
                Content = new StringContent("{\"Id\":\"" + Id + "\",\"ServerName\":\"Other name\"}")
            });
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
        using (var http = new HttpClient(handler, false))
        {
            var added = await Store.PrepareRouteAsync(edit, http, candidate =>
            {
                Assert.Equal(1, handler.Calls);
                Assert.Equal(edit.RouteUrl, candidate.ServerUrl);
                Assert.Equal(initial.AccessToken, candidate.AccessToken);
                return Task.CompletedTask;
            }, default);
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
        Assert.Null(Store.Candidate(first.Id, expired.Revision!));
        var form = Login("home", expired.Revision!);
        form.ServerId = first.Id;
        Assert.Throws<ServerProblem>(() => Store.SaveProfile(Account("other"), form));
        var renewed = Account("home");
        renewed.AccessToken = "renewed-token";
        Store.SaveProfile(renewed, form);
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
