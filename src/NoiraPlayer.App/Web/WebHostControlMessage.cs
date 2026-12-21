using System.Text.Json;
using NoiraPlayer.Core.Contracts;

namespace NoiraPlayer.App.Web
{
    internal enum WebHostControlCommand
    {
        None,
        Ready,
        NativeBack,
    }

    internal readonly record struct WebHostControlMessage(
        WebHostControlCommand Command,
        int InputVersion,
        int ViewportWidth = 0,
        int ViewportHeight = 0,
        int ReturnId = 0)
    {
        public static bool TryParse(string json, out WebHostControlMessage message)
        {
            message = default;
            try
            {
                using var document = JsonDocument.Parse(json);
                var root = document.RootElement;
                if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("type", out var type) ||
                    type.ValueKind != JsonValueKind.String)
                {
                    return false;
                }

                switch (type.GetString())
                {
                    case Wire.Ready:
                        var ready = Wire.ReadReady(root);
                        message = new WebHostControlMessage(
                            WebHostControlCommand.Ready, ready.InputVersion, ready.ViewportWidth,
                            ready.ViewportHeight, ready.ReturnId ?? 0);
                        return true;

                    case Wire.NativeBack:
                        message = new WebHostControlMessage(
                            WebHostControlCommand.NativeBack,
                            0);
                        return true;

                    default:
                        return false;
                }
            }
            catch (JsonException)
            {
                return false;
            }
        }
    }
}
