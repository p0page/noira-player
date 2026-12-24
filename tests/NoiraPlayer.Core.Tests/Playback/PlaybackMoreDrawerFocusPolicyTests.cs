using NoiraPlayer.Core.Playback;
using System;
using System.IO;
using System.Linq;
using System.Xml.Linq;
using Xunit;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackMoreDrawerFocusPolicyTests
{
    [Fact]
    public void Drawer_Focus_Tracks_The_Field_And_Fits_Inside_The_Scrollport()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root != null && !File.Exists(Path.Combine(root.FullName, "src", "NoiraPlayer.App", "App.xaml")))
            root = root.Parent;
        var app = Path.Combine(root!.FullName, "src", "NoiraPlayer.App");
        var page = XDocument.Load(Path.Combine(app, "Views", "PlaybackPage.xaml"));
        var styles = XDocument.Load(Path.Combine(app, "App.xaml"));
        XNamespace x = "http://schemas.microsoft.com/winfx/2006/xaml";
        XElement Named(string name) => page.Descendants().Single(e => e.Attribute(x + "Name")?.Value == name);
        XElement Resource(string key) => styles.Descendants().Single(e => e.Attribute(x + "Key")?.Value == key);

        foreach (var id in new[] { "SourceBox", "AudioStreamBox", "SubtitleStreamBox", "SubtitleEncodingBox" })
        {
            var field = Named(id);
            var layer = Named(id + "Focus");
            var label = Named(id + "Label");
            Assert.Null(field.Attribute("Header"));
            Assert.Equal(label.Attribute("Text")!.Value, field.Attribute("AutomationProperties.Name")!.Value);
            Assert.Same(field.Parent, layer.Parent);
            var rows = field.Parent!.Elements().Single(e => e.Name.LocalName == "Grid.RowDefinitions");
            Assert.Equal("{StaticResource TvPlaybackFieldRowHeight}", rows.Elements().Last().Attribute("Height")!.Value);
            Assert.Equal(field.Attribute("Grid.Row")!.Value, layer.Attribute("Grid.Row")!.Value);
            Assert.NotEqual(label.Attribute("Grid.Row")?.Value ?? "0", layer.Attribute("Grid.Row")!.Value);
            Assert.Null(layer.Attribute("Height"));
        }

        Assert.Null(Named("MoreMenuViewport").Attribute("Padding"));
        Assert.Equal("{StaticResource TvPlaybackMoreMenuPadding}", Named("MoreMenuPanel").Attribute("Padding")!.Value);
        var padding = Resource("TvPlaybackMoreMenuPadding").Value.Split(',').Select(int.Parse).ToArray();
        var margin = Resource("OrbitLayer").Elements().Single(e => e.Attribute("Property")?.Value == "Margin");
        var bleed = Math.Abs(int.Parse(margin.Attribute("Value")!.Value));
        Assert.True(padding[0] >= bleed && padding[2] >= bleed && padding[3] >= bleed);
    }

    [Fact]
    public void Default_Target_Uses_First_Enabled_Stream_Control()
    {
        var target = PlaybackMoreDrawerFocusPolicy.GetDefaultTarget(
            sourceEnabled: false,
            audioEnabled: true,
            subtitlesEnabled: true);

        Assert.Equal(PlaybackMoreDrawerFocusTarget.Audio, target);
    }

    [Fact]
    public void Default_Target_Falls_Back_To_Info_When_No_Stream_Control_Is_Enabled()
    {
        var target = PlaybackMoreDrawerFocusPolicy.GetDefaultTarget(
            sourceEnabled: false,
            audioEnabled: false,
            subtitlesEnabled: false);

        Assert.Equal(PlaybackMoreDrawerFocusTarget.Info, target);
    }

    [Fact]
    public void Down_Skips_Disabled_Targets_And_Stops_At_Info()
    {
        var first = PlaybackMoreDrawerFocusPolicy.Move(
            PlaybackMoreDrawerFocusTarget.Source,
            PlaybackMoreDrawerFocusDirection.Down,
            sourceEnabled: false,
            audioEnabled: true,
            subtitlesEnabled: false);

        var second = PlaybackMoreDrawerFocusPolicy.Move(
            first,
            PlaybackMoreDrawerFocusDirection.Down,
            sourceEnabled: false,
            audioEnabled: true,
            subtitlesEnabled: false);

        var third = PlaybackMoreDrawerFocusPolicy.Move(
            second,
            PlaybackMoreDrawerFocusDirection.Down,
            sourceEnabled: false,
            audioEnabled: true,
            subtitlesEnabled: false);

        Assert.Equal(PlaybackMoreDrawerFocusTarget.Audio, first);
        Assert.Equal(PlaybackMoreDrawerFocusTarget.Info, second);
        Assert.Equal(PlaybackMoreDrawerFocusTarget.Info, third);
    }

    [Fact]
    public void Encoding_Row_Is_Between_Subtitles_And_Info_Only_For_Active_Sidecars()
    {
        static PlaybackMoreDrawerFocusTarget Move(PlaybackMoreDrawerFocusTarget current, bool down) =>
            PlaybackMoreDrawerFocusPolicy.Move(current, down ? PlaybackMoreDrawerFocusDirection.Down :
                PlaybackMoreDrawerFocusDirection.Up, true, true, true, encodingEnabled: true);

        Assert.Equal(PlaybackMoreDrawerFocusTarget.SubtitleEncoding, Move(PlaybackMoreDrawerFocusTarget.Subtitles, true));
        Assert.Equal(PlaybackMoreDrawerFocusTarget.Info, Move(PlaybackMoreDrawerFocusTarget.SubtitleEncoding, true));
        Assert.Equal(PlaybackMoreDrawerFocusTarget.SubtitleEncoding, Move(PlaybackMoreDrawerFocusTarget.Info, false));
        Assert.Equal(PlaybackMoreDrawerFocusTarget.Subtitles, Move(PlaybackMoreDrawerFocusTarget.SubtitleEncoding, false));
    }

    [Fact]
    public void Down_From_Subtitles_Moves_To_Info_Without_Encoding()
    {
        var target = PlaybackMoreDrawerFocusPolicy.Move(
            PlaybackMoreDrawerFocusTarget.Subtitles,
            PlaybackMoreDrawerFocusDirection.Down,
            sourceEnabled: true,
            audioEnabled: true,
            subtitlesEnabled: true);

        Assert.Equal(PlaybackMoreDrawerFocusTarget.Info, target);
    }

    [Fact]
    public void Up_Skips_Disabled_Targets_And_Stops_At_First_Enabled_Target()
    {
        var first = PlaybackMoreDrawerFocusPolicy.Move(
            PlaybackMoreDrawerFocusTarget.Info,
            PlaybackMoreDrawerFocusDirection.Up,
            sourceEnabled: false,
            audioEnabled: true,
            subtitlesEnabled: true);

        var second = PlaybackMoreDrawerFocusPolicy.Move(
            first,
            PlaybackMoreDrawerFocusDirection.Up,
            sourceEnabled: false,
            audioEnabled: true,
            subtitlesEnabled: true);

        var third = PlaybackMoreDrawerFocusPolicy.Move(
            second,
            PlaybackMoreDrawerFocusDirection.Up,
            sourceEnabled: false,
            audioEnabled: true,
            subtitlesEnabled: true);

        Assert.Equal(PlaybackMoreDrawerFocusTarget.Subtitles, first);
        Assert.Equal(PlaybackMoreDrawerFocusTarget.Audio, second);
        Assert.Equal(PlaybackMoreDrawerFocusTarget.Audio, third);
    }
}
