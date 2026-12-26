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

    [Fact]
    public void Wake_Follows_Last_Release_And_Stale_Ticks_Cannot_Commit()
    {
        Assert.Null(_gesture.NextWakeDelayMs(0));
        _gesture.Tap(1, 10, 100 * Second, 200 * Second);
        Assert.Equal(500L, _gesture.NextWakeDelayMs(10));
        Send(1, InputPhase.Pressed, 500);
        Assert.Equal(32L, _gesture.NextWakeDelayMs(510));
        Assert.Equal(default, _gesture.TakeDue(510, false));
        Send(1, InputPhase.Released, 540);
        Assert.Equal(490L, _gesture.NextWakeDelayMs(550));
        Assert.Equal(1L, _gesture.NextWakeDelayMs(1039));
        Assert.Equal(default, _gesture.TakeDue(1040, true));
        Assert.Equal(32L, _gesture.NextWakeDelayMs(1100));
        Assert.Equal(120 * Second, _gesture.TakeDue(1101, false).PositionTicks);
        Assert.Null(_gesture.NextWakeDelayMs(1101));
    }

    [Fact]
    public void Wake_Stops_On_Reversal_Hold_Release_Cancel_And_Confirmation()
    {
        _gesture.Tap(1, 0, 100 * Second, 200 * Second);
        _gesture.Tap(-1, 490, 100 * Second, 200 * Second);
        Assert.Null(_gesture.NextWakeDelayMs(500));
        Send(1, InputPhase.Pressed, 600);
        Send(1, InputPhase.Released, 1000);
        Assert.Null(_gesture.NextWakeDelayMs(1000));
        _gesture.Cancel();
        _gesture.MoveTo(50 * Second, 100 * Second, 200 * Second, 1100);
        Assert.Equal(400L, _gesture.NextWakeDelayMs(1200));
        _gesture.Cancel();
        Assert.Null(_gesture.NextWakeDelayMs(1600));
        _gesture.Tap(1, 1700, 100 * Second, 200 * Second);
        _gesture.Confirm(_gesture.TargetTicks);
        Assert.Equal(110 * Second, _gesture.TakeDue(1701, false).PositionTicks);
        Assert.Null(_gesture.NextWakeDelayMs(1701));
        Assert.Equal(default, _gesture.TakeDue(2200, false));
    }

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
    public void Right_Right_Left_Uses_One_Origin_And_Commits_Once_While_Clock_Advances()
    {
        const long origin = 100 * Second;
        const long duration = 200 * Second;
        var directions = new[] { 1, 1, -1 };
        for (int i = 0; i < directions.Length; i++)
        {
            long press = 150 * i;
            long clock = origin + press * TimeSpan.TicksPerMillisecond;
            // The player records seek-origin only on the first press without a pending target.
            Assert.Equal(i != 0, _gesture.HasPendingTarget);
            _gesture.Handle(directions[i], InputPhase.Pressed, press, clock, duration);
            _gesture.Handle(directions[i], InputPhase.Released, press + 50, clock + Second / 20, duration);
            Assert.Equal(origin + (i == 1 ? 20 : 10) * Second, _gesture.TargetTicks);
            Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(press + 149, false).Kind);
        }

        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(849, false).Kind);
        var commit = _gesture.TakeDue(850, false);
        Assert.Equal(SeekPreviewDecisionKind.Commit, commit.Kind);
        Assert.Equal(10 * Second, commit.PositionTicks - origin);
        Assert.False(_gesture.HasPendingTarget);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(1000, false).Kind);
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
        Assert.Equal(120 * Second, _gesture.TakeDue(2001, false).PositionTicks);
    }

    [Theory]
    [InlineData(16)]
    [InlineData(120)]
    [InlineData(333)]
    [InlineData(9000)]
    public void SixSecondsTravelByElapsedTimeNotRepeats(int interval)
    {
        _gesture.Handle(1, InputPhase.Pressed, 0, 0, 7200 * Second);
        for (var ms = interval; ms < 6000; ms += interval)
            _gesture.Handle(1, InputPhase.Repeated, ms, 0, 7200 * Second);
        _gesture.Handle(1, InputPhase.Released, 6000, 0, 7200 * Second);
        Assert.Equal(916 * Second, _gesture.TargetTicks);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(8000, false).Kind);
    }

    [Theory]
    [InlineData(400, 60)]
    [InlineData(1000, 96)]
    [InlineData(2000, 216)]
    [InlineData(3000, 396)]
    [InlineData(4000, 696)]
    [InlineData(5000, 1146)]
    public void ShoulderAcceleratesWithoutRepeatsAndSupportsFineCorrection(int ms, int distance)
    {
        _gesture.Handle(1, InputPhase.Pressed, 0, 0, 7200 * Second, profile: SeekProfile.Fast);
        _gesture.Advance(ms, 7200 * Second);
        Assert.Equal(distance * Second, _gesture.TargetTicks);
        _gesture.Handle(1, InputPhase.Released, ms, 0, 7200 * Second, profile: SeekProfile.Fast);
        Assert.False(_gesture.HasDeadline);
        _gesture.Tap(-1, ms + 25, 0, 7200 * Second);
        Assert.Equal((distance - 2) * Second, _gesture.TargetTicks);
        _gesture.Confirm(_gesture.TargetTicks);
        Assert.Equal((distance - 2) * Second, _gesture.TakeDue(ms + 30, false).PositionTicks);
    }

    [Fact]
    public void MixedTapsMergeAndProfileChangeResetsSpeedAndIgnoresOldRelease()
    {
        _gesture.Handle(1, InputPhase.Pressed, 0, 0, 0, profile: SeekProfile.Fast);
        _gesture.Handle(1, InputPhase.Released, 100, 0, 0, profile: SeekProfile.Fast);
        _gesture.Tap(-1, 200, 0, 0);
        Assert.Equal(50 * Second, _gesture.TakeDue(700, false).PositionTicks);
        _gesture.Handle(1, InputPhase.Pressed, 1000, 0, 0, profile: SeekProfile.Fast);
        _gesture.Handle(-1, InputPhase.Pressed, 5000, 0, 0);
        _gesture.Handle(1, InputPhase.Released, 5100, 0, 0, profile: SeekProfile.Fast);
        Assert.True(_gesture.IsHeld);
        _gesture.Handle(-1, InputPhase.Released, 6000, 0, 0);
        Assert.Equal(688 * Second, _gesture.TargetTicks);
        Assert.False(_gesture.HasDeadline);
    }

    [Fact]
    public void AbsoluteDragReplacesPendingTapAndClampsToDuration()
    {
        _gesture.Tap(1, 0, 0, 0);
        _gesture.MoveTo(200 * Second, 0, 100 * Second, 300);
        Assert.Equal(SeekPreviewDecisionKind.None, _gesture.TakeDue(799, false).Kind);
        Assert.Equal(100 * Second, _gesture.TakeDue(800, false).PositionTicks);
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
