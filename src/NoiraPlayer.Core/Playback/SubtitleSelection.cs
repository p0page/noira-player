using System;
using System.Linq;
using System.Text.RegularExpressions;
using NoiraPlayer.Core.Emby;

namespace NoiraPlayer.Core.Playback;

public static class SubtitleSelection
{
    // Matches the app's document language, independent of the Xbox system locale.
    public const string UiLanguage = "zh-CN";

    public static bool IsSupported(EmbyMediaStream stream) =>
        stream.Kind == EmbyStreamKind.Subtitle && stream.Index >= 0 &&
        (!stream.IsExternal || (stream.IsTextSubtitleStream ??
            stream.Codec.ToLowerInvariant() is "srt" or "subrip" or "ass" or "ssa" or "webvtt" or "vtt"));

    public static int? Choose(EmbyMediaSource source, string language = UiLanguage, bool embeddedOnly = false)
    {
        return source.SubtitleStreams.Where(IsSupported)
            .Where(s => !embeddedOnly || !s.IsExternal)
            .Select(s => (Track: s, Match: MatchLanguage(s.Language, s.DisplayTitle, language)))
            .OrderByDescending(x => x.Match > 0)
            .ThenByDescending(x => x.Track.IsForced != true)
            .ThenByDescending(x => x.Match)
            .ThenByDescending(x => x.Track.Index == source.DefaultSubtitleStreamIndex)
            .ThenByDescending(x => x.Track.IsDefault == true)
            .Select(x => (int?)x.Track.Index)
            .FirstOrDefault();
    }

    private static string Primary(string language) => language.Split('-', '_')[0] switch
    {
        "chi" or "zho" or "cmn" or "chs" or "cht" or "hans" or "hant" => "zh",
        "eng" => "en", "jpn" => "ja", "kor" => "ko", "fra" or "fre" => "fr",
        "ger" or "deu" => "de", "spa" => "es", "rus" => "ru", "por" => "pt",
        var other => other
    };

    // Keep the details preview in mediaChoices.ts consistent with PlaybackInfo.
    private static int MatchLanguage(string code, string title, string language)
    {
        language = language.ToLowerInvariant();
        code = code.Trim().ToLowerInvariant();
        var preferred = Primary(language);
        if (preferred != "zh") return Primary(code) == preferred ? 1 : 0;
        var description = code + " " + title.ToLowerInvariant();
        var simplified = Regex.IsMatch(description, @"\b(chs|hans|gb2312|simplified)\b|简体|简中|简英|中简") ||
            Regex.IsMatch(code, @"[-_](cn|sg|hans)\b");
        var traditional = Regex.IsMatch(description, @"\b(cht|hant|big5|traditional)\b|繁体|繁體|繁中|繁英|中繁") ||
            Regex.IsMatch(code, @"[-_](tw|hk|mo|hant)\b");
        var preferTraditional = Regex.IsMatch(language, @"\b(cht|hant|tw|hk|mo)\b");
        if (preferTraditional ? traditional : simplified) return 3;
        if (simplified || traditional) return 1;
        return Primary(code) == "zh" || Regex.IsMatch(description, @"中文|中英|英中|汉语|漢語|\bchinese\b") ? 2 : 0;
    }
}
