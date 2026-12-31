using System;
using System.Collections.Generic;

namespace NoiraPlayer.Core.PlaybackQuality
{
    internal static class PlaybackQualityFacts
    {
        internal static bool IsVideoOnly(PlaybackQualityReport report)
        {
            var tracks = report.Tracks;
            return (tracks.VideoTrackCount > 0 || tracks.Video.Count > 0) &&
                tracks.AudioTrackCount <= 0 && tracks.Audio.Count == 0;
        }

        internal static bool IsExpectedUnsupportedSource(PlaybackQualityExpected? expected) =>
            expected?.IsDirectPlayable == false || expected?.HdrKind == "DolbyVisionUnsupported";

        internal static double? SeekErrorMs(PlaybackQualityPosition position)
        {
            if (position.SeekPositionErrorMs.HasValue)
                return Math.Abs(position.SeekPositionErrorMs.Value);

            if (position.SeekTargetPositionTicks.HasValue && position.ActualPositionTicks.HasValue)
            {
                // Subtract in a wider type, including for opposite-signed Int64 timestamps.
                var ticks = (decimal)position.ActualPositionTicks.Value - position.SeekTargetPositionTicks.Value;
                return (double)(Math.Abs(ticks) / TimeSpan.TicksPerMillisecond);
            }

            return null;
        }

        internal static bool RequiresSeekEvidence(PlaybackQualityReport report) =>
            report.Position.SeekTargetPositionTicks.HasValue &&
            report.Execution != null &&
            PlaybackQualityEvidenceLevel.MeetsMinimum(
                report.Execution.EvidenceLevel,
                PlaybackQualityEvidenceLevel.NativePlayback);

        internal static IEnumerable<string> MissingSeekEvidence(PlaybackQualityReport report)
        {
            if (report.Source.DurationTicks <= 0)
                yield return "source.durationTicks";
            if (!report.Source.ContainerStartTimeTicks.HasValue)
                yield return "source.containerStartTimeTicks";
            if (!report.Source.VideoStreamStartTimeTicks.HasValue)
                yield return "source.videoStreamStartTimeTicks";
            if (!report.Position.SeekDemuxTargetTicks.HasValue)
                yield return "position.seekDemuxTargetTicks";
            if (!report.Position.FirstPresentedPositionTicks.HasValue)
                yield return "position.firstPresentedPositionTicks";
            if (!report.Position.PostSeekPositionTicks.HasValue)
                yield return "position.postSeekPositionTicks";
            if (!report.Position.PostSeekAdvanced.HasValue)
                yield return "position.postSeekAdvanced";
            if (!report.Position.SeekOperationDurationMs.HasValue)
                yield return "position.seekOperationDurationMs";
            if (!report.Position.SeekRecoveryDurationMs.HasValue)
                yield return "position.seekRecoveryDurationMs";
            if (!report.Position.SeekLockWaitDurationMs.HasValue)
                yield return "position.seekLockWaitDurationMs";
            if (!report.Position.SeekExecutionDurationMs.HasValue)
                yield return "position.seekExecutionDurationMs";
            if (!report.Position.SeekQuiesceDurationMs.HasValue)
                yield return "position.seekQuiesceDurationMs";
            if (!report.Position.SeekReplayPreparationDurationMs.HasValue)
                yield return "position.seekReplayPreparationDurationMs";
            if (!report.Position.SeekStateResetDurationMs.HasValue)
                yield return "position.seekStateResetDurationMs";
            if (!report.Position.SeekMediaRepositionDurationMs.HasValue)
                yield return "position.seekMediaRepositionDurationMs";
            if (!report.Position.SeekDependentDecoderFlushDurationMs.HasValue)
                yield return "position.seekDependentDecoderFlushDurationMs";
            if (!report.Position.SeekPrerollRenderDurationMs.HasValue)
                yield return "position.seekPrerollRenderDurationMs";
            if (!report.Position.SeekWorkerRestartDurationMs.HasValue)
                yield return "position.seekWorkerRestartDurationMs";
            if (!report.Position.SeekPacketCacheEnabled.HasValue)
                yield return "position.seekPacketCacheEnabled";
            if (!report.Position.SeekPacketCacheHit.HasValue)
                yield return "position.seekPacketCacheHit";
            if (!report.Position.SeekPacketCachePacketCount.HasValue)
                yield return "position.seekPacketCachePacketCount";
            if (!report.Position.SeekPacketCacheBytes.HasValue)
                yield return "position.seekPacketCacheBytes";
            if (!report.Position.SeekPacketCacheWindowDurationTicks.HasValue)
                yield return "position.seekPacketCacheWindowDurationTicks";
            if (string.IsNullOrWhiteSpace(report.Position.SeekFallbackReason))
                yield return "position.seekFallbackReason";
        }

        internal static PlaybackQualityFramePacingClassification FramePacing(
            PlaybackQualityReport report,
            HashSet<string>? presentSignals)
        {
            var classification = new PlaybackQualityFramePacingClassification();
            classification.ExpectedFrameDurationMs = report.Timing.ExpectedFrameDurationMs;
            classification.LateFrameDropToleranceMs = report.Timing.LateFrameDropToleranceMs;
            if (report.Timing.ExpectedFrameDurationMs > 0)
            {
                classification.RenderIntervalP95FrameRatio =
                    report.Timing.RenderIntervalMsP95 / report.Timing.ExpectedFrameDurationMs;
                classification.RenderIntervalP99FrameRatio =
                    report.Timing.RenderIntervalMsP99 / report.Timing.ExpectedFrameDurationMs;
                classification.MaxFrameGapFrameRatio =
                    report.Timing.MaxFrameGapMs / report.Timing.ExpectedFrameDurationMs;
                classification.LateFrameDropToleranceFrameRatio =
                    report.Timing.LateFrameDropToleranceMs / report.Timing.ExpectedFrameDurationMs;
            }

            var timing = report.Timing;
            if (!timing.DroppedVideoFrames.HasValue || !timing.SeekPrerollDroppedFrames.HasValue ||
                (presentSignals != null &&
                    (!presentSignals.Contains("timing.droppedVideoFrames") ||
                     !presentSignals.Contains("timing.seekPrerollDroppedFrames"))))
                return classification;

            if (timing.NonPrerollDroppedFrames is not ulong drops)
            {
                classification.DropCounterStatus = "inconsistent";
                return classification;
            }

            classification.DropCounterStatus = "valid";
            var observedFrames = (double)timing.RenderedVideoFrames + drops;
            if (observedFrames > 0 &&
                (presentSignals == null || presentSignals.Contains("timing.renderedVideoFrames")))
                classification.DroppedVideoFramePercent = drops * 100.0 / observedFrames;
            return classification;
        }
    }
}
