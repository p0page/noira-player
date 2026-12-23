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
    bool RightShoulder = false,
    bool Secondary = false);

public static class GamepadInputNormalizer
{
    public const double ThumbstickThreshold = 0.50;

    public static InputButtonState Normalize(GamepadPhysicalState state)
    {
        var buttons = DigitalButtons(state);
        return state.DPadUp || state.DPadDown || state.DPadLeft || state.DPadRight
            ? buttons : buttons | ThumbstickDirection(state);
    }

    internal static InputButtonState DigitalButtons(GamepadPhysicalState state)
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

        if (state.Secondary) result |= InputButtonState.Secondary;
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

        if (state.DPadUp) result |= InputButtonState.MoveUp;
        if (state.DPadDown) result |= InputButtonState.MoveDown;
        if (state.DPadLeft) result |= InputButtonState.MoveLeft;
        if (state.DPadRight) result |= InputButtonState.MoveRight;

        return result;
    }

    internal static InputButtonState ThumbstickDirection(GamepadPhysicalState state)
    {
        var horizontal = Math.Abs(state.LeftThumbstickX);
        var vertical = Math.Abs(state.LeftThumbstickY);
        if (horizontal < ThumbstickThreshold && vertical < ThumbstickThreshold)
        {
            return InputButtonState.None;
        }

        if (horizontal >= vertical)
        {
            return state.LeftThumbstickX < 0
                ? InputButtonState.ThumbstickLeft
                : InputButtonState.ThumbstickRight;
        }
        return state.LeftThumbstickY < 0
            ? InputButtonState.ThumbstickDown
            : InputButtonState.ThumbstickUp;
    }
}

public sealed class GamepadInputNormalizerState
{
    private const double NeutralThreshold = 0.25;
    // A lighter first push must not make spring recoil count as a reversal.
    private const double ReversalThreshold = 0.55;
    private const long RecenterMilliseconds = 48;
    private long? _neutralSince;
    private InputButtonState _lastPush;
    private long? _reverseSince;

    private const InputButtonState DirectionMask =
        InputButtonState.MoveUp |
        InputButtonState.MoveDown |
        InputButtonState.MoveLeft |
        InputButtonState.MoveRight;
    private InputButtonState _thumbstickDirection;
    private InputButtonState _dpadDirection;

    public InputButtonState Normalize(GamepadPhysicalState state, long timestampMilliseconds)
    {
        var normalized = GamepadInputNormalizer.DigitalButtons(state);
        var dpad = normalized & DirectionMask;
        // D-pad priority changes the output, not the lifetime of a stick push.
        UpdateStick(state, timestampMilliseconds);
        if (dpad != InputButtonState.None)
        {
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
        return normalized | _thumbstickDirection;
    }

    private void UpdateStick(GamepadPhysicalState state, long timestampMilliseconds)
    {
        var magnitude = Math.Max(Math.Abs(state.LeftThumbstickX), Math.Abs(state.LeftThumbstickY));
        if (magnitude <= NeutralThreshold)
        {
            _thumbstickDirection = InputButtonState.None;
            _reverseSince = null;
            _neutralSince ??= timestampMilliseconds;
            return;
        }

        if (_neutralSince is long since && timestampMilliseconds - since >= RecenterMilliseconds)
            _lastPush = InputButtonState.None;
        _neutralSince = null;

        var direction = GamepadInputNormalizer.ThumbstickDirection(state);
        if (_lastPush != InputButtonState.None)
        {
            if (magnitude < ReversalThreshold || direction != Opposite(_lastPush))
            {
                // Rolling onto the other axis or a brief return from center
                // cannot start a new push or accumulate reversal time.
                _reverseSince = null;
                return;
            }

            // A fast reversal can cross center between polls. Stop the old
            // repeat immediately, but never navigate on one recoil sample.
            _thumbstickDirection = InputButtonState.None;
            _reverseSince ??= timestampMilliseconds;
            var confirmMilliseconds = magnitude >= 0.75 ? 16 : 32;
            if (timestampMilliseconds - _reverseSince.Value < confirmMilliseconds) return;
        }

        _reverseSince = null;
        _lastPush = _thumbstickDirection = direction;
    }

    private static InputButtonState Opposite(InputButtonState direction) => direction switch
    {
        InputButtonState.ThumbstickLeft => InputButtonState.ThumbstickRight,
        InputButtonState.ThumbstickRight => InputButtonState.ThumbstickLeft,
        InputButtonState.ThumbstickUp => InputButtonState.ThumbstickDown,
        InputButtonState.ThumbstickDown => InputButtonState.ThumbstickUp,
        _ => InputButtonState.None,
    };
}
