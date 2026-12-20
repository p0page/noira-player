using NoiraPlayer.Core.Input;
using Xunit;

namespace NoiraPlayer.Core.Tests.Input;

public sealed class GamepadInputNormalizerTests
{
    [Fact]
    public void Crossing_Dpad_Corner_Keeps_One_Axis_Until_Release()
    {
        var normalizer = new GamepadInputNormalizerState();
        var up = Physical(0, 0) with { DPadUp = true };
        var corner = up with { DPadRight = true, Accept = true };
        Assert.Equal(InputButtonState.MoveUp, normalizer.Normalize(up));
        Assert.Equal(InputButtonState.MoveUp | InputButtonState.Accept, normalizer.Normalize(corner));
        Assert.Equal(InputButtonState.MoveRight | InputButtonState.Accept,
            normalizer.Normalize(corner with { DPadUp = false }));
        Assert.Equal(InputButtonState.None, normalizer.Normalize(Physical(0, 0)));
        Assert.Equal(InputButtonState.MoveRight | InputButtonState.Accept, normalizer.Normalize(corner));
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

        Assert.Equal(
            InputButtonState.ThumbstickRight,
            normalizer.Normalize(Physical(x: 0.56, y: 0)));
        Assert.Equal(
            InputButtonState.ThumbstickRight,
            normalizer.Normalize(Physical(x: 0.53, y: 0.54)));
        Assert.Equal(
            InputButtonState.None,
            normalizer.Normalize(Physical(x: 0.44, y: 0.54)));
        Assert.Equal(
            InputButtonState.ThumbstickUp,
            normalizer.Normalize(Physical(x: 0.46, y: 0.88)));
        Assert.Equal(
            InputButtonState.ThumbstickUp,
            normalizer.Normalize(Physical(x: 0.59, y: 0.57)));
    }

    [Fact]
    public void Threshold_Chatter_And_Slow_Return_Do_Not_Repress_Or_Repeat()
    {
        var stick = new GamepadInputNormalizerState();
        var coordinator = new GamepadInputCoordinator<string>();
        var trace = new System.Collections.Generic.List<InputPhase>();
        void Poll(long time, double x)
        {
            var buttons = stick.Normalize(Physical(x, 0));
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
            var a = stickEvents.Update([new("stick", stick.Normalize(Physical(held ? .8 : 0, 0)))], t);
            var b = padEvents.Update([new("pad", pad.Normalize(Physical(0, 0) with { DPadRight = held }))], t);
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
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.54, .56)));
        Assert.Equal(InputButtonState.ThumbstickRight, stick.Normalize(Physical(.76, .44)));
        Assert.Equal(InputButtonState.ThumbstickRight, stick.Normalize(Physical(.65, .65)));
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.46, .88)));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(0, 0)));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.57, .58)));
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.57, .58)));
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
