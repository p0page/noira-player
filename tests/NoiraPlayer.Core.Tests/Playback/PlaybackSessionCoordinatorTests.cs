using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using NoiraPlayer.App.Playback;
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
        var old = new PlaybackReportQueue(Assert.Fail, gate.Task);
        var sent = 0;
        old.Enqueue(() => { sent++; return Task.CompletedTask; });
        var next = new PlaybackReportQueue(Assert.Fail, old.FinishAsync(null, 1));
        next.Enqueue(() => { sent += 10; return Task.CompletedTask; });
        await next.Pending.WaitAsync(TimeSpan.FromSeconds(2));
        gate.SetResult();
        await old.Pending;
        Assert.Equal(10, sent);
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
