using NoiraPlayer.Core.Input;
using Xunit;

namespace NoiraPlayer.Core.Tests.Input;

public sealed class GamepadInputNormalizerTests
{
    [Fact]
    public void Crossing_Dpad_Corner_Keeps_One_Axis_Until_Release()
    {
        var normalizer = new GamepadInputNormalizerState();
        long tick = 0;
        var up = Physical(0, 0) with { DPadUp = true };
        var corner = up with { DPadRight = true, Accept = true };
        Assert.Equal(InputButtonState.MoveUp, normalizer.Normalize(up, tick += 64));
        Assert.Equal(InputButtonState.MoveUp | InputButtonState.Accept, normalizer.Normalize(corner, tick += 64));
        Assert.Equal(InputButtonState.MoveRight | InputButtonState.Accept,
            normalizer.Normalize(corner with { DPadUp = false }, tick += 64));
        Assert.Equal(InputButtonState.None, normalizer.Normalize(Physical(0, 0), tick += 64));
        Assert.Equal(InputButtonState.MoveRight | InputButtonState.Accept, normalizer.Normalize(corner, tick += 64));
    }

    [Fact]
    public void Dpad_Wins_Over_Thumbstick_And_Preserves_Action_Buttons()
    {
        var normalized = GamepadInputNormalizer.Normalize(new GamepadPhysicalState(
            DPadUp: true,
            DPadDown: false,
            DPadLeft: false,
            DPadRight: false,
            Accept: true,
            Back: false,
            Menu: true,
            View: false,
            LeftThumbstickX: 1,
            LeftThumbstickY: -1));

        Assert.Equal(
            InputButtonState.MoveUp | InputButtonState.Accept | InputButtonState.Menu,
            normalized);
    }

    [Theory]
    [InlineData(0.54, 0.54, InputButtonState.None)]
    [InlineData(-0.80, 0.60, InputButtonState.ThumbstickLeft)]
    [InlineData(0.60, 0.80, InputButtonState.ThumbstickUp)]
    [InlineData(0.60, -0.80, InputButtonState.ThumbstickDown)]
    public void Thumbstick_Uses_Deadzone_And_Dominant_Axis(
        double x,
        double y,
        InputButtonState expected)
    {
        var normalized = GamepadInputNormalizer.Normalize(new GamepadPhysicalState(
            false,
            false,
            false,
            false,
            false,
            false,
            false,
            false,
            x,
            y));

        Assert.Equal(expected, normalized);
    }

    [Fact]
    public void Stateful_Normalizer_Uses_Hysteresis_And_Locks_The_Active_Axis()
    {
        var normalizer = new GamepadInputNormalizerState();
        long tick = 0;

        Assert.Equal(
            InputButtonState.ThumbstickRight,
            normalizer.Normalize(Physical(x: 0.56, y: 0), tick += 64));
        Assert.Equal(
            InputButtonState.ThumbstickRight,
            normalizer.Normalize(Physical(x: 0.53, y: 0.54), tick += 64));
        Assert.Equal(
            InputButtonState.None,
            normalizer.Normalize(Physical(x: 0.44, y: 0.54), tick += 64));
        Assert.Equal(
            InputButtonState.ThumbstickUp,
            normalizer.Normalize(Physical(x: 0.46, y: 0.88), tick += 64));
        Assert.Equal(
            InputButtonState.ThumbstickUp,
            normalizer.Normalize(Physical(x: 0.59, y: 0.57), tick += 64));
    }

    [Fact]
    public void Threshold_Chatter_And_Slow_Return_Do_Not_Repress_Or_Repeat()
    {
        var stick = new GamepadInputNormalizerState();
        var coordinator = new GamepadInputCoordinator<string>();
        var trace = new System.Collections.Generic.List<InputPhase>();
        void Poll(long time, double x)
        {
            var buttons = stick.Normalize(Physical(x, 0), time);
            foreach (var input in coordinator.Update([new("pad", buttons)], time))
            {
                Assert.Equal(InputCommand.MoveRight, input.Command);
                Assert.Equal(InputControlKind.LeftThumbstick, input.ControlKind);
                trace.Add(input.Phase);
            }
        }
        double[] samples = [.62, .47, .44, .56, .53, .42, .60, .40, 0];
        for (var i = 0; i < samples.Length; i++) Poll(i * 16, samples[i]);
        Poll(200, .78);
        Poll(552, .58);
        Poll(584, .49);
        Poll(600, .46);
        Poll(632, 0);
        Poll(700, .9);
        Poll(1100, .9);
        Poll(1220, .9);
        Poll(1236, 0);
        Assert.Equal(new[] {
            InputPhase.Pressed, InputPhase.Released, InputPhase.Pressed, InputPhase.Released,
            InputPhase.Pressed, InputPhase.Repeated, InputPhase.Repeated, InputPhase.Released,
        }, trace);
    }

    [Fact]
    public void Held_Stick_And_Dpad_Emit_Identical_Navigation_At_Every_Poll()
    {
        var stick = new GamepadInputNormalizerState();
        var pad = new GamepadInputNormalizerState();
        var stickEvents = new GamepadInputCoordinator<string>();
        var padEvents = new GamepadInputCoordinator<string>();
        foreach (var t in new long[] { 0, 16, 399, 400, 519, 520, 640, 760, 780, 900 })
        {
            var held = t < 780;
            var a = stickEvents.Update([new("stick", stick.Normalize(Physical(held ? .8 : 0, 0), t))], t);
            var b = padEvents.Update([new("pad", pad.Normalize(Physical(0, 0) with { DPadRight = held }, t))], t);
            Assert.Equal(b.Count, a.Count);
            for (var i = 0; i < a.Count; i++)
            {
                Assert.Equal(b[i].Command, a[i].Command);
                Assert.Equal(b[i].Phase, a[i].Phase);
                Assert.Equal(b[i].TimestampMilliseconds, a[i].TimestampMilliseconds);
            }
        }
    }

    [Fact]
    public void Diagonal_Start_Waits_One_Poll_And_Deliberate_Turn_Replaces_Old_Axis()
    {
        var stick = new GamepadInputNormalizerState();
        long tick = 0;
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.54, .56), tick += 64));
        Assert.Equal(InputButtonState.ThumbstickRight, stick.Normalize(Physical(.76, .44), tick += 64));
        Assert.Equal(InputButtonState.ThumbstickRight, stick.Normalize(Physical(.65, .65), tick += 64));
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.46, .88), tick += 64));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(0, 0), tick += 64));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.57, .58), tick += 64));
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.57, .58), tick += 64));
    }

    [Fact]
    public void Brief_Neutral_And_Spring_Bounce_Release_Without_Double_Navigation()
    {
        var stick = new GamepadInputNormalizerState();
        InputButtonState Poll(long t, double x) => stick.Normalize(Physical(x, 0), t);
        Assert.Equal(InputButtonState.ThumbstickRight, Poll(0, .92));
        Assert.Equal(InputButtonState.None, Poll(48, .1));
        Assert.Equal(InputButtonState.None, Poll(64, -.63));
        Assert.Equal(InputButtonState.None, Poll(80, .62));
        Assert.Equal(InputButtonState.None, Poll(96, 0));
        Assert.Equal(InputButtonState.ThumbstickRight, Poll(160, .89));
    }

    [Theory]
    [InlineData(.38, .61)]
    [InlineData(-.67, .04)]
    [InlineData(.29, -.58)]
    public void One_Poll_Of_Roll_Or_Recoil_Does_Not_Navigate_Again(double x, double y)
    {
        var stick = new GamepadInputNormalizerState();
        var pad = new GamepadInputCoordinator<string>();
        var presses = new System.Collections.Generic.List<InputCommand>();
        void Poll(long t, double h, double v)
        {
            var state = stick.Normalize(Physical(h,v), t);
            foreach (var input in pad.Update([new("pad",state)], t))
                if (input.Phase != InputPhase.Released) presses.Add(input.Command);
        }
        Poll(0, .84, .09);
        Poll(16, .64, .38);
        Poll(32, x, y);
        Poll(48, .28, .31);
        Poll(64, 0, 0);
        Assert.Equal(new[] { InputCommand.MoveRight }, presses);
    }

    [Fact]
    public void Weak_Turn_Needs_Consecutive_Samples_And_Strong_Turn_Is_Immediate()
    {
        var stick = new GamepadInputNormalizerState();
        Assert.Equal(InputButtonState.ThumbstickRight, stick.Normalize(Physical(.65, 0), 0));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.28, .63), 16));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.31, .31), 32));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.28, .63), 48));
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.28, .63), 64));
        Assert.Equal(InputButtonState.ThumbstickLeft, stick.Normalize(Physical(-.91, .10), 80));
    }

    private static GamepadPhysicalState Physical(double x, double y) => new(
        false,
        false,
        false,
        false,
        false,
        false,
        false,
        false,
        x,
        y);
}
