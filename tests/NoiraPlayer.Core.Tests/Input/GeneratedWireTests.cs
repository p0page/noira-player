using System.Text.Json;
using NoiraPlayer.Core.Contracts;
using Xunit;
using NoiraPlayer.App.Web;
using NoiraPlayer.Core.Input;

namespace NoiraPlayer.Core.Tests.Input;

public class GeneratedWireTests
{
    [Fact]
    public void Local_seek_target_preserves_order_and_64_bit_ticks()
    {
        var path = System.IO.Path.Combine(System.AppContext.BaseDirectory, "Contracts", "local-seek-target.json");
        var target = JsonSerializer.Deserialize(System.IO.File.ReadAllBytes(path), BridgeJson.Default.LocalSeekTarget)!;
        Assert.Equal("fixture-movie", target.ItemId);
        Assert.Equal("fixture-cut", target.SourceId);
        Assert.Equal("Test clip", target.Name);
        Assert.Equal(new[] { 320_000_000L, 6_000_000_000L, 190_000_000L }, target.SeekTargets);
    }

    [Theory]
    [InlineData("""{"itemId":"a","sourceId":"b","name":"Test clip"}""")]
    [InlineData("""{"itemId":"a","sourceId":"b","name":"Test clip","seekTargets":[1,"2"]}""")]
    [InlineData("""{"itemId":"a","sourceId":"b","name":"Test clip","seekTargets":[1,2.5]}""")]
    public void Local_seek_target_requires_an_integer_seek_plan(string json)
    {
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize(json, BridgeJson.Default.LocalSeekTarget));
    }

    [Fact]
    public void First_login_accepts_the_omitted_save_only_flag()
    {
        var path = System.IO.Path.Combine(System.AppContext.BaseDirectory, "Contracts", "login-first.json");
        using var doc = JsonDocument.Parse(System.IO.File.ReadAllText(path));
        var login = Wire.ReadLoginPayload(doc.RootElement);
        Assert.Null(login.SaveOnly);
        Assert.Equal("viewer", login.Username);
        Assert.Equal("", login.Password);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Explicit_save_only_is_preserved(bool saveOnly)
    {
        var doc = JsonSerializer.SerializeToElement(new { payload = new { saveOnly } });
        Assert.Equal(saveOnly, Wire.ReadLoginPayload(doc).SaveOnly);
    }

    [Fact]
    public void Malformed_save_only_and_missing_required_update_flag_are_rejected()
    {
        using var bad = JsonDocument.Parse("""{"payload":{"saveOnly":"true"}}""");
        using var missing = JsonDocument.Parse("""{"payload":{}}""");
        Assert.Throws<JsonException>(() => Wire.ReadLoginPayload(bad.RootElement));
        Assert.Throws<JsonException>(() => Wire.ReadUpdatePayload(missing.RootElement));
    }

    [Fact]
    public void MemoryPressureCarriesNoSessionData()
    {
        Assert.Equal("""{"type":"host.lifecycle","event":"memory-pressure"}""", Wire.Serialize(new Wire.HostMemoryPressureEvent()));
    }

    [Fact]
    public void Launch_preview_is_optional_and_carries_no_playable_url()
    {
        using var fixture = JsonDocument.Parse("""
            {"payload":{"itemId":"example","versions":[
              {"id":"a","name":"A","directStreamUrl":"https://invalid.test/video","tracks":[
                {"kind":"Audio","index":1},{"kind":"Audio","index":1},{"kind":"Subtitle","index":-1}]},
              {"id":"a","tracks":[]}]}}
            """);
        var preview = PlaybackPreview.FromVersions(Wire.ReadPlayPayload(fixture.RootElement).Versions);
        var source = Assert.Single(preview);
        Assert.Equal(1, Assert.Single(source.Streams).Index);
        Assert.True(string.IsNullOrEmpty(source.DirectStreamUrl));
        using var bad = JsonDocument.Parse("""{"payload":{"itemId":"example","versions":[{"tracks":false}]}}""");
        Assert.Empty(PlaybackPreview.FromVersions(Wire.ReadPlayPayload(bad.RootElement).Versions));
    }

    [Fact]
    public void ReportReceiptIsNotANavigationReturn()
    {
        var wire = Wire.Serialize(new Wire.HostPlaybackReportEvent { PlaybackId = "run-1", Outcome = "accepted" });
        Assert.Equal("""{"type":"host.lifecycle","event":"playback-report-result","playbackId":"run-1","outcome":"accepted"}""", wire);
    }

    [Fact]
    public void PlaybackCorrelationAndConfirmedZeroRoundTripWithoutRequiringNewFields()
    {
        using var fixture = JsonDocument.Parse("""{"payload":{"itemId":"example","playbackId":"run-1"}}""");
        using var legacy = JsonDocument.Parse("""{"payload":{"itemId":"example"}}""");
        Assert.Equal("", Wire.ReadPlayPayload(legacy.RootElement).PlaybackId);
        Assert.Null(Wire.ReadPlayPayload(legacy.RootElement).RequireMediaSource);
        var id = Wire.ReadPlayPayload(fixture.RootElement).PlaybackId;
        Assert.Equal("run-1", id);
        var message = new Wire.HostPlaybackReturnedEvent { PlaybackId = id, MediaSourceId = "source-b",
            ItemId = "example", Completed = false, PositionTicks = 0, ReturnId = 19 };
        using var response = JsonDocument.Parse(Wire.Serialize(message));
        var root = response.RootElement;
        Assert.Equal("run-1", root.GetProperty("playbackId").GetString());
        Assert.Equal("source-b", root.GetProperty("mediaSourceId").GetString());
        Assert.False(root.GetProperty("completed").GetBoolean());
        Assert.Equal(0, root.GetProperty("positionTicks").GetInt64());
        Assert.Equal(19, root.GetProperty("returnId").GetInt32());
    }

    [Fact]
    public void Envelope_types_keep_success_discriminators_and_preserve_escaped_values()
    {
        Assert.Equal("""{"id":"a","ok":true,"result":{}}""", Wire.ReplySettingsLanguage("a", new Wire.Empty()));
        Assert.Equal("""{"id":"b","ok":true,"result":{"started":true,"surface":"native"}}""",
            Wire.ReplyPlaybackNativePlayItem("b", new Wire.PlayResult { Started = true }));
        var failure = new Wire.ErrorResponse { Id = "1", Error = new Wire.Failure { Code = "error", Message = "a\n\"b" } };
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(failure, BridgeJson.Default.ErrorResponse));
        Assert.False(doc.RootElement.GetProperty("ok").GetBoolean());
        Assert.Equal(failure.Error.Message, doc.RootElement.GetProperty("error").GetProperty("message").GetString());
    }

    [Fact]
    public void Dpad_omits_control_and_stick_is_explicit_without_changing_other_fields()
    {
        var input = new InputEnvelope(23, InputCommand.MoveLeft, InputPhase.Repeated, InputDeviceKind.Gamepad, 800);
        Assert.Equal("""{"type":"host.input","version":1,"sequence":23,"command":"moveLeft","phase":"repeated","source":"gamepad","timestamp":800}""",
            WebHostInputMessageSerializer.Serialize(input));
        Assert.Equal("""{"type":"host.input","version":1,"sequence":23,"command":"moveLeft","phase":"repeated","source":"gamepad","control":"stick","timestamp":800}""",
            WebHostInputMessageSerializer.Serialize(input with { ControlKind = InputControlKind.LeftThumbstick }));
    }

    [Fact]
    public void Lifecycle_keeps_return_id_and_missing_version_is_never_ready()
    {
        Assert.Equal("""{"type":"host.lifecycle","event":"playback-returned","returnId":9}""",
            JsonSerializer.Serialize(new Wire.HostPlaybackReturnedEvent { ReturnId = 9 }, BridgeJson.Default.HostPlaybackReturnedEvent));
        Assert.True(WebHostControlMessage.TryParse("""{"type":"host.ready","returnId":9}""", out var message));
        Assert.Equal(9, message.ReturnId);
        Assert.Equal(0, message.InputVersion);
    }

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
