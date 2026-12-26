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

public class PlaybackSessionCoordinatorTests
{
    private static PlaybackSessionCoordinator Coordinator() =>
        new(new PlaybackOrchestrator(new Backend()), () => 0,
            new PlaybackReportQueue(Assert.Fail, Task.CompletedTask));

    [Fact]
    public async Task Only_the_latest_route_can_start_after_an_interrupted_open_has_drained()
    {
        var c = Coordinator();
        c.PrepareItem(new PlaybackLaunchRequest("movie", "Title", 54321, "cut"));
        Assert.True(c.TryEnter(opening: true));
        var token = c.OpenToken;
        var generation = c.Generation;
        var second = c.EnterRouteAsync();
        var third = c.EnterRouteAsync();
        Assert.True(token.IsCancellationRequested);
        Assert.True(c.Generation > generation);
        var interruptedGeneration = c.Generation;
        Assert.False(second.IsCompleted);
        Assert.False(third.IsCompleted);
        Assert.False(c.TryEnter());
        c.Exit();
        Assert.False(await second);
        Assert.True(await third);
        Assert.True(c.Generation > interruptedGeneration);
        Assert.True(c.OpenToken.CanBeCanceled);
        Assert.False(c.OpenToken.IsCancellationRequested);
        Assert.Equal(54321, c.RecoveryRequest!.StartPositionTicks);
        Assert.False(c.TryEnter());
        c.Exit();
        Assert.False(c.Busy);
    }

    [Fact]
    public async Task A_pending_route_never_restarts_playback_after_teardown()
    {
        var c = Coordinator();
        Assert.True(await c.EnterRouteAsync());
        var token = c.OpenToken;
        var pending = c.EnterRouteAsync();
        Assert.True(c.BeginTeardown());
        Assert.True(token.IsCancellationRequested);
        var draining = c.CommandFinished;
        Assert.False(draining.IsCompleted);
        c.Exit();
        await draining;
        Assert.False(await pending);
        Assert.False(await c.EnterRouteAsync());
        Assert.False(c.Busy);
    }

    [Fact]
    public async Task A_route_waits_for_a_short_non_open_command_without_interleaving()
    {
        var c = Coordinator();
        Assert.True(c.TryEnter());
        var pending = c.EnterRouteAsync();
        Assert.False(pending.IsCompleted);
        Assert.False(c.OpenToken.CanBeCanceled);
        c.Exit();
        Assert.True(await pending);
        c.Exit();
        Assert.True(c.TryEnter());
        c.Exit();
    }

    [Fact]
    public void Retry_before_first_frame_discards_the_failed_handoff_and_respects_teardown()
    {
        var c = new PlaybackSessionCoordinator(new PlaybackOrchestrator(new Backend()), () => 0,
            new PlaybackReportQueue(Assert.Fail, Task.CompletedTask));
        var session = new EmbySession { ServerUrl = "https://example.invalid", UserId = "user", AccessToken = "fixture" };
        var handoff = PlaybackInfoHandoff.Capture(session, "Items/movie/PlaybackInfo?UserId=user",
            new TaskCompletionSource<EmbyMetadataResponse>().Task, Environment.TickCount64);
        Assert.NotNull(handoff);
        c.PrepareItem(new PlaybackLaunchRequest("movie", "Title", 54321, "cut", 99999,
            preview: [new EmbyMediaSource { Id = "cut" }], playbackInfo: handoff));
        Assert.Null(c.PrepareRetry());
        Assert.True(c.TryEnter());
        var request = Assert.IsType<PlaybackLaunchRequest>(c.PrepareRetry());
        Assert.Equal(54321, request.StartPositionTicks);
        Assert.Equal(99999, request.RuntimeTicks);
        Assert.Null(request.PlaybackInfo);
        Assert.Empty(request.Preview);
        Assert.Null(request.SubtitleStreamIndex);
        c.Observe(0, confirmed: true);
        c.Exit();
        Assert.True(c.TryEnter());
        Assert.Equal(0, c.PrepareRetry()!.StartPositionTicks);
        Assert.True(c.BeginTeardown());
        Assert.False(c.CanRetry);
        Assert.Null(c.PrepareRetry());
    }

    [Fact]
    public async Task StopPrecedesNextStartAndOvertakesObsoleteProgress()
    {
        var gate = new TaskCompletionSource();
        var sent = new List<string>();
        var queue = new PlaybackReportQueue(Assert.Fail, gate.Task);
        Task Send(string name) { sent.Add(name); return Task.CompletedTask; }
        queue.Enqueue(() => Send("start"));
        queue.Enqueue(() => Send("progress"), true);
        queue.Enqueue(() => Send("stop"));
        var next = new PlaybackReportQueue(Assert.Fail, queue.FinishAsync(null));
        next.Enqueue(() => Send("replay"));
        Assert.Empty(sent);
        gate.SetResult();
        await next.Pending;
        Assert.Equal(new[] { "start", "stop", "replay" }, sent);
    }

    [Fact]
    public async Task ExpiredPageCannotSendStaleProgressOrHoldNextPlayback()
    {
        var gate = new TaskCompletionSource();
        var errors = new List<string>();
        var old = new PlaybackReportQueue(errors.Add, gate.Task);
        var sent = 0;
        old.Enqueue(() => { sent++; return Task.CompletedTask; });
        var next = new PlaybackReportQueue(Assert.Fail, old.FinishAsync(null, 1));
        next.Enqueue(() => { sent += 10; return Task.CompletedTask; });
        await next.Pending.WaitAsync(TimeSpan.FromSeconds(2));
        gate.SetResult();
        await old.Pending;
        Assert.Equal(10, sent);
        Assert.Equal("Session report deadline exceeded", Assert.Single(errors));
    }

    [Fact]
    public async Task OnlyLastWaitingProgressIsSentAndErrorsAreRedacted()
    {
        var gate = new TaskCompletionSource();
        var errors = new List<string>();
        var q = new PlaybackReportQueue(errors.Add, gate.Task);
        int n = 0;
        q.Enqueue(() => throw new Exception("private"));
        q.Enqueue(() => { n++; return Task.CompletedTask; }, true);
        q.Enqueue(() => { n += 10; return Task.CompletedTask; }, true);
        gate.SetResult();
        await q.Pending;
        Assert.Equal(10, n);
        Assert.DoesNotContain("private", Assert.Single(errors));
    }

    [Fact]
    public void ConfirmedRewindWinsButBackendResetIsIgnoredAndExitIsIdempotent()
    {
        var c = new PlaybackSessionCoordinator(new PlaybackOrchestrator(new Backend()), () => 0,
            new PlaybackReportQueue(Assert.Fail, Task.CompletedTask));
        c.BeginOpen();
        Assert.True(c.TryEnter());
        Assert.False(c.TryEnter());
        c.Observe(100);
        c.Observe(0);
        Assert.Equal(100, c.CurrentPosition());
        c.Observe(0, confirmed: true);
        Assert.Equal(0, c.CurrentPosition());
        c.Observe(500);
        c.BeginOpen();
        Assert.Equal(0, c.CurrentPosition());
        Assert.True(c.BeginTeardown());
        c.Exit();
        Assert.False(c.BeginTeardown());
        Assert.False(c.TryEnter());
    }

    [Theory]
    [InlineData(401, "denied")]
    [InlineData(403, "denied")]
    [InlineData(400, "rejected")]
    [InlineData(503, "unknown")]
    [InlineData(0, "unknown")]
    public async Task AmbiguousAndRejectedStopsAreNotReplayed(int status, string outcome)
    {
        var queue = new PlaybackReportQueue(_ => { }, Task.CompletedTask);
        int attempts = 0;
        queue.Enqueue(() => {
            attempts++;
            if (status == 0) throw new TaskCanceledException();
            throw new HttpRequestException(null, null, (HttpStatusCode)status);
        }, stop: true);
        Assert.Equal(outcome, await queue.FinishAsync(null));
        Assert.Equal(1, attempts);
    }

    [Fact]
    public async Task OnlyPreSendFailureRetriesOnceAndPreservesCriticalEvents()
    {
        var gate = new TaskCompletionSource();
        var queue = new PlaybackReportQueue(Assert.Fail, gate.Task);
        var sequence = new List<string>();
        queue.Enqueue(() => { sequence.Add("pause"); return Task.CompletedTask; });
        queue.Enqueue(() => {
            sequence.Add("stop");
            if (sequence.Count == 2) throw new HttpRequestException(HttpRequestError.NameResolutionError);
            return Task.CompletedTask;
        }, stop: true);
        gate.SetResult();
        Assert.Equal("accepted", await queue.FinishAsync(null));
        Assert.Equal(new[] {"pause", "stop", "stop"}, sequence);
    }

    private sealed class Backend : IPlaybackBackend
    {
        public event EventHandler<PlaybackStateChangedEventArgs>? StateChanged { add { } remove { } }
        public long CurrentPositionTicks => 0;
        public long DurationTicks => 0;
        public Task StartAsync(PlaybackDescriptor descriptor) => Task.CompletedTask;
        public Task PauseAsync() => Task.CompletedTask;
        public Task ResumeAsync() => Task.CompletedTask;
        public Task SeekAsync(long positionTicks) => Task.CompletedTask;
        public Task StopAsync() => Task.CompletedTask;
    }
}
