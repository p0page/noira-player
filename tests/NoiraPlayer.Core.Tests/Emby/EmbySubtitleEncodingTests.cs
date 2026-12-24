using System;
using System.IO;
using System.Linq;
using System.Text;
using NoiraPlayer.Core.Emby;
using Xunit;

namespace NoiraPlayer.Core.Tests.Emby;

public class EmbySubtitleEncodingTests
{
    private const string Header = "1\r\n00:00:01,000 --> 00:00:03,020\r\n";
    private static Encoding Codec(int page) =>
        CodePagesEncodingProvider.Instance.GetEncoding(page) ?? Encoding.GetEncoding(page);

    [Theory]
    [InlineData(65001,"utf-8","chi","Chinese Simplified","你好，世界！日本語・한글 café 🎬")]
    [InlineData(1200,"utf-16","chi","","世界，欢迎你！🎬")]
    [InlineData(1201,"utf-16BE","chi","","世界，欢迎你！🎬")]
    [InlineData(12000,"utf-32","chi","","世界，欢迎你！🎬")]
    [InlineData(12001,"utf-32BE","chi","","世界，欢迎你！🎬")]
    [InlineData(936,"gb2312","chi","Chinese Simplified","大家好，欢迎使用中文字幕。")]
    [InlineData(936,"gbk","chi","Chinese Simplified","今天的天气很好，我们出发吧。")]
    [InlineData(54936,"gb18030","zho","简体","这是生僻字𠀀，还有🎬。")]
    [InlineData(950,"big5","chi","Chinese Traditional","這是繁體中文字幕，歡迎回來。")]
    [InlineData(932,"shift_jis","jpn","","こんにちは、今日はいい天気ですね。")]
    [InlineData(51932,"euc-jp","jpn","","こんにちは、今日はいい天気ですね。")]
    [InlineData(949,"euc-kr","kor","","오늘 날씨가 아주 좋습니다.")]
    [InlineData(1250,"windows-1250","pol","","Zażółć gęślą jaźń.")]
    [InlineData(1251,"windows-1251","rus","","Привет, как дела?")]
    [InlineData(1252,"windows-1252","fra","","L’été à Paris, ça va très bien !")]
    [InlineData(1253,"windows-1253","ell","","Καλημέρα κόσμε!")]
    [InlineData(1254,"windows-1254","tur","","Güneş doğuyor, ışık güzel.")]
    [InlineData(1255,"windows-1255","heb","","שלום לכולם")]
    [InlineData(1256,"windows-1256","ara","","مرحبا بالعالم")]
    [InlineData(1257,"windows-1257","lit","","Gražios dienos!")]
    [InlineData(874,"windows-874","tha","","สวัสดีครับ")]
    [InlineData(28591,"iso-8859-1","spa","","¿Dónde está el café?")]
    [InlineData(28592,"iso-8859-2","ces","","Příliš žluťoučký kůň.")]
    [InlineData(28595,"iso-8859-5","rus","","Привет, как дела?")]
    [InlineData(20866,"koi8-r","rus","","Привет, как дела?")]
    [InlineData(20127,"us-ascii","eng","","This is plain ASCII.")]
    public void ReadSrt(int page, string charset, string language, string title, string line)
    {
        var expected = Header + line + "\r\n\r\n";
        var encoding = Codec(page);
        var bytes = encoding.GetBytes(expected);
        Assert.Equal(expected, encoding.GetString(bytes));
        Assert.Equal(expected, EmbySubtitleDecoder.Decode(bytes, charset, language, title));
        int manualPage = page == 20127 ? 65001 : page;
        Assert.Equal(expected, EmbySubtitleDecoder.DecodeAs(bytes, manualPage));

        // Several legacy single-byte encodings share a script. Only require
        // automatic recovery for the default code page of that language.
        if (page is not (28592 or 28595 or 20866))
            foreach (var label in new[] { null, "utf-8", "x-unknown" })
                Assert.Equal(expected, EmbySubtitleDecoder.Decode(bytes, label, language, title));

        if (encoding.Preamble.Length != 0)
        {
            var marked = encoding.GetPreamble().Concat(bytes).ToArray();
            Assert.Equal(expected, EmbySubtitleDecoder.DecodeAs(marked, manualPage));
            foreach (var label in new[] { null, charset, "utf-8", "iso-8859-1", "x-unknown" })
                Assert.Equal(expected, EmbySubtitleDecoder.Decode(marked, label, "", ""));
            Assert.Equal(expected, EmbySubtitleDecoder.Decode(bytes, null, "", ""));
        }
    }

    [Fact]
    public void Enumerated_Charsets_Preserve_Representable_Srt()
    {
        const string sample = "字幕歡迎日本語かな한글РусскийŻluťoučkýΕλλάδαıŞğשלוםمرحباประเทศไทยĂ©ăĶŠŒéäøßçñ€—±┌┘";
        var encodings = CodePagesEncodingProvider.Instance.GetEncodings().Concat(Encoding.GetEncodings());
        foreach (var info in encodings.DistinctBy(e => e.CodePage))
        {
            if (info.CodePage == 65000) continue; // UTF-7
            var codec = Codec(info.CodePage);
            // Exclude encodings such as x-Europa that cannot represent CR/LF.
            if (codec.GetString(codec.GetBytes(Header)) != Header) continue;
            var chars = sample.Distinct().Where(c => codec.GetString(codec.GetBytes(c.ToString())) == c.ToString());
            var expected = Header + "Test " + new string(chars.ToArray()) + "\r\n\r\n";
            var bytes = codec.GetBytes(expected);
            Assert.Equal(expected, codec.GetString(bytes));
            var actual = EmbySubtitleDecoder.Decode(bytes, info.Name, "", "");
            Assert.True(expected == actual, $"Code page {info.CodePage} ({info.Name}) changed text");
        }
    }

    [Theory]
    [InlineData(936, "cp936", "中")]
    [InlineData(950, "cp950", "繁體中文")]
    [InlineData(950, "utf-8", "繁體中文")]
    public void Chinese_Aliases_And_Short_Cues(int page, string label, string line)
    {
        var text = Header + line;
        Assert.Equal(text, EmbySubtitleDecoder.Decode(Codec(page).GetBytes(text), label,
            page == 950 ? "zh-Hant" : "zh-CN", ""));
    }

    [Fact]
    public void Never_Override_Valid_Unicode_Or_Explicit_Latin1_Based_On_Language()
    {
        var original = Header + "Café 字幕 こんにちは 한국어 🎬 �";
        Assert.Equal(original, EmbySubtitleDecoder.Decode(Encoding.UTF8.GetBytes(original), "utf-8", "chi", "繁體"));
        var latin = Header + "ÖÐÎÄ";
        Assert.Equal(latin, EmbySubtitleDecoder.Decode(Encoding.Latin1.GetBytes(latin), "iso-8859-1", "chi", ""));
        Assert.Throws<InvalidDataException>(() => EmbySubtitleDecoder.Decode("no timing"u8, null, "", ""));
        Assert.Throws<InvalidDataException>(() => EmbySubtitleDecoder.Decode("header --> a\0b"u8, null, "", ""));
    }
}
