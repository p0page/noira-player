using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.Playback;
using Windows.Foundation;
using Windows.UI.Core;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Automation;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Input;
using Windows.UI.Xaml.Media;
using Field = NoiraPlayer.Core.Playback.PlaybackMoreDrawerFocusTarget;

namespace NoiraPlayer.App.Views;

internal sealed record DrawerChoice(string Title, Func<Task> Choose, string? Detail = null,
    bool Selected = false, string? Key = null);

internal sealed record DrawerRow(Field Kind, Control Control, Image Layer,
    DrawerChoice? Choice = null, FrameworkElement? Context = null, Border? Surface = null) : IPlaybackDrawerItem
{
    public bool Enabled => Control.IsEnabled && Control.Visibility == Visibility.Visible;
    public bool Selected => Choice?.Selected == true;
    public string? Key => Choice != null ? Choice.Key : Kind.ToString();
}

// The nine-slice Orbit image has a natural size even at opacity zero.
// Only the button (including wrapped text) determines the row's size.
internal sealed partial class DrawerChoiceRow : Panel
{
    private readonly Button _button;
    private readonly Image _glow;

    public DrawerChoiceRow(Button button, Image glow)
    {
        _button = button;
        _glow = glow;
        Children.Add(glow);
        Children.Add(button);
    }

    protected override Size MeasureOverride(Size availableSize)
    {
        _button.Measure(availableSize);
        var size = _button.DesiredSize;
        _glow.Measure(size);
        return size;
    }

    protected override Size ArrangeOverride(Size finalSize)
    {
        var slot = new Rect(default, finalSize);
        _glow.Arrange(slot);
        _button.Arrange(slot);
        return finalSize;
    }
}

// Presenter for the single fitted XAML surface. The caller supplies a form or
// a list of actions. It never sets dimensions or manipulates the other page.
internal sealed class PlaybackDrawer
{
    internal required ScrollViewer Viewport { get; init; }
    internal required TextBlock Title { get; init; }
    internal required TextBlock Description { get; init; }
    internal required StackPanel ChoiceRows { get; init; }
    internal required FrameworkElement Form { get; init; }
    internal required DrawerRow[] Fields { get; init; }
    internal required Func<int?, Task> Activate { get; init; }
    internal required Button ButtonTemplate { get; init; }
    internal required Image GlowTemplate { get; init; }
    private readonly List<DrawerRow> _choices = new();
    private FrameworkElement? _subForm;
    private DrawerRow[]? _subFields;
    private bool _revealQueued;
    internal IReadOnlyList<DrawerRow> Rows => _choices.Count == 0 ? _subFields ?? Fields : _choices;
    internal bool Editing => Fields.Any(row => row.Control is ComboBox { IsDropDownOpen: true });
    internal int? FocusedIndex
    {
        get
        {
            if (Editing) return null;
            var focused = FocusManager.GetFocusedElement();
            for (var i = 0; i < Rows.Count; i++)
                if (ReferenceEquals(focused, Rows[i].Control)) return i;
            return null;
        }
    }

    internal void PresentForm(string title, FrameworkElement form, DrawerRow[] rows)
    {
        Title.Text = title;
        Form.Visibility = Visibility.Collapsed;
        _subForm = form;
        _subFields = rows;
        form.Visibility = Visibility.Visible;
    }

    internal void Present(string title, DrawerChoice[] choices, string? description)
    {
        Title.Text = title;
        Form.Visibility = Visibility.Collapsed;
        Description.Text = description ?? "";
        Description.Visibility = description == null ? Visibility.Collapsed : Visibility.Visible;
        ChoiceRows.Visibility = Visibility.Visible;
        foreach (var choice in choices) AddChoice(choice);
    }

    internal void Reset()
    {
        Highlight(null);
        if (_choices.Count == 0 && _subForm == null) return;
        if (_subForm != null) _subForm.Visibility = Visibility.Collapsed;
        _subForm = null;
        _subFields = null;
        foreach (var row in _choices) ((Button)row.Control).Click -= Choice_OnClick;
        _choices.Clear();
        ChoiceRows.Children.Clear();
        ChoiceRows.Visibility = Description.Visibility = Visibility.Collapsed;
        Description.Text = "";
        Form.Visibility = Visibility.Visible;
        Title.Text = AppLanguage.Text("播放选项", "Playback options");
    }

    private void AddChoice(DrawerChoice choice)
    {
        var text = new StackPanel { Spacing = 2 };
        // The tail can be the only difference between two cuts or two routes.
        text.Children.Add(new TextBlock { Text = choice.Title, FontSize = ButtonTemplate.FontSize,
            TextWrapping = TextWrapping.Wrap });
        if (choice.Detail != null)
            text.Children.Add(new TextBlock { Text = choice.Detail, FontSize = Description.FontSize,
                Foreground = Description.Foreground, TextWrapping = TextWrapping.Wrap });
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

        // Use typed XAML references. Untyped resource lookups can fail to
        // project Style under NativeAOT.
        var layer = new Image { Style = GlowTemplate.Style };
        var button = new Button
        {
            Style = ButtonTemplate.Style,
            Content = content,
            MinHeight = choice.Detail == null ? 54 : 74
        };
        var name = choice.Title + (choice.Selected ? AppLanguage.Text("，当前选项", ", current selection") : "") +
            (choice.Detail == null ? "" : " " + choice.Detail);
        AutomationProperties.SetName(button, name);
        ToolTipService.SetToolTip(button, name);
        button.Click += Choice_OnClick;
        ChoiceRows.Children.Add(new DrawerChoiceRow(button, layer));
        _choices.Add(new(Field.Choice, button, layer, choice));
    }

    private async void Choice_OnClick(object sender, RoutedEventArgs args)
    {
        var row = _choices.FindIndex(item => ReferenceEquals(sender, item.Control));
        if (row >= 0) await Activate(row);
    }

    internal void Move(PlaybackMoreDrawerFocusDirection direction)
    {
        var current = FocusedIndex;
        if (current is { } i && Rows[i].Context is { Visibility: Visibility.Visible } extra)
        {
            var top = Rows[i].Layer.TransformToVisual(Viewport).TransformPoint(default).Y;
            var end = extra.TransformToVisual(Viewport).TransformPoint(default).Y + extra.ActualHeight;
            if (PlaybackOverlayLayout.PageDrawerContext(Viewport.VerticalOffset, Viewport.ScrollableHeight,
                Viewport.ActualHeight, top, end, direction) is { } offset)
            {
                ScrollTo(offset);
                return;
            }
        }
        Focus(PlaybackMoreDrawerFocusPolicy.Move(current, direction, Rows));
    }

    internal void Focus(int index)
    {
        if (index < 0 || index >= Rows.Count || !Rows[index].Enabled) return;
        var control = Rows[index].Control;
        if (!control.Focus(FocusState.Keyboard)) control.Focus(FocusState.Programmatic);
        Highlight(FocusedIndex);
    }

    internal void Highlight(int? focused)
    {
        if (focused.HasValue) QueueReveal();
        for (var i = 0; i < Rows.Count; i++)
        {
            var row = Rows[i];
            row.Layer.Opacity = i == focused ? 1 : 0;
            var background = (Brush)Application.Current.Resources[
                i == focused ? "AppTransparentBrush" : "PlaybackActionBrush"];
            if (row.Surface != null) row.Surface.Background = background;
            else row.Control.Background = background;
        }
    }

    internal void QueueReveal()
    {
        if (_revealQueued) return;
        _revealQueued = true;
        _ = Viewport.Dispatcher.RunAsync(CoreDispatcherPriority.Low, () =>
        {
            _revealQueued = false;
            // XAML can scroll or move focus during layout. Resolve the current
            // row here, including its Orbit glow, never a captured old choice.
            if (!Viewport.IsLoaded || FocusedIndex is not { } index) return;
            var field = Rows[index];
            if (field.Control.Parent is not FrameworkElement row) return;
            var rowTop = row.TransformToVisual(Viewport).TransformPoint(default).Y;
            var glowTop = field.Layer.TransformToVisual(Viewport).TransformPoint(default).Y;
            var top = Math.Min(rowTop, glowTop);
            var bottom = Math.Max(rowTop + row.ActualHeight, glowTop + field.Layer.ActualHeight);
            var context = field.Context is { Visibility: Visibility.Visible } extra
                ? Math.Max(bottom, extra.TransformToVisual(Viewport).TransformPoint(default).Y + extra.ActualHeight)
                : bottom;
            var offset = PlaybackOverlayLayout.DrawerOffset(Viewport.VerticalOffset, Viewport.ScrollableHeight,
                Viewport.ActualHeight, top, bottom, context);
            ScrollTo(offset);
        });
    }

    private void ScrollTo(double offset)
    {
        if (Math.Abs(offset - Viewport.VerticalOffset) >= .5)
            Viewport.ChangeView(null, offset, null, true);
    }
}
