#if DEBUG
using System;
using NoiraPlayer.Core.Diagnostics;
using NoiraPlayer.Core.PlaybackQuality;

namespace NoiraPlayer.App.Navigation
{
    internal sealed class DebugQualityLaunchRequest : PlaybackLaunchRequest
    {
        public DebugQualityLaunchRequest(DevelopmentNavigationCommand command, DateTimeOffset receivedAt)
            : base(command.ItemId, command.ItemName, command.StartPositionTicks, command.MediaSourceId,
                subtitleStreamIndex: -1)
        {
            // DevelopmentNavigationCommand.TryParseJson validates the scenario,
            // source and duration before MainPage dispatches this command.
            QualityRunId = command.RunId;
            QualityScenario = command.Scenario;
            QualityRunDurationSeconds = command.DurationSeconds;
            QualityPauseSeconds = command.PauseSeconds;
            QualitySeekTargetPositionTicks = command.SeekTargetPositionTicks;
            QualitySourceLocator = command.SourceLocator;
            QualitySourceRevision = command.SourceRevision;
            QualityExpected = command.Expected;
            QualityCommandReceivedAtUtc = receivedAt;
            ForceSdrOutput = command.ForceSdrOutput;
            DirectStreamUrl = command.StreamUrl;
        }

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

        public bool HasDirectStreamUrl => !string.IsNullOrWhiteSpace(DirectStreamUrl);
    }
}
#endif
