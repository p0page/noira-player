using System;

namespace NoiraPlayer.Core.Input;

public readonly record struct GamepadPhysicalState(
    bool DPadUp,
    bool DPadDown,
    bool DPadLeft,
    bool DPadRight,
    bool Accept,
    bool Back,
    bool Menu,
    bool View,
    double LeftThumbstickX,
    double LeftThumbstickY,
    bool Details = false,
    bool LeftShoulder = false,
    bool RightShoulder = false);

public static class GamepadInputNormalizer
{
    public const double ThumbstickThreshold = 0.55;

    public static InputButtonState Normalize(GamepadPhysicalState state)
    {
        var result = InputButtonState.None;
        if (state.Accept)
        {
            result |= InputButtonState.Accept;
        }

        if (state.Back)
        {
            result |= InputButtonState.Back;
        }

        if (state.Menu)
        {
            result |= InputButtonState.Menu;
        }

        if (state.View)
        {
            result |= InputButtonState.View;
        }

        if (state.Details)
        {
            result |= InputButtonState.Details;
        }

        if (state.LeftShoulder)
        {
            result |= InputButtonState.LeftShoulder;
        }

        if (state.RightShoulder)
        {
            result |= InputButtonState.RightShoulder;
        }

        if (state.DPadUp || state.DPadDown || state.DPadLeft || state.DPadRight)
        {
            if (state.DPadUp)
            {
                result |= InputButtonState.MoveUp;
            }
            if (state.DPadDown)
            {
                result |= InputButtonState.MoveDown;
            }
            if (state.DPadLeft)
            {
                result |= InputButtonState.MoveLeft;
            }
            if (state.DPadRight)
            {
                result |= InputButtonState.MoveRight;
            }
            return result;
        }

        var horizontal = Math.Abs(state.LeftThumbstickX);
        var vertical = Math.Abs(state.LeftThumbstickY);
        if (horizontal < ThumbstickThreshold && vertical < ThumbstickThreshold)
        {
            return result;
        }

        if (horizontal >= vertical)
        {
            result |= state.LeftThumbstickX < 0
                ? InputButtonState.ThumbstickLeft
                : InputButtonState.ThumbstickRight;
        }
        else
        {
            result |= state.LeftThumbstickY < 0
                ? InputButtonState.ThumbstickDown
                : InputButtonState.ThumbstickUp;
        }

        return result;
    }
}

public sealed class GamepadInputNormalizerState
{
    public const double ThumbstickReleaseThreshold = 0.50;
    private const double NeutralThreshold = 0.25;
    private const double AxisMargin = 0.15;
    private const long RecenterMilliseconds = 48;
    private const long TurnConfirmationMilliseconds = 48;
    private long? _neutralSince;
    private InputButtonState _pending;
    private long _pendingSince;
    private long _directionSince;
    private bool _released;

    private const InputButtonState DirectionMask =
        InputButtonState.MoveUp |
        InputButtonState.MoveDown |
        InputButtonState.MoveLeft |
        InputButtonState.MoveRight;
    private const InputButtonState ThumbstickMask =
        InputButtonState.ThumbstickUp |
        InputButtonState.ThumbstickDown |
        InputButtonState.ThumbstickLeft |
        InputButtonState.ThumbstickRight;
    private InputButtonState _thumbstickDirection;
    private InputButtonState _dpadDirection;

    public InputButtonState Normalize(GamepadPhysicalState state, long timestampMilliseconds)
    {
        var normalized = GamepadInputNormalizer.Normalize(state);
        var dpad = normalized & DirectionMask;
        if (dpad != InputButtonState.None)
        {
            _neutralSince = null;
            _pending = _thumbstickDirection = InputButtonState.None;
            _released = false;
            // Rocking across a D-pad corner must not navigate two axes on one poll.
            // Retain the current direction until it is lifted.
            if ((dpad & _dpadDirection) == InputButtonState.None)
            {
                _dpadDirection = dpad.HasFlag(InputButtonState.MoveLeft) ? InputButtonState.MoveLeft :
                    dpad.HasFlag(InputButtonState.MoveRight) ? InputButtonState.MoveRight :
                    dpad.HasFlag(InputButtonState.MoveUp) ? InputButtonState.MoveUp : InputButtonState.MoveDown;
            }
            return (normalized & ~DirectionMask) | _dpadDirection;
        }
        _dpadDirection = InputButtonState.None;

        var actions = normalized & ~ThumbstickMask;
        var candidate = normalized & ThumbstickMask;
        var x = Math.Abs(state.LeftThumbstickX);
        var y = Math.Abs(state.LeftThumbstickY);
        if (Math.Max(x, y) <= NeutralThreshold)
        {
            _pending = InputButtonState.None;
            if (_thumbstickDirection != InputButtonState.None)
            {
                _released = true;
                _neutralSince ??= timestampMilliseconds;
            }
            return actions;
        }

        // Only time spent in the centre counts. A rebound that leaves it
        // early must not arm another press while still outside the centre.
        if (_neutralSince is long since)
        {
            _neutralSince = null;
            if (timestampMilliseconds - since < RecenterMilliseconds) return actions;
            _thumbstickDirection = InputButtonState.None;
            _released = false;
        }

        // End repeats early on return. Crossing the activation threshold again
        // is not another press until neutral, or a deliberate change of axis.
        var ambiguous = Math.Abs(x - y) < AxisMargin;
        if (_thumbstickDirection != InputButtonState.None)
        {
            if (Projection(_thumbstickDirection, state) < ThumbstickReleaseThreshold)
                _released = true;
            if (candidate == InputButtonState.None || candidate == _thumbstickDirection || ambiguous)
            {
                _pending = InputButtonState.None;
                return _released ? actions : actions | _thumbstickDirection;
            }

            // Even a full-scale sample can be a passing diagonal or recoil.
            // A rolling turn must settle, never generate a burst of fresh
            // presses. A separate push after recentering remains immediate.
            if (_pending != candidate)
            {
                _pending = candidate;
                _pendingSince = timestampMilliseconds;
            }
            if (timestampMilliseconds - _pendingSince < TurnConfirmationMilliseconds ||
                timestampMilliseconds - _directionSince < InputRepeatState.RepeatIntervalMilliseconds)
                return _released ? actions : actions | _thumbstickDirection;
        }

        // One sample of a near-diagonal can precede a clean cardinal push.
        // A steady diagonal still resolves, with the same tie break as Normalize.
        if (ambiguous && candidate != _pending)
        {
            _pending = candidate;
            return actions;
        }

        _pending = InputButtonState.None;
        _released = false;
        _thumbstickDirection = candidate;
        _directionSince = timestampMilliseconds;
        return actions | candidate;
    }

    private static double Projection(InputButtonState direction, GamepadPhysicalState state) => direction switch
    {
        InputButtonState.ThumbstickLeft => -state.LeftThumbstickX,
        InputButtonState.ThumbstickRight => state.LeftThumbstickX,
        InputButtonState.ThumbstickDown => -state.LeftThumbstickY,
        InputButtonState.ThumbstickUp => state.LeftThumbstickY,
        _ => 0,
    };
}
