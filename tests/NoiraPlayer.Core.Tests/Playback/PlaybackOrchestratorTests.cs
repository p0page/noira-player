using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Threading.Tasks;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.App.Playback;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using Xunit;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackOrchestratorTests
{
    [Theory]
    [InlineData(12)]
    [InlineData(-1)]
    public async Task Retry_after_interruption_preserves_choices_across_another_failed_open(int subtitle)
    {
        var backend = new RecordingPlaybackBackend();
        var player = new PlaybackOrchestrator(backend);
        var session = new PlaybackSessionCoordinator(player, () => backend.CurrentPositionTicks,
            new PlaybackReportQueue(Assert.Fail, Task.CompletedTask));
        var reports = new List<string>();
        using var http = new HttpClient(new TestHttpMessageHandler(message =>
        {
            reports.Add(message.RequestUri!.AbsolutePath);
            return new HttpResponseMessage(HttpStatusCode.NoContent);
        }));
        const string server = "https://example.invalid";
        session.Bind(new EmbyApiClient(http, new EmbyClientOptions { ServerUrl = server, DeviceId = "fixture" }),
            new EmbySession { ServerUrl = server, UserId = "user", AccessToken = "fixture" });
        session.PrepareItem(new PlaybackLaunchRequest("item", "Title", 50, "first",
            audioStreamIndex: 3, subtitleStreamIndex: 7, playbackId: "browse-handoff"));
        EmbyMediaSource Version() => Source("cut", Stream(5, EmbyStreamKind.Audio), Stream(12, EmbyStreamKind.Subtitle));
        var original = Version();
        session.BeginOpen(50);
        await player.StartAsync("item", [original], 50, "cut", 5, subtitle);
        session.RememberSelection(player.CurrentDescriptor!);
        session.QueuePlaybackStart();
        Assert.False(session.CanRetry);
        backend.CurrentPositionTicks = 750;
        Assert.Equal(750, session.CurrentPosition());
        backend.RaiseStateChanged(PlaybackState.Failed);
        backend.CurrentPositionTicks = 0;
        Assert.True(session.CanRetry);

        for (int attempt = 0; attempt < 2; attempt++)
        {
            var generation = session.Generation;
            Assert.True(session.TryEnter());
            Assert.False(session.TryEnter());
            var request = Assert.IsType<PlaybackLaunchRequest>(session.PrepareRetry());
            Assert.True(session.Generation > generation);
            Assert.Equal("browse-handoff", request.PlaybackId);
            Assert.Equal("Title", request.ItemName);
            Assert.Equal(750, request.StartPositionTicks);
            Assert.Equal(750, session.ReturnProgress!.PositionTicks);
            Assert.Equal("cut", request.MediaSourceId);
            Assert.Equal(5, request.AudioStreamIndex);
            Assert.Equal(subtitle, request.SubtitleStreamIndex);
            Assert.Null(request.PlaybackInfo);
            Assert.Empty(request.Preview);

            var fresh = Version();
            session.BeginOpen(request.StartPositionTicks);
            if (attempt == 0) backend.StateToRaiseDuringStart = PlaybackState.Failed;
            var opening = new PlaybackOpeningSelection(request.ItemId, request.StartPositionTicks,
                request.MediaSourceId, request.AudioStreamIndex, request.SubtitleStreamIndex,
                request.SubtitleLanguage, request.Preview);
            await opening.OpenAsync(player, [fresh], () => { }, () => session.Leaving);
            session.Exit();
            Assert.Same(fresh, backend.LastDescriptor!.MediaSource);
            Assert.Equal(750, backend.LastDescriptor.StartPositionTicks);
            Assert.Equal(5, backend.LastDescriptor.AudioStreamIndex);
            Assert.Equal(subtitle, backend.LastDescriptor.SubtitleStreamIndex ?? -1);
            Assert.Equal(attempt == 0, session.CanRetry);
        }
        Assert.Equal(3, backend.StartCount);
        Assert.Equal(PlaybackState.Playing, player.State);
        session.QueuePlaybackStart();
        await session.Pending;
        Assert.Null(session.ReturnProgress);
        Assert.Equal(new[] { "/Sessions/Playing", "/Sessions/Playing/Stopped", "/Sessions/Playing" }, reports);
    }

    [Theory]
    [InlineData(false, 12)]
    [InlineData(true, -1)]
    public async Task Reopening_on_another_route_uses_fresh_sources_and_preserves_choices(bool paused, int subtitle)
    {
        var backend = new RecordingPlaybackBackend();
        var player = new PlaybackOrchestrator(backend);
        EmbyMediaSource Version() => Source("cut", Stream(5, EmbyStreamKind.Audio), Stream(12, EmbyStreamKind.Subtitle));
        await player.StartAsync("item", [Version()], 0, "cut", 5, subtitle);
        if (paused) await player.PauseAsync();
        var previous = player.CurrentDescriptor!;
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            player.ReopenRouteAsync(previous, [Source("other")], 1234, paused));
        Assert.Same(previous, player.CurrentDescriptor);
        var fresh = Version();
        fresh.PlaySessionId = "fixture-new";
        await player.ReopenRouteAsync(previous, [Source("other"), fresh], 1234, paused);
        var current = player.CurrentDescriptor!;
        Assert.Same(fresh, current.MediaSource);
        Assert.Equal(1234, current.StartPositionTicks);
        Assert.Equal(previous.AudioStreamIndex, current.AudioStreamIndex);
        Assert.Equal(previous.SubtitleStreamIndex, current.SubtitleStreamIndex);
        Assert.Equal(paused ? PlaybackState.Paused : PlaybackState.Playing, player.State);
        Assert.Equal("fixture-new", player.CreateSessionRequest().PlaySessionId);
    }

    [Theory]
    [InlineData("version", 5, 12, 5, 12)]
    [InlineData("version", 12, 5, null, 12)]
    [InlineData("version", 5, -1, 5, null)]
    [InlineData("missing", 5, 12, null, 12)]
    public async Task Launch_Only_Uses_Tracks_From_The_Requested_Version(
        string requested, int audio, int subtitle, int? expectedAudio, int? expectedSubtitle)
    {
        var backend = new RecordingPlaybackBackend();
        var orchestrator = new PlaybackOrchestrator(backend);
        var source = Source("version", Stream(5, EmbyStreamKind.Audio), Stream(12, EmbyStreamKind.Subtitle));
        await orchestrator.StartAsync("movie", new[] { source }, 123, requested, audio, subtitle);
        Assert.Equal(expectedAudio, backend.LastDescriptor!.AudioStreamIndex);
        Assert.Equal(expectedSubtitle, backend.LastDescriptor.SubtitleStreamIndex);
    }

    [Fact]
    public async Task Resume_Prefers_Full_Chinese_Then_Honours_Manual_Choice()
    {
        var source = Source("v", Caption(2, "eng"), Caption(3, "zh-TW"), Caption(4, "chi"),
            Caption(5, "und", "简英双语"), Caption(6, "zh-Hans", forced: true));
        source.DefaultSubtitleStreamIndex = 2;
        Assert.Equal(3, SubtitleSelection.Choose(source, "zh-Hant"));
        Assert.Equal(2, SubtitleSelection.Choose(source, "en-US"));
        var player = new PlaybackOrchestrator(new RecordingPlaybackBackend());
        await player.StartAsync("item", new[] { source }, 12500000);
        Assert.Equal(5, player.CreateSessionRequest().SubtitleStreamIndex);
        await player.StartAsync("item", new[] { source }, 0, subtitleLanguage: "zh-Hant");
        Assert.Equal(3, player.CreateSessionRequest().SubtitleStreamIndex);
        await player.StartAsync("item", new[] { source }, 0, "v", subtitleStreamIndex: 2);
        Assert.Equal(2, player.CreateSessionRequest().SubtitleStreamIndex);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Off_Survives_Version_Change_But_Not_A_New_Launch(bool offAtStart)
    {
        var sources = new[] { Source("a", Caption(7, "zho")), Source("b", Caption(8, "jpn")) };
        var player = new PlaybackOrchestrator(new RecordingStreamSwitchingPlaybackBackend());
        await player.StartAsync("item", sources, 0, subtitleStreamIndex: offAtStart ? -1 : null);
        if (!offAtStart) await player.SwitchSubtitleStreamAsync(null);
        await player.SwitchMediaSourceAsync("b");
        Assert.Null(player.CurrentDescriptor!.SubtitleStreamIndex);
        await player.StartAsync("next", sources, 0, "b");
        Assert.Equal(8, player.CurrentDescriptor!.SubtitleStreamIndex);
    }

    [Fact]
    public async Task External_Text_Uses_Source_Id_And_Falls_Back_Only_On_Startup()
    {
        var sidecar = Caption(9, "chs");
        sidecar.IsExternal = true;
        sidecar.Codec = "srt";
        var source = Source("v", Caption(2, "eng"), sidecar);
        var unavailable = false;
        var backend = new RecordingStreamSwitchingPlaybackBackend();
        var player = new PlaybackOrchestrator(backend, (item, version, track, _) =>
        {
            Assert.Equal(("movie", "v", 9), (item, version, track.Index));
            Assert.Same(sidecar, track);
            if (unavailable) throw new System.Net.Http.HttpRequestException();
            return Task.FromResult("00:00:01,000 --> 00:00:02,000\nHello");
        });
        await player.StartAsync("movie", new[] { source }, 0);
        Assert.Equal(9, player.CurrentDescriptor!.SubtitleStreamIndex);
        Assert.Contains("Hello", player.CurrentDescriptor.ExternalSubtitleText);
        unavailable = true;
        await player.StartAsync("movie", new[] { source }, 0);
        Assert.Equal(2, player.CurrentDescriptor!.SubtitleStreamIndex);
        await Assert.ThrowsAsync<System.Net.Http.HttpRequestException>(() => player.SwitchSubtitleStreamAsync(9));
        Assert.Equal(2, player.CurrentDescriptor!.SubtitleStreamIndex);
        Assert.Equal(PlaybackState.Playing, player.State);
    }

    [Fact]
    public async Task Encoding_Reload_Is_In_Place_And_Rejects_Stale_Or_Invalid_Results()
    {
        var track = Caption(9, "chs");
        track.IsExternal = true;
        track.Codec = "srt";
        var backend = new RecordingStreamSwitchingPlaybackBackend();
        var pending = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var player = new PlaybackOrchestrator(backend, (_, _, _, codePage) => codePage switch
        {
            65001 => throw new System.IO.InvalidDataException(),
            950 => pending.Task,
            936 => Task.FromResult("corrected"),
            _ => Task.FromResult("auto")
        });
        await player.StartAsync("item", new[] { Source("v", track) }, 0);
        await player.PauseAsync();
        Assert.True(await player.ReloadSubtitleEncodingAsync(936));
        Assert.Equal("corrected", player.CurrentDescriptor!.ExternalSubtitleText);
        Assert.Equal(9, backend.LastSwitchedSubtitleStreamIndex);
        await Assert.ThrowsAsync<System.IO.InvalidDataException>(() => player.ReloadSubtitleEncodingAsync(65001));
        Assert.Equal("corrected", player.CurrentDescriptor.ExternalSubtitleText);
        Assert.Equal(1, backend.SubtitleSwitchCount);
        Assert.Equal(PlaybackState.Paused, player.State);
        Assert.True(await player.ReloadSubtitleEncodingAsync(SubtitleEncoding.Auto));
        Assert.Equal("auto", player.CurrentDescriptor.ExternalSubtitleText);
        Assert.Equal(1, backend.StartCount);
        var reload = player.ReloadSubtitleEncodingAsync(950);
        await player.StopAsync();
        pending.SetResult("stale");
        Assert.False(await reload);
        Assert.Equal(2, backend.SubtitleSwitchCount);
    }

    [Fact]
    public async Task Leaving_During_A_Sidecar_Download_Does_Not_Start_Playback_Later()
    {
        var sidecar = Caption(3, "chi");
        sidecar.IsExternal = true;
        sidecar.IsTextSubtitleStream = true;
        var backend = new RecordingStreamSwitchingPlaybackBackend();
        var pending = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var player = new PlaybackOrchestrator(backend, (_, _, _, _) => pending.Task);
        var start = player.StartAsync("movie", new[] { Source("v", sidecar) }, 0);
        await player.StopAsync();
        pending.SetResult("00:00:01,000 --> 00:00:02,000\nHello");
        await start;
        Assert.Equal(0, backend.StartCount);
        Assert.Equal(PlaybackState.Stopped, player.State);
    }

    private static EmbyMediaStream Caption(int index, string language, string title = "", bool forced = false) =>
        new() { Index = index, Kind = EmbyStreamKind.Subtitle, Language = language, DisplayTitle = title, IsForced = forced };

    [Fact]
    public async Task CurrentDurationTicks_Prefers_Native_Observed_Duration()
    {
        var backend = new RecordingPlaybackBackend
        {
            DurationTicks = 120_000_000
        };
        var source = Source("source-1");
        source.RunTimeTicks = 90_000_000;
        var orchestrator = new PlaybackOrchestrator(backend);

        await orchestrator.StartAsync("item-1", new[] { source }, 0);

        Assert.Equal(120_000_000, ReadCurrentDurationTicks(orchestrator));
    }

    [Fact]
    public async Task CurrentDurationTicks_Falls_Back_To_Selected_MediaSource_And_Changes_With_Source()
    {
        var backend = new RecordingPlaybackBackend();
        var firstSource = Source("source-1");
        firstSource.RunTimeTicks = 90_000_000;
        var secondSource = Source("source-2");
        secondSource.RunTimeTicks = 180_000_000;
        var orchestrator = new PlaybackOrchestrator(backend);

        await orchestrator.StartAsync("item-1", new[] { firstSource, secondSource }, 0);
        Assert.Equal(90_000_000, ReadCurrentDurationTicks(orchestrator));

        await orchestrator.SwitchMediaSourceAsync("source-2");

        Assert.Equal(180_000_000, ReadCurrentDurationTicks(orchestrator));
    }

    [Fact]
    public async Task StartAsync_Uses_First_MediaSource_With_Resume_Position()
    {
        var backend = new RecordingPlaybackBackend();
        var firstSource = Source("source-1");
        var secondSource = Source("source-2");
        var sources = new[] { firstSource, secondSource };
        var orchestrator = new PlaybackOrchestrator(backend);

        await orchestrator.StartAsync("item-1", sources, 12_345);

        Assert.Equal(PlaybackState.Playing, orchestrator.State);
        Assert.Same(firstSource, orchestrator.CurrentMediaSource);
        Assert.Same(firstSource, backend.LastDescriptor!.MediaSource);
        Assert.Same(sources, backend.LastDescriptor.AvailableSources);
        Assert.Equal("item-1", backend.LastDescriptor.ItemId);
        Assert.Equal(12_345, backend.LastDescriptor.StartPositionTicks);
        Assert.Null(backend.LastDescriptor.AudioStreamIndex);
        Assert.Null(backend.LastDescriptor.SubtitleStreamIndex);
    }

    [Fact]
    public async Task StartAsync_Does_Not_Auto_Switch_Away_From_First_Hdr_Source()
    {
        var backend = new RecordingPlaybackBackend();
        var hdrSource = Source("source-hdr");
        hdrSource.IsHdr = true;
        var sdrSource = Source("source-sdr");
        var sources = new[] { hdrSource, sdrSource };
        var orchestrator = new PlaybackOrchestrator(backend);

        await orchestrator.StartAsync("item-1", sources, 12_345);

        Assert.Same(hdrSource, orchestrator.CurrentMediaSource);
        Assert.Same(hdrSource, backend.LastDescriptor!.MediaSource);
        Assert.Same(sources, backend.LastDescriptor.AvailableSources);
    }

    [Fact]
    public async Task StartAsync_Uses_Preferred_MediaSource_Even_When_It_Is_Preclassified_Unsupported()
    {
        var backend = new RecordingPlaybackBackend();
        var sdrSource = Source("source-sdr");
        var dvSource = Source("source-dv");
        dvSource.HdrProfile = new HdrPlaybackProfile
        {
            Kind = HdrPlaybackKind.DolbyVisionUnsupported,
            IsDolbyVision = true,
            DolbyVisionProfile = 5
        };
        var sources = new[] { sdrSource, dvSource };
        var orchestrator = new PlaybackOrchestrator(backend);

        await orchestrator.StartAsync("item-1", sources, 12_345, "source-dv");

        Assert.Same(dvSource, orchestrator.CurrentMediaSource);
        Assert.Same(dvSource, backend.LastDescriptor!.MediaSource);
        Assert.Same(sources, backend.LastDescriptor.AvailableSources);
    }

    [Fact]
    public async Task StartAsync_Does_Not_Reorder_By_Hdr_Profile()
    {
        var backend = new RecordingPlaybackBackend();
        var dvFallbackSource = Source("source-dv-fallback");
        dvFallbackSource.HdrProfile = new HdrPlaybackProfile
        {
            Kind = HdrPlaybackKind.DolbyVisionWithHdr10Fallback,
            IsDolbyVision = true,
            HasHdr10BaseLayer = true
        };
        var hlgSource = Source("source-hlg");
        hlgSource.HdrProfile = new HdrPlaybackProfile { Kind = HdrPlaybackKind.Hlg };
        var hdr10Source = Source("source-hdr10");
        hdr10Source.HdrProfile = new HdrPlaybackProfile { Kind = HdrPlaybackKind.Hdr10 };
        var unsupportedDvSource = Source("source-dv5");
        unsupportedDvSource.HdrProfile = new HdrPlaybackProfile
        {
            Kind = HdrPlaybackKind.DolbyVisionUnsupported,
            IsDolbyVision = true,
            DolbyVisionProfile = 5
        };
        var sources = new[] { unsupportedDvSource, dvFallbackSource, hlgSource, hdr10Source };
        var orchestrator = new PlaybackOrchestrator(backend);

        await orchestrator.StartAsync("item-1", sources, 12_345);

        Assert.Same(unsupportedDvSource, orchestrator.CurrentMediaSource);
        Assert.Same(unsupportedDvSource, backend.LastDescriptor!.MediaSource);
    }

    [Fact]
    public async Task StartAsync_Does_Not_Reject_Preclassified_Unsupported_DolbyVision()
    {
        var backend = new RecordingPlaybackBackend();
        var unsupportedDvSource = Source("source-dv5");
        unsupportedDvSource.HdrProfile = new HdrPlaybackProfile
        {
            Kind = HdrPlaybackKind.DolbyVisionUnsupported,
            IsDolbyVision = true,
            DolbyVisionProfile = 5
        };
        var orchestrator = new PlaybackOrchestrator(backend);

        await orchestrator.StartAsync("item-1", new[] { unsupportedDvSource }, 0);

        Assert.Equal(PlaybackState.Playing, orchestrator.State);
        Assert.Same(unsupportedDvSource, orchestrator.CurrentMediaSource);
        Assert.Same(unsupportedDvSource, backend.LastDescriptor!.MediaSource);
    }

    [Fact]
    public async Task SwitchMediaSourceAsync_Starts_Selected_Source_At_Current_Position()
    {
        var backend = new RecordingPlaybackBackend();
        var firstSource = Source("source-1");
        var secondSource = Source("source-2");
        var sources = new[] { firstSource, secondSource };
        var orchestrator = new PlaybackOrchestrator(backend);

        await orchestrator.StartAsync("item-1", sources, 1_000);
        backend.CurrentPositionTicks = 55_000;

        await orchestrator.SwitchMediaSourceAsync("source-2");

        Assert.Equal(PlaybackState.Playing, orchestrator.State);
        Assert.Same(secondSource, orchestrator.CurrentMediaSource);
        Assert.Same(secondSource, backend.LastDescriptor!.MediaSource);
        Assert.Same(sources, backend.LastDescriptor.AvailableSources);
        Assert.Equal("item-1", backend.LastDescriptor.ItemId);
        Assert.Equal(55_000, backend.LastDescriptor.StartPositionTicks);
    }

    [Theory]
    [InlineData(1800, 1799)]
    [InlineData(1810, 1809)]
    [InlineData(2000, 1810)]
    [InlineData(0, 1810)]
    public async Task Source_Switch_And_Fallback_Keep_Elapsed_Time_Within_The_Actual_Cut(int seconds, int expected)
    {
        var backend = new RecordingPlaybackBackend();
        var player = new PlaybackOrchestrator(backend);
        var other = Source("other");
        other.RunTimeTicks = TimeSpan.FromSeconds(seconds).Ticks;
        var position = TimeSpan.FromSeconds(1810).Ticks;
        await player.StartAsync("item", new[] { Source("first"), other }, 0);
        backend.CurrentPositionTicks = position;
        await player.SwitchMediaSourceAsync("other");
        Assert.Equal(TimeSpan.FromSeconds(expected).Ticks, backend.LastDescriptor!.StartPositionTicks);

        await player.StartAsync("item", new[] { other }, position, "missing");
        Assert.Equal(TimeSpan.FromSeconds(expected).Ticks, backend.LastDescriptor!.StartPositionTicks);
    }

    [Fact]
    public async Task SwitchMediaSourceAsync_Clears_Source_Specific_Stream_Selections()
    {
        var backend = new RecordingPlaybackBackend();
        var firstSource = Source(
            "source-1",
            Stream(1, EmbyStreamKind.Audio),
            Stream(2, EmbyStreamKind.Subtitle));
        var secondSource = Source(
            "source-2",
            Stream(3, EmbyStreamKind.Audio),
            Stream(4, EmbyStreamKind.Subtitle));
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { firstSource, secondSource }, 0);
        await orchestrator.SwitchAudioStreamAsync(1);
        await orchestrator.SwitchSubtitleStreamAsync(2);

        await orchestrator.SwitchMediaSourceAsync("source-2");

        Assert.Same(secondSource, backend.LastDescriptor!.MediaSource);
        Assert.Null(backend.LastDescriptor.AudioStreamIndex);
        Assert.Equal(4, backend.LastDescriptor.SubtitleStreamIndex);
    }

    [Fact]
    public async Task SwitchAudioStreamAsync_Restarts_Current_Source_With_Selected_Audio_Index()
    {
        var backend = new RecordingPlaybackBackend();
        var source = Source("source-1", Stream(4, EmbyStreamKind.Audio));
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 1_000);
        backend.CurrentPositionTicks = 70_000;

        await orchestrator.SwitchAudioStreamAsync(4);

        Assert.Same(source, backend.LastDescriptor!.MediaSource);
        Assert.Equal(70_000, backend.LastDescriptor.StartPositionTicks);
        Assert.Equal(4, backend.LastDescriptor.AudioStreamIndex);
        Assert.Null(backend.LastDescriptor.SubtitleStreamIndex);
    }

    [Fact]
    public async Task SwitchAudioStreamAsync_Uses_In_Place_Backend_When_Available()
    {
        var backend = new RecordingStreamSwitchingPlaybackBackend();
        var source = Source("source-1", Stream(4, EmbyStreamKind.Audio));
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 1_000);

        await orchestrator.SwitchAudioStreamAsync(4);

        Assert.Equal(1, backend.StartCount);
        Assert.Equal(4, backend.LastSwitchedAudioStreamIndex);
        Assert.Equal(4, orchestrator.CurrentDescriptor!.AudioStreamIndex);
        Assert.Equal(PlaybackState.Playing, orchestrator.State);
    }

    [Fact]
    public async Task SwitchSubtitleStreamAsync_Preserves_Selected_Audio_Index()
    {
        var backend = new RecordingPlaybackBackend();
        var source = Source(
            "source-1",
            Stream(1, EmbyStreamKind.Audio),
            Stream(7, EmbyStreamKind.Subtitle));
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 1_000);
        await orchestrator.SwitchAudioStreamAsync(1);
        backend.CurrentPositionTicks = 88_000;

        await orchestrator.SwitchSubtitleStreamAsync(7);

        Assert.Same(source, backend.LastDescriptor!.MediaSource);
        Assert.Equal(88_000, backend.LastDescriptor.StartPositionTicks);
        Assert.Equal(1, backend.LastDescriptor.AudioStreamIndex);
        Assert.Equal(7, backend.LastDescriptor.SubtitleStreamIndex);
    }

    [Fact]
    public async Task SwitchSubtitleStreamAsync_Uses_In_Place_Backend_To_Disable_Subtitles()
    {
        var backend = new RecordingStreamSwitchingPlaybackBackend();
        var source = Source("source-1", Stream(7, EmbyStreamKind.Subtitle));
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 0);
        await orchestrator.SwitchSubtitleStreamAsync(7);

        await orchestrator.SwitchSubtitleStreamAsync(null);

        Assert.Equal(1, backend.StartCount);
        Assert.Equal(2, backend.SubtitleSwitchCount);
        Assert.Null(backend.LastSwitchedSubtitleStreamIndex);
        Assert.Null(orchestrator.CurrentDescriptor!.SubtitleStreamIndex);
        Assert.Equal(PlaybackState.Playing, orchestrator.State);
    }

    [Fact]
    public async Task SwitchStreamsAsync_Rejects_Indexes_Not_Present_On_Current_Source()
    {
        var backend = new RecordingPlaybackBackend();
        var source = Source(
            "source-1",
            Stream(1, EmbyStreamKind.Audio),
            Stream(2, EmbyStreamKind.Subtitle));
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 0);

        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => orchestrator.SwitchAudioStreamAsync(-1));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => orchestrator.SwitchAudioStreamAsync(2));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => orchestrator.SwitchSubtitleStreamAsync(1));
    }

    [Fact]
    public async Task SwitchSubtitleStreamAsync_Allows_Null_To_Disable_Subtitles()
    {
        var backend = new RecordingPlaybackBackend();
        var source = Source("source-1", Stream(7, EmbyStreamKind.Subtitle));
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 0);
        await orchestrator.SwitchSubtitleStreamAsync(7);

        await orchestrator.SwitchSubtitleStreamAsync(null);

        Assert.Null(backend.LastDescriptor!.SubtitleStreamIndex);
    }

    [Fact]
    public async Task PlaybackCommands_Throw_When_Playback_Has_Not_Started()
    {
        var backend = new RecordingPlaybackBackend();
        var orchestrator = new PlaybackOrchestrator(backend);

        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.PauseAsync());
        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.ResumeAsync());
        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.SeekAsync(10));

        await orchestrator.StartAsync("item-1", new[] { Source("source-1") }, 0);
        await orchestrator.StopAsync();

        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.PauseAsync());
        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.ResumeAsync());
        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.SeekAsync(10));
    }

    [Fact]
    public async Task Failed_Switch_Rolls_Back_Stream_Selection_And_State()
    {
        var backend = new RecordingPlaybackBackend();
        var source = Source(
            "source-1",
            Stream(1, EmbyStreamKind.Audio),
            Stream(2, EmbyStreamKind.Audio));
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 0);
        backend.FailNextStart = true;

        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.SwitchAudioStreamAsync(2));

        Assert.Equal(PlaybackState.Playing, orchestrator.State);
        Assert.Null(orchestrator.CurrentDescriptor!.AudioStreamIndex);
    }

    [Fact]
    public async Task Failed_Initial_Start_Does_Not_Leave_Playback_Started()
    {
        var backend = new RecordingPlaybackBackend { FailNextStart = true };
        var orchestrator = new PlaybackOrchestrator(backend);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            orchestrator.StartAsync("item-1", new[] { Source("source-1") }, 0));

        Assert.Equal(PlaybackState.Failed, orchestrator.State);
        Assert.Null(orchestrator.CurrentMediaSource);
        Assert.Null(orchestrator.CurrentDescriptor);
        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.PauseAsync());
    }

    [Fact]
    public async Task Backend_StateChanged_Updates_Orchestrator_State_And_Reemits_Event()
    {
        var backend = new RecordingPlaybackBackend();
        var orchestrator = new PlaybackOrchestrator(backend);
        PlaybackStateChangedEventArgs? received = null;
        orchestrator.StateChanged += (_, args) => received = args;
        await orchestrator.StartAsync("item-1", new[] { Source("source-1") }, 0);

        backend.RaiseStateChanged(PlaybackState.Buffering, "buffering");

        Assert.Equal(PlaybackState.Buffering, orchestrator.State);
        Assert.NotNull(received);
        Assert.Equal(PlaybackState.Buffering, received!.State);
        Assert.Equal("buffering", received.Message);
    }

    [Fact]
    public async Task Backend_StateChanged_Reemits_PositionTicks()
    {
        var backend = new RecordingPlaybackBackend();
        var orchestrator = new PlaybackOrchestrator(backend);
        PlaybackStateChangedEventArgs? received = null;
        orchestrator.StateChanged += (_, args) => received = args;
        await orchestrator.StartAsync("item-1", new[] { Source("source-1") }, 0);

        backend.RaiseStateChanged(PlaybackState.Playing, "position", 123_456);

        Assert.NotNull(received);
        Assert.Equal(PlaybackState.Playing, received!.State);
        Assert.Equal(123_456, received.PositionTicks);
    }

    [Fact]
    public async Task CreateProgressRequest_Maps_Current_Playback_Context()
    {
        var backend = new RecordingPlaybackBackend();
        var source = Source(
            "source-1",
            Stream(1, EmbyStreamKind.Audio),
            Stream(7, EmbyStreamKind.Subtitle));
        source.PlaySessionId = "play-session-1";
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 0);
        await orchestrator.SwitchAudioStreamAsync(1);
        await orchestrator.SwitchSubtitleStreamAsync(7);
        backend.CurrentPositionTicks = 456_789;

        var progress = orchestrator.CreateProgressRequest(PlaybackProgressEvent.TimeUpdate);

        Assert.Equal("item-1", progress.ItemId);
        Assert.Equal("source-1", progress.MediaSourceId);
        Assert.Equal("play-session-1", progress.PlaySessionId);
        Assert.Equal(456_789, progress.PositionTicks);
        Assert.False(progress.IsPaused);
        Assert.Equal(PlaybackProgressEvent.TimeUpdate, progress.EventName);
        Assert.Equal(PlaybackPlayMethod.DirectPlay, progress.PlayMethod);
        Assert.Equal(1, progress.AudioStreamIndex);
        Assert.Equal(7, progress.SubtitleStreamIndex);
    }

    [Fact]
    public async Task CreateSessionRequest_Maps_Current_Playback_Context()
    {
        var backend = new RecordingPlaybackBackend();
        var source = Source(
            "source-1",
            Stream(1, EmbyStreamKind.Audio),
            Stream(7, EmbyStreamKind.Subtitle));
        source.PlaySessionId = "play-session-1";
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 0);
        await orchestrator.SwitchAudioStreamAsync(1);
        await orchestrator.SwitchSubtitleStreamAsync(7);
        backend.CurrentPositionTicks = 456_789;

        var session = orchestrator.CreateSessionRequest();

        Assert.Equal("item-1", session.ItemId);
        Assert.Equal("source-1", session.MediaSourceId);
        Assert.Equal("play-session-1", session.PlaySessionId);
        Assert.Equal(456_789, session.PositionTicks);
        Assert.False(session.IsPaused);
        Assert.Equal(PlaybackPlayMethod.DirectPlay, session.PlayMethod);
        Assert.Equal(1, session.AudioStreamIndex);
        Assert.Equal(7, session.SubtitleStreamIndex);
    }

    [Theory]
    [InlineData(PlaybackState.Failed)]
    [InlineData(PlaybackState.Stopped)]
    public async Task Backend_Terminal_StateChanged_Clears_Playback_Context(PlaybackState terminalState)
    {
        var backend = new RecordingPlaybackBackend();
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { Source("source-1") }, 0);

        backend.RaiseStateChanged(terminalState, "terminal");

        Assert.Equal(terminalState, orchestrator.State);
        Assert.Null(orchestrator.CurrentMediaSource);
        Assert.Null(orchestrator.CurrentDescriptor);
        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.SeekAsync(10));
    }

    [Fact]
    public async Task Failed_Replacement_Start_Clears_Previous_Playback_Context()
    {
        var backend = new RecordingPlaybackBackend();
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { Source("source-1") }, 0);
        backend.FailNextStart = true;

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            orchestrator.StartAsync("item-2", new[] { Source("source-2") }, 0));

        Assert.Equal(PlaybackState.Failed, orchestrator.State);
        Assert.Null(orchestrator.CurrentMediaSource);
        Assert.Null(orchestrator.CurrentDescriptor);
        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.PauseAsync());
    }

    [Fact]
    public async Task Terminal_Backend_Event_During_Start_Wins_Over_Successful_Start_Return()
    {
        var backend = new RecordingPlaybackBackend
        {
            StateToRaiseDuringStart = PlaybackState.Failed
        };
        var orchestrator = new PlaybackOrchestrator(backend);

        await orchestrator.StartAsync("item-1", new[] { Source("source-1") }, 0);

        Assert.Equal(PlaybackState.Failed, orchestrator.State);
        Assert.Null(orchestrator.CurrentMediaSource);
        Assert.Null(orchestrator.CurrentDescriptor);
        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.ResumeAsync());
    }

    [Fact]
    public async Task Terminal_Backend_Event_During_Thrown_Switch_Start_Wins_Over_Rollback()
    {
        var backend = new RecordingPlaybackBackend();
        var source = Source(
            "source-1",
            Stream(1, EmbyStreamKind.Audio),
            Stream(2, EmbyStreamKind.Audio));
        var orchestrator = new PlaybackOrchestrator(backend);
        await orchestrator.StartAsync("item-1", new[] { source }, 0);
        backend.StateToRaiseDuringStart = PlaybackState.Failed;
        backend.FailNextStart = true;

        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.SwitchAudioStreamAsync(2));

        Assert.Equal(PlaybackState.Failed, orchestrator.State);
        Assert.Null(orchestrator.CurrentMediaSource);
        Assert.Null(orchestrator.CurrentDescriptor);
        await Assert.ThrowsAsync<InvalidOperationException>(() => orchestrator.ResumeAsync());
    }

    [Fact]
    public async Task StartAsync_Throws_When_No_MediaSources_Are_Available()
    {
        var backend = new RecordingPlaybackBackend();
        var orchestrator = new PlaybackOrchestrator(backend);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            orchestrator.StartAsync("item-1", Array.Empty<EmbyMediaSource>(), 0));

        Assert.Equal(PlaybackState.Stopped, orchestrator.State);
        Assert.Null(backend.LastDescriptor);
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public async Task StartAsync_Throws_When_ItemId_Is_Empty(string itemId)
    {
        var backend = new RecordingPlaybackBackend();
        var orchestrator = new PlaybackOrchestrator(backend);

        await Assert.ThrowsAsync<ArgumentException>(() =>
            orchestrator.StartAsync(itemId, new[] { Source("source-1") }, 0));

        Assert.Equal(PlaybackState.Stopped, orchestrator.State);
        Assert.Null(backend.LastDescriptor);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task Opening_serializes_latest_choice_and_respects_exit(bool failFirst, bool leave)
    {
        var gate = new TaskCompletionSource<bool>();
        var backend = new RecordingStreamSwitchingPlaybackBackend { OpenGate = gate.Task };
        var player = new PlaybackOrchestrator(backend);
        var sources = new[] { Source("a"), Source("b", Stream(3, EmbyStreamKind.Subtitle)), Source("c") };
        var intent = new PlaybackOpeningSelection("movie", 123, "a", null, -1, "en", new[] { Source("a") });
        var leaving = false;
        var opening = intent.OpenAsync(player, sources, () => {}, () => leaving);
        intent.SelectSource("c");
        intent.SelectSource("b");
        intent.SelectTrack("c", EmbyStreamKind.Subtitle, 3);
        Assert.Equal(1, backend.StartCount);
        leaving = leave;
        backend.OpenGate = null;
        if (failFirst) gate.SetException(new InvalidOperationException());
        else gate.SetResult(true);
        await opening;
        Assert.Equal(leave ? 1 : 2, backend.StartCount);
        Assert.Same(sources[leave ? 0 : 1], backend.LastDescriptor!.MediaSource);
        Assert.Equal(123, backend.LastDescriptor.StartPositionTicks);
        Assert.Null(backend.LastDescriptor.SubtitleStreamIndex);
    }

    [Fact]
    public async Task Opening_validates_preview_and_applies_late_track_edits_without_reopening()
    {
        var gate = new TaskCompletionSource<bool>();
        var backend = new RecordingStreamSwitchingPlaybackBackend { OpenGate = gate.Task };
        var player = new PlaybackOrchestrator(backend);
        var intent = new PlaybackOpeningSelection("movie", 0, "a", null, null, "en",
            new[] { Source("a"), Source("b", Stream(7, EmbyStreamKind.Audio)) });
        intent.SelectSource("b");
        intent.SelectTrack("b", EmbyStreamKind.Audio, 7);
        var real = Source("b", Stream(1, EmbyStreamKind.Audio), Stream(2, EmbyStreamKind.Audio), Stream(3, EmbyStreamKind.Subtitle));
        var opening = intent.OpenAsync(player, new[] {real}, () => {}, () => false);
        Assert.Same(real, backend.LastDescriptor!.MediaSource);
        Assert.Null(backend.LastDescriptor.AudioStreamIndex);
        intent.SelectTrack("b", EmbyStreamKind.Audio, 2);
        intent.SelectTrack("b", EmbyStreamKind.Subtitle, null);
        gate.SetResult(true);
        await opening;
        Assert.Equal(1, backend.StartCount);
        Assert.Equal(2, backend.LastSwitchedAudioStreamIndex);
        Assert.Equal(1, backend.SubtitleSwitchCount);
        Assert.Null(player.CurrentDescriptor!.SubtitleStreamIndex);
    }

    private static EmbyMediaSource Source(string id, params EmbyMediaStream[] streams)
    {
        var source = new EmbyMediaSource
        {
            Id = id,
            Name = id
        };

        source.Streams.AddRange(streams);
        return source;
    }

    private static EmbyMediaStream Stream(int index, EmbyStreamKind kind) => new EmbyMediaStream
    {
        Index = index,
        Kind = kind
    };

    private static long ReadCurrentDurationTicks(PlaybackOrchestrator orchestrator)
    {
        var property = typeof(PlaybackOrchestrator).GetProperty("CurrentDurationTicks");
        Assert.NotNull(property);
        return Assert.IsType<long>(property.GetValue(orchestrator));
    }

    private sealed class RecordingPlaybackBackend : IPlaybackBackend
    {
        public PlaybackDescriptor? LastDescriptor { get; private set; }
        public long CurrentPositionTicks { get; set; }
        public long DurationTicks { get; set; }
        public int StartCount { get; private set; }
        public bool FailNextStart { get; set; }
        public PlaybackState? StateToRaiseDuringStart { get; set; }

        public event EventHandler<PlaybackStateChangedEventArgs>? StateChanged;

        public Task StartAsync(PlaybackDescriptor descriptor)
        {
            StartCount++;
            LastDescriptor = descriptor;
            if (StateToRaiseDuringStart.HasValue)
            {
                RaiseStateChanged(StateToRaiseDuringStart.Value);
                StateToRaiseDuringStart = null;
            }

            if (FailNextStart)
            {
                FailNextStart = false;
                throw new InvalidOperationException("Backend failed.");
            }

            return Task.CompletedTask;
        }

        public Task PauseAsync() => Task.CompletedTask;

        public Task ResumeAsync() => Task.CompletedTask;

        public Task SeekAsync(long positionTicks)
        {
            CurrentPositionTicks = positionTicks;
            return Task.CompletedTask;
        }

        public Task StopAsync() => Task.CompletedTask;

        public void RaiseStateChanged(PlaybackState state, string message = "", long? positionTicks = null)
        {
            StateChanged?.Invoke(this, new PlaybackStateChangedEventArgs(state, message, positionTicks));
        }
    }

    private sealed class RecordingStreamSwitchingPlaybackBackend : IPlaybackBackend, IPlaybackStreamSwitchingBackend, IExternalSubtitlePlayback
    {
        public Task SwitchExternalSubtitleAsync(int index, string text) => SwitchSubtitleStreamAsync(index);
        public PlaybackDescriptor? LastDescriptor { get; private set; }
        public long CurrentPositionTicks { get; set; }
        public long DurationTicks { get; set; }
        public int StartCount { get; private set; }
        public int? LastSwitchedAudioStreamIndex { get; private set; }
        public int? LastSwitchedSubtitleStreamIndex { get; private set; }
        public int SubtitleSwitchCount { get; private set; }
        public Task? OpenGate { get; set; }

        public event EventHandler<PlaybackStateChangedEventArgs>? StateChanged;

        public Task StartAsync(PlaybackDescriptor descriptor)
        {
            StartCount++;
            LastDescriptor = descriptor;
            return OpenGate ?? Task.CompletedTask;
        }

        public Task PauseAsync() => Task.CompletedTask;

        public Task ResumeAsync() => Task.CompletedTask;

        public Task SeekAsync(long positionTicks)
        {
            CurrentPositionTicks = positionTicks;
            return Task.CompletedTask;
        }

        public Task StopAsync() => Task.CompletedTask;

        public Task SwitchAudioStreamAsync(int audioStreamIndex)
        {
            LastSwitchedAudioStreamIndex = audioStreamIndex;
            return Task.CompletedTask;
        }

        public Task SwitchSubtitleStreamAsync(int? subtitleStreamIndex)
        {
            SubtitleSwitchCount++;
            LastSwitchedSubtitleStreamIndex = subtitleStreamIndex;
            return Task.CompletedTask;
        }

        public void RaiseStateChanged(PlaybackState state, string message = "", long? positionTicks = null)
        {
            StateChanged?.Invoke(this, new PlaybackStateChangedEventArgs(state, message, positionTicks));
        }
    }
}
