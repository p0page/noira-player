#if DEBUG
using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;

namespace NoiraPlayer.App.Services;

// Only the isolated package knows the current saved account. Check its last
// observed clock independently of the runner, including interrupted seeks.
internal static class SavedHarnessProgress
{
    private static string Digest(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
    private static string Key(string item, string source) => "Fixture.Clock." + Digest(item + ":" + source);

    internal static bool CanRestart(long expected, long position, IDictionary<string, object>? saved,
        string? owner, string item, string source, long confirmedStart = 0)
    {
        if (confirmedStart != 0)
        {
            // A first operator-approved QA resume must match exactly, even if
            // the server now reports zero. Subsequent runs need their own stop.
            if (saved != null || confirmedStart < 0 || position < confirmedStart) return false;
            if (position == confirmedStart) return true;
            if (expected <= confirmedStart) return false;
        }
        if (expected <= 0 || position <= 0 || Math.Abs(expected - position) > TimeSpan.FromSeconds(2).Ticks)
            return false;
        // The runner scopes one-shot QA logins to the supplied account and endpoint.
        if (saved == null) return true;
        return Guid.TryParseExact(owner, "N", out _) && saved.TryGetValue(Key(item, source), out var proof) &&
            proof is string value && value == Digest(owner + ":" + expected);
    }

    internal static void Record(IDictionary<string, object> saved, string? owner, string item, string source, long ticks)
    {
        if (ticks > 0 && Guid.TryParseExact(owner, "N", out _))
            saved[Key(item, source)] = Digest(owner + ":" + ticks);
    }
}
#endif
