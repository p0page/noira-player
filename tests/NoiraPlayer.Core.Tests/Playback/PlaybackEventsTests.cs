using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using NoiraPlayer.App.Playback;
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using NoiraPlayer.Core.PlaybackQuality;
using Xunit;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackEventsTests : IDisposable
{
    private readonly DirectoryInfo _directory = Directory.CreateTempSubdirectory("noira-events-");
    private string FileName => Path.Combine(_directory.FullName, $"diagnostics-{Environment.ProcessId}.log");
    public void Dispose() => _directory.Delete(recursive: true);

    private async Task<string[][]> ReadAsync(PlaybackEvents events)
    {
        await events.CompleteAsync();
        using var contract = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory,
            "Contracts", "playback-diagnostics.json")));
        Assert.Equal(PlaybackEvents.MaxFileBytes, contract.RootElement.GetProperty("maxFileBytes").GetInt32());
        var definitions = contract.RootElement.GetProperty("events");
        var rows = File.ReadAllLines(FileName).Select(line => line.Split(' ')).ToArray();
        Assert.NotEmpty(rows);
        Assert.Equal("launch", rows[0][5]);
        Assert.Matches("^[a-f0-9]{32}$", rows[0][2]);
        for (int i = 0; i < rows.Length; i++)
        {
            var row = rows[i];
            Assert.Equal(Environment.ProcessId.ToString(), row[1]);
            Assert.Equal(rows[0][2], row[2]);
            Assert.Equal((i + 1).ToString(), row[3]);
            Assert.Equal(definitions.GetProperty(row[5]).GetArrayLength() + 6, row.Length);
            Assert.True(i == 0 || long.Parse(row[0]) >= long.Parse(rows[i - 1][0]));
        }
        return rows;
    }

    [Fact]
    public async Task Unhandled_error_is_process_scoped_and_only_records_the_code()
    {
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        events.Unhandled(unchecked((int)0x8001010E));
        events.Unhandled(null);
        var rows = await ReadAsync(events);
        Assert.Equal(new[] { "0", "app-unhandled", "8001010E" }, rows[1][4..]);
        Assert.Equal(new[] { "0", "app-unhandled", "unknown" }, rows[2][4..]);
    }

    [Theory]
    [InlineData("av_read_frame failed: https://secret.invalid", "read")]
    [InlineData("Network media read timed out. Details", "timeout")]
    [InlineData("secret", "other")]
    [InlineData(null, "other")]
    public async Task Runtime_failures_log_only_known_categories(string? reason, string category)
    {
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        events.Failed(1, reason);
        var rows = await ReadAsync(events);
        Assert.Equal(new[] { "1", "playback-failed", category }, rows[1][4..]);
    }

    [Fact]
    public async Task ActualIdentityIsBoundToLaunchAndNeverLoggedInClear()
    {
        var session = new EmbySession { ServerUrl = "https://server.invalid:443/path/",
            UserName = "alice", UserId = "internal-user", AccessToken = "private-token" };
        var source = new EmbyMediaSource { Id = "chosen-source", Name = "movie-title" };
        var descriptor = new PlaybackDescriptor("catalog-item", source, [source], 20000000, 2);
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        events.Session(null);
        events.Session(session);
        var open = events.NextOpen();
        events.Route(open, session, false);
        events.Open(open, session, descriptor);
        events.Route(open, session, true);
        events.Emit(open, "metrics 30 48000 10000000", "quality 10000000 0 0 30 0 33.3 35.0 0 0 Playing");
        events.Emit(open, "quality invalid\ninjection");
        events.Emit(open, "https://server.invalid?token=private-token");
        var rows = await ReadAsync(events);
        Assert.Equal(new[] { "launch", "session-missing", "session", "route-check", "open", "route-commit", "metrics", "quality" },
            rows.Select(r => r[5]));
        string Tag(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(rows[0][2] + "\n" + value)));
        var server = Tag("https://server.invalid/path");
        Assert.Equal(new[] { server, Tag(session.UserName) }, rows[2][6..]);
        Assert.Equal(new[] { server, Tag(session.UserName), Tag(descriptor.ItemId), Tag(source.Id), "20000000", "2", "-1" }, rows[4][6..]);
        Assert.Equal(server, rows[3][6]);
        Assert.Equal(server, rows[5][6]);
        Assert.All(rows.Skip(3), r => Assert.Equal("1", r[4]));
        Assert.Equal(rows[6][0], rows[7][0]);
        var text = File.ReadAllText(FileName);
        foreach (var value in new[] { "server.invalid", session.UserId, session.UserName, session.AccessToken, descriptor.ItemId, source.Id, source.Name })
            Assert.DoesNotContain(value, text);
        var next = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        next.Session(session);
        var fresh = await ReadAsync(next);
        Assert.NotEqual(rows[0][2], fresh[0][2]);
        Assert.NotEqual(rows[2][6], fresh[1][6]);
    }

    [Fact]
    public async Task DelayedStopsAndSharedSessionsRetainTheirOwnOpen()
    {
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var queue = new PlaybackReportQueue(_ => { }, gate.Task, events);
        queue.BeginSession();
        queue.ObserveOpen(events.NextOpen());
        queue.Enqueue(() => throw new HttpRequestException("private-url", null, HttpStatusCode.Forbidden), stop: true);
        queue.BeginSession();
        queue.ObserveOpen(events.NextOpen());
        queue.ObserveOpen(events.NextOpen());
        queue.Enqueue(() => Task.CompletedTask, stop: true);
        gate.SetResult();
        Assert.Equal("accepted", await queue.FinishAsync(null));
        var rows = await ReadAsync(events);
        Assert.Equal(new[] { "2 stop-continued 3", "1 stop-report failed", "3 stop-report accepted" },
            rows.Skip(1).Select(row => string.Join(" ", row[4..])));
    }

    [Fact]
    public async Task DiagnosticsFailureDoesNotChangeReportResult()
    {
        var events = new PlaybackEvents(Path.Combine(_directory.FullName, "missing"), "1.0.0.0");
        await events.CompleteAsync();
        var queue = new PlaybackReportQueue(Assert.Fail, Task.CompletedTask, events);
        queue.BeginSession();
        queue.ObserveOpen(events.NextOpen());
        queue.Enqueue(() => Task.CompletedTask, stop: true);
        Assert.Equal("accepted", await queue.FinishAsync(null));
    }

    private sealed class NativeReader(Action read, long delay = 0, PlaybackPresentationTiming timing = default, double fps = 0) : IPlaybackQualityMetricsProvider, IPlaybackBackendDiagnostics
    {
        public PlaybackBackendCapabilities Capabilities => throw new NotSupportedException();
        public PlaybackDisplayStatus DisplayStatus => new(HdrOutputStatus.Off, false, false);

        public bool TryGetQualityMetrics(out PlaybackQualityMetricsSnapshot metrics)
        {
            read();
            metrics = new() { RenderedVideoFrames = 12, SubmittedAudioFrames = 34, AudioClockTicks = 5600,
                VideoPositionTicks = 5700, AppliedAudioDelayTicks = delay, Presentation = timing, ObservedVideoFrameRate = fps };
            return true;
        }
    }

    [Fact]
    public async Task SignedDelayIsPairedWithUnmodifiedClocks()
    {
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        var sample = await events.SampleAsync(events.NextOpen(), new NativeReader(() => { }, -300000),
            false, PlaybackState.Playing, () => true);
        Assert.NotNull(sample);
        var rows = await ReadAsync(events);
        Assert.Equal(new[] { "launch", "av-offset", "metrics", "quality" }, rows.Select(row => row[5]));
        Assert.Equal("-300000", rows[1][6]);
        Assert.Equal("5600", rows[2][8]);
        Assert.Equal("5700", rows[3][6]);
        Assert.Equal(rows[1][0], rows[3][0]);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1000000)]
    public async Task PresentationFeedbackUsesTheSameCaptureWithoutReplacingClocks(long delay)
    {
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        var timing = new PlaybackPresentationTiming
        {
            Generation = 5, QueueLimit = 1, Submitted = 36, Matched = 33, Estimated = 32,
            WindowMatched = 32, WindowEstimated = 31, RefreshHz = 59.94, ReturnToDisplayMs = 8.5,
            DecisionToDisplayMs = 9.25, EngineMs = 40, OutputLeadMs = -36.125
        };
        var provider = new NativeReader(() => { }, delay, timing);
        var open = events.NextOpen();
        Assert.NotNull(await events.SampleAsync(open, provider, false, PlaybackState.Playing, () => true));
        var rows = await ReadAsync(events);
        Assert.Equal("presentation 5 1 36 33 32 32 31 59.940 8.500 9.250 40.000 -36.125",
            string.Join(" ", rows[1].Skip(5)));
        Assert.Equal(delay == 0 ? 4 : 5, rows.Length);
        if (delay != 0) Assert.Equal("av-offset", rows[2][5]);
        Assert.All(rows.Skip(1), row => Assert.Equal(rows[1][0], row[0]));
        Assert.Equal("metrics", rows[^2][5]);
        Assert.Equal("5600", rows[^2][8]);
        Assert.Equal("quality", rows[^1][5]);
        Assert.Equal("5700", rows[^1][6]);
    }

    [Theory]
    [InlineData(23.976, true)]
    [InlineData(24, false)]
    [InlineData(60, false)]
    public async Task FilmCadenceKeepsTheExistingSampleAndItsAppliedDelayTogether(double fps, bool film)
    {
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        var timing = new PlaybackPresentationTiming
        {
            Generation = 8, QueueLimit = 1, Submitted = 90, Matched = 88, Estimated = 86,
            CadencePossible = 85, CadenceSettled = 84, CadenceChecked = 81,
            CadenceIrregular = 7, CadenceConflicts = 2, CadenceBreaks = 2,
            CadencePairsSettled = 88, CadencePairConflicts = 1, CadenceSingleRefresh = 2,
            CadenceTwoRefresh = 40, CadenceThreeRefresh = 42, CadenceOverThree = 1
        };
        var provider = new NativeReader(() => { }, -500000, timing, fps);
        Assert.NotNull(await events.SampleAsync(events.NextOpen(), provider, false, PlaybackState.Playing, () => true));
        var rows = await ReadAsync(events);
        Assert.Equal(film ? 6 : 5, rows.Length);
        if (film) Assert.Equal("cadence 8 90 85 84 81 7 2 2 88 1 2 40 42 1", string.Join(" ", rows[1].Skip(5)));
        Assert.Equal("presentation", rows[^4][5]);
        Assert.Equal("av-offset -500000", string.Join(" ", rows[^3].Skip(5)));
        Assert.Equal("metrics", rows[^2][5]);
        Assert.Equal("quality", rows[^1][5]);
        Assert.All(rows.Skip(1), row => Assert.Equal(rows[1][0], row[0]));
    }

    [Fact]
    public async Task BlockedSampleDoesNotQueueMoreReadsOrFollowTheNextOpen()
    {
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var release = new ManualResetEventSlim();
        int reads = 0;
        var provider = new NativeReader(() =>
        {
            Interlocked.Increment(ref reads);
            entered.TrySetResult();
            if (!release.Wait(TimeSpan.FromSeconds(5))) throw new TimeoutException();
        });
        var first = events.NextOpen();
        var active = first;
        var pending = events.SampleAsync(first, provider, false, PlaybackState.Playing, () => active == first);
        try
        {
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(3));
            Assert.False(pending.IsCompleted);
            var nextTick = events.SampleAsync(first, provider, false, PlaybackState.Playing, () => true);
            Assert.True(nextTick.IsCompleted);
            Assert.Null(await nextTick);
            Assert.Equal(1, reads);
            active = events.NextOpen();
        }
        finally { release.Set(); }
        Assert.Null(await pending);
        var fresh = await events.SampleAsync(active, provider, true, PlaybackState.Playing, () => true);
        Assert.Equal(HdrOutputStatus.Off, fresh?.Display?.HdrStatus);
        var rows = await ReadAsync(events);
        Assert.Equal(new[] { "launch", "metrics", "quality" }, rows.Select(r => r[5]));
        Assert.All(rows.Skip(1), row => Assert.Equal("2", row[4]));
        Assert.Equal(rows[1][0], rows[2][0]);
        Assert.Equal(new[] { "12", "34", "5600" }, rows[1][6..]);
        Assert.Equal("5700", rows[2][6]);
        Assert.Equal("Playing", rows[2][^1]);
    }

    [Fact]
    public async Task ClosingProviderOrInterveningSeekDropsTheSampleWithoutReorderingEvents()
    {
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        var open = events.NextOpen();
        var closed = new NativeReader(() => throw new ObjectDisposedException("engine"));
        Assert.Null(await events.SampleAsync(open, closed, false, PlaybackState.Playing, () => true));
        var overlapping = new NativeReader(() => events.Emit(open, "seek-start 6000"));
        Assert.Null(await events.SampleAsync(open, overlapping, false, PlaybackState.Playing, () => true));
        var rows = await ReadAsync(events);
        Assert.Equal(new[] { "launch", "seek-start" }, rows.Select(r => r[5]));
    }

    [Fact]
    public async Task OnlyNumericProcessLogsRotate()
    {
        foreach (var name in new[] { "1", "2", "3", "4", "notes" })
            File.WriteAllText(Path.Combine(_directory.FullName, "diagnostics-" + name + ".log"), "");
        var events = new PlaybackEvents(_directory.FullName, "1.0.0.0");
        await ReadAsync(events);
        Assert.Equal(4, _directory.GetFiles().Length);
        Assert.True(File.Exists(Path.Combine(_directory.FullName, "diagnostics-notes.log")));
    }
}
