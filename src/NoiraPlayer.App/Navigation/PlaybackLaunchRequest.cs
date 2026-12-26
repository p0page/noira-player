using System;
using System.Collections.Generic;
using NoiraPlayer.Core.Diagnostics;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using NoiraPlayer.Core.PlaybackQuality;

namespace NoiraPlayer.App.Navigation
{
    internal sealed class PlaybackLaunchRequest
    {
#if DEBUG
        public static PlaybackLaunchRequest FromDevelopmentQualityRun(
            DevelopmentNavigationCommand command,
            DateTimeOffset commandReceivedAtUtc)
        {
            if (command == null)
            {
                throw new ArgumentNullException(nameof(command));
            }

            return new PlaybackLaunchRequest(
                command.ItemId,
                command.ItemName,
                command.StartPositionTicks,
                command.MediaSourceId,
                qualitySeekTargetPositionTicks: command.SeekTargetPositionTicks,
                forceSdrOutput: command.ForceSdrOutput,
                qualityRunId: command.RunId,
                qualityScenario: command.Scenario,
                qualityRunDurationSeconds: command.DurationSeconds,
                qualityPauseSeconds: command.PauseSeconds,
                qualitySourceLocator: command.SourceLocator,
                qualitySourceRevision: command.SourceRevision,
                qualityExpected: command.Expected,
                qualityCommandReceivedAtUtc: commandReceivedAtUtc,
                streamUrl: command.StreamUrl);
        }
#endif

        public PlaybackLaunchRequest(
            string itemId,
            string itemName = "",
            long startPositionTicks = 0,
            string mediaSourceId = "",
            long runtimeTicks = 0,
            bool forceSdrOutput = false,
            string qualityRunId = "",
            string qualityScenario = PlaybackQualityExecutionScenario.Playback,
            int qualityRunDurationSeconds = 0,
            int qualityPauseSeconds = 0,
            long? qualitySeekTargetPositionTicks = null,
            string qualitySourceLocator = "",
            string qualitySourceRevision = "",
            PlaybackQualityExpected? qualityExpected = null,
            DateTimeOffset? qualityCommandReceivedAtUtc = null,
            string streamUrl = "",
            int? audioStreamIndex = null,
            int? subtitleStreamIndex = null,
            string subtitleLanguage = "",
            string? playbackId = null,
            IReadOnlyList<EmbyMediaSource>? preview = null,
            PlaybackInfoHandoff? playbackInfo = null,
            bool requireMediaSource = false)
        {
            Preview = preview ?? Array.Empty<EmbyMediaSource>();
            PlaybackInfo = playbackInfo;
            PlaybackId = playbackId;
            ItemId = itemId ?? "";
            ItemName = itemName ?? "";
            StartPositionTicks = startPositionTicks < 0 ? 0 : startPositionTicks;
            MediaSourceId = mediaSourceId ?? "";
            RequireMediaSource = requireMediaSource;
            AudioStreamIndex = audioStreamIndex;
            SubtitleStreamIndex = subtitleStreamIndex;
            SubtitleLanguage = subtitleLanguage;
            RuntimeTicks = runtimeTicks < 0 ? 0 : runtimeTicks;
            ForceSdrOutput = forceSdrOutput;
            DirectStreamUrl = string.IsNullOrWhiteSpace(streamUrl) ? "" : streamUrl.Trim();
            QualityRunId = string.IsNullOrWhiteSpace(qualityRunId) ? "" : qualityRunId.Trim();
            QualityScenario = string.IsNullOrWhiteSpace(qualityScenario)
                ? PlaybackQualityExecutionScenario.Playback
                : qualityScenario.Trim().ToLowerInvariant();
            if (!PlaybackQualityExecutionScenario.IsKnown(QualityScenario))
            {
                throw new ArgumentException(
                    "Playback quality scenario is unknown.",
                    nameof(qualityScenario));
            }
            QualityRunDurationSeconds = qualityRunDurationSeconds < 10 ? 10 : qualityRunDurationSeconds;
            QualityPauseSeconds = Math.Max(0, Math.Min(900, qualityPauseSeconds));
            QualitySeekTargetPositionTicks = qualitySeekTargetPositionTicks;
            QualitySourceLocator = string.IsNullOrWhiteSpace(qualitySourceLocator)
                ? ""
                : qualitySourceLocator.Trim();
            QualitySourceRevision = string.IsNullOrWhiteSpace(qualitySourceRevision)
                ? ""
                : qualitySourceRevision.Trim();
            QualityExpected = qualityExpected;
            QualityCommandReceivedAtUtc = qualityCommandReceivedAtUtc ?? DateTimeOffset.UtcNow;
        }

        public IReadOnlyList<EmbyMediaSource> Preview { get; }
        public PlaybackInfoHandoff? PlaybackInfo { get; }
        public string? PlaybackId { get; }
        public string ItemId { get; }

        public string ItemName { get; }

        public long StartPositionTicks { get; }

        public string MediaSourceId { get; }
        public bool RequireMediaSource { get; }

        public int? AudioStreamIndex { get; }

        public int? SubtitleStreamIndex { get; }
        public string SubtitleLanguage { get; }

        public long RuntimeTicks { get; }

        public bool ForceSdrOutput { get; }

        public string DirectStreamUrl { get; }

        public string QualityRunId { get; }

        public string QualityScenario { get; }

        public int QualityRunDurationSeconds { get; }

        public int QualityPauseSeconds { get; }

        public long? QualitySeekTargetPositionTicks { get; }

        public string QualitySourceLocator { get; }

        public string QualitySourceRevision { get; }

        public PlaybackQualityExpected? QualityExpected { get; }

        public DateTimeOffset QualityCommandReceivedAtUtc { get; }

        // A retry keeps the browse handoff identity, never the old PlaybackInfo or signed URLs.
        internal PlaybackLaunchRequest ForRetry(long ticks, PlaybackDescriptor? selection = null) =>
            new PlaybackLaunchRequest(ItemId, ItemName, ticks, selection?.MediaSource.Id ?? MediaSourceId,
                RuntimeTicks, ForceSdrOutput,
                audioStreamIndex: selection == null ? AudioStreamIndex : selection.AudioStreamIndex,
                subtitleStreamIndex: selection == null ? SubtitleStreamIndex : selection.SubtitleStreamIndex ?? -1,
                subtitleLanguage: SubtitleLanguage, playbackId: PlaybackId);

        internal PlaybackLaunchRequest WithSource(string sourceId) =>
            sourceId == MediaSourceId ? this : new PlaybackLaunchRequest(ItemId, ItemName, StartPositionTicks,
                sourceId, RuntimeTicks, ForceSdrOutput, subtitleStreamIndex: SubtitleStreamIndex == -1 ? -1 : null,
                subtitleLanguage: SubtitleLanguage, playbackId: PlaybackId);

        public bool IsQualityRun => !string.IsNullOrWhiteSpace(QualityRunId);

        public bool HasDirectStreamUrl => !string.IsNullOrWhiteSpace(DirectStreamUrl);
    }
}
