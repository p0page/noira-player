using System;
using System.Text.Json;
using System.Threading.Tasks;
using NoiraPlayer.App.Storage;
using NoiraPlayer.App.Web;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using Windows.Security.Credentials;
using Windows.Storage;
using Xunit;

namespace NoiraPlayer.Core.Tests.Storage;

public sealed class AudioDelayTests
{
    private readonly ApplicationDataContainer _data = new();
    private PlaybackPreferenceStore Store => new(_data);
    private static string Key(string source = "cut", string item = "item", string user = "user",
        string server = "https://example.invalid/emby") =>
        MediaPreferenceKey.AudioDelay(new EmbySession { UserId = user, ServerUrl = server }, item, source);

    [Fact]
    public void InheritingAndExplicitZeroAreDistinctAcrossReopen()
    {
        Assert.Equal(default, Store.ReadAudioDelay(Key()));
        Store.SaveAudioDefaults(new(-35, 125));
        var original = Store.ReadAudioDelay(Key());
        var preview = AudioDelay.Adjust(original.Effective.For(true), -25);
        Assert.Equal(0, preview);
        Assert.Equal(original, Store.ReadAudioDelay(Key()));
        Store.SaveSourceDelay(Key(), preview);
        Store.SaveAudioDefaults(new(-40, 90));
        var reopened = Store.ReadAudioDelay(Key());
        Assert.Equal(0, reopened.SourceMs);
        Assert.Equal(new AudioDelay(0, 0), reopened.Effective);
        Store.SaveAudioDefaults(new(-45, 95));
        Assert.Equal(new AudioDelay(-45, 95), Store.SaveSourceDelay(Key(), null).Effective);
        Assert.Equal(new AudioDelay(-45, 95), Store.ReadAudioDelay(Key()).Effective);
    }

    [Fact]
    public void SwitchingRoutesPreservesThisVersionOnlyWithinTheSameLocalAccount()
    {
        var session = new EmbySession { LocalAccountId = "account-1", ServerUrl = "https://a.invalid/", UserId = "user" };
        string CurrentKey() => MediaPreferenceKey.AudioDelay(session, "item", "version");
        Store.SaveSourceDelay(CurrentKey(), 35);
        var subtitle = SubtitleEncoding.PreferenceKey(session, "item", "version", 1);
        session.ServerUrl = "https://b.invalid/emby";
        Assert.Equal(35, Store.ReadAudioDelay(CurrentKey()).SourceMs);
        Assert.NotEqual(subtitle, SubtitleEncoding.PreferenceKey(session, "item", "version", 1));
        Assert.Null(Store.ReadAudioDelay(MediaPreferenceKey.AudioDelay(session, "item", "other")).SourceMs);
        session.LocalAccountId = "account-2";
        Assert.Null(Store.ReadAudioDelay(CurrentKey()).SourceMs);
        session.LocalAccountId = "account-1";
        session.UserId = "another";
        Assert.Null(Store.ReadAudioDelay(CurrentKey()).SourceMs);
    }

    [Fact]
    public void SourceOverridesAreIsolatedAndNeverContainRawIdentifiers()
    {
        Store.SaveSourceDelay(Key(), -15);
        Assert.Equal(-15, Store.ReadAudioDelay(Key(server: "https://EXAMPLE.invalid:443/emby/")).SourceMs);
        Assert.DoesNotContain("example", Key());
        Assert.DoesNotContain("cut", Key());
        foreach (var other in new[] { Key("CUT"), Key(item: "episode"), Key(user: "user2"),
            Key(server: "https://example.invalid/Emby"), Key(server: "https://other.invalid/emby") })
            Assert.Null(Store.ReadAudioDelay(other).SourceMs);
    }

    [Theory]
    [InlineData(false, false, 30, 125)]
    [InlineData(true, false, 0, 30)]
    [InlineData(false, true, 30, 30)]
    [InlineData(true, true, 30, 30)]
    public void PromotionFollowsChosenScopeAndPreservesOtherFilms(bool hdr, bool both, int sdrMs, int hdrMs)
    {
        Store.SaveAudioDefaults(new(-40, 90));
        Store.SaveSourceDelay(Key("other"), -15);
        Store.SaveSourceDelay(Key(), 30);
        Store.SaveAudioDefaults(new(0, 125));
        var promoted = Store.PromoteSourceDelay(Key(), 30, hdr, both);
        Assert.Equal(Store.ReadAudioDelay(Key()), promoted);
        Assert.Equal(new AudioDelay(sdrMs, hdrMs), Store.ReadAudioDefaults());
        Assert.Null(Store.ReadAudioDelay(Key()).SourceMs);
        Assert.Equal(-15, Store.ReadAudioDelay(Key("other")).SourceMs);
        Store.SaveAudioDefaults(default);
        Assert.Equal(default, Store.ReadAudioDelay(Key()).Effective);
        Assert.Equal(-15, Store.ReadAudioDelay(Key("other")).SourceMs);
    }

    [Fact]
    public void PreviewCanBecomeTheDefaultWithoutAStoredOverride()
    {
        Store.SaveAudioDefaults(new(-15, 125));
        var original = Store.ReadAudioDelay(Key());
        var preview = original.Effective.Set(false, 35);
        Assert.Equal(new AudioDelay(35, 125), preview);
        Assert.Equal(original, Store.ReadAudioDelay(Key()));
        Store.SaveAudioDefaults(new(-15, 90));
        var saved = Store.PromoteSourceDelay(Key(), preview.SdrMs, hdr: false, both: false);
        Assert.Equal(new AudioDelay(35, 90), saved.Defaults);
        Assert.Null(saved.SourceMs);
        Assert.Equal(saved, Store.ReadAudioDelay(Key()));
        Assert.False(_data.Values.ContainsKey(Key()));
        Store.SaveSourceDelay(Key(), -20);
        Assert.Throws<ArgumentOutOfRangeException>(() => Store.PromoteSourceDelay(Key(), 13, true, true));
        Assert.Equal(-20, Store.ReadAudioDelay(Key()).SourceMs);
        Assert.Equal(saved.Defaults, Store.ReadAudioDefaults());
        Assert.Equal(default, Store.PromoteSourceDelay(Key(), 0, true, true));
        Assert.Equal(default, Store.ReadAudioDelay(Key()));
    }

    [Fact]
    public void BoundsAreEnforcedBeforeWritingAndCorruptValuesAreIgnored()
    {
        Assert.Equal(250, AudioDelay.Adjust(0, 51));
        Assert.Equal(-250, AudioDelay.Adjust(0, -60));
        Assert.Throws<ArgumentOutOfRangeException>(() => Store.SaveAudioDefaults(new(-250, 255)));
        Assert.Throws<ArgumentOutOfRangeException>(() => Store.SaveSourceDelay(Key(), 16));
        _data.Values[Key()] = int.MaxValue;
        Assert.Equal(default, Store.ReadAudioDelay(Key()));
    }

    [Fact]
    public async Task SettingsBridgeRoundTripsSignedValuesAndRejectsPartialOrInvalidWrites()
    {
        using var transport = EmbyMetadataTransport.CreateDefault();
        var bridge = new NoiraWebBridge(new ApplicationDataSessionStore(_data, new PasswordVault()), transport, Store);
        const string source = "https://shell.invalid/";
        async Task<JsonElement> Request(string type, string payload)
        {
            var reply = await bridge.HandleAsync(source, new Uri(source),
                $$"""{"id":"test","type":"settings.{{type}}AudioDelay","payload":{{payload}}}""");
            return JsonSerializer.Deserialize<JsonElement>(reply.ResponseJson);
        }
        Assert.True((await Request("set", """{"sdrMs":-35,"hdrMs":125}""")).GetProperty("ok").GetBoolean());
        foreach (var bad in new[] { """{"sdrMs":0}""", """{"sdrMs":5,"hdrMs":270}""", """{"sdrMs":1,"hdrMs":0}""" })
            Assert.False((await Request("set", bad)).GetProperty("ok").GetBoolean());
        var result = (await Request("get", "{}")).GetProperty("result");
        Assert.Equal(-35, result.GetProperty("sdrMs").GetInt32());
        Assert.Equal(125, result.GetProperty("hdrMs").GetInt32());
    }
}
