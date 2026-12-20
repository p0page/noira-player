using System;
using NoiraPlayer.Core.Input;
using NoiraPlayer.Core.Playback;
using Xunit;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackSeekGestureTests
{
    private const long Second = TimeSpan.TicksPerSecond;
    private readonly PlaybackSeekGesture _gesture = new();
    private SeekPreviewDecision Send(int direction, InputPhase phase, long ms) =>
        _gesture.Handle(direction, phase, ms, 100 * Second, 200 * Second);

    [Theory]
    [InlineData(1)]
    [InlineData(-1)]
    public void Tap_Seeks_Once_On_Release(int direction)
    {
        Assert.Equal(SeekPreviewDecisionKind.None, Send(direction, InputPhase.Pressed, 0).Kind);
        Assert.Equal(SeekPreviewDecisionKind.None, Send(direction, InputPhase.Repeated, 210).Kind);
        var result = Send(direction, InputPhase.Released, 240);
        Assert.Equal(SeekPreviewDecisionKind.Commit, result.Kind);
        Assert.Equal((100 + direction * 10) * Second, result.PositionTicks);
        Assert.Equal(SeekPreviewDecisionKind.None, Send(direction, InputPhase.Released, 241).Kind);
        Assert.False(_gesture.IsPreviewing);
    }

    private void HoldUntilFast()
    {
        Send(1, InputPhase.Pressed, 0);
        for (var ms = 400; ms <= 3520; ms += 120)
        {
            Assert.Equal(SeekPreviewDecisionKind.None, Send(1, InputPhase.Repeated, ms).Kind);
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
        Assert.Equal(SeekPreviewDecisionKind.None, Send(1, InputPhase.Released, 3580).Kind);
        Send(1, InputPhase.Repeated, start - 1);
        Assert.Equal(160 * Second, _gesture.TargetTicks);
        Send(direction, InputPhase.Pressed, start);
        Assert.Equal((160 + direction * 2) * Second, _gesture.TargetTicks);
        Send(direction, InputPhase.Repeated, start + 400);
        Send(direction, InputPhase.Released, start + 480);
        var result = _gesture.Finish(true);
        Assert.Equal(SeekPreviewDecisionKind.Commit, result.Kind);
        Assert.Equal((160 + direction * 4) * Second, result.PositionTicks);
        Assert.False(_gesture.IsPreviewing);
    }

    [Fact]
    public void Interrupted_Repeats_Restart_Fine_Even_Without_A_Release_Event()
    {
        HoldUntilFast();
        Assert.Equal(SeekPreviewDecisionKind.None, Send(1, InputPhase.Repeated, 4500).Kind);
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
        Assert.Equal(SeekPreviewDecisionKind.Cancel, _gesture.Finish(false).Kind);
        Send(-1, InputPhase.Repeated, 600);
        Assert.Equal(SeekPreviewDecisionKind.None, Send(-1, InputPhase.Released, 660).Kind);
        Assert.False(_gesture.IsPreviewing);
    }

    [Fact]
    public void Stick_Previews_Immediately_And_Clamps_To_Endpoints()
    {
        _gesture.Handle(1, InputPhase.Pressed, 0, Second, 2 * Second, previewOnly: true);
        Assert.Equal(2 * Second, _gesture.TargetTicks);
        Assert.Equal(SeekPreviewDecisionKind.None, Send(1, InputPhase.Released, 25).Kind);
        Send(-1, InputPhase.Pressed, 120);
        Send(-1, InputPhase.Repeated, 550);
        Assert.Equal(0, _gesture.Finish(true).PositionTicks);
    }
}
