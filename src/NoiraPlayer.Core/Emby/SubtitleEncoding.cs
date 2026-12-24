using System;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace NoiraPlayer.Core.Emby;

// The UI stores a code page number, never the translated label or menu position.
public static class SubtitleEncoding
{
    public const int Auto = 0;
    public static IReadOnlyList<int> Choices { get; } = Array.AsReadOnly(new[]
    {
        Auto, 65001, 54936, 936, 950, 932, 51932, 949,
        1252, 28591, 1250, 28592, 1251, 20866, 28595, 1253, 1254, 1255, 1256, 1257, 874,
        1200, 1201, 12000, 12001
    });

    public static string Name(int page) => page switch
    {
        65001 => "UTF-8",
        54936 => "GB18030",
        936 => "GBK / GB2312",
        950 => "Big5",
        932 => "Shift_JIS",
        51932 => "EUC-JP",
        949 => "EUC-KR / CP949",
        28591 => "ISO-8859-1",
        28592 => "ISO-8859-2",
        28595 => "ISO-8859-5",
        20866 => "KOI8-R",
        1200 => "UTF-16 LE",
        1201 => "UTF-16 BE",
        12000 => "UTF-32 LE",
        12001 => "UTF-32 BE",
        874 or >= 1250 and <= 1257 => "Windows-" + page.ToString(CultureInfo.InvariantCulture),
        _ => throw new ArgumentOutOfRangeException(nameof(page))
    };

    public static string PreferenceKey(EmbySession session, string item, string source, int index)
    {
        // Length-prefix each part. Server subpaths and opaque IDs are case-sensitive.
        var server = new Uri(session.ServerUrl).GetLeftPart(UriPartial.Path).TrimEnd('/');
        var key = new StringBuilder();
        foreach (var part in new[] { server, session.UserId, item, source, index.ToString(CultureInfo.InvariantCulture) })
            key.Append(part.Length.ToString(CultureInfo.InvariantCulture)).Append(':').Append(part);
        return "Playback.SubtitleEncoding." + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key.ToString())));
    }
}
