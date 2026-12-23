using System;
using System.IO;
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
