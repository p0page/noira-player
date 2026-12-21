using System.Text.Json;
using NoiraPlayer.Core.Contracts;
using Xunit;

namespace NoiraPlayer.Core.Tests.Input;

public class GeneratedWireTests
{
    [Fact]
    public void Legacy_playback_loads_zero_string_ticks_and_explicit_subtitle_off()
    {
        using var doc = JsonDocument.Parse("""
            {"type":"playback.nativePlayItem","payload":{"itemId":"film","startPositionTicks":"9200000000","audioStreamIndex":0,"subtitleStreamIndex":-1,"future":true}}
            """);
        Assert.Equal(Wire.PlaybackNativePlayItem, doc.RootElement.GetProperty("type").GetString());
        var play = Wire.ReadPlayPayload(doc.RootElement);
        Assert.Equal("film", play.ItemId);
        Assert.Equal(9200000000L, play.StartPositionTicks);
        Assert.Equal(0, play.AudioStreamIndex);
        Assert.Equal(-1, play.SubtitleStreamIndex);
        Assert.Null(play.RuntimeTicks);
    }

    [Fact]
    public void Empty_bootstrap_and_cancelled_editor_keep_explicit_nulls()
    {
        Assert.Equal("""{"session":null}""", JsonSerializer.Serialize(
            new Wire.BootstrapResult { Session = null }, BridgeJson.Default.BootstrapResult));
        Assert.Equal("""{"value":null}""", JsonSerializer.Serialize(
            new Wire.EditorResult { Value = null }, BridgeJson.Default.EditorResult));
        var session = new Wire.SessionBootstrap { ServerUrl="https://fixture.invalid", UserId="a", UserName="b", NativeTransport=true };
        Assert.Equal("""{"serverUrl":"https://fixture.invalid","userId":"a","userName":"b","nativeTransport":true}""",
            JsonSerializer.Serialize(session, BridgeJson.Default.SessionBootstrap));
    }

    [Fact]
    public void Playback_absent_and_overflow_indices_do_not_become_track_zero()
    {
        using var doc = JsonDocument.Parse("""{"payload":{"itemId":"film","audioStreamIndex":2147483648}}""");
        var play = Wire.ReadPlayPayload(doc.RootElement);
        Assert.Null(play.AudioStreamIndex);
        Assert.Null(play.SubtitleStreamIndex);
    }
}
