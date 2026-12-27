using System;
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.Playback;
using NoiraPlayer.Core.PlaybackQuality;
using Windows.UI.Xaml;

namespace NoiraPlayer.App.Views
{
    public sealed partial class PlaybackPage
    {
        // Neither the overlay timer (stopped while hidden) nor progress reports
        // should be kept alive to collect observations.
        private DispatcherTimer? _sampling;
        private int _sampleNumber;
        private long? _observedSeek;
        private (long?, double?) _lastPresentation;
        internal long ObservedOpen => _reports.ObservedOpen;

        private void ObserveOpen(long id, PlaybackDescriptor descriptor)
        {
            if (id == 0 || _session == null || PlaybackEvents.Current is not { } events) return;
            try
            {
                _reports.ObserveOpen(id);
                events.Open(id, _session, descriptor);
                _sampleNumber = 0;
                _observedSeek = null;
                _lastPresentation = default;
                if (_sampling == null)
                {
                    _sampling = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(PlaybackEvents.SamplePeriodMs) };
                    _sampling.Tick += ObservePlayback;
                }
                if (!_leaving) _sampling.Start();
            }
            catch (Exception) { /* Diagnostics cannot affect the active stream. */ }
        }

        private bool CanObservePlayback => !_leaving && !_suspended && !_playback.Busy && !_replacingRoute &&
            !_seekingTo.HasValue && !_seekGesture.HasPendingTarget && _hasPlaybackContext;

        private async void ObservePlayback(object? sender, object e)
        {
            if (!CanObservePlayback || _backend is not NativeDirectXPlaybackBackend native ||
                _orchestrator.CurrentDescriptor is not { } descriptor ||
                PlaybackEvents.Current is not { } events || ObservedOpen <= 0) return;
            try
            {
                var open = ObservedOpen;
                var generation = _playback.Generation;
                var state = _orchestrator.State;
                bool Current() => CanObservePlayback && ObservedOpen == open && _playback.Generation == generation &&
                    ReferenceEquals(descriptor, _orchestrator.CurrentDescriptor) && _orchestrator.State == state;
                var sample = await events.SampleAsync(open, native, _sampleNumber % 10 == 0, state, Current);
                if (sample == null || !Current()) return;
                var (metrics, display) = sample.Value;
                if (_sampleNumber++ % 10 == 0)
                {
                    if (display != null) ObservePipeline(metrics, display, line => events.Emit(open, line));
                    events.Emit(open, $"memory {Windows.System.MemoryManager.AppMemoryUsage} {Windows.System.MemoryManager.AppMemoryUsageLimit}");
                }

                // The demux target can be shifted to a preceding keyframe, or -1
                // on a cache hit. Observe the new presentation independently.
                var presentation = (metrics.FirstPresentedPositionTicks, metrics.SeekRecoveryDurationMs);
                if (_observedSeek != null && presentation != _lastPresentation &&
                    metrics.FirstPresentedPositionTicks >= 0 && metrics.SeekRecoveryDurationMs > 0)
                {
                    events.Emit(open, FormattableString.Invariant($"landing target={metrics.SeekDemuxTargetTicks} first={metrics.FirstPresentedPositionTicks} recovery={metrics.SeekRecoveryDurationMs:F1} driftP99={metrics.AudioVideoDriftMsP99:F1}"));
                    events.Emit(open, FormattableString.Invariant($"seek-timing hit={metrics.SeekPacketCacheHit} window={metrics.SeekPacketCacheWindowDurationTicks} lock={metrics.SeekLockWaitDurationMs:F1} quiesce={metrics.SeekQuiesceDurationMs:F1} reposition={metrics.SeekMediaRepositionDurationMs:F1} preroll={metrics.SeekPrerollRenderDurationMs:F1} execution={metrics.SeekExecutionDurationMs:F1}"));
                    _observedSeek = null;
                }
                if (_observedSeek == null && !_seekingTo.HasValue) _lastPresentation = presentation;
            }
            catch (Exception) { /* Missing data is a gap, never a playback failure. */ }
        }

        private static void ObservePipeline(PlaybackQualityMetricsSnapshot metrics, PlaybackDisplayStatus d, Action<string> emit)
        {
            if (d.RefreshRateHz > 0 && double.IsFinite(d.RefreshRateHz))
                emit(FormattableString.Invariant($"output-mode {d.RefreshRateHz:F3}"));
            emit(FormattableString.Invariant($"stream {metrics.ObservedVideoCodec} {metrics.ObservedVideoWidth}x{metrics.ObservedVideoHeight} {metrics.ObservedVideoFrameRate:F3} range={metrics.ObservedHdrKind} primaries={metrics.ObservedColorPrimaries} transfer={metrics.ObservedColorTransfer} dv={metrics.ObservedIsDolbyVision} profile={metrics.ObservedDolbyVisionProfile} compatibility={metrics.ObservedDolbyVisionCompatibilityId} hdr10base={metrics.ObservedHasHdr10BaseLayer}"));
            emit($"display status={d.HdrStatus} available={d.IsHdrDisplayAvailable} active={d.IsHdrOutputActive} tenBit={d.IsTenBitSwapChain} format={d.SwapChainFormat} swap={d.SwapChainColorSpace} input={d.VideoProcessorInputColorSpace} output={d.VideoProcessorOutputColorSpace} validated={d.IsVideoProcessorColorSpaceValidated}");
            if (d.VideoProcessorConversionStatus == "rgb-shader-scale")
                emit("rgb-shader-scale");
            else if (metrics.ObservedIsDolbyVision && metrics.ObservedDolbyVisionProfile == 5 &&
                d.IsHdrOutputActive && d.VideoProcessorConversionStatus != "validated")
                emit("dv5-conversion-failed");
        }

        private void ObserveClock(string action, PlaybackState expected)
        {
            try
            {
                if (_orchestrator.State == expected)
                    PlaybackEvents.Current?.Emit(ObservedOpen, action + " " + _backend.CurrentPositionTicks);
            }
            catch (Exception) { }
        }

        private void ObserveOpenFailure()
        {
            if (PlaybackEvents.Current is not { } events) return;
            // Preserve the reason without forwarding a native error that may contain a private URL.
            if (_lastPlaybackFailureMessage.Contains("Dolby Vision Profile 5 requires a compatible system video extension.", StringComparison.Ordinal))
                events.Emit(0, "dv5-extension-unavailable");
            else if (_lastPlaybackFailureMessage.Contains("Dolby Vision Profile 5 without HDR10 or HLG fallback is not supported by the native renderer.", StringComparison.Ordinal))
                events.Emit(0, "dv5-disabled");
            events.Emit(0, "open-failed");
        }

        private bool TryReadQualityRunMetrics(out PlaybackQualityMetricsSnapshot metrics)
        {
            metrics = new PlaybackQualityMetricsSnapshot();
            return _backend is IPlaybackQualityMetricsProvider provider &&
                provider.TryGetQualityMetrics(out metrics) &&
                metrics != null;
        }
    }
}
