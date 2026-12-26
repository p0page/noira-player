using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.Playback;
using Windows.UI.Core;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Automation;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Input;
using Windows.UI.Xaml.Media;
using Field = NoiraPlayer.Core.Playback.PlaybackMoreDrawerFocusTarget;

namespace NoiraPlayer.App.Views;

public sealed partial class PlaybackPage
{
    private enum ChoicePage { Routes, Sources, Confirmation }

    private sealed record DrawerRow(Field Kind, Control Control, Image Layer,
        Func<Task>? Choose = null, bool Selected = false, string? Key = null) : IPlaybackDrawerItem
    {
        public bool Enabled => Control.IsEnabled && Control.Visibility == Visibility.Visible;
    }

    private sealed record DrawerChoice(string Title, Func<Task> Choose, string? Detail = null,
        bool Selected = false, string? Key = null);
    private static DrawerChoice CancelChoice => new(AppLanguage.Text("取消", "Cancel"), () => Task.CompletedTask);

    private readonly List<DrawerRow> _fields;
    private readonly List<DrawerRow> _choices = new();
    private ChoicePage? _choicePage;
    private List<DrawerRow> DrawerRows => _choices.Count == 0 ? _fields : _choices;

    private List<DrawerRow> CreateSettingsRows() =>
    [
        new(Field.Source, SourceBox, SourceBoxFocus),
        new(Field.Audio, AudioStreamBox, AudioStreamBoxFocus),
        new(Field.Subtitles, SubtitleStreamBox, SubtitleStreamBoxFocus),
        new(Field.SubtitleEncoding, SubtitleEncodingBox, SubtitleEncodingBoxFocus),
        new(Field.Info, InfoButton, InfoButtonFocus)
    ];

    private void ShowChoices(ChoicePage page, PlaybackTransportFocusTarget origin, string title,
        DrawerChoice[] choices, string? description = null)
    {
        if (_leaving || choices.Length == 0) return;
        // Replacing drawer content invalidates queued focus and click events.
        var key = _choicePage == page && FocusedDrawerIndex() is { } i ? DrawerRows[i].Key : null;
        if (_moreVisible) DismissDrawer();
        _choicePage = page;
        OptionsTitle.Text = title;
        PlaybackSettings.Visibility = Visibility.Collapsed;
        ChoiceDescription.Text = description ?? "";
        ChoiceDescription.Visibility = description == null ? Visibility.Collapsed : Visibility.Visible;
        ChoiceRows.Visibility = Visibility.Visible;
        foreach (var item in choices) AddChoice(item);
        ShowOverlay(true, false, origin, key);
    }

    private void AddChoice(DrawerChoice choice)
    {
        var text = new StackPanel { Spacing = 2 };
        // The tail can be the only difference between two cuts or two routes.
        text.Children.Add(new TextBlock { Text = choice.Title, FontSize = InfoButton.FontSize,
            TextWrapping = TextWrapping.Wrap });
        if (choice.Detail != null)
            text.Children.Add(new TextBlock { Text = choice.Detail, FontSize = InfoBlock.FontSize,
                Foreground = ChoiceDescription.Foreground, TextWrapping = TextWrapping.Wrap });
        var content = new Grid { ColumnSpacing = 12 };
        content.ColumnDefinitions.Add(new ColumnDefinition());
        content.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        content.Children.Add(text);
        if (choice.Selected)
        {
            var mark = new SymbolIcon(Symbol.Accept);
            Grid.SetColumn(mark, 1);
            content.Children.Add(mark);
        }

        // The same field style and glow as the settings rows, with room to wrap.
        var layer = new Image { Style = InfoButtonFocus.Style };
        var button = new Button { Style = InfoButton.Style, Content = content };
        var name = choice.Title + (choice.Selected ? AppLanguage.Text("，当前线路", ", current route") : "") +
            (choice.Detail == null ? "" : " " + choice.Detail);
        AutomationProperties.SetName(button, name);
        ToolTipService.SetToolTip(button, name);
        button.Click += Choice_OnClick;
        var row = new Grid { MinHeight = choice.Detail == null ? 54 : 74 };
        row.Children.Add(layer);
        row.Children.Add(button);
        ChoiceRows.Children.Add(row);
        _choices.Add(new(Field.Choice, button, layer, choice.Choose, choice.Selected, choice.Key));
    }

    private async void Choice_OnClick(object sender, RoutedEventArgs args)
    {
        var row = _choices.FindIndex(item => ReferenceEquals(sender, item.Control));
        if (row >= 0) await ActivateDrawerRowAsync(row);
    }

    private PlaybackTransportFocusTarget DismissDrawer()
    {
        var origin = _transportNavigation.CloseDrawer(TransportFocus.GetDefaultTarget());
        UpdateMoreDrawerFocusVisuals(null);
        MoreDrawer.Visibility = Visibility.Collapsed;
        InfoPanel.Visibility = Visibility.Collapsed;
        _infoVisible = false;
        if (_choices.Count > 0)
        {
            foreach (var row in _choices) ((Button)row.Control).Click -= Choice_OnClick;
            _choices.Clear();
            _choicePage = null;
            ChoiceRows.Children.Clear();
            ChoiceRows.Visibility = ChoiceDescription.Visibility = Visibility.Collapsed;
            ChoiceDescription.Text = "";
            PlaybackSettings.Visibility = Visibility.Visible;
            OptionsTitle.Text = AppLanguage.Text("播放选项", "Playback options");
        }
        return origin;
    }

    private int? FocusedDrawerIndex()
    {
        if (!_moreVisible || IsAnyMoreDrawerComboBoxOpen()) return null;
        var focused = FocusManager.GetFocusedElement();
        var index = DrawerRows.FindIndex(row => ReferenceEquals(focused, row.Control));
        return index >= 0 ? index : null;
    }

    private async Task ActivateDrawerRowAsync(int? index)
    {
        if (_leaving || !_moreVisible || index is not { } i || i < 0 || i >= DrawerRows.Count) return;
        var row = DrawerRows[i];
        if (!row.Enabled) return;
        if (row.Control is ComboBox picker) picker.IsDropDownOpen = true;
        else if (row.Kind == Field.Info) ToggleInfoPanel();
        else if (row.Choose != null)
        {
            CloseMoreDrawer();
            await row.Choose();
        }
    }

    private void FocusMoreDrawer(string? preferredKey)
    {
        var generation = _transportNavigation.DrawerGeneration;
        // XAML must arrange a freshly revealed picker before its popup can own input.
        MoreDrawer.UpdateLayout();
        if (_choicePage != null)
        {
            // Dynamic rows are already arranged. Bind focus to the logical
            // choice before a key can be delivered to a different row.
            FocusDrawerRow(PlaybackMoreDrawerFocusPolicy.Entry(
                _transportNavigation.DrawerOrigin, DrawerRows, preferredKey).Index);
            if (FocusedDrawerIndex().HasValue) return;
        }
        _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
        {
            var (index, activate) = PlaybackMoreDrawerFocusPolicy.Entry(_transportNavigation.DrawerOrigin, DrawerRows, preferredKey);
            var focused = FocusedDrawerIndex();
            if (_leaving || !_transportNavigation.CanEnterDrawer(generation, IsAnyMoreDrawerComboBoxOpen(), focused, index))
                return;
            if (focused != index) FocusDrawerRow(index);
            if (activate && FocusedDrawerIndex() == index && DrawerRows[index].Control is ComboBox picker)
                picker.IsDropDownOpen = true;
#if DEBUG
            if (HarnessSession.Controls)
            {
                HarnessSession.Mark($"picker-entry {generation} {DrawerRows[index].Kind} {focused} {activate} {SourceBox.ActualWidth}");
                if (activate) HarnessSession.Mark("picker-expanded " + IsAnyMoreDrawerComboBoxOpen());
            }
#endif
        });
    }

    private void FocusDrawerRow(int index)
    {
        if (!_moreVisible || index < 0 || index >= DrawerRows.Count || !DrawerRows[index].Enabled) return;
        var control = DrawerRows[index].Control;
        if (!control.Focus(FocusState.Keyboard)) control.Focus(FocusState.Programmatic);
        UpdateMoreDrawerFocusVisuals(FocusedDrawerIndex());
    }

    private void MoreMenuPanel_OnGotFocus(object sender, RoutedEventArgs e)
    {
        if (_moreVisible) UpdateMoreDrawerFocusVisuals(FocusedDrawerIndex());
    }

    private void UpdateMoreDrawerFocusVisuals(int? focused)
    {
        if (focused.HasValue) QueueDrawerReveal();
        for (var i = 0; i < DrawerRows.Count; i++)
        {
            var row = DrawerRows[i];
            row.Layer.Opacity = i == focused ? 1 : 0;
            row.Control.Background = (Brush)Application.Current.Resources[
                i == focused ? "AppTransparentBrush" : "PlaybackActionBrush"];
        }
    }
}
