using NoiraPlayer.Core.Input;
using Xunit;

namespace NoiraPlayer.Core.Tests.Input;

public sealed class GamepadInputNormalizerTests
{
    [Fact]
    public void One_Continuous_Push_Cannot_Send_A_Burst_Of_New_Presses()
    {
        var stick = new GamepadInputNormalizerState();
        var coordinator = new GamepadInputCoordinator<string>();
        var presses = new System.Collections.Generic.List<InputCommand>();
        void Poll(long t, double x, double y)
        {
            var buttons = stick.Normalize(Physical(x,y), t);
            foreach (var input in coordinator.Update([new("pad",buttons)], t))
                if (input.Phase != InputPhase.Released) presses.Add(input.Command);
        }
        Poll(0, .96, .05);
        Poll(16, .41, .88);
        Poll(32, .91, .33);
        Poll(48, .32, .87);
        Poll(64, .07, .92);
        Poll(80, .98, .02);
        Poll(96, 0, 0);
        Poll(112, .35, .01);
        Poll(128, .39, .01);
        Poll(144, .62, .01);
        Poll(160, 0, 0);
        Assert.Equal(new[] { InputCommand.MoveRight }, presses);
    }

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
        Assert.Equal(InputButtonState.None, normalizer.Normalize(Physical(.46, .88), tick += 64));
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
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.46, .88), tick += 64));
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
    public void Turns_Need_Stable_Direction_Even_At_Full_Deflection()
    {
        var stick = new GamepadInputNormalizerState();
        Assert.Equal(InputButtonState.ThumbstickRight, stick.Normalize(Physical(.65, 0), 0));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.28, .63), 16));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.31, .31), 32));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.28, .63), 48));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.28, .63), 64));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.28, .63), 112));
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.28, .63), 128));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(-.91, .10), 224));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(-.91, .10), 256));
        Assert.Equal(InputButtonState.ThumbstickLeft, stick.Normalize(Physical(-.91, .10), 272));
    }

    [Theory]
    [InlineData(1,0)]
    [InlineData(-1,0)]
    [InlineData(0,1)]
    [InlineData(0,-1)]
    public void Noisy_Hold_Release_And_Second_Push_Match_Dpad(int x, int y)
    {
        var stick = new GamepadInputNormalizerState();
        var pad = new GamepadInputNormalizerState();
        var stickEvents = new GamepadInputCoordinator<int>();
        var padEvents = new GamepadInputCoordinator<int>();
        var moves = new System.Collections.Generic.List<long>();
        for (long t = 0; t <= 960; t += 16)
        {
            var held = t < 720 || t is >= 816 and < 912;
            double magnitude = held ? (t % 64 == 16 ? .53 : .85) : .04;
            double drift = held && t % 64 == 16 ? .61 : .12;
            var stickState = Physical(x * magnitude - y * drift, y * magnitude + x * drift);
            var padState = Physical(0,0) with { DPadUp = held && y > 0, DPadDown = held && y < 0,
                DPadLeft = held && x < 0, DPadRight = held && x > 0 };
            var a = stickEvents.Update([new(1,stick.Normalize(stickState,t))], t);
            var b = padEvents.Update([new(1,pad.Normalize(padState,t))], t);
            Assert.Equal(b.Count, a.Count);
            for (int i = 0; i < a.Count; i++)
            {
                Assert.Equal(b[i], a[i] with { ControlKind = InputControlKind.DPad });
                if (a[i].Phase != InputPhase.Released) moves.Add(t);
            }
        }
        Assert.Equal(new long[] { 0,400,528,656,816 }, moves);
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
