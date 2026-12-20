using System;
using NoiraPlayer.Core.Input;
using NoiraPlayer.Core.Playback;
using Xunit;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackSeekGestureTests
{
    private const long Second = TimeSpan.TicksPerSecond;
    private readonly PlaybackSeekGesture _gesture = new();
    private void Send(int direction, InputPhase phase, long ms) =>
        _gesture.Handle(direction, phase, ms, 100 * Second, 200 * Second);

    [Theory]
    [InlineData(1)]
    [InlineData(-1)]
    public void Tap_Previews_On_Release_Then_Seeks_Once_After_Quiet(int direction)
    {
        Send(direction, InputPhase.Pressed, 0);
        Send(direction, InputPhase.Repeated, 210);
        Send(direction, InputPhase.Released, 240);
        Send(direction, InputPhase.Released, 241);
        Assert.Equal((100 + direction * 10) * Second, _gesture.TargetTicks);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(739, false).Kind);
        var result = _gesture.TakeDue(740, false);
        Assert.Equal(SeekPreviewDecisionKind.Commit, result.Kind);
        Assert.Equal((100 + direction * 10) * Second, result.PositionTicks);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(741, false).Kind);
        Assert.False(_gesture.HasPendingTarget);
    }

    [Fact]
    public void Three_Taps_Freeze_Origin_And_Only_Commit_The_Final_Target()
    {
        _gesture.Tap(1, 0, 100 * Second, 200 * Second);
        _gesture.Tap(1, 300, 101 * Second, 200 * Second);
        Send(1, InputPhase.Pressed, 790);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(810, false).Kind);
        Send(1, InputPhase.Released, 890);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(1389, false).Kind);
        Assert.Equal(130 * Second, _gesture.TakeDue(1390, false).PositionTicks);
    }

    [Fact]
    public void Busy_Seek_Retains_Only_Latest_Target_And_Accepts_Reversals()
    {
        _gesture.Tap(1, 0, 100 * Second, 200 * Second);
        var first = _gesture.TakeDue(500, false).PositionTicks;
        _gesture.Tap(1, 550, first, 200 * Second);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(1100, true).Kind);
        _gesture.Tap(1, 1200, first, 200 * Second);
        _gesture.Tap(-1, 1300, first, 200 * Second);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(1799, false).Kind);
        Assert.Equal(120 * Second, _gesture.TakeDue(1800, false).PositionTicks);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(2500, false).Kind);
    }

    [Fact]
    public void Reversal_Returning_To_Origin_And_Cancel_Do_Not_Seek()
    {
        _gesture.Tap(1, 0, 100 * Second, 200 * Second);
        _gesture.Tap(-1, 100, 100 * Second, 200 * Second);
        Assert.False(_gesture.HasPendingTarget);
        _gesture.Tap(-1, 150, 100 * Second, 200 * Second);
        _gesture.Cancel();
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(900, false).Kind);
    }

    [Fact]
    public void Reversing_From_The_End_Moves_From_The_Visible_Clamped_Target()
    {
        _gesture.Tap(1, 0, 14 * Second, 30 * Second);
        _gesture.Tap(1, 120, 14 * Second, 30 * Second);
        Assert.Equal(30 * Second, _gesture.TargetTicks);
        _gesture.Tap(-1, 240, 14 * Second, 30 * Second);
        Assert.Equal(20 * Second, _gesture.TakeDue(740, false).PositionTicks);
    }

    [Fact]
    public void Tap_Then_Hold_Requires_Explicit_Confirmation()
    {
        _gesture.Tap(1, 0, 100 * Second, 200 * Second);
        Send(1, InputPhase.Pressed, 200);
        Send(1, InputPhase.Released, 600);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(2000, false).Kind);
        _gesture.Confirm(_gesture.TargetTicks);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(2000, true).Kind);
        Assert.Equal(112 * Second, _gesture.TakeDue(2001, false).PositionTicks);
    }

    private void HoldUntilFast()
    {
        Send(1, InputPhase.Pressed, 0);
        for (var ms = 400; ms <= 3520; ms += 120)
        {
            Send(1, InputPhase.Repeated, ms);
            Assert.True(_gesture.IsPreviewing);
            if (ms == 400 || ms == 520) Assert.Equal(102 * Second, _gesture.TargetTicks);
            if (ms == 1600) Assert.Equal(115 * Second, _gesture.TargetTicks);
            if (ms == 3400) Assert.Equal(150 * Second, _gesture.TargetTicks);
        }
        Assert.Equal(160 * Second, _gesture.TargetTicks);
    }

    [Theory]
    [InlineData(1, 3581)]
    [InlineData(1, 5200)]
    [InlineData(-1, 5200)]
    public void Any_New_Press_Starts_Fine_At_The_Last_Preview(int direction, long start)
    {
        HoldUntilFast();
        Send(1, InputPhase.Released, 3580);
        Send(1, InputPhase.Repeated, start - 1);
        Assert.Equal(160 * Second, _gesture.TargetTicks);
        Send(direction, InputPhase.Pressed, start);
        Assert.Equal((160 + direction * 2) * Second, _gesture.TargetTicks);
        Send(direction, InputPhase.Repeated, start + 400);
        Send(direction, InputPhase.Released, start + 480);
        _gesture.Confirm(_gesture.TargetTicks);
        var result = _gesture.TakeDue(start + 480, false);
        Assert.Equal(SeekPreviewDecisionKind.Commit, result.Kind);
        Assert.Equal((160 + direction * 4) * Second, result.PositionTicks);
        Assert.False(_gesture.IsPreviewing);
    }

    [Fact]
    public void Interrupted_Repeats_Restart_Fine_Even_Without_A_Release_Event()
    {
        HoldUntilFast();
        Send(1, InputPhase.Repeated, 4500);
        Assert.Equal(162 * Second, _gesture.TargetTicks);
        Send(1, InputPhase.Repeated, 4620);
        Assert.Equal(162 * Second, _gesture.TargetTicks);
        Send(1, InputPhase.Repeated, 4900);
        Assert.Equal(164 * Second, _gesture.TargetTicks);
    }

    [Fact]
    public void Cancel_While_Held_Ignores_Residual_Input()
    {
        Send(-1, InputPhase.Pressed, 0);
        Send(-1, InputPhase.Repeated, 400);
        _gesture.Cancel();
        Send(-1, InputPhase.Repeated, 600);
        Send(-1, InputPhase.Released, 660);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(2000, false).Kind);
        Assert.False(_gesture.IsPreviewing);
    }

    [Fact]
    public void Stick_Previews_Immediately_And_Clamps_To_Endpoints()
    {
        _gesture.Handle(1, InputPhase.Pressed, 0, Second, 2 * Second, previewOnly: true);
        Assert.Equal(2 * Second, _gesture.TargetTicks);
        Send(1, InputPhase.Released, 25);
        Send(-1, InputPhase.Pressed, 120);
        Send(-1, InputPhase.Repeated, 550);
        Assert.Equal(0, _gesture.TargetTicks);
        Assert.False(_gesture.HasDeadline);
    }
}
