using System;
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
