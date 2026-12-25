using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using Windows.UI.Xaml;

namespace NoiraPlayer.App.Views;

public sealed partial class PlaybackPage
{
    private PlaybackDescriptor? _recoveryDescriptor;
    private PlaybackLaunchRequest? _recoveryAttempt;
    private IReadOnlyList<EmbyMediaSource> _recoverySources = Array.Empty<EmbyMediaSource>();
    private long? _recoveryPosition;
    private bool _playbackHadStarted;
    private bool _playbackRecoveryVisible;

    private bool CanRecoverItem => !_leaving && _launchRequest is { IsQualityRun: false, HasDirectStreamUrl: false };

    private void RememberOpenedPlayback()
    {
        if (_orchestrator.CurrentDescriptor is not { } descriptor) return;
        _recoveryDescriptor = descriptor;
        _recoverySources = descriptor.AvailableSources;
        _recoveryPosition = null;
        _recoveryAttempt = null;
        _playbackHadStarted = true;
    }

    private void UpdateRecoveryStatus(PlaybackState state)
    {
        var wasVisible = _playbackRecoveryVisible;
        _playbackRecoveryVisible = CanRecoverItem && state == PlaybackState.Failed;
        if (_playbackRecoveryVisible)
        {
            _recoveryPosition ??= _playbackHadStarted ? GetCurrentPositionTicks() : _launchRequest!.StartPositionTicks;
            if (_moreVisible) CloseMoreDrawer();
        }
        UpdateRetryButton();
        if (!wasVisible && RetryButton.IsEnabled && _overlayVisible)
            FocusTransportTarget(PlaybackTransportFocusTarget.Retry);
    }

    private void UpdateRetryButton()
    {
        RetryButton.Visibility = _playbackRecoveryVisible ? Visibility.Visible : Visibility.Collapsed;
        RetryButton.IsEnabled = _playbackRecoveryVisible && !_playback.Busy && !_leaving;
    }

    private PlaybackLaunchRequest CreateRecoveryRequest(string? sourceId = null)
    {
        var original = _launchRequest!;
        var preferred = sourceId ?? _recoveryAttempt?.MediaSourceId ??
            _recoveryDescriptor?.MediaSource.Id ?? original.MediaSourceId;
        var initial = _recoveryAttempt ?? original;
        var descriptor = _recoveryDescriptor?.MediaSource.Id == preferred ? _recoveryDescriptor : null;
        var audio = preferred == initial.MediaSourceId ? initial.AudioStreamIndex : null;
        var subtitles = preferred == initial.MediaSourceId || initial.SubtitleStreamIndex == -1
            ? initial.SubtitleStreamIndex : null;
        if (descriptor != null)
        {
            audio = descriptor.AudioStreamIndex;
            subtitles = descriptor.SubtitleStreamIndex ?? -1;
        }
        return new PlaybackLaunchRequest(original.ItemId, original.ItemName,
            _recoveryPosition ?? (_playbackHadStarted ? GetCurrentPositionTicks() : original.StartPositionTicks),
            preferred, original.RuntimeTicks, audioStreamIndex: audio, subtitleStreamIndex: subtitles,
            subtitleLanguage: original.SubtitleLanguage, playbackId: original.PlaybackId);
    }

    private async void Retry_OnClick(object sender, RoutedEventArgs args) => await RetryPlaybackAsync();

    private Task RetryPlaybackAsync(string? sourceId = null) => RunPlaybackCommandAsync(async () =>
    {
        if (!CanRecoverItem || !_playbackRecoveryVisible) return;
        if (_moreVisible) CloseMoreDrawer();
        _recoveryAttempt = CreateRecoveryRequest(sourceId);
        await StartLaunchRequestPlaybackAsync(_recoveryAttempt, recovery: true);
    });
}
