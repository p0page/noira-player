using NoiraPlayer.Core.Playback;
using System;
using System.IO;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using Field = NoiraPlayer.Core.Playback.PlaybackMoreDrawerFocusTarget;
using Direction = NoiraPlayer.Core.Playback.PlaybackMoreDrawerFocusDirection;
using Target = NoiraPlayer.Core.Playback.PlaybackTransportFocusTarget;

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

        // The height limit covers both rows. Only the body scrolls, even for a wrapped title.
        var drawer = Named("MoreDrawer");
        var layout = Named("MoreMenuLayout");
        var header = Named("OptionsTitle").Parent!;
        var viewport = Named("MoreMenuViewport");
        Assert.Same(Assert.Single(drawer.Descendants(), node => node.Name.LocalName == "Viewbox"), layout.Parent);
        Assert.Equal("{StaticResource TvPlaybackMoreMenuMaxHeight}", layout.Attribute("MaxHeight")?.Value);
        var definitions = layout.Elements().Single(e => e.Name.LocalName == "Grid.RowDefinitions");
        Assert.Equal(new[] { "Auto", "*" }, definitions.Elements().Select(row => row.Attribute("Height")?.Value));
        Assert.Same(layout, header.Parent);
        Assert.Same(header, Named("CloseOptionsButton").Parent);
        Assert.Equal("0", header.Attribute("Grid.Row")?.Value ?? "0");
        Assert.Equal("Wrap", Named("OptionsTitle").Attribute("TextWrapping")?.Value);
        Assert.Same(layout, viewport.Parent);
        Assert.Equal("1", viewport.Attribute("Grid.Row")?.Value);
        Assert.Same(viewport, Assert.Single(drawer.Descendants(), node => node.Name.LocalName == "ScrollViewer"));
        foreach (var name in new[] { "PlaybackSettings", "ChoiceRows", "ChoiceDescription", "AudioSyncSettings" })
            Assert.Contains(viewport, Named(name).Ancestors());
        Assert.Same(Named("PlaybackSettings").Parent, Named("AudioSyncSettings").Parent);
        foreach (var id in new[] { "AudioSyncButton", "AudioDelaySlider", "SaveDelayButton", "SetDelayDefaultButton", "FollowDefaultButton" })
        {
            Assert.Contains(viewport, Named(id).Ancestors());
            Assert.Equal("{StaticResource OrbitFieldLayer}", Named(id + "Focus").Attribute("Style")!.Value);
        }
        var slider = Named("AudioDelaySlider");
        // The nine-slice image has a natural height, even when transparent.
        // Constrain the slot just like the existing playback info action.
        foreach (var id in new[] { "AudioSyncButton", "SaveDelayButton", "SetDelayDefaultButton", "FollowDefaultButton", "InfoButton" })
        {
            var row = Named(id).Parent!;
            Assert.Same(row, Named(id + "Focus").Parent);
            var height = row.Elements().Single(e => e.Name.LocalName == "Grid.RowDefinitions")
                .Elements().Single().Attribute("Height");
            Assert.Equal("{StaticResource TvPlaybackFieldRowHeight}", height?.Value);
        }
        Assert.Equal(-AudioDelay.Limit, (int)slider.Attribute("Minimum")!);
        Assert.Equal(AudioDelay.Limit, (int)slider.Attribute("Maximum")!);
        Assert.Equal(AudioDelay.Step, (int)slider.Attribute("StepFrequency")!);
        // A shortcut is a sibling presentation, never a picker inside settings.
        Assert.Same(Named("PlaybackSettings").Parent, Named("ChoiceRows").Parent);
        foreach (var name in new[] { "RouteButton", "SourceButton", "AudioButton", "SubtitleButton", "MoreButton" })
            Assert.Equal("Option_OnClick", Named(name).Attribute("Click")!.Value);
        var close = Named("CloseOptionsButton");
        Assert.Equal("CloseOptions_OnClick", close.Attribute("Click")!.Value);
        Assert.Equal("False", close.Attribute("IsTabStop")!.Value);
        Assert.Equal("关闭", close.Attribute("AutomationProperties.Name")!.Value);
        Assert.Equal("Collapsed", Named("ChoiceRows").Attribute("Visibility")!.Value);
        Assert.Equal("Wrap", Named("ChoiceDescription").Attribute("TextWrapping")!.Value);
        Assert.Null(viewport.Attribute("Padding"));
        Assert.Equal("{StaticResource TvPlaybackMoreMenuPadding}", Named("MoreMenuPanel").Attribute("Padding")!.Value);
        var padding = Resource("TvPlaybackMoreMenuPadding").Value.Split(',').Select(int.Parse).ToArray();
        var margin = Resource("OrbitLayer").Elements().Single(e => e.Attribute("Property")?.Value == "Margin");
        var bleed = Math.Abs(int.Parse(margin.Attribute("Value")!.Value));
        Assert.True(padding[0] >= bleed && padding[2] >= bleed && padding[3] >= bleed);
        var firstControlMargin = Resource("TvPlaybackMoreMenuFocusMargin").Value.Split(',').Select(int.Parse).ToArray();
        Assert.True(padding[1] + firstControlMargin[1] >= bleed);
        foreach (var name in new[] { "ChoiceRows", "AudioSyncSettings" })
            Assert.Equal("{StaticResource TvPlaybackMoreMenuFocusMargin}", Named(name).Attribute("Margin")?.Value);
    }

    internal sealed record Row(Field Kind, bool Enabled = true, bool Selected = false, string? Key = null) : IPlaybackDrawerItem;

    internal static Row[] Settings(bool source = true, bool audio = true, bool subtitles = true, bool encoding = false) =>
        [new(Field.Source, source), new(Field.Audio, audio), new(Field.Subtitles, subtitles),
            new(Field.SubtitleEncoding, subtitles && encoding), new(Field.AudioSync), new(Field.Info)];

    [Theory]
    [InlineData(true, true, true, Field.Source)]
    [InlineData(false, true, true, Field.Audio)]
    [InlineData(false, false, true, Field.Subtitles)]
    [InlineData(false, false, false, Field.AudioSync)]
    public void More_focus_uses_first_available_control_without_expanding_it(bool source, bool audio, bool subtitles, Field first)
    {
        var rows = Settings(source, audio, subtitles);
        var index = PlaybackMoreDrawerFocusPolicy.Entry(rows);
        Assert.Equal(first, rows[index].Kind);
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, false)]
    public void Settings_skip_disabled_rows_and_reach_encoding_only_when_available(bool subtitles, bool encoding)
    {
        var rows = Settings(false, true, subtitles, encoding);
        var order = subtitles ? encoding ? new[] { 1, 2, 3, 4, 5 } : [1, 2, 4, 5] : [1, 4, 5];
        Assert.Equal(order[0], PlaybackMoreDrawerFocusPolicy.Move(0, Direction.Down, rows));
        for (var i = 0; i < order.Length; i++)
        {
            Assert.Equal(order[Math.Min(order.Length - 1, i + 1)], PlaybackMoreDrawerFocusPolicy.Move(order[i], Direction.Down, rows));
            Assert.Equal(order[Math.Max(0, i - 1)], PlaybackMoreDrawerFocusPolicy.Move(order[i], Direction.Up, rows));
        }
    }

    [Theory]
    [InlineData(true, false, Field.SaveDelay)]
    [InlineData(true, true, Field.SaveDelay)]
    [InlineData(false, true, Field.SetDelayDefault)]
    [InlineData(false, false, Field.AudioDelay)]
    public void PreviewOffersSourceSaveBeforeDefaultScopeAndBackRestoresSync(bool editing, bool custom, Field down)
    {
        Row[] rows = [new(Field.AudioDelay), new(Field.SaveDelay, editing),
            new(Field.SetDelayDefault, editing || custom), new(Field.FollowDefault, !editing && custom)];
        var first = PlaybackMoreDrawerFocusPolicy.Entry(rows);
        Assert.Equal(Field.AudioDelay, rows[first].Kind);
        var next = PlaybackMoreDrawerFocusPolicy.Move(first, Direction.Down, rows);
        Assert.Equal(down, rows[next].Kind);
        Assert.Equal(first, PlaybackMoreDrawerFocusPolicy.Move(next, Direction.Up, rows));
        if (editing)
            Assert.Equal(Field.SetDelayDefault, rows[PlaybackMoreDrawerFocusPolicy.Move(next, Direction.Down, rows)].Kind);
        if (custom && !editing)
            Assert.Equal(Field.FollowDefault, rows[PlaybackMoreDrawerFocusPolicy.Move(next, Direction.Down, rows)].Kind);
        var settings = Settings();
        settings[4] = settings[4] with { Key = nameof(Field.AudioSync) };
        Assert.Equal(4, PlaybackMoreDrawerFocusPolicy.Entry(settings, nameof(Field.AudioSync)));
    }

    [Theory]
    [InlineData(Target.Route, 2, 0)]
    [InlineData(Target.Route, 20, 19)]
    [InlineData(Target.Route, 20, 12)]
    [InlineData(Target.Source, 2, -1)]
    [InlineData(Target.Retry, 2, -1)]
    public void Choices_focus_the_current_route_or_safe_first_action_and_never_activate_on_entry(
        Target origin, int count, int selected)
    {
        var rows = Enumerable.Range(0, count).Select(i => new Row(Field.Choice, Selected:i == selected)).ToList();
        var expected = Math.Max(selected, 0);
        var nav = new PlaybackTransportNavigation();
        nav.OpenDrawer(origin);
        Assert.Equal(expected, PlaybackMoreDrawerFocusPolicy.Entry(rows));
        Assert.Equal(origin, nav.CloseDrawer(Target.Pause));
        Assert.Equal(expected, PlaybackMoreDrawerFocusPolicy.Move(null, Direction.Down, rows));
        for (var i = 0; i < count; i++)
        {
            Assert.Equal(Math.Max(0, i - 1), PlaybackMoreDrawerFocusPolicy.Move(i, Direction.Up, rows));
            Assert.Equal(Math.Min(count - 1, i + 1), PlaybackMoreDrawerFocusPolicy.Move(i, Direction.Down, rows));
        }
    }

    [Fact]
    public void Directory_Refresh_Preserves_Focus_By_Key_Independently_Of_The_New_Current_Route()
    {
        Row[] rows = [new(Field.Choice, Selected: true, Key: "b"),
            new(Field.Choice, Enabled: false, Key: "c"), new(Field.Choice, Key: "a")];
        Assert.Equal(2, PlaybackMoreDrawerFocusPolicy.Entry(rows, "a"));
        Assert.Equal(0, PlaybackMoreDrawerFocusPolicy.Entry(rows, "c"));
        Assert.Equal(0, PlaybackMoreDrawerFocusPolicy.Entry(rows, "removed"));
        Assert.Equal(0, PlaybackMoreDrawerFocusPolicy.Entry(rows));
    }

    [Fact]
    public void Closed_or_empty_lists_never_accept_stale_entry()
    {
        var navigation = new PlaybackTransportNavigation();
        navigation.OpenDrawer(Target.Route);
        int generation = navigation.DrawerGeneration;
        var empty = PlaybackMoreDrawerFocusPolicy.Entry([]);
        Assert.False(navigation.CanEnterDrawer(generation, false, null, empty));
        Assert.False(navigation.CanEnterDrawer(generation, false, 2, 0));
        Assert.True(navigation.CanEnterDrawer(generation, false, null, 2));
        Assert.Equal(Target.Route, navigation.CloseDrawer(Target.Pause));
        navigation.OpenDrawer(Target.Source);
        Assert.False(navigation.CanEnterDrawer(generation, false, null, 2));
        Assert.Equal(Target.Source, navigation.CloseDrawer(Target.Pause));
    }
}
