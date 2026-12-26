using System.Collections.Generic;
using System.Text.Json.Serialization.Metadata;
using System.Globalization;
using System.Text.Json;

namespace NoiraPlayer.Core.Contracts;

// The transport is intentionally more tolerant than a typed sender. v1 also
// accepted decimal strings and treated blank strings as missing.
public static partial class Wire
{
    private static JsonElement Field(JsonElement root, string name) =>
        root.TryGetProperty("payload", out var p) && p.ValueKind == JsonValueKind.Object &&
        p.TryGetProperty(name, out var value) ? value : default;

    // A malformed optional preview must never prevent the normal native lookup.
    private static List<T>? OptionalList<T>(JsonElement root, string name, JsonTypeInfo<List<T>> type)
    {
        var field = Field(root, name);
        if (field.ValueKind != JsonValueKind.Array || field.GetArrayLength() > 64) return null;
        try { return field.Deserialize(type); }
        catch (JsonException) { return null; }
    }

    private static string Text(JsonElement root, string name)
    {
        var value = Field(root, name);
        var text = value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        return string.IsNullOrWhiteSpace(text) ? "" : text;
    }

    private static long? Number(JsonElement root, string name)
    {
        var value = Field(root, name);
        if (value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var number)) return number;
        return value.ValueKind == JsonValueKind.String &&
            long.TryParse(value.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out number)
            ? number : null;
    }

    private static int? Int32Value(JsonElement root, string name)
    {
        var value = Number(root, name);
        return value is >= int.MinValue and <= int.MaxValue ? (int?)value : null;
    }

    private static int ReadSize(JsonElement root, string name) =>
        root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number &&
        value.TryGetInt32(out var size) ? size : 0;

    private static bool? OptionalFlag(JsonElement root, string name) => Field(root, name).ValueKind switch
    {
        JsonValueKind.Undefined => null,
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => throw new JsonException("Invalid boolean " + name)
    };

    private static bool Flag(JsonElement root, string name) =>
        OptionalFlag(root, name) ?? throw new JsonException("Missing boolean " + name);
}
