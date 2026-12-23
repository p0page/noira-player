using NoiraPlayer.Core.Input;
using Xunit;

namespace NoiraPlayer.Core.Tests.Input;

public sealed class GamepadInputNormalizerTests
{
    [Fact]
    public void Add_server_shortcut_emits_one_press_while_held()
    {
        var stick = new GamepadInputNormalizerState();
        var repeats = new InputRepeatState();
        var y = Physical(0, 0) with { Secondary = true };
        Assert.Equal(InputCommand.Secondary, Assert.Single(repeats.Update(stick.Normalize(y, 0), 0)).Command);
        Assert.Empty(repeats.Update(stick.Normalize(y, 750), 750));
        Assert.Equal(InputPhase.Released, Assert.Single(repeats.Update(InputButtonState.None, 800)).Phase);
    }

    [Theory]
    [InlineData(1, 0)]
    [InlineData(-1, 0)]
    [InlineData(0, 1)]
    [InlineData(0, -1)]
    public void Fast_Reversals_Release_Before_Repeat_Even_When_Polls_Miss_Center(int x, int y)
    {
        var stick = new GamepadInputNormalizerState();
        var repeats = new InputRepeatState();
        var events = new System.Collections.Generic.List<(long, InputCommand, InputPhase)>();
        void Poll(long t, double value)
        {
            var buttons = stick.Normalize(Physical(x * value, y * value), t);
            foreach (var edge in repeats.Update(buttons, t))
                events.Add((t, edge.Command, edge.Phase));
        }
        var forward = x == 1 ? InputCommand.MoveRight : x == -1 ? InputCommand.MoveLeft :
            y == 1 ? InputCommand.MoveUp : InputCommand.MoveDown;
        var reverse = x == 1 ? InputCommand.MoveLeft : x == -1 ? InputCommand.MoveRight :
            y == 1 ? InputCommand.MoveDown : InputCommand.MoveUp;

        Poll(0, 1);
        Poll(384, .65);
        Poll(400, -.92); // No centered reading, exactly when a stale repeat would be due.
        Poll(416, -1);
        Poll(448, 0);
        Poll(464, .38);
        Poll(480, .84);
        Poll(496, 1);
        Poll(896, .83);
        Poll(912, 0);
        Assert.Equal(new[] {
            (0L, forward, InputPhase.Pressed), (400L, forward, InputPhase.Released),
            (416L, reverse, InputPhase.Pressed), (448L, reverse, InputPhase.Released),
            (496L, forward, InputPhase.Pressed), (896L, forward, InputPhase.Repeated),
            (912L, forward, InputPhase.Released),
        }, events);
    }

    [Fact]
    public void Moderate_Reversal_Needs_Sustained_Direction_And_Preserves_Other_Buttons()
    {
        var stick = new GamepadInputNormalizerState();
        InputButtonState Poll(long t, double x) =>
            stick.Normalize(Physical(x, 0) with { Accept = true }, t);
        Assert.Equal(InputButtonState.ThumbstickRight | InputButtonState.Accept, Poll(0, .8));
        Assert.Equal(InputButtonState.Accept, Poll(16, -.65));
        Assert.Equal(InputButtonState.Accept, Poll(32, -.4));
        Assert.Equal(InputButtonState.Accept, Poll(48, -.56));
        Assert.Equal(InputButtonState.Accept, Poll(64, -.6));
        Assert.Equal(InputButtonState.ThumbstickLeft | InputButtonState.Accept, Poll(80, -.65));
    }

    [Fact]
    public void Full_Flick_And_Isolated_Recoils_Cannot_Queue_A_Second_Step()
    {
        var stick = new GamepadInputNormalizerState();
        InputButtonState Poll(long t, double x) => stick.Normalize(Physical(x, 0), t);
        Assert.Equal(InputButtonState.ThumbstickRight, Poll(0, 1));
        Assert.Equal(InputButtonState.None, Poll(32, -.95));
        Assert.Equal(InputButtonState.None, Poll(48, .8));
        Assert.Equal(InputButtonState.None, Poll(64, -.85));
        Assert.Equal(InputButtonState.None, Poll(80, 0));
        Assert.Equal(InputButtonState.None, Poll(96, -.63));
        Assert.Equal(InputButtonState.None, Poll(112, -.58));
        Assert.Equal(InputButtonState.None, Poll(128, 0));
        Assert.Equal(InputButtonState.ThumbstickRight, Poll(176, 1));
    }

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
    public void Overlapping_Dpad_Does_Not_Rearm_Or_Change_A_Held_Stick()
    {
        var normalizer = new GamepadInputNormalizerState();
        var repeats = new InputRepeatState();
        var events = new System.Collections.Generic.List<(long, InputCommand, InputPhase)>();
        void Poll(long t, double x, double y, bool dpad = false)
        {
            var state = normalizer.Normalize(Physical(x, y) with { DPadRight = dpad }, t);
            foreach (var edge in repeats.Update(state, t))
                events.Add((t, edge.Command, edge.Phase));
        }

        Poll(0, .85, 0);
        Poll(64, .46, 0, true);
        Poll(96, .46, 0);
        Poll(144, .85, 0);
        Poll(176, .57, .83, true);
        Poll(224, .57, .83);
        Poll(400, .85, 0);
        Poll(520, .46, 0);
        Poll(544, 0, 0);

        Assert.Equal(new[] {
            (0L, InputCommand.MoveRight, InputPhase.Pressed),
            (400L, InputCommand.MoveRight, InputPhase.Repeated),
            (520L, InputCommand.MoveRight, InputPhase.Repeated),
            (544L, InputCommand.MoveRight, InputPhase.Released),
        }, events);
    }

    [Fact]
    public void Stick_Center_And_Rebound_Are_Observed_Even_While_Dpad_Owns_Output()
    {
        var normalizer = new GamepadInputNormalizerState();
        Assert.Equal(InputButtonState.ThumbstickRight, normalizer.Normalize(Physical(.8, 0), 0));
        Assert.Equal(InputButtonState.MoveRight, normalizer.Normalize(Physical(0, 0) with { DPadRight = true }, 64));
        Assert.Equal(InputButtonState.None, normalizer.Normalize(Physical(-.62, 0), 80));
        Assert.Equal(InputButtonState.None, normalizer.Normalize(Physical(0, 0), 96));
        Assert.Equal(InputButtonState.ThumbstickLeft, normalizer.Normalize(Physical(-.82, 0), 160));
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
    [InlineData(0.499, 0.499, InputButtonState.None)]
    [InlineData(0.50, 0, InputButtonState.ThumbstickRight)]
    [InlineData(-0.50, 0, InputButtonState.ThumbstickLeft)]
    [InlineData(0, 0.50, InputButtonState.ThumbstickUp)]
    [InlineData(0, -0.50, InputButtonState.ThumbstickDown)]
    [InlineData(0.54, 0.54, InputButtonState.ThumbstickRight)]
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
    public void Lighter_First_Push_Does_Not_Lower_Reversal_Or_Rearm_Thresholds()
    {
        var stick = new GamepadInputNormalizerState();
        InputButtonState Poll(long t, double x) => stick.Normalize(Physical(x, 0), t);
        Assert.Equal(InputButtonState.None, Poll(0, .49));
        Assert.Equal(InputButtonState.ThumbstickRight, Poll(16, .50));
        Assert.Equal(InputButtonState.ThumbstickRight, Poll(32, .49));
        Assert.Equal(InputButtonState.None, Poll(48, .25));
        Assert.Equal(InputButtonState.None, Poll(64, -.54));
        Assert.Equal(InputButtonState.None, Poll(80, -.54));
        Assert.Equal(InputButtonState.None, Poll(96, -.54));
        Assert.Equal(InputButtonState.None, Poll(112, 0));
        Assert.Equal(InputButtonState.None, Poll(144, .51));
        Assert.Equal(InputButtonState.None, Poll(160, 0));
        Assert.Equal(InputButtonState.ThumbstickLeft, Poll(208, -.50));
    }

    [Fact]
    public void Once_Pressed_Only_Center_Releases_The_Direction()
    {
        var stick = new GamepadInputNormalizerState();
        Assert.Equal(InputButtonState.ThumbstickRight, stick.Normalize(Physical(.56, 0), 0));
        Assert.Equal(InputButtonState.ThumbstickRight, stick.Normalize(Physical(.26, 0), 100));
        Assert.Equal(InputButtonState.ThumbstickRight | InputButtonState.Accept,
            stick.Normalize(Physical(.12, .94) with { Accept = true }, 200));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(.25, 0), 300));
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.12, .94), 348));
    }

    [Fact]
    public void Threshold_Chatter_And_Slow_Return_Do_Not_Restart_Repeat()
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
            InputPhase.Pressed, InputPhase.Released, InputPhase.Pressed, InputPhase.Repeated, InputPhase.Released,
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
    public void Diagonal_Start_Uses_First_Dominant_Axis_Until_Neutral()
    {
        var stick = new GamepadInputNormalizerState();
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.54, .56), 0));
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.76, .44), 64));
        Assert.Equal(InputButtonState.ThumbstickUp, stick.Normalize(Physical(.98, .02), 192));
        Assert.Equal(InputButtonState.None, stick.Normalize(Physical(0, 0), 208));
        Assert.Equal(InputButtonState.ThumbstickRight, stick.Normalize(Physical(.65, .65), 272));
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
            // A single push used to produce three presses (0, 128, 256 ms).
            var rolled = t is >= 80 and < 208;
            double magnitude = !held ? .04 : rolled ? .57 : t is >= 320 and < 560 ? .46 : .83;
            double drift = !held ? .12 : rolled ? .83 : t is >= 320 and < 560 ? 0 : .57;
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
