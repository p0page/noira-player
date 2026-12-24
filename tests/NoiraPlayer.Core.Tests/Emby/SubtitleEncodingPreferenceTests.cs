using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using NoiraPlayer.App.Storage;
using NoiraPlayer.Core.Emby;
using Windows.Storage;
using Xunit;

namespace NoiraPlayer.Core.Tests.Emby;

public sealed class SubtitleEncodingPreferenceTests
{
    private const string Header = "1\r\n00:00:00,000 --> 00:00:05,000\r\n";

    [Fact]
    public void Remembers_Only_The_Selected_Account_Version_And_Track()
    {
        static string Key(string url = "https://example.invalid/emby", string user = "alice",
            string item = "movie", string source = "edition", int track = 3) =>
            SubtitleEncoding.PreferenceKey(new EmbySession { ServerUrl = url, UserId = user }, item, source, track);

        var storage = new ApplicationDataContainer();
        new PlaybackPreferenceStore(storage).SaveSubtitleEncoding(Key(), 950);
        var next = new PlaybackPreferenceStore(storage);
        Assert.Equal(950, next.ReadSubtitleEncoding(Key("https://EXAMPLE.invalid:443/emby/")));
        Assert.DoesNotContain("alice", Assert.Single(storage.Values).Key);
        foreach (var key in new[] { Key("https://example.invalid/other"), Key("https://another.invalid/emby"),
            Key(user: "bob"), Key(item: "other"), Key(source: "cut"), Key(track: 18) })
            Assert.Equal(SubtitleEncoding.Auto, next.ReadSubtitleEncoding(key));
        next.SaveSubtitleEncoding(Key(), SubtitleEncoding.Auto);
        Assert.Empty(storage.Values);
        storage.Values[Key()] = -1;
        Assert.Equal(SubtitleEncoding.Auto, next.ReadSubtitleEncoding(Key()));
    }

    [Fact]
    public void All_Manual_Choices_Can_Read_Srt_And_Strip_Their_Own_Bom()
    {
        Assert.Equal(SubtitleEncoding.Auto, SubtitleEncoding.Choices.First());
        Assert.Equal(SubtitleEncoding.Choices.Count, SubtitleEncoding.Choices.Distinct().Count());
        foreach (int page in SubtitleEncoding.Choices.Skip(1))
        {
            Assert.NotEmpty(SubtitleEncoding.Name(page));
            var enc = CodePagesEncodingProvider.Instance.GetEncoding(page) ?? Encoding.GetEncoding(page);
            var bytes = enc.GetPreamble().Concat(enc.GetBytes(Header + "Test")).ToArray();
            Assert.Equal(Header + "Test", EmbySubtitleDecoder.DecodeAs(bytes, page));
        }
        Assert.Throws<ArgumentOutOfRangeException>(() => EmbySubtitleDecoder.DecodeAs("x"u8, -1));
    }

    [Fact]
    public async Task Manual_Choice_Overrides_Wrong_Header_And_Reuses_Only_Matching_Bytes()
    {
        var original = Header + "繁體中文";
        var bytes = CodePagesEncodingProvider.Instance.GetEncoding(950)!.GetBytes(original);
        var handler = new TestHttpMessageHandler(_ =>
        {
            var body = new ByteArrayContent(bytes);
            body.Headers.ContentType = new("text/srt") { CharSet = "iso-8859-1" };
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = body };
        });
        using var http = new HttpClient(handler);
        var session = new EmbySession { ServerUrl = "https://example.invalid", UserId = "a" };
        var client = new EmbyApiClient(http, new EmbyClientOptions { ServerUrl = session.ServerUrl });
        Task<string> Load(int page, int track = 3, bool reuse = true) =>
            client.GetSubtitleTextAsync(session, "movie", "source", track, "chi", "", page, reuse);

        var automatic = await Load(0, reuse: false);
        Assert.NotEqual(original, automatic);
        Assert.Equal(original, await Load(950));
        await Assert.ThrowsAsync<InvalidDataException>(() => Load(65001));
        Assert.Equal(automatic, await Load(0));
        Assert.Equal(1, handler.RequestCount);
        await Load(950, track: 18);
        Assert.Equal(2, handler.RequestCount);
        await Load(950, track: 18, reuse: false);
        Assert.Equal(3, handler.RequestCount);
        session.UserId = "b";
        await Load(950, track: 18);
        Assert.Equal(4, handler.RequestCount);
        session.ServerUrl = "";
        await Load(950, track: 18);
        Assert.Equal(5, handler.RequestCount);
    }
}
