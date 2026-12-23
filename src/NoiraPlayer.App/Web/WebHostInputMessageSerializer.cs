using System;
using System.Text.Json;
using NoiraPlayer.Core.Contracts;
using NoiraPlayer.Core.Input;

namespace NoiraPlayer.App.Web
{
    internal static class WebHostInputMessageSerializer
    {
        public static string Serialize(InputEnvelope input)
        {
            return JsonSerializer.Serialize(new Wire.HostInputEvent
            {
                Sequence = input.Sequence,
                Command = Command(input.Command),
                Shortcut = input.Command == InputCommand.Secondary ? "Y" : null,
                Phase = Phase(input.Phase),
                Source = Source(input.DeviceKind),
                Control = input.ControlKind == InputControlKind.LeftThumbstick ? Wire.Stick : null,
                Timestamp = input.TimestampMilliseconds,
            }, BridgeJson.Default.HostInputEvent);
        }

        private static string Command(InputCommand command) => command switch
        {
            InputCommand.MoveUp => Wire.Command.MoveUp,
            InputCommand.MoveDown => Wire.Command.MoveDown,
            InputCommand.MoveLeft => Wire.Command.MoveLeft,
            InputCommand.MoveRight => Wire.Command.MoveRight,
            InputCommand.Accept => Wire.Command.Accept,
            InputCommand.Back => Wire.Command.Back,
            InputCommand.Menu or InputCommand.Secondary => Wire.Command.Menu,
            InputCommand.View => Wire.Command.View,
            InputCommand.Details => Wire.Command.Details,
            InputCommand.LeftShoulder => Wire.Command.LeftShoulder,
            InputCommand.RightShoulder => Wire.Command.RightShoulder,
            _ => throw new ArgumentOutOfRangeException(nameof(command)),
        };

        private static string Phase(InputPhase phase) => phase switch
        {
            InputPhase.Pressed => Wire.Phase.Pressed,
            InputPhase.Released => Wire.Phase.Released,
            InputPhase.Repeated => Wire.Phase.Repeated,
            _ => throw new ArgumentOutOfRangeException(nameof(phase)),
        };

        private static string Source(InputDeviceKind source) => source switch
        {
            InputDeviceKind.Gamepad => Wire.Source.Gamepad,
            InputDeviceKind.Remote => Wire.Source.Remote,
            InputDeviceKind.Keyboard => Wire.Source.Keyboard,
            _ => throw new ArgumentOutOfRangeException(nameof(source)),
        };
    }
}
