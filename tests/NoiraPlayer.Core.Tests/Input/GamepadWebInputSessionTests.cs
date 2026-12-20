using System;
using NoiraPlayer.App.Web;
using Xunit;

namespace NoiraPlayer.Core.Tests.Input;

public sealed class GamepadWebInputSessionTests
{
    [Fact]
    public void Failed_post_closes_before_recovery_and_never_replays_the_press()
    {
        var session = new WebInputSession();
        int presses = 0, failures = 0;
        void Press() => session.Send(() => { presses++; throw new InvalidOperationException(); },
            _ => { failures++; Assert.False(session.Ready); });
        session.Begin(false);
        Press();
        Assert.True(session.Acknowledge(0));
        Press();
        Press();
        Assert.Equal((1, 1), (presses, failures));
        Assert.False(session.Acknowledge(0));
        session.Begin(false);
        Assert.True(session.Acknowledge(0));
        session.Send(() => presses++, e => throw e);
        Assert.Equal(2, presses);
    }

    [Fact]
    public void Only_corresponding_web_reply_can_acknowledge_playback_return()
    {
        var session = new WebInputSession();
        var first = session.Begin(true);
        var next = session.Begin(true);
        Assert.False(session.Acknowledge(0));
        Assert.False(session.Acknowledge(first));
        Assert.False(session.Expire(first));
        Assert.True(WebHostControlMessage.TryParse(
            $$"""{"type":"host.ready","inputVersion":1,"returnId":{{next}}}""", out var reply));
        Assert.True(session.Acknowledge(reply.ReturnId));
        Assert.False(session.Expire(next));
        Assert.True(session.Ready);
    }

    [Fact]
    public void Suspension_invalidates_the_deadline_but_not_the_return_id()
    {
        var session = new WebInputSession();
        var id = session.Begin(true);
        session.ResetTimer();
        Assert.False(session.Expire(id));
        Assert.True(session.Waiting);
        int resumed = session.ResetTimer();
        Assert.True(session.Acknowledge(id));
        Assert.False(session.Expire(resumed));
        Assert.False(session.Waiting);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Missing_reply_expires_once_and_late_ready_cannot_reopen(bool returning)
    {
        var session = new WebInputSession();
        int id = session.Begin(returning);
        Assert.True(session.Expire(id));
        Assert.False(session.Expire(id));
        Assert.False(session.Acknowledge(returning ? id : 0));
    }
}
