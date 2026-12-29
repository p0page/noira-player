using System;
using System.Threading.Tasks;
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Automation;
using Windows.UI.Xaml.Controls.Primitives;
using Field = NoiraPlayer.Core.Playback.PlaybackMoreDrawerFocusTarget;
using static NoiraPlayer.App.Services.AppLanguage;

namespace NoiraPlayer.App.Views;

public sealed partial class PlaybackPage
{
    private string? _delayKey;
    private AudioDelaySelection _delay;
    private int? _previewMs;
    private bool _delayHdr;
    private bool _updatingDelay;
    private string DelayMode => _delayHdr ? "HDR" : "SDR";
    private string InheritedLabel => Text($"跟随 {DelayMode} 默认值", $"{DelayMode} default");

    private static string DelayLabel(int ms) => ms switch
    {
        < 0 => Text($"声音提前 {-ms}\u00a0ms", $"Audio earlier by {-ms}\u00a0ms"),
        > 0 => Text($"声音延后 {ms}\u00a0ms", $"Audio later by {ms}\u00a0ms"),
        _ => "0\u00a0ms"
    };

    private AudioDelay ResolveAudioDelay(string item, string source)
    {
        try
        {
            var session = _openingRoute?.Session ?? _session;
            return session == null ? _playbackPreferences.ReadAudioDefaults() :
                _playbackPreferences.ReadAudioDelay(MediaPreferenceKey.AudioDelay(session, item, source)).Effective;
        }
        catch (Exception error)
        {
            PlaybackDiagnosticsLog.WriteLine("Audio delay read failed " + error.GetType().Name);
            return default;
        }
    }

    private string? ActiveDelayKey() =>
        !_leaving && _nativeEngine != null && _hasPlaybackContext && _opening == null &&
        !_replacingRoute && _session != null && _orchestrator.CurrentDescriptor is { } current
            ? MediaPreferenceKey.AudioDelay(_session, current.ItemId, current.MediaSource.Id) : null;

    private void RefreshAudioSyncEntry()
    {
        if (_choicePage != null) return;
        try
        {
            _delayKey = ActiveDelayKey();
            if (_delayKey != null)
            {
                _delay = _playbackPreferences.ReadAudioDelay(_delayKey);
                _delayHdr = _nativeEngine!.DisplayStatus.IsHdrOutputActive;
                var scope = _delay.SourceMs.HasValue ? Text("仅此片源", "This version") : InheritedLabel;
                AudioSyncSummary.Text = scope + " · " + DelayLabel(_delay.Effective.For(_delayHdr));
                AutomationProperties.SetName(AudioSyncButton, AudioSyncLabel.Text + " " + AudioSyncSummary.Text);
            }
        }
        catch (Exception error)
        {
            _delayKey = null;
            PlaybackDiagnosticsLog.WriteLine("Audio sync unavailable " + error.GetType().Name);
        }
        AudioSyncButton.IsEnabled = _delayKey != null;
        AudioSyncRow.Visibility = _delayKey != null ? Visibility.Visible : Visibility.Collapsed;
    }

    private void OpenAudioSync()
    {
        RefreshAudioSyncEntry();
        if (_delayKey == null || _playback.Busy) return;
        InfoPanel.Visibility = Visibility.Collapsed;
        _infoVisible = false;
        ShowAudioDelay();
    }

    private void ShowAudioDelay(Field focus = Field.AudioDelay)
    {
        _drawer.Reset();
        _choicePage = ChoicePage.AudioSync;
        _drawer.PresentForm(AudioSyncLabel.Text, AudioSyncSettings,
        [
            new(Field.AudioDelay, AudioDelaySlider, AudioDelaySliderFocus, Surface: DelaySurface),
            new(Field.SaveDelay, SaveDelayButton, SaveDelayButtonFocus),
            new(Field.SetDelayDefault, SetDelayDefaultButton, SetDelayDefaultButtonFocus),
            new(Field.FollowDefault, FollowDefaultButton, FollowDefaultButtonFocus)
        ]);
        UpdateDelayControls();
        FocusMoreDrawer(focus.ToString());
    }

    private void UpdateDelayControls()
    {
        var ms = _previewMs ?? _delay.Effective.For(_delayHdr);
        var editing = _previewMs.HasValue;
        var custom = _delay.SourceMs.HasValue;
        var label = editing ? Text($"正在试听 · {DelayMode}", $"Preview · {DelayMode}") :
            custom ? Text($"仅此片源 · {DelayMode}", $"This version · {DelayMode}") : InheritedLabel;
        ChoiceDescription.Text = label + (editing ? Text("　A 保存　B 取消", "    A Save    B Cancel") :
            Text("　左右调整 5 ms", "    Left / Right to adjust by 5 ms"));
        ChoiceDescription.Visibility = Visibility.Visible;
        AudioDelayValue.Text = DelayLabel(ms);
        AutomationProperties.SetName(AudioDelaySlider, AudioSyncLabel.Text + " " + AudioDelayValue.Text);
        AutomationProperties.SetHelpText(AudioDelaySlider, ChoiceDescription.Text);
        DelayBefore.Width = new GridLength(AudioDelay.Limit + ms, GridUnitType.Star);
        DelayAfter.Width = new GridLength(AudioDelay.Limit - ms, GridUnitType.Star);
        _updatingDelay = true;
        try { AudioDelaySlider.Value = ms; }
        finally { _updatingDelay = false; }
        FollowDefaultLabel.Text = Text($"恢复跟随 {DelayMode} 默认值", $"Use {DelayMode} default") +
            " · " + DelayLabel(_delay.Defaults.For(_delayHdr));
        SaveDelayButton.IsEnabled = editing;
        SaveDelayRow.Visibility = editing ? Visibility.Visible : Visibility.Collapsed;
        SetDelayDefaultButton.IsEnabled = editing || custom;
        SetDelayDefaultRow.Visibility = editing || custom ? Visibility.Visible : Visibility.Collapsed;
        FollowDefaultButton.IsEnabled = custom && !editing;
        FollowDefaultRow.Visibility = custom && !editing ? Visibility.Visible : Visibility.Collapsed;
    }

    private void AudioDelaySlider_OnValueChanged(object sender, RangeBaseValueChangedEventArgs e)
    {
        if (_choicePage != ChoicePage.AudioSync || _updatingDelay) return;
        PreviewAudioDelay((int)Math.Round(e.NewValue / AudioDelay.Step) * AudioDelay.Step);
    }

    private void PreviewAudioDelay(int ms)
    {
        if (!AudioDelay.Valid(ms) || ms == (_previewMs ?? _delay.Effective.For(_delayHdr))) return;
        if (!IsCurrentDelayEditor()) { CloseMoreDrawer(); return; }
        _previewMs = ms;
        _nativeEngine?.SetAudioDelay(_delay.Effective.Set(_delayHdr, ms));
        UpdateDelayControls();
        if (_drawer.FocusedIndex != 0) _drawer.Focus(0);
    }

    private void CancelAudioPreview()
    {
        if (_previewMs == null) return;
        _previewMs = null;
        if (_delayKey != null && _delayKey == ActiveDelayKey())
            _nativeEngine?.SetAudioDelay(_delay.Effective);
    }

    private void AudioSync_OnClick(object sender, RoutedEventArgs args)
    {
        if (!_moreVisible || _leaving) return;
        foreach (var row in _drawer.Rows)
        {
            if (!ReferenceEquals(row.Control, sender) || !row.Enabled) continue;
            if (row.Kind == Field.AudioSync) OpenAudioSync();
            else ActivateAudioSync(row.Kind);
            return;
        }
    }

    private void ActivateAudioSync(Field field)
    {
        switch (field)
        {
            case Field.AudioDelay:
            case Field.SaveDelay:
                if (_previewMs is int ms) SaveDelay(key => _playbackPreferences.SaveSourceDelay(key, ms));
                break;
            case Field.FollowDefault:
                SaveDelay(key => _playbackPreferences.SaveSourceDelay(key, null));
                break;
            case Field.SetDelayDefault:
                ShowDelayScope();
                break;
        }
    }

    private void ShowDelayScope()
    {
        var other = _delayHdr ? "SDR" : "HDR";
        var previous = DelayLabel(_delay.Defaults.For(!_delayHdr));
        if (!IsCurrentDelayEditor()) { CloseMoreDrawer(); return; }
        var ms = _previewMs ?? _delay.SourceMs;
        if (!ms.HasValue) return;
        var next = DelayLabel(ms.Value);
        DrawerChoice Option(bool both, string title, string detail) => new(title, () =>
        {
            SaveDelay(key => _playbackPreferences.PromoteSourceDelay(key, ms.Value, _delayHdr, both));
            return Task.CompletedTask;
        }, detail);

        _drawer.Reset();
        _choicePage = ChoicePage.AudioDelayScope;
        _drawer.Present(Text("设为默认值", "Set as default"),
        [
            Option(false, Text($"仅 {DelayMode} 影片", $"{DelayMode} only"),
                Text($"{next}，{other} 不变（{previous}）", $"{next}. Keep {other} unchanged ({previous.ToLowerInvariant()}).")),
            Option(true, Text("所有影片（SDR 和 HDR）", "All videos (SDR and HDR)"),
                Text($"同时更改两个默认值 · {next}", $"Replace both defaults · {next}"))
        ], Text("此片源将跟随默认值，其他单独设置的片源不变。",
            "This version will follow the default. Other custom settings stay unchanged."));
        FocusMoreDrawer(null);
    }

    private bool IsCurrentDelayEditor() => _delayKey != null && _delayKey == ActiveDelayKey() &&
        _nativeEngine!.DisplayStatus.IsHdrOutputActive == _delayHdr;

    private void SaveDelay(Func<string, AudioDelaySelection> save)
    {
        if (!IsCurrentDelayEditor()) { CloseMoreDrawer(); return; }
        try { _delay = save(_delayKey!); }
        catch (Exception error)
        {
            PlaybackDiagnosticsLog.WriteLine("Audio delay save failed " + error.GetType().Name);
            ChoiceDescription.Text = Text("无法保存，请重试或返回。", "Couldn’t save. Try again or go back.");
            return;
        }
        _previewMs = null;
        _nativeEngine?.SetAudioDelay(_delay.Effective);
        ShowAudioDelay();
    }

    private void BackFromDrawer()
    {
        if (_choicePage == ChoicePage.AudioDelayScope) ShowAudioDelay(Field.SetDelayDefault);
        else if (_choicePage != ChoicePage.AudioSync) CloseMoreDrawer();
        else if (_previewMs != null)
        {
            CancelAudioPreview();
            UpdateDelayControls();
            _drawer.Focus(0);
        }
        else
        {
            _drawer.Reset();
            _choicePage = null;
            RefreshAudioSyncEntry();
            FocusMoreDrawer(Field.AudioSync.ToString());
        }
    }
}
