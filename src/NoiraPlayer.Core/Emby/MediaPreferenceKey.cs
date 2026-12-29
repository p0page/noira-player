using System;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace NoiraPlayer.Core.Emby;

public static class MediaPreferenceKey
{
    public static string AudioDelay(EmbySession session, string item, string source)
    {
        // A saved account survives route changes. Legacy sessions without a
        // local account must still be isolated by server and user.
        var owner = string.IsNullOrEmpty(session.LocalAccountId)
            ? ServerPath(session) : "account:" + session.LocalAccountId;
        return "Playback.AudioDelay." + Hash(owner, session.UserId, item, source);
    }

    // Keep the original, URL-based subtitle keys byte-for-byte compatible.
    internal static string SubtitleEncoding(EmbySession session, string item, string source, int index) =>
        "Playback.SubtitleEncoding." + Hash(ServerPath(session), session.UserId, item, source,
            index.ToString(CultureInfo.InvariantCulture));

    private static string ServerPath(EmbySession session) =>
        new Uri(session.ServerUrl).GetLeftPart(UriPartial.Path).TrimEnd('/');

    private static string Hash(params string[] parts)
    {
        // Length-prefix each part. Server subpaths and opaque IDs are case-sensitive.
        var key = new StringBuilder();
        foreach (var part in parts)
        {
            key.Append(part.Length.ToString(CultureInfo.InvariantCulture)).Append(':').Append(part);
        }
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key.ToString())));
    }
}
