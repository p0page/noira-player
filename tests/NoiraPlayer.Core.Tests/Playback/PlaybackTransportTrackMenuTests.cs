using System;
using System.Linq;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using Xunit;
using Target = NoiraPlayer.Core.Playback.PlaybackTransportFocusTarget;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackTransportTrackMenuTests
{
    [Fact]
    public void Source_shortcut_uses_the_same_selected_cut_as_settings_even_with_identical_labels()
    {
        var a = new EmbyMediaSource { Id = "a", Name = "Movie" };
        var b = new EmbyMediaSource { Id = "b", Name = "Movie" };
        var menu = PlaybackTrackMenu.Sources([a, b], "b", s => s.Name);
        Assert.True(menu.HasAlternative);
        Assert.Equal(Target.Source, menu.TargetButton);
        Assert.Equal("b", menu.Items[menu.SelectedIndex].SourceId);
        Assert.Equal(1, Focus(menu));
        Assert.NotEqual(menu.Key(0), menu.Key(1));

        var refreshed = PlaybackTrackMenu.Sources([b, a], "b", s => s.Name);
        Assert.Equal(0, refreshed.SelectedIndex);
        Assert.Equal(1, Focus(refreshed, menu.Key(0)));
        Assert.Equal(0, Focus(refreshed, "removed"));
        Assert.False(PlaybackTrackMenu.Sources([a], "a", s => s.Name).HasAlternative);
        var recovery = PlaybackTrackMenu.Sources([b], "missing", s => s.Name);
        Assert.True(recovery.HasAlternative);
        Assert.Equal(-1, recovery.SelectedIndex);
        Assert.Equal(0, Focus(recovery));
    }

    [Theory]
    [InlineData(Target.Audio, "Default", 7)]
    [InlineData(Target.Subtitles, "Off", 9)]
    public void Stream_shortcuts_share_the_available_tracks_and_do_not_carry_an_index_to_another_cut(
        Target target, string fallback, int selected)
    {
        var initial = Streams(target, "a", selected, fallback);
        Assert.Equal(target, initial.TargetButton);
        Assert.True(initial.HasAlternative);
        Assert.Equal(new int?[] { null, selected }, initial.Items.Select(t => t.StreamIndex));
        Assert.Equal(fallback, initial.Items[0].ToString());
        Assert.Equal(1, Focus(initial));
        var changed = Streams(target, "b", null, fallback);
        Assert.NotEqual(initial.Key(1), changed.Key(1));
        Assert.Equal(0, Focus(changed, initial.Key(1)));
        Assert.Equal(0, Streams(target, "b", 42, fallback).SelectedIndex);
    }

    [Fact]
    public void Default_or_off_alone_does_not_create_a_shortcut()
    {
        var source = new EmbyMediaSource { Id = "cut" };
        var descriptor = new PlaybackDescriptor("film", source, [source], 0);
        foreach (var target in new[] { Target.Audio, Target.Subtitles })
        {
            var menu = PlaybackTrackMenu.Streams(target, descriptor, "default", t => t.DisplayTitle);
            Assert.False(menu.HasAlternative);
            Assert.Null(Assert.Single(menu.Items).StreamIndex);
        }
        Assert.Throws<ArgumentOutOfRangeException>(() =>
            PlaybackTrackMenu.Streams(Target.More, descriptor, "default", t => t.DisplayTitle));
    }

    private static int Focus(PlaybackTrackMenu menu, string? key = null)
    {
        var rows = menu.Items.Select((_, index) => new PlaybackMoreDrawerFocusPolicyTests.Row(
            PlaybackMoreDrawerFocusTarget.Choice, Selected:index == menu.SelectedIndex, Key:menu.Key(index))).ToArray();
        return PlaybackMoreDrawerFocusPolicy.Entry(rows, key);
    }

    private static PlaybackTrackMenu Streams(Target target, string cut, int? selected, string fallback)
    {
        var source = new EmbyMediaSource { Id = cut };
        source.Streams.Add(new() { Kind = EmbyStreamKind.Audio, Index = 7 });
        source.Streams.Add(new() { Kind = EmbyStreamKind.Subtitle, Index = 8, IsExternal = true, IsTextSubtitleStream = false });
        source.Streams.Add(new() { Kind = EmbyStreamKind.Subtitle, Index = 9 });
        var descriptor = new PlaybackDescriptor("film", source, [source], 0, selected, selected);
        return PlaybackTrackMenu.Streams(target, descriptor, fallback, t => t.DisplayTitle);
    }
}
