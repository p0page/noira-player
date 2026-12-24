using System;
using System.IO;
using System.Text;
using System.Text.Unicode;

namespace NoiraPlayer.Core.Emby;

// Only for Emby's external Stream.srt responses. Never register legacy code
// pages globally: JSON, URLs and other HTTP responses keep their own rules.
internal static class EmbySubtitleDecoder
{
    private static readonly Encoding Utf32BE = new UTF32Encoding(true, true);
    // UTF-32 LE shares the first two BOM bytes with UTF-16 LE.
    private static readonly Encoding[] UnicodeEncodings =
        { Encoding.UTF32, Utf32BE, Encoding.Unicode, Encoding.BigEndianUnicode, Encoding.UTF8 };

    internal static string Decode(ReadOnlySpan<byte> bytes, string? charset, string language, string displayTitle)
    {
        var text = ReadText(bytes, charset, language, displayTitle);
        if (!text.Contains("-->", StringComparison.Ordinal) || text.Contains('\0'))
            throw new InvalidDataException("未获取到有效字幕。");
        return text;
    }

    internal static string DecodeAs(ReadOnlySpan<byte> bytes, int codePage)
    {
        // A manual choice overrides even a bad HTTP label. Never replace
        // invalid bytes or overwrite a usable track with a broken one.
        if (codePage == SubtitleEncoding.Auto || !System.Linq.Enumerable.Contains(SubtitleEncoding.Choices, codePage))
            throw new ArgumentOutOfRangeException(nameof(codePage));
        var encoding = CodePagesEncodingProvider.Instance.GetEncoding(codePage,
            EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback) ??
            Encoding.GetEncoding(codePage, EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback);
        if (bytes.StartsWith(encoding.Preamble)) bytes = bytes[encoding.Preamble.Length..];
        try
        {
            var text = encoding.GetString(bytes);
            if (text.Contains("-->", StringComparison.Ordinal) && !text.Contains('\0')) return text;
        }
        catch (DecoderFallbackException ex)
        {
            throw new InvalidDataException("Invalid subtitle encoding.", ex);
        }
        throw new InvalidDataException("Invalid subtitle timing.");
    }

    private static string ReadText(ReadOnlySpan<byte> bytes, string? charset, string language, string title)
    {
        foreach (var encoding in UnicodeEncodings)
            if (bytes.StartsWith(encoding.Preamble))
                return encoding.GetString(bytes[encoding.Preamble.Length..]);

        // SRT starts with ASCII digits or whitespace. Check both the byte
        // pattern and the timing marker before overriding an HTTP label.
        if (bytes.Length >= 4 && (bytes[0] == 0 || bytes[1] == 0))
        {
            var wide = bytes[..4] switch
            {
                [0, 0, 0, > 0] => Utf32BE,
                [> 0, 0, 0, 0] => Encoding.UTF32,
                [0, > 0, 0, > 0] => Encoding.BigEndianUnicode,
                [> 0, 0, > 0, 0] => Encoding.Unicode,
                _ => null
            };
            if (wide != null && bytes.IndexOf(wide.GetBytes("-->")) >= 0)
                return wide.GetString(bytes);
        }

        // Explicit legacy charsets are stronger evidence than the language.
        // Some servers claim UTF-8 even when returning the original file.
        var declared = DeclaredEncoding(charset);
        // Both the standard and Microsoft extended mappings use "EUC-JP".
        if (declared?.CodePage == 51932)
            return TryDecode(bytes, 51932) ?? TryDecode(bytes, 20932) ?? declared.GetString(bytes);
        if (declared != null && declared.CodePage != 65001)
            return declared.GetString(bytes);
        if (Utf8.IsValid(bytes))
            return Encoding.UTF8.GetString(bytes);

        return RecoverLegacy(bytes, language, title) ?? Encoding.UTF8.GetString(bytes);
    }

    private static Encoding? DeclaredEncoding(string? charset)
    {
        var name = charset?.Trim().Trim('"').ToLowerInvariant();
        if (string.IsNullOrEmpty(name) || name is "utf-8" or "utf8") return null;
        if (name == "latin1") return Encoding.Latin1;
        var provider = CodePagesEncodingProvider.Instance;
        try
        {
            // An official name such as cp1025 need not equal its code page ID.
            if (provider.GetEncoding(name) is { } known) return known;
            if (name.StartsWith("cp", StringComparison.Ordinal) && int.TryParse(name.AsSpan(2), out int cp) &&
                cp is > 0 and <= 65535)
                return provider.GetEncoding(cp);
            return Encoding.GetEncoding(name);
        }
        catch (ArgumentException) { return null; }
        catch (NotSupportedException) { return null; }
    }

    private static string? RecoverLegacy(ReadOnlySpan<byte> bytes, string language, string title)
    {
        var tag = language.Trim().ToLowerInvariant().Replace('_', '-');
        var primary = tag.Split('-')[0];
        if (primary is "ja" or "jpn")
        {
            // Some EUC-JP byte pairs are also legal Shift-JIS. Prefer the
            // candidate preserving more full-width kana.
            var sjis = TryDecode(bytes, 932);
            var euc = TryDecode(bytes, 51932);
            return Count(euc, '\u3041', '\u30FF') > Count(sjis, '\u3041', '\u30FF') ? euc : sjis ?? euc;
        }

        if (primary is "" or "und" or "zh" or "chi" or "zho" or "cmn" or "chs" or "cht" or "hans" or "hant")
        {
            bool traditional = primary is "cht" or "hant" || tag.Contains("-hant") ||
                tag.EndsWith("-tw", StringComparison.Ordinal) || tag.EndsWith("-hk", StringComparison.Ordinal) ||
                tag.EndsWith("-mo", StringComparison.Ordinal) || title.Contains('繁') ||
                title.Contains("Traditional", StringComparison.OrdinalIgnoreCase) ||
                title.Contains("Big5", StringComparison.OrdinalIgnoreCase);
            // GB18030 also covers GBK and GB2312. Require a complete strict
            // decode, so a truncated byte pair cannot silently become text.
            var text = TryDecode(bytes, traditional ? 950 : 54936);
            int minimum = primary is "" or "und" ? 2 : 1;
            return Count(text, '\u4E00', '\u9FFF') >= minimum ? text : null;
        }

        int page = primary switch
        {
            "ko" or "kor" => 949,
            "th" or "tha" => 874,
            "pl" or "pol" or "cs" or "ces" or "cze" or "hu" or "hun" => 1250,
            "ru" or "rus" or "uk" or "ukr" => 1251,
            "en" or "eng" or "fr" or "fra" or "fre" or "de" or "deu" or "ger" or
                "es" or "spa" or "it" or "ita" or "pt" or "por" => 1252,
            "el" or "ell" or "gre" => 1253,
            "tr" or "tur" => 1254,
            "he" or "heb" => 1255,
            "ar" or "ara" or "fa" or "fas" => 1256,
            "lt" or "lit" or "lv" or "lav" or "et" or "est" => 1257,
            _ => 0
        };
        return page == 0 ? null : TryDecode(bytes, page);
    }

    private static string? TryDecode(ReadOnlySpan<byte> bytes, int page)
    {
        var encoding = CodePagesEncodingProvider.Instance.GetEncoding(page,
            EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback);
        try { return encoding?.GetString(bytes); }
        catch (DecoderFallbackException) { return null; }
    }

    private static int Count(string? text, char first, char last)
    {
        int count = 0;
        if (text != null)
            foreach (var c in text)
                if (c >= first && c <= last) count++;
        return count;
    }
}
