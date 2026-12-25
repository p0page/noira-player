using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NoiraPlayer.App.Playback;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using Xunit;

namespace NoiraPlayer.Core.Tests.Playback;

public class PlaybackSessionCoordinatorTests
{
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

    [Fact]
    public async Task Failed_retry_keeps_the_previous_stop_position_for_the_browse_page()
    {
        using var http = new HttpClient(new AcceptedReportHandler());
        var player = new PlaybackOrchestrator(new Backend());
        var queue = new PlaybackReportQueue(Assert.Fail, Task.CompletedTask);
        var coordinator = new PlaybackSessionCoordinator(player, () => 0, queue);
        var session = new EmbySession { ServerUrl = "https://fixture.test", UserId = "test", AccessToken = "fixture" };
        coordinator.Bind(new EmbyApiClient(http, new EmbyClientOptions { ServerUrl = session.ServerUrl }), session);

        coordinator.BeginOpen();
        await player.StartAsync("item", [new EmbyMediaSource { Id = "version" }], 0);
        coordinator.Observe(42, confirmed: true);
        coordinator.QueuePlaybackStart();
        coordinator.QueuePlaybackStop();
        coordinator.BeginOpen(preserveReturnProgress: true);
        await player.StopAsync();

        Assert.Equal(42, coordinator.ReturnProgress?.PositionTicks);
        Assert.Equal("version", coordinator.ReturnProgress?.MediaSourceId);
        await queue.Pending;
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

    private sealed class AcceptedReportHandler : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.NoContent));
    }
}
