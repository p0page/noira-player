using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.Playback;
using Windows.UI.Core;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Field = NoiraPlayer.Core.Playback.PlaybackMoreDrawerFocusTarget;
using Target = NoiraPlayer.Core.Playback.PlaybackTransportFocusTarget;

namespace NoiraPlayer.App.Views;

public sealed partial class PlaybackPage
{
    private enum ChoicePage { Routes, Tracks, RouteSources, Confirmation, AudioSync, AudioDelayScope }

    private static DrawerChoice CancelChoice => new(AppLanguage.Text("取消", "Cancel"), () => Task.CompletedTask);
    private readonly PlaybackDrawer _drawer;
    private ChoicePage? _choicePage;
    private readonly Dictionary<Target, PlaybackTrackMenu> _trackMenus = new();

    private PlaybackDrawer CreateDrawer() => new()
    {
        Title = OptionsTitle,
        Description = ChoiceDescription,
        Viewport = MoreMenuViewport,
        Form = PlaybackSettings,
        ChoiceRows = ChoiceRows,
        ButtonTemplate = InfoButton,
        GlowTemplate = InfoButtonFocus,
        Activate = ActivateDrawerRowAsync,
        Fields =
        [
            new(Field.Source, SourceBox, SourceBoxFocus),
            new(Field.Audio, AudioStreamBox, AudioStreamBoxFocus),
            new(Field.Subtitles, SubtitleStreamBox, SubtitleStreamBoxFocus),
            new(Field.SubtitleEncoding, SubtitleEncodingBox, SubtitleEncodingBoxFocus),
            new(Field.AudioSync, AudioSyncButton, AudioSyncButtonFocus),
            new(Field.Info, InfoButton, InfoButtonFocus, Context:InfoPanel)
        ]
    };

    private void BindTrackMenu(ComboBox field, PlaybackTrackMenu menu)
    {
        _trackMenus.Add(menu.TargetButton, menu);
        foreach (var option in menu.Items) field.Items.Add(option);
        field.SelectedIndex = menu.SelectedIndex;
    }

    // Pointer and controller shortcuts use the same entry point. Only More
    // shows the form. A shortcut never opens or drives a hidden ComboBox.
    private void OpenPlaybackOptions(Target target)
    {
        if (_moreVisible || _leaving || !IsTransportTargetEnabled(target)) return;
        switch (target)
        {
            case Target.More: ShowOverlay(true); break;
            case Target.Route: ShowRoutes(); break;
            case Target.Source:
            case Target.Audio:
            case Target.Subtitles:
                if (CanEditTracks && (target != Target.Source || !OfferRenewal(target))) PresentTrackMenu(target);
                break;
        }
    }

    private void PresentTrackMenu(Target target)
    {
        if (!_trackMenus.TryGetValue(target, out var menu) || !menu.HasAlternative)
        {
            if (_choicePage == ChoicePage.Tracks) CloseMoreDrawer();
            return;
        }
        var title = target switch
        {
            Target.Source => SourceBoxLabel.Text,
            Target.Audio => AudioStreamBoxLabel.Text,
            Target.Subtitles => SubtitleStreamBoxLabel.Text,
            _ => throw new ArgumentOutOfRangeException(nameof(target))
        };
        ShowChoices(ChoicePage.Tracks, target, title,
            menu.Items.Select((option, index) => new DrawerChoice(option.Label,
                () => SelectShortcutAsync(menu, index), Selected: index == menu.SelectedIndex,
                Key: menu.Key(index))).ToArray());
    }

    private Task SelectShortcutAsync(PlaybackTrackMenu menu, int index)
    {
        var target = menu.TargetButton;
        if (!CanEditTracks || !_trackMenus.TryGetValue(target, out var current) || current != menu ||
            !IsTransportTargetEnabled(target) || index == menu.SelectedIndex) return Task.CompletedTask;
        var option = menu.Items[index];
        return target == Target.Source ? SelectSourceAsync(option) : SelectStreamAsync(target, option);
    }

    private void ShowChoices(ChoicePage page, Target origin, string title,
        DrawerChoice[] choices, string? description = null)
    {
        if (_leaving || choices.Length == 0) return;
        var key = _choicePage == page && _transportNavigation.DrawerOrigin == origin &&
            _drawer.FocusedIndex is { } i ? _drawer.Rows[i].Key : null;
        if (_moreVisible) DismissDrawer();
        _choicePage = page;
        _drawer.Present(title, choices, description);
        ShowOverlay(true, false, origin, key);
    }

    private Target DismissDrawer()
    {
        CancelAudioPreview();
        var origin = _transportNavigation.CloseDrawer(TransportFocus.GetDefaultTarget());
        MoreDrawer.Visibility = Visibility.Collapsed;
        InfoPanel.Visibility = Visibility.Collapsed;
        _infoVisible = false;
        _choicePage = null;
        _drawer.Reset();
        return origin;
    }

    private async Task ActivateDrawerRowAsync(int? index)
    {
        if (_leaving || !_moreVisible || index is not { } i || i < 0 || i >= _drawer.Rows.Count) return;
        if (_choicePage == ChoicePage.Tracks && !CanEditTracks) return;
        var row = _drawer.Rows[i];
        if (!row.Enabled) return;
        if (row.Control is ComboBox picker) picker.IsDropDownOpen = true;
        else if (row.Kind == Field.AudioSync) OpenAudioSync();
        else if (_choicePage == ChoicePage.AudioSync) ActivateAudioSync(row.Kind);
        else if (_choicePage == ChoicePage.AudioDelayScope && row.Choice != null) await row.Choice.Choose();
        else if (row.Kind == Field.Info) ToggleInfoPanel();
        else if (row.Choice != null)
        {
            CloseMoreDrawer();
            await row.Choice.Choose();
        }
    }

    private void FocusMoreDrawer(string? preferredKey)
    {
        var generation = _transportNavigation.DrawerGeneration;
        MoreDrawer.UpdateLayout();
        var first = PlaybackMoreDrawerFocusPolicy.Entry(_drawer.Rows, preferredKey);
        _drawer.Focus(first);
        if (_drawer.FocusedIndex.HasValue) return;
        _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
        {
            var index = PlaybackMoreDrawerFocusPolicy.Entry(_drawer.Rows, preferredKey);
            if (!_leaving && _transportNavigation.CanEnterDrawer(generation, _drawer.Editing, _drawer.FocusedIndex, index))
                _drawer.Focus(index);
        });
    }

    private void MoreMenuPanel_OnGotFocus(object sender, RoutedEventArgs e)
    {
        if (_moreVisible) _drawer.Highlight(_drawer.FocusedIndex);
    }
}
