using System.Collections.Generic;

using System;
using System.Text.Json.Serialization;

namespace NoiraPlayer.Core.PlaybackQuality
{
    public sealed class PlaybackQualityModelAnalysis
    {
        public int AnalyzerVersion { get; set; }
        public string RunId { get; set; } = "";
        public string Result { get; set; } = "";
        public string ExpectedBehavior { get; set; } = "";
        public string ActualBehavior { get; set; } = "";
        public string PrimaryFailureArea { get; set; } = "none";
        public string PrimaryFailureClass { get; set; } = "none";
        public string SuggestedNextAction { get; set; } = "";
        public PlaybackQualityStartupAssessment Startup { get; set; } = new PlaybackQualityStartupAssessment();
        public PlaybackQualityLifecycleAssessment Lifecycle { get; set; } = new PlaybackQualityLifecycleAssessment();
        public PlaybackQualityInteractionAssessment Interaction { get; set; } = new PlaybackQualityInteractionAssessment();
        public PlaybackQualityEnvironmentAssessment Environment { get; set; } = new PlaybackQualityEnvironmentAssessment();
        public PlaybackQualitySourceAssessment Source { get; set; } = new PlaybackQualitySourceAssessment();
        public PlaybackQualityTracksAssessment Tracks { get; set; } = new PlaybackQualityTracksAssessment();
        public PlaybackQualityError Error { get; set; } = new PlaybackQualityError();
        public PlaybackQualitySkip Skip { get; set; } = new PlaybackQualitySkip();
        public PlaybackQualityRuntimeMetricsAssessment RuntimeMetrics { get; set; } = new PlaybackQualityRuntimeMetricsAssessment();
        public PlaybackQualityColorPipelineAssessment ColorPipeline { get; set; } = new PlaybackQualityColorPipelineAssessment();
        public PlaybackQualityBufferingAssessment Buffering { get; set; } = new PlaybackQualityBufferingAssessment();
        public PlaybackQualityAvSyncAssessment AvSync { get; set; } = new PlaybackQualityAvSyncAssessment();
        public PlaybackQualitySampleAssessment Sample { get; set; } = new PlaybackQualitySampleAssessment();
        public PlaybackQualityCadenceAssessment Cadence { get; set; } = new PlaybackQualityCadenceAssessment();
        public PlaybackQualityOptimizationGate OptimizationGate { get; set; } = new PlaybackQualityOptimizationGate();
        public PlaybackQualityFramePacingClassification FramePacing { get; set; } = new PlaybackQualityFramePacingClassification();
        public List<PlaybackQualityTriageStep> TriageSteps { get; } = new List<PlaybackQualityTriageStep>();
        public List<string> FailureReasons { get; } = new List<string>();
        public List<PlaybackQualityCheck> FailedChecks { get; } = new List<PlaybackQualityCheck>();
        public List<string> FailureClasses { get; } = new List<string>();
        public List<string> FailureAreas { get; } = new List<string>();
        public List<PlaybackQualityInvestigationHint> InvestigationHints { get; } = new List<PlaybackQualityInvestigationHint>();
        public List<string> EvidenceSignals { get; } = new List<string>();
        public List<string> MissingEvidence { get; } = new List<string>();
        public List<string> Limitations { get; } = new List<string>();
    }

    public sealed class PlaybackQualityStartupAssessment
    {
        public string Status { get; set; } = "unknown";
        public string Reason { get; set; } = "";
        public string CommandReceivedAt { get; set; } = "";
        public string PlaybackStartedAt { get; set; } = "";
        public double StartupDurationMs { get; set; }
        public string DominantStage { get; set; } = "";
        public double DominantStageDurationMs { get; set; }
        public double AttributedDurationMs { get; set; }
        public double UnattributedDurationMs { get; set; }
        public string TransportAttribution { get; set; } = "not-evaluated";
        public string TransportAttributionReason { get; set; } = "";
        public double TransportWaitDurationMs { get; set; }
        public double TransportWaitRatio { get; set; }
        public int MeasuredTransportComponentCount { get; set; }
        public List<PlaybackQualityStartupStageAssessment> Stages { get; } =
            new List<PlaybackQualityStartupStageAssessment>();
        public List<string> Signals { get; } = new List<string>();
        public List<string> FailedSignals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityStartupStageAssessment
    {
        public string Name { get; set; } = "";
        public double DurationMs { get; set; }
        public string DominantComponent { get; set; } = "";
        public double DominantComponentDurationMs { get; set; }
        public double ComponentAttributedDurationMs { get; set; }
        public double ComponentUnattributedDurationMs { get; set; }
        public double ComponentOverAttributedDurationMs { get; set; }
        public List<PlaybackQualityStartupComponentAssessment> Components { get; } =
            new List<PlaybackQualityStartupComponentAssessment>();
    }

    public sealed class PlaybackQualityStartupComponentAssessment
    {
        public string Name { get; set; } = "";
        public double DurationMs { get; set; }
        public string TransportProvider { get; set; } = "";
        public string TransportCallEvidenceStatus { get; set; } = "not-applicable";
        public ulong? TransportReadCalls { get; set; }
        public ulong? TransportSeekCalls { get; set; }
        public double? TransportReadWaitMs { get; set; }
        public double? TransportSeekWaitMs { get; set; }
        public ulong? TransportSeekDistanceBytes { get; set; }
    }

    public sealed class PlaybackQualityLifecycleAssessment
    {
        public string Status { get; set; } = "unknown";
        public string Reason { get; set; } = "";
        public List<string> Operations { get; } = new List<string>();
        public List<string> Signals { get; } = new List<string>();
        public List<string> MissingOperations { get; } = new List<string>();
    }

    public sealed class PlaybackQualityInteractionAssessment
    {
        public string Status { get; set; } = "not-attempted";
        public string Scenario { get; set; } = "";
        public bool Attempted { get; set; }
        public double? RequestedPauseDurationMs { get; set; }
        public double? ActualPauseDurationMs { get; set; }
        public double? RecoveryDurationMs { get; set; }
        public long? PositionBeforeTicks { get; set; }
        public long? PositionAfterTicks { get; set; }
        public long? PositionDeltaTicks { get; set; }
        public ulong? DecodedVideoFramesBefore { get; set; }
        public ulong? DecodedVideoFramesAfter { get; set; }
        public ulong? DecodedVideoFrameDelta { get; set; }
        public ulong? RenderedVideoFramesBefore { get; set; }
        public ulong? RenderedVideoFramesAfter { get; set; }
        public ulong? RenderedVideoFrameDelta { get; set; }
        public bool? PlaybackFailed { get; set; }
        public List<string> Signals { get; } = new List<string>();
        public List<string> MissingSignals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityEnvironmentAssessment
    {
        public string CollectorVersion { get; set; } = "";
        public string PlayerCoreVersion { get; set; } = "";
        public string SourceRevision { get; set; } = "";
        public string BuildConfiguration { get; set; } = "";
        public List<string> Signals { get; } = new List<string>();
    }

    public sealed class PlaybackQualitySourceAssessment
    {
        public string Status { get; set; } = "unknown";
        public string Reason { get; set; } = "";
        public string VideoMetadataProvider { get; set; } = "";
        public string VideoMetadataStatus { get; set; } = "";
        public bool HasDirectStreamUrl { get; set; }
        public string DirectStreamProtocol { get; set; } = "";
        public string Container { get; set; } = "";
        public long Bitrate { get; set; }
        public long DurationTicks { get; set; }
        public long? ContainerStartTimeTicks { get; set; }
        public long? VideoStreamStartTimeTicks { get; set; }
        public string Codec { get; set; } = "";
        public int Width { get; set; }
        public int Height { get; set; }
        public double FrameRate { get; set; }
        public string VideoRange { get; set; } = "";
        public string ColorPrimaries { get; set; } = "";
        public string ColorTransfer { get; set; } = "";
        public string ColorSpace { get; set; } = "";
        public bool HasChapterMetadata { get; set; }
        public int? ChapterCount { get; set; }
        public List<PlaybackQualityChapter> Chapters { get; } = new List<PlaybackQualityChapter>();
        public string HdrKind { get; set; } = "";
        public string HdrPlaybackStrategy { get; set; } = "";
        public bool IsHdr { get; set; }
        public bool IsDirectPlayable { get; set; }
        public bool IsDolbyVision { get; set; }
        public int? DolbyVisionProfile { get; set; }
        public int? DolbyVisionCompatibilityId { get; set; }
        public bool HasHdr10BaseLayer { get; set; }
        public bool HasHlgBaseLayer { get; set; }
        public List<string> Signals { get; } = new List<string>();
        public List<string> MismatchedSignals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityTracksAssessment
    {
        public string Status { get; set; } = "unknown";
        public string Reason { get; set; } = "";
        public int VideoTrackCount { get; set; }
        public int AudioTrackCount { get; set; }
        public int SubtitleTrackCount { get; set; }
        public int? SelectedVideoStreamIndex { get; set; }
        public int? SelectedAudioStreamIndex { get; set; }
        public int? SelectedSubtitleStreamIndex { get; set; }
        public ulong SubtitleDecodedCueCount { get; set; }
        public ulong SubtitleCueRenderCount { get; set; }
        public bool IsSubtitleDisabled { get; set; }
        public List<string> Signals { get; } = new List<string>();
        public List<string> MissingSignals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityColorPipelineAssessment
    {
        public string Status { get; set; } = "unknown";
        public string Reason { get; set; } = "";
        public string ExpectationProfile { get; set; } = "";
        public string ActualHdrOutput { get; set; } = "";
        public string SwapChainFormat { get; set; } = "";
        public string SwapChainColorSpace { get; set; } = "";
        public bool IsTenBitSwapChain { get; set; }
        public string DxgiInput { get; set; } = "";
        public string DxgiOutput { get; set; } = "";
        public string ConversionStatus { get; set; } = "";
        public bool IsVideoProcessorColorSpaceValidated { get; set; }
        public bool ForceSdrOutput { get; set; }
        public List<string> Signals { get; } = new List<string>();
        public List<string> MismatchedSignals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityRuntimeMetricsAssessment
    {
        public string Status { get; set; } = "unknown";
        public string ProviderStatus { get; set; } = "unknown";
        public string Reason { get; set; } = "";
        public bool HasSnapshot { get; set; }
        public bool HasPlaybackSample { get; set; }
        public double ProcessWallClockMs { get; set; }
        public double ProcessCpuTimeMs { get; set; }
        public double ProcessCpuUtilizationRatio { get; set; }
        public List<string> Signals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityBufferingAssessment
    {
        public string Status { get; set; } = "unknown";
        public string Reason { get; set; } = "";
        public string ThroughputAttribution { get; set; } = "not-evaluated";
        public string ThroughputReason { get; set; } = "";
        public ulong SubmittedAudioFrames { get; set; }
        public ulong QueuedAudioBuffers { get; set; }
        public ulong VideoStarvedPasses { get; set; }
        public ulong AudioStarvedPasses { get; set; }
        public double PlaybackDemuxReadDurationMs { get; set; }
        public ulong PlaybackDemuxPacketCount { get; set; }
        public ulong PlaybackDemuxBytes { get; set; }
        public string PlaybackTransportProvider { get; set; } = "";
        public string PlaybackTransportCallEvidenceStatus { get; set; } = "unavailable";
        public ulong? PlaybackTransportReadCalls { get; set; }
        public ulong? PlaybackTransportSeekCalls { get; set; }
        public double? PlaybackTransportReadWaitMs { get; set; }
        public double? PlaybackTransportSeekWaitMs { get; set; }
        public ulong? PlaybackTransportSeekDistanceBytes { get; set; }
        public double PlaybackDemuxReadRatio { get; set; }
        public double PlaybackTransportReadWaitRatio { get; set; }
        public ulong ReadErrorCount { get; set; }
        public ulong ReadRetryCount { get; set; }
        public ulong ReadRecoveryCount { get; set; }
        public uint MaxConsecutiveReadErrors { get; set; }
        public int LastReadErrorCode { get; set; }
        public int FatalReadErrorCode { get; set; }
        public double LastReadRecoveryDurationMs { get; set; }
        public List<string> Signals { get; } = new List<string>();
        public List<string> FailedSignals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityAvSyncAssessment
    {
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public PlaybackQualityPresentation? Presentation { get; set; }
        public string Status { get; set; } = "unknown";
        public string Reason { get; set; } = "";
        public long AudioClockTicks { get; set; }
        public long VideoPositionTicks { get; set; }
        public long ClockDeltaTicks { get; set; }
        public double ClockDeltaMs { get; set; }
        public string DriftDirection { get; set; } = "unknown";
        public double AudioVideoDriftMsP50 { get; set; }
        public double AudioVideoDriftMsP95 { get; set; }
        public double AudioVideoDriftMsP99 { get; set; }
        public double AudioVideoDriftMsMax { get; set; }
        public List<string> Signals { get; } = new List<string>();
        public List<string> FailedSignals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityInvestigationHint
    {
        public string FailureArea { get; set; } = "";
        public string SuggestedAction { get; set; } = "";
        public List<string> CodeTargets { get; } = new List<string>();
        public List<string> Signals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityTriageStep
    {
        public int Rank { get; set; }
        public string Kind { get; set; } = "";
        public string FailureArea { get; set; } = "";
        public string SuggestedAction { get; set; } = "";
        public List<string> Signals { get; } = new List<string>();
        public List<string> CodeTargets { get; } = new List<string>();
    }

    public sealed class PlaybackQualitySampleAssessment
    {
        public string Status { get; set; } = "unknown";
        public ulong RenderedVideoFrames { get; set; }
        public long? MinRenderedVideoFrames { get; set; }
        public long AdditionalRenderedFramesRequired { get; set; }
        public double ObservedSampleDurationMs { get; set; }
        public double RequestedSampleDurationMs { get; set; }
        public double ObservedSampleWallClockDurationMs { get; set; }
        public double MinimumSampleDurationMs { get; set; }
        public string Reason { get; set; } = "";
    }

    public sealed class PlaybackQualityCadenceAssessment
    {
        public string Status { get; set; } = "missing-evidence";
        public double SourceFrameRate { get; set; }
        public double DisplayRefreshRateHz { get; set; }
        public double BestMultiplier { get; set; }
        public double BestTargetRefreshRateHz { get; set; }
        public double RefreshDeltaHz { get; set; }
        public double ToleranceHz { get; set; }
        public double ClockSpeedMultiplier { get; set; } = 1.0;
        public double ClockSpeedAdjustmentPercent { get; set; }
        public bool IsClockSpeedAdjustmentRequired { get; set; }
        public bool IsFractionalCadence { get; set; }
        public string Reason { get; set; } = "";
        public List<string> Signals { get; } = new List<string>();
    }

    public sealed class PlaybackQualityOptimizationGate
    {
        public string Status { get; set; } = "not-needed";
        public bool CanOptimizePlaybackCore { get; set; }
        public List<string> Blockers { get; } = new List<string>();
        public List<string> BlockerSignals { get; } = new List<string>();
        public List<string> TargetFailureAreas { get; } = new List<string>();
    }

    public sealed class PlaybackQualityFramePacingClassification
    {
        public string Pattern { get; set; } = "not-applicable";
        public double ExpectedFrameDurationMs { get; set; }
        public double RenderIntervalP95FrameRatio { get; set; }
        public double RenderIntervalP99FrameRatio { get; set; }
        public double MaxFrameGapFrameRatio { get; set; }
        public string DropCounterStatus { get; set; } = "missing";
        public double? DroppedVideoFramePercent { get; set; }
        public double LateFrameDropToleranceMs { get; set; }
        public double LateFrameDropToleranceFrameRatio { get; set; }
        public List<string> Reasons { get; } = new List<string>();
        public List<string> Signals { get; } = new List<string>();
    }

    public static class PlaybackQualityReportAnalyzer
    {
        public const int CurrentAnalyzerVersion = 8;

        public static PlaybackQualityModelAnalysis Analyze(PlaybackQualityReport report)
        {
            return Analyze(report, presentSignals: null);
        }

        public static PlaybackQualityModelAnalysis Analyze(
            PlaybackQualityReport report,
            IEnumerable<string>? presentSignals)
        {
            var analysis = new PlaybackQualityModelAnalysis
            {
                AnalyzerVersion = CurrentAnalyzerVersion,
                RunId = report.RunId,
                Result = report.Result,
                PrimaryFailureArea = string.IsNullOrWhiteSpace(report.Analysis.PrimaryFailureArea)
                    ? "none"
                    : report.Analysis.PrimaryFailureArea,
                SuggestedNextAction = report.Analysis.SuggestedNextAction
            };
            var signalPresence = new PlaybackQualitySignalPresence(presentSignals);

            foreach (var check in report.Checks)
            {
                if (!string.IsNullOrWhiteSpace(check.Signal))
                {
                    AddUnique(analysis.EvidenceSignals, check.Signal);
                }

                if (check.Status == "fail" && !string.IsNullOrWhiteSpace(check.FailureArea))
                {
                    AddUnique(analysis.FailureAreas, check.FailureArea);
                    var failedCheck = CloneCheck(check);
                    if (string.IsNullOrWhiteSpace(failedCheck.FailureClass))
                    {
                        failedCheck.FailureClass =
                            PlaybackQualityFailureClassification.Classify(check);
                    }

                    if (!string.IsNullOrWhiteSpace(failedCheck.FailureClass))
                    {
                        AddUnique(analysis.FailureClasses, failedCheck.FailureClass);
                    }

                    analysis.FailedChecks.Add(failedCheck);
                }
            }

            foreach (var reason in report.FailureReasons)
            {
                AddUnique(analysis.FailureReasons, reason);
            }

            foreach (var signal in report.Analysis.RelevantSignals)
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }

            foreach (var limitation in report.Limitations)
            {
                AddUnique(analysis.Limitations, limitation);
            }

            AddBehaviorSummary(analysis, report);
            analysis.Sample = AssessSample(report);
            analysis.Startup = AssessStartup(report);
            analysis.Lifecycle = AssessLifecycle(report);
            analysis.Interaction = AssessInteraction(analysis, report);
            analysis.Environment = AssessEnvironment(report);
            analysis.Source = AssessSource(report);
            analysis.Tracks = AssessTracks(report);
            analysis.Error = AssessError(analysis, report);
            analysis.Skip = AssessSkip(analysis, report);
            analysis.RuntimeMetrics = AssessRuntimeMetrics(report);
            analysis.ColorPipeline = AssessColorPipeline(report);
            analysis.Buffering = AssessBuffering(report, analysis.Sample, signalPresence);
            analysis.AvSync = AssessAvSync(report);
            analysis.Cadence = AssessCadence(report);
            AddDerivedEvidence(analysis, report);
            RemoveAbsentCapturedReportSignals(analysis, signalPresence);
            AddMissingEvidence(analysis, report, signalPresence);
            analysis.PrimaryFailureClass = GetPrimaryFailureClass(analysis);
            analysis.OptimizationGate = AssessOptimizationGate(analysis);
            analysis.FramePacing = ClassifyFramePacing(analysis, report, signalPresence);
            AddInvestigationHints(analysis);
            AddTriageSteps(analysis);

            if (string.IsNullOrWhiteSpace(analysis.SuggestedNextAction))
            {
                analysis.SuggestedNextAction = analysis.MissingEvidence.Count == 0
                    ? "Inspect report checks and raw metrics."
                    : "Collect missing evidence before optimizing playback core.";
            }

            return analysis;
        }

        private static string GetPrimaryFailureClass(
            PlaybackQualityModelAnalysis analysis)
        {
            if (analysis.FailureClasses.Count > 0 &&
                !string.IsNullOrWhiteSpace(analysis.FailureClasses[0]))
            {
                return analysis.FailureClasses[0];
            }

            return "none";
        }

        private static void AddBehaviorSummary(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityReport report)
        {
            if (report.Result == "skip" ||
                !string.IsNullOrWhiteSpace(report.Skip.Code) ||
                !string.IsNullOrWhiteSpace(report.Skip.Reason))
            {
                analysis.ExpectedBehavior =
                    "Reference case was evaluated or explicitly skipped with a structured reason.";
                analysis.ActualBehavior = FormatSkipBehavior(report.Skip);
                return;
            }

            if (report.Result == "error" ||
                !string.IsNullOrWhiteSpace(report.Error.Code) ||
                !string.IsNullOrWhiteSpace(report.Error.Message))
            {
                analysis.ExpectedBehavior =
                    "Playback operation completed without a terminal runtime error.";
                analysis.ActualBehavior = FormatErrorBehavior(report.Error);
                return;
            }

            if (analysis.FailedChecks.Count > 0)
            {
                var check = analysis.FailedChecks[0];
                var subject = string.IsNullOrWhiteSpace(check.Signal)
                    ? check.Name
                    : check.Signal;
                analysis.ExpectedBehavior = string.IsNullOrWhiteSpace(check.Expected)
                    ? subject + " expected evidence to be present."
                    : subject + " expected " + check.Expected + ".";
                analysis.ActualBehavior = string.IsNullOrWhiteSpace(check.Actual)
                    ? subject + " actual evidence was missing."
                    : subject + " actual " + check.Actual + ".";
                return;
            }

            if (report.Result == "pass")
            {
                analysis.ExpectedBehavior = "Playback quality checks passed.";
                analysis.ActualBehavior = "Playback quality checks passed.";
                return;
            }

            if (report.Result == "unsupported")
            {
                analysis.ExpectedBehavior =
                    "Unsupported sources are identified without entering playback-quality tuning.";
                analysis.ActualBehavior =
                    "Report result was unsupported.";
                return;
            }

            analysis.ExpectedBehavior =
                "Playback quality evidence satisfies the reference case expectations.";
            analysis.ActualBehavior = string.IsNullOrWhiteSpace(report.Result)
                ? "Report result was not specified."
                : "Report result was " + report.Result + ".";
        }

        private static string FormatErrorBehavior(PlaybackQualityError error)
        {
            var operation = string.IsNullOrWhiteSpace(error.Operation)
                ? "playback operation"
                : error.Operation;
            var code = string.IsNullOrWhiteSpace(error.Code)
                ? "unknown-error"
                : error.Code;
            var message = string.IsNullOrWhiteSpace(error.Message)
                ? ""
                : ": " + error.Message;
            return operation + " failed with " + code + message;
        }

        private static string FormatSkipBehavior(PlaybackQualitySkip skip)
        {
            var operation = string.IsNullOrWhiteSpace(skip.Operation)
                ? "reference case"
                : skip.Operation;
            var code = string.IsNullOrWhiteSpace(skip.Code)
                ? "quality.skip"
                : skip.Code;
            var reason = string.IsNullOrWhiteSpace(skip.Reason)
                ? ""
                : ": " + skip.Reason;
            return operation + " skipped with " + code + reason;
        }

        private static PlaybackQualityTracksAssessment AssessTracks(
            PlaybackQualityReport report)
        {
            var tracks = new PlaybackQualityTracksAssessment
            {
                VideoTrackCount = CountOrListCount(report.Tracks.VideoTrackCount, report.Tracks.Video),
                AudioTrackCount = CountOrListCount(report.Tracks.AudioTrackCount, report.Tracks.Audio),
                SubtitleTrackCount = CountOrListCount(report.Tracks.SubtitleTrackCount, report.Tracks.Subtitles),
                SelectedVideoStreamIndex = report.Tracks.SelectedVideoStreamIndex,
                SelectedAudioStreamIndex = report.Tracks.SelectedAudioStreamIndex,
                SelectedSubtitleStreamIndex = report.Tracks.SelectedSubtitleStreamIndex,
                SubtitleDecodedCueCount = report.Tracks.SubtitleDecodedCueCount,
                SubtitleCueRenderCount = report.Tracks.SubtitleCueRenderCount,
                IsSubtitleDisabled = report.Tracks.IsSubtitleDisabled
            };

            var hasTrackEvidence =
                tracks.VideoTrackCount > 0 ||
                tracks.AudioTrackCount > 0 ||
                tracks.SubtitleTrackCount > 0 ||
                tracks.SelectedVideoStreamIndex.HasValue ||
                tracks.SelectedAudioStreamIndex.HasValue ||
                tracks.SelectedSubtitleStreamIndex.HasValue ||
                tracks.SubtitleDecodedCueCount > 0 ||
                tracks.SubtitleCueRenderCount > 0;

            if (!hasTrackEvidence)
            {
                tracks.Status = "missing-evidence";
                tracks.Reason = "Track discovery telemetry is missing.";
                AddUnique(tracks.MissingSignals, "tracks.videoTrackCount");
                AddUnique(tracks.MissingSignals, "tracks.audioTrackCount");
                AddUnique(tracks.MissingSignals, "tracks.subtitleTrackCount");
                return tracks;
            }

            AddTrackCountSignal(tracks, "tracks.videoTrackCount", tracks.VideoTrackCount);
            AddTrackCountSignal(tracks, "tracks.audioTrackCount", tracks.AudioTrackCount);
            AddTrackCountSignal(tracks, "tracks.subtitleTrackCount", tracks.SubtitleTrackCount);

            if (tracks.SelectedVideoStreamIndex.HasValue)
            {
                AddUnique(tracks.Signals, "tracks.selectedVideoStreamIndex");
            }

            if (tracks.SelectedAudioStreamIndex.HasValue)
            {
                AddUnique(tracks.Signals, "tracks.selectedAudioStreamIndex");
            }

            if (tracks.SelectedSubtitleStreamIndex.HasValue)
            {
                AddUnique(tracks.Signals, "tracks.selectedSubtitleStreamIndex");
            }

            if (tracks.SubtitleCueRenderCount > 0)
            {
                AddUnique(tracks.Signals, "tracks.subtitleCueRenderCount");
            }

            if (tracks.SubtitleDecodedCueCount > 0)
            {
                AddUnique(tracks.Signals, "tracks.subtitleDecodedCueCount");
            }

            AddUnique(tracks.Signals, "tracks.isSubtitleDisabled");
            AddTrackDetailSignals(tracks, report);

            if (tracks.VideoTrackCount <= 0)
            {
                tracks.Status = "missing-video";
                tracks.Reason = "Video track evidence is missing.";
                AddUnique(tracks.MissingSignals, "tracks.videoTrackCount");
                return tracks;
            }

            if (tracks.AudioTrackCount <= 0)
            {
                tracks.Status = "partial";
                tracks.Reason = "Audio track evidence is missing.";
                AddUnique(tracks.MissingSignals, "tracks.audioTrackCount");
                return tracks;
            }

            tracks.Status = "ready";
            tracks.Reason = tracks.SubtitleTrackCount > 0
                ? "Video, audio, and subtitle track discovery telemetry is available."
                : "Video and audio track discovery telemetry is available; no subtitle track was reported.";
            return tracks;
        }

        private static PlaybackQualityError AssessError(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityReport report)
        {
            var error = new PlaybackQualityError
            {
                Code = report.Error.Code,
                Message = report.Error.Message,
                Operation = report.Error.Operation,
                ExceptionType = report.Error.ExceptionType,
                FailureClass = report.Error.FailureClass,
                FailureArea = string.IsNullOrWhiteSpace(report.Error.FailureArea)
                    ? "error-handling"
                    : report.Error.FailureArea,
                IsTerminal = report.Error.IsTerminal,
                IsRetriable = report.Error.IsRetriable
            };

            if (report.Result != "error" &&
                string.IsNullOrWhiteSpace(error.Code) &&
                string.IsNullOrWhiteSpace(error.Message))
            {
                return error;
            }

            AddErrorSignal(analysis, "error.code", error.Code);
            AddErrorSignal(analysis, "error.message", error.Message);
            AddErrorSignal(analysis, "error.operation", error.Operation);
            AddErrorSignal(analysis, "error.exceptionType", error.ExceptionType);
            AddErrorSignal(analysis, "error.failureClass", error.FailureClass);
            AddErrorSignal(analysis, "error.failureArea", error.FailureArea);
            AddUnique(analysis.EvidenceSignals, "error.isTerminal");
            AddUnique(analysis.EvidenceSignals, "error.isRetriable");

            if (!string.IsNullOrWhiteSpace(error.FailureArea))
            {
                AddUnique(analysis.FailureAreas, error.FailureArea);
            }

            if (!string.IsNullOrWhiteSpace(error.FailureClass))
            {
                AddUnique(analysis.FailureClasses, error.FailureClass);
            }

            return error;
        }

        private static PlaybackQualitySkip AssessSkip(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityReport report)
        {
            var skip = new PlaybackQualitySkip
            {
                Code = report.Skip.Code,
                Reason = report.Skip.Reason,
                Operation = report.Skip.Operation,
                FailureClass = report.Skip.FailureClass,
                FailureArea = string.IsNullOrWhiteSpace(report.Skip.FailureArea)
                    ? "evidence-collection"
                    : report.Skip.FailureArea,
                IsExpected = report.Skip.IsExpected,
                IsRetriable = report.Skip.IsRetriable
            };

            if (report.Result != "skip" &&
                string.IsNullOrWhiteSpace(skip.Code) &&
                string.IsNullOrWhiteSpace(skip.Reason))
            {
                return skip;
            }

            AddSkipSignal(analysis, "skip.code", skip.Code);
            AddSkipSignal(analysis, "skip.reason", skip.Reason);
            AddSkipSignal(analysis, "skip.operation", skip.Operation);
            AddSkipSignal(analysis, "skip.failureClass", skip.FailureClass);
            AddSkipSignal(analysis, "skip.failureArea", skip.FailureArea);
            AddUnique(analysis.EvidenceSignals, "skip.isExpected");
            AddUnique(analysis.EvidenceSignals, "skip.isRetriable");

            if (!string.IsNullOrWhiteSpace(skip.FailureArea))
            {
                AddUnique(analysis.FailureAreas, skip.FailureArea);
                if (string.IsNullOrWhiteSpace(analysis.PrimaryFailureArea) ||
                    analysis.PrimaryFailureArea == "none")
                {
                    analysis.PrimaryFailureArea = skip.FailureArea;
                }
            }

            if (!string.IsNullOrWhiteSpace(skip.FailureClass))
            {
                AddUnique(analysis.FailureClasses, skip.FailureClass);
            }

            if (string.IsNullOrWhiteSpace(analysis.SuggestedNextAction))
            {
                analysis.SuggestedNextAction =
                    "Review the structured skip reason before interpreting missing playback telemetry.";
            }

            return skip;
        }

        private static void AddErrorSignal(
            PlaybackQualityModelAnalysis analysis,
            string signal,
            string value)
        {
            if (!string.IsNullOrWhiteSpace(value))
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }
        }

        private static void AddSkipSignal(
            PlaybackQualityModelAnalysis analysis,
            string signal,
            string value)
        {
            if (!string.IsNullOrWhiteSpace(value))
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }
        }

        private static int CountOrListCount(
            int count,
            IReadOnlyCollection<PlaybackQualityTrack> tracks)
        {
            return count > 0 ? count : tracks.Count;
        }

        private static void AddTrackCountSignal(
            PlaybackQualityTracksAssessment tracks,
            string signal,
            int count)
        {
            if (count >= 0)
            {
                AddUnique(tracks.Signals, signal);
            }
        }

        private static void AddTrackDetailSignals(
            PlaybackQualityTracksAssessment tracks,
            PlaybackQualityReport report)
        {
            foreach (var track in report.Tracks.Video)
            {
                AddCommonTrackSignals(tracks, "tracks.video", track);
                if (track.RealFrameRate > 0)
                {
                    AddUnique(tracks.Signals, "tracks.video.realFrameRate");
                }

                if (track.AverageFrameRate > 0)
                {
                    AddUnique(tracks.Signals, "tracks.video.averageFrameRate");
                }
            }

            foreach (var track in report.Tracks.Audio)
            {
                AddCommonTrackSignals(tracks, "tracks.audio", track);
                if (!string.IsNullOrWhiteSpace(track.ChannelLayout))
                {
                    AddUnique(tracks.Signals, "tracks.audio.channelLayout");
                }

                if (track.Channels > 0)
                {
                    AddUnique(tracks.Signals, "tracks.audio.channels");
                }
            }

            foreach (var track in report.Tracks.Subtitles)
            {
                AddCommonTrackSignals(tracks, "tracks.subtitles", track);
            }
        }

        private static void AddCommonTrackSignals(
            PlaybackQualityTracksAssessment tracks,
            string prefix,
            PlaybackQualityTrack track)
        {
            AddUnique(tracks.Signals, prefix + ".index");
            if (!string.IsNullOrWhiteSpace(track.Codec))
            {
                AddUnique(tracks.Signals, prefix + ".codec");
            }

            if (!string.IsNullOrWhiteSpace(track.Language))
            {
                AddUnique(tracks.Signals, prefix + ".language");
            }

            if (!string.IsNullOrWhiteSpace(track.DisplayTitle))
            {
                AddUnique(tracks.Signals, prefix + ".displayTitle");
            }

            AddUnique(tracks.Signals, prefix + ".isExternal");

            if (track.IsDefault.HasValue)
            {
                AddUnique(tracks.Signals, prefix + ".isDefault");
            }

            if (track.IsForced.HasValue)
            {
                AddUnique(tracks.Signals, prefix + ".isForced");
            }
        }

        private static PlaybackQualityStartupAssessment AssessStartup(
            PlaybackQualityReport report)
        {
            var startup = new PlaybackQualityStartupAssessment
            {
                CommandReceivedAt = report.Startup.CommandReceivedAt,
                PlaybackStartedAt = report.Startup.PlaybackStartedAt,
                StartupDurationMs = report.Startup.StartupDurationMs
            };

            if (!string.IsNullOrWhiteSpace(startup.CommandReceivedAt))
            {
                AddUnique(startup.Signals, "startup.commandReceivedAt");
            }

            if (!string.IsNullOrWhiteSpace(startup.PlaybackStartedAt))
            {
                AddUnique(startup.Signals, "startup.playbackStartedAt");
            }

            if (startup.StartupDurationMs > 0)
            {
                AddUnique(startup.Signals, "startup.startupDurationMs");
            }

            foreach (var stage in report.Startup.Stages)
            {
                var stageAssessment = new PlaybackQualityStartupStageAssessment
                {
                    Name = stage.Name,
                    DurationMs = stage.DurationMs
                };
                foreach (var component in stage.Components)
                {
                    stageAssessment.Components.Add(new PlaybackQualityStartupComponentAssessment
                    {
                        Name = component.Name,
                        DurationMs = component.DurationMs,
                        TransportProvider = component.TransportProvider,
                        TransportCallEvidenceStatus = component.TransportCallEvidenceStatus,
                        TransportReadCalls = component.TransportReadCalls,
                        TransportSeekCalls = component.TransportSeekCalls,
                        TransportReadWaitMs = component.TransportReadWaitMs,
                        TransportSeekWaitMs = component.TransportSeekWaitMs,
                        TransportSeekDistanceBytes = component.TransportSeekDistanceBytes
                    });
                    stageAssessment.ComponentAttributedDurationMs += Math.Max(0, component.DurationMs);
                    if (!string.IsNullOrWhiteSpace(stage.Name) &&
                        !string.IsNullOrWhiteSpace(component.Name) &&
                        component.DurationMs >= 0)
                    {
                        AddUnique(
                            startup.Signals,
                            "startup.stage." + stage.Name + ".component." + component.Name + ".durationMs");
                    }

                    AddStartupTransportSignals(startup, stage, component);

                    if (component.DurationMs > stageAssessment.DominantComponentDurationMs)
                    {
                        stageAssessment.DominantComponent = component.Name;
                        stageAssessment.DominantComponentDurationMs = component.DurationMs;
                    }
                }
                stageAssessment.ComponentUnattributedDurationMs = Math.Max(
                    0,
                    stage.DurationMs - stageAssessment.ComponentAttributedDurationMs);
                stageAssessment.ComponentOverAttributedDurationMs = Math.Max(
                    0,
                    stageAssessment.ComponentAttributedDurationMs - stage.DurationMs);
                startup.Stages.Add(stageAssessment);
                startup.AttributedDurationMs += Math.Max(0, stage.DurationMs);
                if (!string.IsNullOrWhiteSpace(stage.Name) && stage.DurationMs >= 0)
                {
                    AddUnique(startup.Signals, "startup.stage." + stage.Name + ".durationMs");
                }

                if (stage.DurationMs > startup.DominantStageDurationMs)
                {
                    startup.DominantStage = stage.Name;
                    startup.DominantStageDurationMs = stage.DurationMs;
                }
            }
            startup.UnattributedDurationMs = Math.Max(
                0,
                startup.StartupDurationMs - startup.AttributedDurationMs);

            if (report.Expected?.MaxStartupDurationMs.HasValue == true)
            {
                var attribution = PlaybackQualityStartupAttributionPolicy.Assess(
                    report,
                    report.Expected.MaxStartupDurationMs.Value);
                startup.TransportAttribution = attribution.Attribution;
                startup.TransportAttributionReason = attribution.Reason;
                startup.TransportWaitDurationMs = attribution.TransportWaitDurationMs;
                startup.TransportWaitRatio = attribution.TransportWaitRatio;
                startup.MeasuredTransportComponentCount =
                    attribution.MeasuredTransportComponentCount;
            }

            foreach (var check in report.Checks)
            {
                if (check.Status == "fail" &&
                    check.FailureArea == "startup" &&
                    !string.IsNullOrWhiteSpace(check.Signal))
                {
                    AddUnique(startup.FailedSignals, check.Signal);
                    AddUnique(startup.Signals, check.Signal);
                }
            }

            if (startup.FailedSignals.Count > 0)
            {
                startup.Status = "slow";
                startup.Reason = "Startup timing failed expected thresholds.";
                return startup;
            }

            if (startup.Signals.Count == 0)
            {
                startup.Status = "missing-evidence";
                startup.Reason = "Startup timing telemetry is missing.";
                return startup;
            }

            startup.Status = "ready";
            startup.Reason = "Startup telemetry is available and no startup threshold failed.";
            return startup;
        }

        private static void AddStartupTransportSignals(
            PlaybackQualityStartupAssessment startup,
            PlaybackQualityStartupStage stage,
            PlaybackQualityStartupComponent component)
        {
            if (string.IsNullOrWhiteSpace(stage.Name) ||
                string.IsNullOrWhiteSpace(component.Name))
            {
                return;
            }

            var prefix = "startup.stage." + stage.Name + ".component." +
                component.Name + ".";
            if (!string.IsNullOrWhiteSpace(component.TransportProvider))
            {
                AddUnique(startup.Signals, prefix + "transportProvider");
            }

            if (!string.IsNullOrWhiteSpace(component.TransportCallEvidenceStatus))
            {
                AddUnique(startup.Signals, prefix + "transportCallEvidenceStatus");
            }

            if (component.TransportReadCalls.HasValue)
            {
                AddUnique(startup.Signals, prefix + "transportReadCalls");
            }

            if (component.TransportSeekCalls.HasValue)
            {
                AddUnique(startup.Signals, prefix + "transportSeekCalls");
            }

            if (component.TransportReadWaitMs.HasValue)
            {
                AddUnique(startup.Signals, prefix + "transportReadWaitMs");
            }

            if (component.TransportSeekWaitMs.HasValue)
            {
                AddUnique(startup.Signals, prefix + "transportSeekWaitMs");
            }

            if (component.TransportSeekDistanceBytes.HasValue)
            {
                AddUnique(startup.Signals, prefix + "transportSeekDistanceBytes");
            }
        }

        private static PlaybackQualityLifecycleAssessment AssessLifecycle(
            PlaybackQualityReport report)
        {
            var lifecycle = new PlaybackQualityLifecycleAssessment();
            foreach (var item in report.Lifecycle.Events)
            {
                if (item == null || string.IsNullOrWhiteSpace(item.Operation))
                {
                    continue;
                }

                var operation = item.Operation;
                AddUnique(lifecycle.Operations, operation);
                AddUnique(lifecycle.Signals, "lifecycle." + operation);
                if (string.Equals(item.Status, "error", System.StringComparison.Ordinal) ||
                    string.Equals(item.Status, "failed", System.StringComparison.Ordinal))
                {
                    AddUnique(lifecycle.Signals, "lifecycle.error");
                }
            }

            if (lifecycle.Signals.Count == 0)
            {
                lifecycle.Status = "missing-evidence";
                lifecycle.Reason = "Playback lifecycle event telemetry is missing.";
                AddRequiredLifecycleOperations(lifecycle, report);
                return lifecycle;
            }

            AddRequiredLifecycleOperations(lifecycle, report);
            if (lifecycle.MissingOperations.Count > 0)
            {
                lifecycle.Status = "partial";
                lifecycle.Reason = "Playback lifecycle telemetry is present but incomplete.";
                return lifecycle;
            }

            if (lifecycle.Signals.Contains("lifecycle.error"))
            {
                lifecycle.Status = "error";
                lifecycle.Reason = "Playback lifecycle telemetry captured a terminal error.";
                return lifecycle;
            }

            lifecycle.Status = "observed";
            lifecycle.Reason = "Playback lifecycle telemetry captured required operations.";
            return lifecycle;
        }

        private static PlaybackQualityInteractionAssessment AssessInteraction(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityReport report)
        {
            var source = report.Interaction ?? new PlaybackQualityInteractionEvidence();
            var interaction = new PlaybackQualityInteractionAssessment
            {
                Scenario = source.Scenario,
                Attempted = source.Attempted,
                RequestedPauseDurationMs = source.RequestedPauseDurationMs,
                ActualPauseDurationMs = source.ActualPauseDurationMs,
                RecoveryDurationMs = source.RecoveryDurationMs,
                PositionBeforeTicks = source.PositionBeforeTicks,
                PositionAfterTicks = source.PositionAfterTicks,
                PositionDeltaTicks = source.PositionDeltaTicks,
                DecodedVideoFramesBefore = source.DecodedVideoFramesBefore,
                DecodedVideoFramesAfter = source.DecodedVideoFramesAfter,
                DecodedVideoFrameDelta = source.DecodedVideoFrameDelta,
                RenderedVideoFramesBefore = source.RenderedVideoFramesBefore,
                RenderedVideoFramesAfter = source.RenderedVideoFramesAfter,
                RenderedVideoFrameDelta = source.RenderedVideoFrameDelta,
                PlaybackFailed = source.PlaybackFailed
            };

            if (!source.Attempted)
            {
                return interaction;
            }

            AddInteractionSignal(interaction, analysis, "interaction.scenario", !string.IsNullOrWhiteSpace(source.Scenario));
            if (!string.Equals(source.Scenario, PlaybackQualityExecutionScenario.PauseResume, StringComparison.Ordinal))
            {
                interaction.Status = "observed";
                return interaction;
            }

            AddInteractionSignal(interaction, analysis, "interaction.requestedPauseDurationMs", HasFinitePositive(source.RequestedPauseDurationMs));
            AddInteractionSignal(interaction, analysis, "interaction.actualPauseDurationMs", HasFinitePositive(source.ActualPauseDurationMs));
            AddInteractionSignal(interaction, analysis, "interaction.recoveryDurationMs", HasFiniteNonNegative(source.RecoveryDurationMs));
            AddInteractionSignal(interaction, analysis, "interaction.positionBeforeTicks", HasNonNegative(source.PositionBeforeTicks));
            AddInteractionSignal(interaction, analysis, "interaction.positionAfterTicks", HasNonNegative(source.PositionAfterTicks));
            AddInteractionSignal(interaction, analysis, "interaction.positionDeltaTicks", source.PositionDeltaTicks.HasValue);
            AddInteractionSignal(interaction, analysis, "interaction.decodedVideoFramesBefore", source.DecodedVideoFramesBefore.HasValue);
            AddInteractionSignal(interaction, analysis, "interaction.decodedVideoFramesAfter", source.DecodedVideoFramesAfter.HasValue);
            AddInteractionSignal(interaction, analysis, "interaction.decodedVideoFrameDelta", source.DecodedVideoFrameDelta.HasValue);
            AddInteractionSignal(interaction, analysis, "interaction.renderedVideoFramesBefore", source.RenderedVideoFramesBefore.HasValue);
            AddInteractionSignal(interaction, analysis, "interaction.renderedVideoFramesAfter", source.RenderedVideoFramesAfter.HasValue);
            AddInteractionSignal(interaction, analysis, "interaction.renderedVideoFrameDelta", source.RenderedVideoFrameDelta.HasValue);
            AddInteractionSignal(interaction, analysis, "interaction.playbackFailed", source.PlaybackFailed.HasValue);

            if (interaction.MissingSignals.Count > 0)
            {
                interaction.Status = "missing-evidence";
                return interaction;
            }

            interaction.Status = source.PlaybackFailed == false &&
                source.ActualPauseDurationMs!.Value + 1.0 >= source.RequestedPauseDurationMs!.Value &&
                source.PositionDeltaTicks > 0 &&
                source.DecodedVideoFrameDelta > 0 &&
                source.RenderedVideoFrameDelta > 0
                    ? "recovered"
                    : "failed";
            return interaction;
        }

        private static void AddInteractionSignal(
            PlaybackQualityInteractionAssessment interaction,
            PlaybackQualityModelAnalysis analysis,
            string signal,
            bool present)
        {
            if (present)
            {
                AddUnique(interaction.Signals, signal);
                AddUnique(analysis.EvidenceSignals, signal);
                return;
            }

            AddUnique(interaction.MissingSignals, signal);
            AddUnique(analysis.MissingEvidence, signal);
        }

        private static bool HasFinitePositive(double? value) =>
            value.HasValue && double.IsFinite(value.Value) && value.Value > 0;

        private static bool HasFiniteNonNegative(double? value) =>
            value.HasValue && double.IsFinite(value.Value) && value.Value >= 0;

        private static bool HasNonNegative(long? value) =>
            value.HasValue && value.Value >= 0;

        private static void AddRequiredLifecycleOperations(
            PlaybackQualityLifecycleAssessment lifecycle,
            PlaybackQualityReport report)
        {
            if (report.Result == "skip")
            {
                return;
            }

            if (report.Result == "error")
            {
                AddMissingLifecycleOperation(lifecycle, "error");
                return;
            }

            if (report.Result == "unsupported")
            {
                return;
            }

            AddMissingLifecycleOperation(lifecycle, "load");
            AddMissingLifecycleOperation(lifecycle, "play");
            if (lifecycle.Operations.Contains("pause") ||
                lifecycle.Operations.Contains("resume"))
            {
                AddMissingLifecycleOperation(lifecycle, "pause");
                AddMissingLifecycleOperation(lifecycle, "resume");
            }
            AddMissingLifecycleOperation(lifecycle, "stop");
            if (report.Position.SeekTargetPositionTicks.HasValue)
            {
                AddMissingLifecycleOperation(lifecycle, "seek");
            }
        }

        private static void AddMissingLifecycleOperation(
            PlaybackQualityLifecycleAssessment lifecycle,
            string operation)
        {
            if (!lifecycle.Operations.Contains(operation) &&
                !lifecycle.Signals.Contains("lifecycle." + operation))
            {
                AddUnique(lifecycle.MissingOperations, operation);
            }
        }

        private static PlaybackQualityEnvironmentAssessment AssessEnvironment(
            PlaybackQualityReport report)
        {
            var environment = new PlaybackQualityEnvironmentAssessment
            {
                CollectorVersion = report.Environment.CollectorVersion,
                PlayerCoreVersion = report.Environment.PlayerCoreVersion,
                SourceRevision = report.Environment.SourceRevision,
                BuildConfiguration = report.Environment.BuildConfiguration
            };

            if (!string.IsNullOrWhiteSpace(environment.CollectorVersion))
            {
                AddUnique(environment.Signals, "environment.collectorVersion");
            }

            if (!string.IsNullOrWhiteSpace(environment.PlayerCoreVersion))
            {
                AddUnique(environment.Signals, "environment.playerCoreVersion");
            }

            if (!string.IsNullOrWhiteSpace(environment.SourceRevision))
            {
                AddUnique(environment.Signals, "environment.sourceRevision");
            }

            if (!string.IsNullOrWhiteSpace(environment.BuildConfiguration))
            {
                AddUnique(environment.Signals, "environment.buildConfiguration");
            }

            return environment;
        }

        private static PlaybackQualityBufferingAssessment AssessBuffering(
            PlaybackQualityReport report,
            PlaybackQualitySampleAssessment sample,
            PlaybackQualitySignalPresence signalPresence)
        {
            var readRecovery = report.ReadRecovery ?? new PlaybackQualityReadRecovery();
            var buffering = new PlaybackQualityBufferingAssessment
            {
                SubmittedAudioFrames = report.Buffers.SubmittedAudioFrames,
                QueuedAudioBuffers = report.Buffers.QueuedAudioBuffers,
                VideoStarvedPasses = report.Buffers.VideoStarvedPasses,
                AudioStarvedPasses = report.Buffers.AudioStarvedPasses,
                PlaybackDemuxReadDurationMs = report.Buffers.PlaybackDemuxReadDurationMs,
                PlaybackDemuxPacketCount = report.Buffers.PlaybackDemuxPacketCount,
                PlaybackDemuxBytes = report.Buffers.PlaybackDemuxBytes,
                PlaybackTransportProvider = report.Buffers.PlaybackTransportProvider,
                PlaybackTransportCallEvidenceStatus = report.Buffers.PlaybackTransportCallEvidenceStatus,
                PlaybackTransportReadCalls = report.Buffers.PlaybackTransportReadCalls,
                PlaybackTransportSeekCalls = report.Buffers.PlaybackTransportSeekCalls,
                PlaybackTransportReadWaitMs = report.Buffers.PlaybackTransportReadWaitMs,
                PlaybackTransportSeekWaitMs = report.Buffers.PlaybackTransportSeekWaitMs,
                PlaybackTransportSeekDistanceBytes = report.Buffers.PlaybackTransportSeekDistanceBytes,
                ReadErrorCount = readRecovery.ReadErrorCount,
                ReadRetryCount = readRecovery.ReadRetryCount,
                ReadRecoveryCount = readRecovery.ReadRecoveryCount,
                MaxConsecutiveReadErrors = readRecovery.MaxConsecutiveReadErrors,
                LastReadErrorCode = readRecovery.LastReadErrorCode,
                FatalReadErrorCode = readRecovery.FatalReadErrorCode,
                LastReadRecoveryDurationMs = readRecovery.LastReadRecoveryDurationMs
            };

            var hasBufferEvidence =
                buffering.SubmittedAudioFrames > 0 ||
                buffering.QueuedAudioBuffers > 0 ||
                buffering.VideoStarvedPasses > 0 ||
                buffering.AudioStarvedPasses > 0 ||
                signalPresence.Has("buffers.submittedAudioFrames") ||
                signalPresence.Has("buffers.queuedAudioBuffers") ||
                signalPresence.Has("buffers.videoStarvedPasses") ||
                signalPresence.Has("buffers.audioStarvedPasses") ||
                buffering.PlaybackDemuxPacketCount > 0 ||
                signalPresence.Has("buffers.playbackDemuxReadDurationMs") ||
                signalPresence.Has("buffers.playbackDemuxPacketCount") ||
                signalPresence.Has("buffers.playbackDemuxBytes") ||
                signalPresence.Has("buffers.playbackTransportCallEvidenceStatus") ||
                buffering.ReadErrorCount > 0 ||
                signalPresence.Has("readRecovery.readErrorCount");
            if (hasBufferEvidence)
            {
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.submittedAudioFrames");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.queuedAudioBuffers");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.videoStarvedPasses");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.audioStarvedPasses");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackDemuxReadDurationMs");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackDemuxPacketCount");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackDemuxBytes");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackTransportProvider");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackTransportCallEvidenceStatus");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackTransportReadCalls");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackTransportSeekCalls");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackTransportReadWaitMs");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackTransportSeekWaitMs");
                AddBufferSignalIfPresent(buffering, signalPresence, "buffers.playbackTransportSeekDistanceBytes");
                AddBufferSignalIfPresent(buffering, signalPresence, "readRecovery.readErrorCount");
                AddBufferSignalIfPresent(buffering, signalPresence, "readRecovery.readRetryCount");
                AddBufferSignalIfPresent(buffering, signalPresence, "readRecovery.readRecoveryCount");
                AddBufferSignalIfPresent(buffering, signalPresence, "readRecovery.maxConsecutiveReadErrors");
                AddBufferSignalIfPresent(buffering, signalPresence, "readRecovery.lastReadErrorCode");
                AddBufferSignalIfPresent(buffering, signalPresence, "readRecovery.fatalReadErrorCode");
                AddBufferSignalIfPresent(buffering, signalPresence, "readRecovery.lastReadRecoveryDurationMs");
            }

            ApplyThroughputAttribution(report, sample, buffering);

            foreach (var check in report.Checks)
            {
                if (check.Status == "fail" &&
                    check.FailureArea == "buffering" &&
                    !string.IsNullOrWhiteSpace(check.Signal))
                {
                    AddUnique(buffering.FailedSignals, check.Signal);
                    AddUnique(buffering.Signals, check.Signal);
                }
            }

            if (buffering.FailedSignals.Count > 0)
            {
                buffering.Status = buffering.FailedSignals.Exists(signal =>
                    signal.StartsWith("readRecovery.", StringComparison.Ordinal))
                    ? "read-recovery-failed"
                    : "starved";
                buffering.Reason = buffering.Status == "read-recovery-failed"
                    ? "Demux read recovery failed expected retry or recovery evidence."
                    : "Playback supply starvation failed expected buffering thresholds.";
                return buffering;
            }

            if (!hasBufferEvidence)
            {
                buffering.Status = "missing-evidence";
                buffering.Reason = "Buffering and starvation telemetry is missing.";
                return buffering;
            }

            if (buffering.VideoStarvedPasses > 0 || buffering.AudioStarvedPasses > 0)
            {
                buffering.Status = "observed-starvation";
                buffering.Reason = "Playback starvation was observed but no buffering threshold failed.";
                return buffering;
            }

            buffering.Status = "stable";
            buffering.Reason = "Buffering telemetry is available and no starvation failures were reported.";
            return buffering;
        }

        private static void ApplyThroughputAttribution(
            PlaybackQualityReport report,
            PlaybackQualitySampleAssessment sample,
            PlaybackQualityBufferingAssessment buffering)
        {
            var attribution = PlaybackQualityThroughputAttributionPolicy.Assess(
                report,
                sample.Status == "insufficient");
            buffering.ThroughputAttribution = attribution.Attribution;
            buffering.ThroughputReason = attribution.Reason;
            buffering.PlaybackDemuxReadRatio = attribution.DemuxReadRatio;
            buffering.PlaybackTransportReadWaitRatio = attribution.TransportReadWaitRatio;
        }

        private static void AddBufferSignalIfPresent(
            PlaybackQualityBufferingAssessment buffering,
            PlaybackQualitySignalPresence signalPresence,
            string signal)
        {
            if (signalPresence.HasCapturedSignals)
            {
                if (signalPresence.Has(signal))
                {
                    AddUnique(buffering.Signals, signal);
                }

                return;
            }

            AddUnique(buffering.Signals, signal);
        }

        private static bool HasBufferSignalEvidence(PlaybackQualitySignalPresence signalPresence)
        {
            return signalPresence.Has("buffers.submittedAudioFrames") ||
                signalPresence.Has("buffers.queuedAudioBuffers") ||
                signalPresence.Has("buffers.videoStarvedPasses") ||
                signalPresence.Has("buffers.audioStarvedPasses");
        }

        private static PlaybackQualityAvSyncAssessment AssessAvSync(
            PlaybackQualityReport report)
        {
            var sync = new PlaybackQualityAvSyncAssessment
            {
                Presentation = report.Sync.Presentation,
                AudioClockTicks = report.Sync.AudioClockTicks,
                VideoPositionTicks = report.Sync.VideoPositionTicks,
                AudioVideoDriftMsP50 = report.Sync.AudioVideoDriftMsP50,
                AudioVideoDriftMsP95 = report.Sync.AudioVideoDriftMsP95,
                AudioVideoDriftMsP99 = report.Sync.AudioVideoDriftMsP99,
                AudioVideoDriftMsMax = report.Sync.AudioVideoDriftMsMax
            };

            if (HasKnownVideoOnlyTrackLayout(report))
            {
                sync.Status = "not-applicable";
                sync.Reason = "No audio track was discovered; A/V sync cannot be evaluated.";
                return sync;
            }

            var hasClockEvidence = sync.AudioClockTicks != 0 || sync.VideoPositionTicks != 0;
            var hasClockPair = sync.AudioClockTicks != 0 && sync.VideoPositionTicks != 0;
            var hasDriftEvidence =
                sync.AudioVideoDriftMsP50 > 0 ||
                sync.AudioVideoDriftMsP95 > 0 ||
                sync.AudioVideoDriftMsP99 > 0 ||
                sync.AudioVideoDriftMsMax > 0;
            if (hasClockEvidence)
            {
                AddUnique(sync.Signals, "sync.audioClockTicks");
                AddUnique(sync.Signals, "sync.videoPositionTicks");
            }

            if (hasClockPair)
            {
                sync.ClockDeltaTicks = sync.VideoPositionTicks - sync.AudioClockTicks;
                sync.ClockDeltaMs = sync.ClockDeltaTicks / 10000.0;
                sync.DriftDirection = ClassifyAvSyncDriftDirection(sync.ClockDeltaTicks);
                AddUnique(sync.Signals, "sync.clockDeltaMs");
                AddUnique(sync.Signals, "sync.driftDirection");
            }

            if (hasDriftEvidence)
            {
                AddUnique(sync.Signals, "sync.audioVideoDriftMsP50");
                AddUnique(sync.Signals, "sync.audioVideoDriftMsP95");
                AddUnique(sync.Signals, "sync.audioVideoDriftMsP99");
                AddUnique(sync.Signals, "sync.audioVideoDriftMsMax");
            }

            foreach (var check in report.Checks)
            {
                if (check.Status == "fail" &&
                    check.FailureArea == "av-sync" &&
                    !string.IsNullOrWhiteSpace(check.Signal))
                {
                    AddUnique(sync.FailedSignals, check.Signal);
                    AddUnique(sync.Signals, check.Signal);
                }
            }

            if (sync.FailedSignals.Count > 0)
            {
                sync.Status = "drift";
                sync.Reason = "A/V sync drift failed expected thresholds.";
                return sync;
            }

            if (!hasClockEvidence && !hasDriftEvidence)
            {
                sync.Status = "missing-evidence";
                sync.Reason = "A/V sync telemetry is missing.";
                return sync;
            }

            sync.Status = "synced";
            sync.Reason = "A/V sync telemetry is available and no sync threshold failed.";
            return sync;
        }

        private static bool HasKnownVideoOnlyTrackLayout(PlaybackQualityReport report)
        {
            var videoTrackCount = CountOrListCount(report.Tracks.VideoTrackCount, report.Tracks.Video);
            var audioTrackCount = CountOrListCount(report.Tracks.AudioTrackCount, report.Tracks.Audio);
            return videoTrackCount > 0 && audioTrackCount == 0;
        }

        private static string ClassifyAvSyncDriftDirection(long clockDeltaTicks)
        {
            if (clockDeltaTicks > 0)
            {
                return "video-ahead";
            }

            if (clockDeltaTicks < 0)
            {
                return "audio-ahead";
            }

            return "aligned";
        }

        private static PlaybackQualityColorPipelineAssessment AssessColorPipeline(
            PlaybackQualityReport report)
        {
            var color = new PlaybackQualityColorPipelineAssessment
            {
                ExpectationProfile = report.ColorPipeline.ExpectationProfile,
                ActualHdrOutput = report.ColorPipeline.ActualHdrOutput,
                SwapChainFormat = report.ColorPipeline.SwapChainFormat,
                SwapChainColorSpace = report.ColorPipeline.SwapChainColorSpace,
                IsTenBitSwapChain = report.ColorPipeline.IsTenBitSwapChain,
                DxgiInput = report.ColorPipeline.DxgiInput,
                DxgiOutput = report.ColorPipeline.DxgiOutput,
                ConversionStatus = report.ColorPipeline.ConversionStatus,
                IsVideoProcessorColorSpaceValidated = report.ColorPipeline.IsVideoProcessorColorSpaceValidated,
                ForceSdrOutput = report.ColorPipeline.ForceSdrOutput
            };

            AddColorPipelineSignals(color);
            foreach (var check in report.Checks)
            {
                if (check.Status == "fail" &&
                    check.FailureArea == "color-pipeline" &&
                    !string.IsNullOrWhiteSpace(check.Signal))
                {
                    AddUnique(color.MismatchedSignals, check.Signal);
                    AddUnique(color.Signals, check.Signal);
                }
            }

            if (color.MismatchedSignals.Count > 0)
            {
                color.Status = "mismatch";
                color.Reason = "Color pipeline observations did not match expected output.";
                return color;
            }

            if (color.Signals.Count == 0)
            {
                color.Status = "missing-evidence";
                color.Reason = "Color pipeline telemetry is missing.";
                return color;
            }

            color.Status = "matched";
            color.Reason = "Color pipeline telemetry is available and has no color-pipeline mismatches.";
            return color;
        }

        private static void AddColorPipelineSignals(PlaybackQualityColorPipelineAssessment color)
        {
            if (!string.IsNullOrWhiteSpace(color.ExpectationProfile))
            {
                AddUnique(color.Signals, "colorPipeline.expectationProfile");
            }

            if (!string.IsNullOrWhiteSpace(color.ActualHdrOutput))
            {
                AddUnique(color.Signals, "colorPipeline.actualHdrOutput");
            }

            if (!string.IsNullOrWhiteSpace(color.SwapChainFormat))
            {
                AddUnique(color.Signals, "colorPipeline.swapChainFormat");
            }

            if (!string.IsNullOrWhiteSpace(color.SwapChainColorSpace))
            {
                AddUnique(color.Signals, "colorPipeline.swapChainColorSpace");
            }

            if (color.IsTenBitSwapChain)
            {
                AddUnique(color.Signals, "colorPipeline.isTenBitSwapChain");
            }

            if (!string.IsNullOrWhiteSpace(color.DxgiInput))
            {
                AddUnique(color.Signals, "colorPipeline.dxgiInput");
            }

            if (!string.IsNullOrWhiteSpace(color.DxgiOutput))
            {
                AddUnique(color.Signals, "colorPipeline.dxgiOutput");
            }

            if (!string.IsNullOrWhiteSpace(color.ConversionStatus))
            {
                AddUnique(color.Signals, "colorPipeline.conversionStatus");
            }

            if (color.IsVideoProcessorColorSpaceValidated)
            {
                AddUnique(color.Signals, "colorPipeline.isVideoProcessorColorSpaceValidated");
            }

            if (color.ForceSdrOutput)
            {
                AddUnique(color.Signals, "colorPipeline.forceSdrOutput");
            }
        }

        private static PlaybackQualitySourceAssessment AssessSource(PlaybackQualityReport report)
        {
            var source = new PlaybackQualitySourceAssessment
            {
                VideoMetadataProvider = report.Source.VideoMetadataProvider,
                VideoMetadataStatus = report.Source.VideoMetadataStatus,
                HasDirectStreamUrl = report.Source.HasDirectStreamUrl,
                DirectStreamProtocol = report.Source.DirectStreamProtocol,
                Container = report.Source.Container,
                Bitrate = report.Source.Bitrate,
                DurationTicks = report.Source.DurationTicks,
                ContainerStartTimeTicks = report.Source.ContainerStartTimeTicks,
                VideoStreamStartTimeTicks = report.Source.VideoStreamStartTimeTicks,
                Codec = report.Source.Codec,
                Width = report.Source.Width,
                Height = report.Source.Height,
                FrameRate = report.Source.FrameRate,
                VideoRange = report.Source.VideoRange,
                ColorPrimaries = report.Source.ColorPrimaries,
                ColorTransfer = report.Source.ColorTransfer,
                ColorSpace = report.Source.ColorSpace,
                HasChapterMetadata = report.Source.HasChapterMetadata,
                ChapterCount = report.Source.ChapterCount,
                HdrKind = report.Source.HdrKind,
                HdrPlaybackStrategy = report.Source.HdrPlaybackStrategy,
                IsHdr = report.Source.IsHdr,
                IsDirectPlayable = report.Source.IsDirectPlayable,
                IsDolbyVision = report.Source.IsDolbyVision,
                DolbyVisionProfile = report.Source.DolbyVisionProfile,
                DolbyVisionCompatibilityId = report.Source.DolbyVisionCompatibilityId,
                HasHdr10BaseLayer = report.Source.HasHdr10BaseLayer,
                HasHlgBaseLayer = report.Source.HasHlgBaseLayer
            };
            foreach (var chapter in report.Source.Chapters)
            {
                source.Chapters.Add(new PlaybackQualityChapter
                {
                    Name = chapter.Name,
                    StartPositionTicks = chapter.StartPositionTicks,
                    ImageTag = chapter.ImageTag
                });
            }

            AddSourceSignals(source);
            foreach (var check in report.Checks)
            {
                if (check.Status == "fail" &&
                    check.FailureArea == "unsupported-source" &&
                    !string.IsNullOrWhiteSpace(check.Signal))
                {
                    AddUnique(source.MismatchedSignals, check.Signal);
                    AddUnique(source.Signals, check.Signal);
                }
            }

            if (RequiresObservedSourceMetadata(report) &&
                (!string.Equals(source.VideoMetadataProvider, "native-playback", StringComparison.Ordinal) ||
                    !string.Equals(source.VideoMetadataStatus, "observed", StringComparison.Ordinal)))
            {
                source.Status = "unverified";
                source.Reason =
                    "Completed native playback source metadata was not captured from the native playback graph.";
                return source;
            }

            if (source.MismatchedSignals.Count > 0)
            {
                source.Status = "mismatch";
                source.Reason = "Source metadata did not match expected reference metadata.";
                return source;
            }

            if (string.IsNullOrWhiteSpace(source.Codec) &&
                source.FrameRate <= 0 &&
                string.IsNullOrWhiteSpace(source.HdrKind))
            {
                source.Status = "missing-evidence";
                source.Reason = "Source codec, frame rate, and HDR kind are missing.";
                return source;
            }

            if (!source.IsDirectPlayable &&
                (source.IsDolbyVision || source.HdrKind == "DolbyVisionUnsupported"))
            {
                source.Status = "unsupported";
                source.Reason = "Parsed source is not directly playable by the current Core HDR policy.";
                return source;
            }

            source.Status = "matched";
            source.Reason = "Parsed source metadata is available and has no unsupported-source mismatches.";
            return source;
        }

        private static PlaybackQualityRuntimeMetricsAssessment AssessRuntimeMetrics(
            PlaybackQualityReport report)
        {
            var metrics = new PlaybackQualityRuntimeMetricsAssessment
            {
                Status = string.IsNullOrWhiteSpace(report.RuntimeMetrics.Status)
                    ? "unknown"
                    : report.RuntimeMetrics.Status,
                ProviderStatus = string.IsNullOrWhiteSpace(report.RuntimeMetrics.ProviderStatus)
                    ? "unknown"
                    : report.RuntimeMetrics.ProviderStatus,
                Reason = report.RuntimeMetrics.Reason,
                HasSnapshot = report.RuntimeMetrics.HasSnapshot,
                HasPlaybackSample = report.RuntimeMetrics.HasPlaybackSample,
                ProcessWallClockMs = report.RuntimeMetrics.ProcessWallClockMs,
                ProcessCpuTimeMs = report.RuntimeMetrics.ProcessCpuTimeMs,
                ProcessCpuUtilizationRatio = report.RuntimeMetrics.ProcessCpuUtilizationRatio
            };

            var hasKnownStatus = metrics.Status != "unknown";
            if (hasKnownStatus)
            {
                AddUnique(metrics.Signals, "runtimeMetrics.status");
            }

            if (metrics.ProviderStatus != "unknown")
            {
                AddUnique(metrics.Signals, "runtimeMetrics.providerStatus");
            }

            if (!string.IsNullOrWhiteSpace(metrics.Reason))
            {
                AddUnique(metrics.Signals, "runtimeMetrics.reason");
            }

            if (hasKnownStatus)
            {
                AddUnique(metrics.Signals, "runtimeMetrics.hasSnapshot");
                AddUnique(metrics.Signals, "runtimeMetrics.hasPlaybackSample");
            }

            if (metrics.ProcessWallClockMs > 0)
            {
                AddUnique(metrics.Signals, "runtimeMetrics.processWallClockMs");
            }

            if (metrics.ProcessCpuTimeMs > 0)
            {
                AddUnique(metrics.Signals, "runtimeMetrics.processCpuTimeMs");
            }

            if (metrics.ProcessCpuUtilizationRatio > 0)
            {
                AddUnique(metrics.Signals, "runtimeMetrics.processCpuUtilizationRatio");
            }

            return metrics;
        }

        private static void AddSourceSignals(PlaybackQualitySourceAssessment source)
        {
            var hasSourceEvidence =
                !string.IsNullOrWhiteSpace(source.Codec) ||
                source.HasDirectStreamUrl ||
                !string.IsNullOrWhiteSpace(source.DirectStreamProtocol) ||
                !string.IsNullOrWhiteSpace(source.Container) ||
                source.Bitrate > 0 ||
                source.DurationTicks > 0 ||
                source.Width > 0 ||
                source.Height > 0 ||
                source.FrameRate > 0 ||
                !string.IsNullOrWhiteSpace(source.VideoRange) ||
                !string.IsNullOrWhiteSpace(source.ColorPrimaries) ||
                !string.IsNullOrWhiteSpace(source.ColorTransfer) ||
                !string.IsNullOrWhiteSpace(source.ColorSpace) ||
                source.HasChapterMetadata ||
                source.ChapterCount.HasValue ||
                source.Chapters.Count > 0 ||
                !string.IsNullOrWhiteSpace(source.HdrKind) ||
                !string.IsNullOrWhiteSpace(source.HdrPlaybackStrategy);

            if (!string.IsNullOrWhiteSpace(source.VideoMetadataProvider))
            {
                AddUnique(source.Signals, "source.videoMetadataProvider");
            }

            if (!string.IsNullOrWhiteSpace(source.VideoMetadataStatus))
            {
                AddUnique(source.Signals, "source.videoMetadataStatus");
            }

            if (!string.IsNullOrWhiteSpace(source.Codec))
            {
                AddUnique(source.Signals, "source.codec");
            }

            if (source.HasDirectStreamUrl)
            {
                AddUnique(source.Signals, "source.hasDirectStreamUrl");
            }

            if (!string.IsNullOrWhiteSpace(source.DirectStreamProtocol))
            {
                AddUnique(source.Signals, "source.directStreamProtocol");
            }

            if (!string.IsNullOrWhiteSpace(source.Container))
            {
                AddUnique(source.Signals, "source.container");
            }

            if (source.Bitrate > 0)
            {
                AddUnique(source.Signals, "source.bitrate");
            }

            if (source.DurationTicks > 0)
            {
                AddUnique(source.Signals, "source.durationTicks");
            }

            if (source.ContainerStartTimeTicks.HasValue)
            {
                AddUnique(source.Signals, "source.containerStartTimeTicks");
            }

            if (source.VideoStreamStartTimeTicks.HasValue)
            {
                AddUnique(source.Signals, "source.videoStreamStartTimeTicks");
            }

            if (source.Width > 0)
            {
                AddUnique(source.Signals, "source.width");
            }

            if (source.Height > 0)
            {
                AddUnique(source.Signals, "source.height");
            }

            if (source.FrameRate > 0)
            {
                AddUnique(source.Signals, "source.frameRate");
            }

            if (!string.IsNullOrWhiteSpace(source.VideoRange))
            {
                AddUnique(source.Signals, "source.videoRange");
            }

            if (!string.IsNullOrWhiteSpace(source.ColorPrimaries))
            {
                AddUnique(source.Signals, "source.colorPrimaries");
            }

            if (!string.IsNullOrWhiteSpace(source.ColorTransfer))
            {
                AddUnique(source.Signals, "source.colorTransfer");
            }

            if (!string.IsNullOrWhiteSpace(source.ColorSpace))
            {
                AddUnique(source.Signals, "source.colorSpace");
            }

            if (source.HasChapterMetadata)
            {
                AddUnique(source.Signals, "source.hasChapterMetadata");
            }

            if (source.HasChapterMetadata ||
                source.ChapterCount.HasValue ||
                source.Chapters.Count > 0)
            {
                AddUnique(source.Signals, "source.chapterCount");
            }

            foreach (var chapter in source.Chapters)
            {
                AddUnique(source.Signals, "source.chapters.startPositionTicks");
                if (!string.IsNullOrWhiteSpace(chapter.Name))
                {
                    AddUnique(source.Signals, "source.chapters.name");
                }

                if (!string.IsNullOrWhiteSpace(chapter.ImageTag))
                {
                    AddUnique(source.Signals, "source.chapters.imageTag");
                }
            }

            if (!string.IsNullOrWhiteSpace(source.HdrKind))
            {
                AddUnique(source.Signals, "source.hdrKind");
            }

            if (!string.IsNullOrWhiteSpace(source.HdrPlaybackStrategy))
            {
                AddUnique(source.Signals, "source.hdrPlaybackStrategy");
            }

            if (hasSourceEvidence)
            {
                AddUnique(source.Signals, "source.isHdr");
                AddUnique(source.Signals, "source.isDirectPlayable");
                AddUnique(source.Signals, "source.isDolbyVision");
                AddUnique(source.Signals, "source.hasHdr10BaseLayer");
                AddUnique(source.Signals, "source.hasHlgBaseLayer");
            }

            if (source.DolbyVisionProfile.HasValue)
            {
                AddUnique(source.Signals, "source.dolbyVisionProfile");
            }

            if (source.DolbyVisionCompatibilityId.HasValue)
            {
                AddUnique(source.Signals, "source.dolbyVisionCompatibilityId");
            }
        }

        private static void AddTriageSteps(PlaybackQualityModelAnalysis analysis)
        {
            var rank = 1;
            if (analysis.OptimizationGate.Status == "blocked")
            {
                var evidenceHint = FindHint(analysis, "evidence-collection");
                if (evidenceHint != null)
                {
                    AddTriageStep(analysis, evidenceHint, rank++, "blocker");
                }
            }

            var priorityAreas = new[]
            {
                "unsupported-source",
                "error-handling",
                "color-pipeline",
                "startup",
                "buffering",
                "timeline",
                "tracks",
                "subtitles",
                "playback-lifecycle",
                "av-sync",
                "frame-pacing",
                "unknown"
            };

            foreach (var area in priorityAreas)
            {
                var hint = FindHint(analysis, area);
                if (hint == null)
                {
                    continue;
                }

                if (HasTriageStep(analysis, area))
                {
                    continue;
                }

                AddTriageStep(analysis, hint, rank++, "failure");
            }
        }

        private static PlaybackQualityInvestigationHint? FindHint(
            PlaybackQualityModelAnalysis analysis,
            string area)
        {
            foreach (var hint in analysis.InvestigationHints)
            {
                if (hint.FailureArea == area)
                {
                    return hint;
                }
            }

            return null;
        }

        private static bool HasTriageStep(
            PlaybackQualityModelAnalysis analysis,
            string area)
        {
            foreach (var step in analysis.TriageSteps)
            {
                if (step.FailureArea == area)
                {
                    return true;
                }
            }

            return false;
        }

        private static void AddTriageStep(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityInvestigationHint hint,
            int rank,
            string kind)
        {
            var step = new PlaybackQualityTriageStep
            {
                Rank = rank,
                Kind = kind,
                FailureArea = hint.FailureArea,
                SuggestedAction = hint.SuggestedAction
            };

            foreach (var signal in hint.Signals)
            {
                AddUnique(step.Signals, signal);
            }

            foreach (var target in hint.CodeTargets)
            {
                AddUnique(step.CodeTargets, target);
            }

            analysis.TriageSteps.Add(step);
        }

        private static PlaybackQualityFramePacingClassification ClassifyFramePacing(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityReport report,
            PlaybackQualitySignalPresence signalPresence)
        {
            var classification = new PlaybackQualityFramePacingClassification();
            AddFramePacingSeverity(classification, report, signalPresence);
            if (!analysis.FailureAreas.Contains("frame-pacing"))
            {
                return classification;
            }

            var sampleWindowFailure = FindFailedCheck(analysis, "SampleWindowCoverage");
            if (sampleWindowFailure != null &&
                sampleWindowFailure.FailureClass ==
                    PlaybackQualityFailureClassification.PlayerCoreBug)
            {
                classification.Pattern = "media-progress-shortfall";
                AddUnique(classification.Signals, "execution.requestedSampleDurationMs");
                AddUnique(classification.Signals, "timing.renderedVideoFrames");
                AddUnique(classification.Signals, "timing.nonPrerollDroppedFrames");
                AddUnique(
                    classification.Reasons,
                    "The completed observation window produced less media progress than requested without dominant transport or demux wait.");
                return classification;
            }

            if (HasFailedSignal(analysis, "timing.renderedVideoFrames") ||
                analysis.Sample.Status == "insufficient")
            {
                classification.Pattern = "sample-insufficient";
                AddUnique(classification.Signals, "timing.renderedVideoFrames");
                AddUnique(classification.Signals, "sample.status");
                AddUnique(classification.Reasons, "Frame pacing sample is too short to diagnose timing thresholds.");
                return classification;
            }

            if (HasFailedSignal(analysis, "display.refreshRateHz"))
            {
                classification.Pattern = "refresh-mismatch";
                AddUnique(classification.Signals, "display.refreshRateHz");
                AddUnique(classification.Reasons, "Display refresh rate did not match source cadence.");
                return classification;
            }

            if (HasFailedSignal(analysis, "buffers.videoStarvedPasses") ||
                HasFailedSignal(analysis, "buffers.audioStarvedPasses"))
            {
                classification.Pattern = "starvation-driven";
                AddFailedSignalIfPresent(analysis, classification, "buffers.videoStarvedPasses");
                AddFailedSignalIfPresent(analysis, classification, "buffers.audioStarvedPasses");
                AddUnique(classification.Reasons, "Playback starvation coincided with frame pacing failure.");
                return classification;
            }

            if (HasFailedSignal(analysis, "timing.renderIntervalMsP95"))
            {
                classification.Pattern = "sustained-jitter";
                AddUnique(classification.Signals, "timing.renderIntervalMsP95");
                AddUnique(classification.Reasons, "Render interval p95 failed, indicating repeated frame pacing jitter.");
                return classification;
            }

            if (HasFailedSignal(analysis, "timing.renderIntervalMsP99"))
            {
                classification.Pattern = "tail-jitter";
                AddUnique(classification.Signals, "timing.renderIntervalMsP99");
                AddUnique(classification.Reasons, "Render interval p99 failed while p95 did not, indicating tail jitter.");
                return classification;
            }

            if (HasFailedSignal(analysis, "timing.nonPrerollDroppedFrames"))
            {
                classification.Pattern = "dropped-frames";
                AddUnique(classification.Signals, "timing.nonPrerollDroppedFrames");
                AddUnique(classification.Reasons, "Non-preroll video drops exceeded threshold.");
                return classification;
            }

            if (analysis.Cadence.IsFractionalCadence)
            {
                classification.Pattern = "fractional-cadence";
                AddUnique(classification.Signals, "cadence.isFractionalCadence");
                AddUnique(classification.Signals, "display.refreshRateHz");
                AddUnique(classification.Reasons, "Fractional display cadence coincided with frame pacing failure.");
                return classification;
            }

            if (HasFailedSignal(analysis, "timing.maxFrameGapMs"))
            {
                classification.Pattern = "isolated-gap";
                AddUnique(classification.Signals, "timing.maxFrameGapMs");
                AddUnique(classification.Reasons, "Single max frame gap failed without sustained render interval failures.");
                return classification;
            }

            classification.Pattern = "unknown";
            AddUnique(classification.Reasons, "Frame pacing failed without a recognized timing signal.");
            return classification;
        }

        private static void AddFramePacingSeverity(
            PlaybackQualityFramePacingClassification classification,
            PlaybackQualityReport report,
            PlaybackQualitySignalPresence signalPresence)
        {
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
                (signalPresence.HasCapturedSignals &&
                    (!signalPresence.Has("timing.droppedVideoFrames") ||
                     !signalPresence.Has("timing.seekPrerollDroppedFrames"))))
                return;

            if (timing.NonPrerollDroppedFrames is not ulong drops)
            {
                classification.DropCounterStatus = "inconsistent";
                return;
            }

            classification.DropCounterStatus = "valid";
            var observedFrames = (double)timing.RenderedVideoFrames + drops;
            if (observedFrames > 0 &&
                (!signalPresence.HasCapturedSignals || signalPresence.Has("timing.renderedVideoFrames")))
                classification.DroppedVideoFramePercent = drops * 100.0 / observedFrames;
        }

        private static bool HasFailedSignal(
            PlaybackQualityModelAnalysis analysis,
            string signal)
        {
            foreach (var check in analysis.FailedChecks)
            {
                if (check.Signal == signal)
                {
                    return true;
                }
            }

            return false;
        }

        private static void AddFailedSignalIfPresent(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityFramePacingClassification classification,
            string signal)
        {
            if (HasFailedSignal(analysis, signal))
            {
                AddUnique(classification.Signals, signal);
            }
        }

        private static PlaybackQualityOptimizationGate AssessOptimizationGate(
            PlaybackQualityModelAnalysis analysis)
        {
            var gate = new PlaybackQualityOptimizationGate();
            if (analysis.Result != "fail")
            {
                gate.Status = "not-needed";
                AddUnique(gate.Blockers, "result." + analysis.Result);
                return gate;
            }

            var sampleWindowFailure = FindFailedCheck(analysis, "SampleWindowCoverage");
            var hasClassifiedSampleWindowFailure = sampleWindowFailure != null &&
                PlaybackQualityFailureClassification.IsKnown(
                    sampleWindowFailure.FailureClass);
            if (analysis.Sample.Status != "sufficient" &&
                !hasClassifiedSampleWindowFailure)
            {
                AddUnique(gate.Blockers, "sample.insufficient");
                AddUnique(gate.BlockerSignals, "sample.status");
            }

            if (!string.Equals(
                    analysis.PrimaryFailureClass,
                    PlaybackQualityFailureClassification.PlayerCoreBug,
                    StringComparison.Ordinal))
            {
                var failureClass = string.IsNullOrWhiteSpace(analysis.PrimaryFailureClass)
                    ? PlaybackQualityFailureClassification.NeedsHumanConfirmation
                    : analysis.PrimaryFailureClass;
                AddUnique(gate.Blockers, "failureClass." + failureClass);
                if (sampleWindowFailure != null &&
                    !string.IsNullOrWhiteSpace(sampleWindowFailure.Signal))
                {
                    AddUnique(gate.BlockerSignals, sampleWindowFailure.Signal);
                }
            }

            if (analysis.MissingEvidence.Count > 0)
            {
                AddUnique(gate.Blockers, "missingEvidence");
                foreach (var signal in analysis.MissingEvidence)
                {
                    AddUnique(gate.BlockerSignals, signal);
                }
            }

            if (analysis.RuntimeMetrics.Status == "unavailable" ||
                analysis.RuntimeMetrics.Status == "empty-snapshot")
            {
                AddUnique(gate.Blockers, "runtimeMetrics." + analysis.RuntimeMetrics.Status);
                AddUnique(gate.BlockerSignals, "runtimeMetrics.status");
                AddUnique(gate.BlockerSignals, "runtimeMetrics.providerStatus");
                AddUnique(gate.BlockerSignals, "runtimeMetrics.hasPlaybackSample");
            }

            if (analysis.FailureAreas.Count == 0)
            {
                AddUnique(gate.Blockers, "failureAreas.missing");
            }

            if (analysis.Source.Status == "mismatch" || analysis.Source.Status == "unsupported")
            {
                AddUnique(gate.Blockers, "source." + analysis.Source.Status);
                foreach (var signal in analysis.Source.MismatchedSignals)
                {
                    AddUnique(gate.BlockerSignals, signal);
                }
            }

            if (gate.Blockers.Count > 0)
            {
                gate.Status = "blocked";
                return gate;
            }

            gate.Status = "ready";
            gate.CanOptimizePlaybackCore = true;
            var targetArea = GetHighestPriorityFailureArea(analysis);
            if (!string.IsNullOrWhiteSpace(targetArea))
            {
                AddUnique(gate.TargetFailureAreas, targetArea);
                foreach (var check in analysis.FailedChecks)
                {
                    if (check.FailureArea == targetArea &&
                        !string.IsNullOrWhiteSpace(check.Signal))
                    {
                        AddUnique(gate.BlockerSignals, check.Signal);
                    }
                }
            }

            return gate;
        }

        private static PlaybackQualityCheck? FindFailedCheck(
            PlaybackQualityModelAnalysis analysis,
            string name)
        {
            foreach (var check in analysis.FailedChecks)
            {
                if (check.Status == "fail" && check.Name == name)
                {
                    return check;
                }
            }

            return null;
        }

        private static string GetHighestPriorityFailureArea(
            PlaybackQualityModelAnalysis analysis)
        {
            var priorityAreas = new[]
            {
                "unsupported-source",
                "error-handling",
                "color-pipeline",
                "startup",
                "buffering",
                "timeline",
                "tracks",
                "subtitles",
                "playback-lifecycle",
                "av-sync",
                "frame-pacing",
                "unknown"
            };

            foreach (var area in priorityAreas)
            {
                if (analysis.FailureAreas.Contains(area))
                {
                    return area;
                }
            }

            return "";
        }

        private static void AddMissingEvidence(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityReport report,
            PlaybackQualitySignalPresence signalPresence)
        {
            if (report.Result == "skip")
            {
                if (string.IsNullOrWhiteSpace(report.Skip.Code) &&
                    string.IsNullOrWhiteSpace(report.Skip.Reason))
                {
                    analysis.MissingEvidence.Add("skip.reason");
                }

                return;
            }

            if (report.Result == "error")
            {
                if (string.IsNullOrWhiteSpace(report.Error.Code))
                {
                    analysis.MissingEvidence.Add("error.code");
                }

                foreach (var operation in analysis.Lifecycle.MissingOperations)
                {
                    AddUnique(analysis.MissingEvidence, "lifecycle." + operation);
                }

                return;
            }

            foreach (var operation in analysis.Lifecycle.MissingOperations)
            {
                AddUnique(analysis.MissingEvidence, "lifecycle." + operation);
            }

            if (RequiresObservedSourceMetadata(report))
            {
                if (!string.Equals(
                        report.Source.VideoMetadataProvider,
                        "native-playback",
                        StringComparison.Ordinal))
                {
                    AddUnique(analysis.MissingEvidence, "source.videoMetadataProvider");
                }

                if (!string.Equals(
                        report.Source.VideoMetadataStatus,
                        "observed",
                        StringComparison.Ordinal))
                {
                    AddUnique(analysis.MissingEvidence, "source.videoMetadataStatus");
                }
            }

            if (string.IsNullOrWhiteSpace(report.Source.Codec))
            {
                analysis.MissingEvidence.Add("source.codec");
            }

            if (report.Source.FrameRate <= 0)
            {
                analysis.MissingEvidence.Add("source.frameRate");
            }

            if (report.Timing.DroppedVideoFrames.HasValue || report.Timing.SeekPrerollDroppedFrames.HasValue ||
                report.Expected?.MaxDroppedFrames.HasValue == true)
            {
                if (!report.Timing.DroppedVideoFrames.HasValue ||
                    (signalPresence.HasCapturedSignals && !signalPresence.Has("timing.droppedVideoFrames")))
                    AddUnique(analysis.MissingEvidence, "timing.droppedVideoFrames");
                if (!report.Timing.SeekPrerollDroppedFrames.HasValue ||
                    (signalPresence.HasCapturedSignals && !signalPresence.Has("timing.seekPrerollDroppedFrames")))
                    AddUnique(analysis.MissingEvidence, "timing.seekPrerollDroppedFrames");
                if (report.Timing.DroppedVideoFrames < report.Timing.SeekPrerollDroppedFrames)
                    AddUnique(analysis.MissingEvidence, "timing.nonPrerollDroppedFrames");
            }
            if (PlaybackQualitySampleWindowPolicy.IncludesPreSeekWindow(report) &&
                !PlaybackQualitySampleWindowPolicy.PreSeekDrops(report.Position).HasValue)
                AddUnique(analysis.MissingEvidence, "position.preSeekPrerollDroppedFrames");

            // Historical checks tested the raw total. Their recorded failure is
            // retained for diagnosis but cannot authorize a continuity tuning run.
            if (HasFailedSignal(analysis, "timing.droppedVideoFrames"))
                AddUnique(analysis.MissingEvidence, "timing.nonPrerollDroppedFrames");

            if (report.Timing.RenderedVideoFrames == 0 &&
                !signalPresence.Has("timing.renderedVideoFrames"))
            {
                analysis.MissingEvidence.Add("timing.renderedVideoFrames");
            }

            if (report.Expected != null &&
                report.Expected.MaxStartupDurationMs.HasValue &&
                report.Startup.StartupDurationMs <= 0)
            {
                analysis.MissingEvidence.Add("startup.startupDurationMs");
            }

            if (IsExpectedUnsupportedSource(report.Expected))
            {
                return;
            }

            if (report.Expected != null &&
                report.Expected.MaxSeekPositionErrorMs.HasValue &&
                !report.Position.SeekPositionErrorMs.HasValue &&
                (!report.Position.SeekTargetPositionTicks.HasValue ||
                    !report.Position.ActualPositionTicks.HasValue))
            {
                analysis.MissingEvidence.Add("position.seekPositionErrorMs");
            }

            if (report.Position.SeekTargetPositionTicks.HasValue &&
                report.Execution != null &&
                PlaybackQualityEvidenceLevel.MeetsMinimum(
                    report.Execution.EvidenceLevel,
                    PlaybackQualityEvidenceLevel.NativePlayback))
            {
                AddMissingTimelineEvidence(analysis, report.Source.DurationTicks > 0, "source.durationTicks");
                AddMissingTimelineEvidence(analysis, report.Source.ContainerStartTimeTicks.HasValue, "source.containerStartTimeTicks");
                AddMissingTimelineEvidence(analysis, report.Source.VideoStreamStartTimeTicks.HasValue, "source.videoStreamStartTimeTicks");
                AddMissingTimelineEvidence(analysis, report.Position.SeekDemuxTargetTicks.HasValue, "position.seekDemuxTargetTicks");
                AddMissingTimelineEvidence(analysis, report.Position.FirstPresentedPositionTicks.HasValue, "position.firstPresentedPositionTicks");
                AddMissingTimelineEvidence(analysis, report.Position.PostSeekPositionTicks.HasValue, "position.postSeekPositionTicks");
                AddMissingTimelineEvidence(analysis, report.Position.PostSeekAdvanced.HasValue, "position.postSeekAdvanced");
                AddMissingTimelineEvidence(analysis, report.Position.SeekOperationDurationMs.HasValue, "position.seekOperationDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekRecoveryDurationMs.HasValue, "position.seekRecoveryDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekLockWaitDurationMs.HasValue, "position.seekLockWaitDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekExecutionDurationMs.HasValue, "position.seekExecutionDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekQuiesceDurationMs.HasValue, "position.seekQuiesceDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekReplayPreparationDurationMs.HasValue, "position.seekReplayPreparationDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekStateResetDurationMs.HasValue, "position.seekStateResetDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekMediaRepositionDurationMs.HasValue, "position.seekMediaRepositionDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekDependentDecoderFlushDurationMs.HasValue, "position.seekDependentDecoderFlushDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekPrerollRenderDurationMs.HasValue, "position.seekPrerollRenderDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekWorkerRestartDurationMs.HasValue, "position.seekWorkerRestartDurationMs");
                AddMissingTimelineEvidence(analysis, report.Position.SeekPacketCacheEnabled.HasValue, "position.seekPacketCacheEnabled");
                AddMissingTimelineEvidence(analysis, report.Position.SeekPacketCacheHit.HasValue, "position.seekPacketCacheHit");
                AddMissingTimelineEvidence(analysis, report.Position.SeekPacketCachePacketCount.HasValue, "position.seekPacketCachePacketCount");
                AddMissingTimelineEvidence(analysis, report.Position.SeekPacketCacheBytes.HasValue, "position.seekPacketCacheBytes");
                AddMissingTimelineEvidence(analysis, report.Position.SeekPacketCacheWindowDurationTicks.HasValue, "position.seekPacketCacheWindowDurationTicks");
                AddMissingTimelineEvidence(analysis, !string.IsNullOrWhiteSpace(report.Position.SeekFallbackReason), "position.seekFallbackReason");
            }

            if (report.Expected != null &&
                report.Expected.MaxRenderIntervalMsP95.HasValue &&
                report.Timing.RenderIntervalMsP95 <= 0)
            {
                analysis.MissingEvidence.Add("timing.renderIntervalMsP95");
            }

            if (report.Expected != null &&
                report.Expected.MaxFrameGapMs.HasValue &&
                report.Timing.MaxFrameGapMs <= 0)
            {
                analysis.MissingEvidence.Add("timing.maxFrameGapMs");
            }

            if (report.Expected != null &&
                report.Expected.MaxRenderIntervalMsP99.HasValue &&
                report.Timing.RenderIntervalMsP99 <= 0)
            {
                analysis.MissingEvidence.Add("timing.renderIntervalMsP99");
            }

            if (report.Source.FrameRate > 0 && report.Timing.ExpectedFrameDurationMs <= 0)
            {
                analysis.MissingEvidence.Add("timing.expectedFrameDurationMs");
            }

            if (analysis.FailureAreas.Contains("frame-pacing"))
            {
                if (report.Timing.FramePacingSourceFrameRate <= 0)
                {
                    AddUnique(analysis.MissingEvidence, "timing.framePacingSourceFrameRate");
                }

                if (report.Timing.LateFrameDropToleranceMs <= 0)
                {
                    AddUnique(analysis.MissingEvidence, "timing.lateFrameDropToleranceMs");
                }
            }

            var avSyncApplies = !HasKnownVideoOnlyTrackLayout(report);
            if (avSyncApplies &&
                report.Expected != null &&
                report.Expected.MaxAudioVideoDriftMsP95.HasValue &&
                report.Sync.AudioVideoDriftMsP95 <= 0 &&
                !signalPresence.Has("sync.audioVideoDriftMsP95"))
            {
                analysis.MissingEvidence.Add("sync.audioVideoDriftMsP95");
            }

            if (avSyncApplies &&
                report.Sync.AudioVideoDriftMsP95 <= 0 &&
                report.Timing.RenderedVideoFrames == 0 &&
                !signalPresence.Has("sync.audioVideoDriftMsP95"))
            {
                AddUnique(analysis.MissingEvidence, "sync.audioVideoDriftMsP95");
            }

            if (report.Buffers.QueuedAudioBuffers == 0 &&
                report.Timing.RenderedVideoFrames == 0 &&
                !HasBufferSignalEvidence(signalPresence))
            {
                analysis.MissingEvidence.Add("buffers.queuedAudioBuffers");
            }

            if (report.Expected != null &&
                !string.IsNullOrWhiteSpace(report.Expected.HdrOutput) &&
                string.IsNullOrWhiteSpace(report.ColorPipeline.ActualHdrOutput))
            {
                analysis.MissingEvidence.Add("colorPipeline.actualHdrOutput");
            }

            if (report.Expected != null &&
                !string.IsNullOrWhiteSpace(report.Expected.HdrOutput) &&
                string.IsNullOrWhiteSpace(report.ColorPipeline.ExpectationProfile))
            {
                analysis.MissingEvidence.Add("colorPipeline.expectationProfile");
            }

            if (report.Expected != null &&
                PlaybackQualityColorExpectationPolicy.RequiresSurfaceEvidence(report.Expected))
            {
                if (string.IsNullOrWhiteSpace(report.ColorPipeline.SwapChainFormat))
                {
                    AddUnique(analysis.MissingEvidence, "colorPipeline.swapChainFormat");
                }

                if (string.IsNullOrWhiteSpace(report.ColorPipeline.SwapChainColorSpace))
                {
                    AddUnique(analysis.MissingEvidence, "colorPipeline.swapChainColorSpace");
                }

                if (PlaybackQualityColorExpectationPolicy.RequiresTenBitSwapChain(report.Expected) &&
                    !HasTenBitSwapChainEvidence(report, signalPresence))
                {
                    AddUnique(analysis.MissingEvidence, "colorPipeline.isTenBitSwapChain");
                }
            }

            if (string.IsNullOrWhiteSpace(report.ColorPipeline.DxgiInput))
            {
                AddUnique(analysis.MissingEvidence, "colorPipeline.dxgiInput");
            }

            if (report.Expected != null &&
                !string.IsNullOrWhiteSpace(report.Expected.DxgiOutput) &&
                string.IsNullOrWhiteSpace(report.ColorPipeline.DxgiOutput))
            {
                analysis.MissingEvidence.Add("colorPipeline.dxgiOutput");
            }

            if (report.Expected != null &&
                report.Expected.RequireValidatedConversion &&
                string.IsNullOrWhiteSpace(report.ColorPipeline.ConversionStatus))
            {
                analysis.MissingEvidence.Add("colorPipeline.conversionStatus");
            }

            if (string.IsNullOrWhiteSpace(report.Display.HdrStatus))
            {
                analysis.MissingEvidence.Add("display.hdrStatus");
            }

            if (report.Display.RefreshRateHz <= 0)
            {
                analysis.MissingEvidence.Add("display.refreshRateHz");
            }
        }

        private static bool IsExpectedUnsupportedSource(PlaybackQualityExpected? expected)
        {
            return expected != null &&
                ((expected.IsDirectPlayable.HasValue && !expected.IsDirectPlayable.Value) ||
                string.Equals(
                    expected.HdrKind,
                    "DolbyVisionUnsupported",
                    System.StringComparison.Ordinal));
        }

        private static bool HasTenBitSwapChainEvidence(
            PlaybackQualityReport report,
            PlaybackQualitySignalPresence signalPresence)
        {
            if (signalPresence.HasCapturedSignals)
            {
                return signalPresence.Has("colorPipeline.isTenBitSwapChain");
            }

            return report.ColorPipeline.IsTenBitSwapChain;
        }

        private static PlaybackQualitySampleAssessment AssessSample(PlaybackQualityReport report)
        {
            var sample = new PlaybackQualitySampleAssessment
            {
                RenderedVideoFrames = report.Timing.RenderedVideoFrames,
                MinRenderedVideoFrames = report.Expected?.MinRenderedVideoFrames,
                RequestedSampleDurationMs = report.Execution?.RequestedSampleDurationMs ?? 0,
                ObservedSampleWallClockDurationMs =
                    report.Execution?.ObservedSampleWallClockDurationMs ?? 0
            };
            var sampleFrameRate = GetSampleFrameRate(report);
            if (sampleFrameRate > 0)
            {
                sample.ObservedSampleDurationMs =
                    PlaybackQualitySampleWindowPolicy.GetObservedMediaDurationMs(report);
                if (report.Expected != null && report.Expected.MinRenderedVideoFrames.HasValue)
                {
                    sample.MinimumSampleDurationMs =
                        report.Expected.MinRenderedVideoFrames.Value * 1000.0 / sampleFrameRate;
                }

                sample.MinimumSampleDurationMs = Math.Max(
                    sample.MinimumSampleDurationMs,
                    PlaybackQualitySampleWindowPolicy.GetRequiredMediaDurationMs(report));
            }

            if (report.Expected != null && report.Expected.MinRenderedVideoFrames.HasValue)
            {
                var remaining = report.Expected.MinRenderedVideoFrames.Value - (long)report.Timing.RenderedVideoFrames;
                sample.AdditionalRenderedFramesRequired = remaining > 0 ? remaining : 0;
            }

            if (report.Timing.RenderedVideoFrames == 0)
            {
                sample.Status = "insufficient";
                sample.Reason = "No rendered video frames were captured; collect a real playback sample before optimizing playback core.";
                return sample;
            }

            if (report.Expected != null &&
                report.Expected.MinRenderedVideoFrames.HasValue &&
                report.Timing.RenderedVideoFrames < (ulong)report.Expected.MinRenderedVideoFrames.Value)
            {
                sample.Status = "insufficient";
                sample.Reason = "Rendered frame sample is below the expected minimum; do not tune frame pacing from this run alone.";
                return sample;
            }

            if (sampleFrameRate > 0 && sample.RequestedSampleDurationMs > 0)
            {
                var requiredDurationMs =
                    PlaybackQualitySampleWindowPolicy.GetRequiredMediaDurationMs(report);
                var boundaryToleranceMs =
                    PlaybackQualitySampleWindowPolicy.GetCaptureBoundaryToleranceMs(report);
                if (sample.ObservedSampleDurationMs + boundaryToleranceMs < requiredDurationMs)
                {
                    var remainingDurationMs = requiredDurationMs - sample.ObservedSampleDurationMs;
                    sample.AdditionalRenderedFramesRequired = Math.Max(
                        sample.AdditionalRenderedFramesRequired,
                        (long)Math.Ceiling(remainingDurationMs * sampleFrameRate / 1000.0));
                    sample.Status = "insufficient";
                    sample.Reason = "Rendered playback sample did not cover the requested observation window; do not compare this run as complete evidence.";
                    return sample;
                }
            }

            sample.Status = "sufficient";
            sample.Reason = report.Expected != null && report.Expected.MinRenderedVideoFrames.HasValue
                ? "Rendered frame sample met the expected minimum."
                : "Rendered video frames were captured; no minimum rendered frame expectation was supplied.";
            return sample;
        }

        private static PlaybackQualityCadenceAssessment AssessCadence(PlaybackQualityReport report)
        {
            var cadence = PlaybackRefreshRatePolicy.AssessCadence(
                report.Display.RefreshRateHz,
                report.Source.FrameRate);

            if (report.Source.FrameRate > 0)
            {
                AddUnique(cadence.Signals, "source.frameRate");
            }

            if (report.Display.RefreshRateHz > 0)
            {
                AddUnique(cadence.Signals, "display.refreshRateHz");
            }

            if (cadence.IsClockSpeedAdjustmentRequired)
            {
                AddUnique(cadence.Signals, "cadence.clockSpeedAdjustmentPercent");
            }

            if (cadence.IsFractionalCadence)
            {
                AddUnique(cadence.Signals, "cadence.isFractionalCadence");
            }

            return cadence;
        }

        private static double GetSampleFrameRate(PlaybackQualityReport report)
        {
            if (report.Source.FrameRate > 0)
            {
                return report.Source.FrameRate;
            }

            if (report.Expected != null && report.Expected.FrameRate > 0)
            {
                return report.Expected.FrameRate;
            }

            return 0;
        }

        private static void AddInvestigationHints(PlaybackQualityModelAnalysis analysis)
        {
            var areas = new List<string>();
            if (!string.IsNullOrWhiteSpace(analysis.PrimaryFailureArea) &&
                analysis.PrimaryFailureArea != "none")
            {
                AddUnique(areas, analysis.PrimaryFailureArea);
            }

            foreach (var area in analysis.FailureAreas)
            {
                AddUnique(areas, area);
            }

            if (analysis.MissingEvidence.Count > 0)
            {
                AddUnique(areas, "evidence-collection");
            }

            foreach (var area in areas)
            {
                var hint = CreateInvestigationHint(area, analysis);
                if (hint == null)
                {
                    continue;
                }

                foreach (var check in analysis.FailedChecks)
                {
                    if (check.FailureArea == area && !string.IsNullOrWhiteSpace(check.Signal))
                    {
                        AddUnique(hint.Signals, check.Signal);
                    }
                }

                if (area == "evidence-collection")
                {
                    foreach (var signal in analysis.MissingEvidence)
                    {
                        AddUnique(hint.Signals, signal);
                    }
                }

                analysis.InvestigationHints.Add(hint);
            }
        }

        private static PlaybackQualityInvestigationHint? CreateInvestigationHint(
            string area,
            PlaybackQualityModelAnalysis analysis)
        {
            switch (area)
            {
                case "unsupported-source":
                    return NewHint(
                        area,
                        "Verify media source selection, codec support, HDR/Dolby Vision classification, and fallback policy before tuning playback timing.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "source.codec",
                            "source.frameRate",
                            "source.hdrKind",
                            "source.hdrPlaybackStrategy",
                            "source.isHdr",
                            "source.isDirectPlayable",
                            "source.isDolbyVision",
                            "source.dolbyVisionProfile",
                            "source.dolbyVisionCompatibilityId",
                            "source.hasHdr10BaseLayer",
                            "source.hasHlgBaseLayer"
                        });
                case "error-handling":
                    return NewHint(
                        area,
                        "Inspect the failing playback operation, source availability, native open errors, cancellation, timeout, and exception classification before interpreting playback-quality metrics.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "error.code",
                            "error.message",
                            "error.operation",
                            "error.exceptionType",
                            "error.failureClass",
                            "error.failureArea"
                        });
                case "color-pipeline":
                    return NewHint(
                        area,
                        "Compare source HDR kind, display HDR state, swapchain format, DXGI input/output color spaces, and conversion validation.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "colorPipeline.actualHdrOutput",
                            "colorPipeline.swapChainFormat",
                            "colorPipeline.swapChainColorSpace",
                            "colorPipeline.isTenBitSwapChain",
                            "colorPipeline.dxgiInput",
                            "colorPipeline.dxgiOutput",
                            "colorPipeline.conversionStatus",
                            "display.hdrStatus"
                        });
                case "startup":
                    return NewHint(
                        area,
                        "Separate Emby request latency, native open/demux initialization, and first-frame readiness before changing render pacing.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "startup.commandReceivedAt",
                            "startup.playbackStartedAt",
                            "startup.startupDurationMs"
                        });
                case "buffering":
                    return NewHint(
                        area,
                        "Inspect demux, network, decode starvation, and audio queue depth before changing frame drop thresholds.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "buffers.videoStarvedPasses",
                            "buffers.audioStarvedPasses",
                            "buffers.queuedAudioBuffers"
                        });
                case "timeline":
                    return NewHint(
                        area,
                        "Inspect seek preview commit/cancel state, requested resume position, demux seek completion, and native playback position reporting.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "position.requestedStartPositionTicks",
                            "position.seekTargetPositionTicks",
                            "position.actualPositionTicks",
                            "position.seekPositionErrorMs",
                            "sync.videoPositionTicks"
                        });
                case "tracks":
                    return NewHint(
                        area,
                        "Inspect selected audio stream state, decoder replacement, renderer queue continuity, and post-switch position progress.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "lifecycle.audio-switch",
                            "tracks.selectedAudioStreamIndex",
                            "buffers.submittedAudioFrames",
                            "sync.videoPositionTicks"
                        });
                case "subtitles":
                    return NewHint(
                        area,
                        "Inspect subtitle stream selection, decoder flush, cue timing, overlay presentation, and post-switch playback progress.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "lifecycle.subtitle-switch",
                            "lifecycle.subtitle-off",
                            "tracks.selectedSubtitleStreamIndex",
                            "tracks.subtitleTrackCount"
                        });
                case "playback-lifecycle":
                    return NewHint(
                        area,
                        "Inspect pause, resume, stop, and recovery state transitions together with post-operation playback progress.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "lifecycle.load",
                            "lifecycle.play",
                            "lifecycle.pause",
                            "lifecycle.resume",
                            "lifecycle.stop"
                        });
                case "av-sync":
                    return NewHint(
                        area,
                        "Inspect XAudio clock derivation, queued buffer depth, video PTS comparison, and audio-wait policy.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "sync.clockDeltaMs",
                            "sync.driftDirection",
                            "sync.audioVideoDriftMsP50",
                            "sync.audioVideoDriftMsP95",
                            "sync.audioVideoDriftMsP99",
                            "sync.audioVideoDriftMsMax",
                            "buffers.queuedAudioBuffers"
                        });
                case "frame-pacing":
                    if (analysis.FramePacing.Pattern == "sample-insufficient")
                    {
                        return NewHint(
                            area,
                            "Collect a longer rendered-frame sample and verify playback startup/render readiness before changing frame pacing thresholds.",
                            new[]
                            {
                                "src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualityReportComposer.cs",
                                "src/NoiraPlayer.Native/NativePlaybackQualityMetrics.cpp",
                                "src/NoiraPlayer.Native/Media/PlaybackGraph.cpp"
                            },
                            new[]
                            {
                                "sample.status",
                                "sample.renderedVideoFrames",
                                "timing.renderedVideoFrames",
                                "startup.startupDurationMs"
                            });
                    }

                    if (analysis.FramePacing.Pattern == "starvation-driven")
                    {
                        return NewHint(
                            area,
                            "Inspect demux, decode, network supply, and audio queue depth before changing frame pacing wait/drop thresholds.",
                            new[]
                            {
                                "src/NoiraPlayer.Native/Media/PlaybackGraph.cpp",
                                "src/NoiraPlayer.Native/Media/VideoDecoder.cpp",
                                "src/NoiraPlayer.Native/Media/AudioDecoder.cpp",
                                "src/NoiraPlayer.Native/Media/AudioRenderer.cpp"
                            },
                            new[]
                            {
                                "timing.maxFrameGapMs",
                                "buffers.videoStarvedPasses",
                                "buffers.audioStarvedPasses",
                                "buffers.queuedAudioBuffers"
                            });
                    }

                    return NewHint(
                        area,
                        "Inspect render interval percentiles, max frame gap, source/display cadence match, wait/drop thresholds, and starvation counters together.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new[]
                        {
                            "timing.expectedFrameDurationMs",
                            "timing.renderIntervalMsP95",
                            "timing.renderIntervalMsP99",
                            "timing.maxFrameGapMs",
                            "timing.nonPrerollDroppedFrames",
                            "display.refreshRateHz",
                            "source.frameRate"
                        });
                case "evidence-collection":
                    return NewHint(
                        area,
                        "Collect missing telemetry before optimizing playback behavior; absent evidence is treated separately from a real playback failure.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea(area),
                        new string[0]);
                default:
                    return NewHint(
                        "unknown",
                        "Inspect raw metrics, failed checks, and missing evidence before changing playback behavior.",
                        PlaybackQualityCodeTargetCatalog.GetForFailureArea("unknown"),
                        new string[0]);
            }
        }

        private static PlaybackQualityInvestigationHint NewHint(
            string area,
            string suggestedAction,
            IEnumerable<string> codeTargets,
            string[] signals)
        {
            var hint = new PlaybackQualityInvestigationHint
            {
                FailureArea = area,
                SuggestedAction = suggestedAction
            };

            foreach (var target in codeTargets)
            {
                AddUnique(hint.CodeTargets, target);
            }

            foreach (var signal in signals)
            {
                AddUnique(hint.Signals, signal);
            }

            return hint;
        }

        private static void AddDerivedEvidence(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityReport report)
        {
            foreach (var signal in analysis.Environment.Signals)
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }

            foreach (var signal in analysis.Source.Signals)
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }

            foreach (var signal in analysis.AvSync.Signals)
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }

            foreach (var signal in analysis.Tracks.Signals)
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }

            foreach (var signal in analysis.Lifecycle.Signals)
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }

            foreach (var signal in analysis.RuntimeMetrics.Signals)
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }

            foreach (var signal in analysis.Buffering.Signals)
            {
                AddUnique(analysis.EvidenceSignals, signal);
            }

            if (report.Position.RequestedStartPositionTicks.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.requestedStartPositionTicks");
            }

            if (report.Position.SeekTargetPositionTicks.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.seekTargetPositionTicks");
            }

            if (report.Position.SeekDemuxTargetTicks.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.seekDemuxTargetTicks");
            }

            if (report.Position.ActualPositionTicks.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.actualPositionTicks");
            }

            if (report.Position.FirstPresentedPositionTicks.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.firstPresentedPositionTicks");
            }

            if (report.Position.PostSeekPositionTicks.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.postSeekPositionTicks");
            }

            if (report.Position.PostSeekAdvanced.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.postSeekAdvanced");
            }

            if (report.Position.SeekPositionErrorMs.HasValue ||
                (report.Position.SeekTargetPositionTicks.HasValue &&
                    report.Position.ActualPositionTicks.HasValue))
            {
                AddUnique(analysis.EvidenceSignals, "position.seekPositionErrorMs");
            }

            if (report.Position.SeekOperationDurationMs.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.seekOperationDurationMs");
            }

            if (report.Position.SeekRecoveryDurationMs.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.seekRecoveryDurationMs");
            }

            AddSeekStageEvidenceSignals(analysis, report.Position);

            if (report.Position.SeekPacketCacheEnabled.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.seekPacketCacheEnabled");
            }

            if (report.Position.SeekPacketCacheHit.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.seekPacketCacheHit");
            }

            if (report.Position.SeekPacketCachePacketCount.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.seekPacketCachePacketCount");
            }

            if (report.Position.SeekPacketCacheBytes.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.seekPacketCacheBytes");
            }

            if (report.Position.SeekPacketCacheWindowDurationTicks.HasValue)
            {
                AddUnique(analysis.EvidenceSignals, "position.seekPacketCacheWindowDurationTicks");
            }

            if (!string.IsNullOrWhiteSpace(report.Position.SeekFallbackReason))
            {
                AddUnique(analysis.EvidenceSignals, "position.seekFallbackReason");
            }

            if (report.Timing.LateFrameDropToleranceMs > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.lateFrameDropToleranceMs");
            }

            if (report.Timing.FramePacingSourceFrameRate > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.framePacingSourceFrameRate");
            }

            if (report.Timing.RenderIntervalSampleCount > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalSampleCount");
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalOverExpected2MsCount");
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalOverExpected4MsCount");
                if (report.Timing.RenderIntervalMsP05 > 0 &&
                    report.Timing.MinFrameGapMs > 0)
                {
                    AddUnique(analysis.EvidenceSignals, "timing.renderIntervalMsP05");
                    AddUnique(analysis.EvidenceSignals, "timing.minFrameGapMs");
                    AddUnique(analysis.EvidenceSignals, "timing.renderIntervalUnderExpected2MsCount");
                    AddUnique(analysis.EvidenceSignals, "timing.renderIntervalUnderExpected4MsCount");
                }
            }

            if (report.Timing.RenderIntervalMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalMsP50");
            }

            if (report.Timing.RenderIntervalMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalMsP95");
            }

            if (report.Timing.RenderIntervalMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalMsP99");
            }

            if (report.Timing.MaxFrameGapMs > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.maxFrameGapMs");
            }

            if (report.Timing.HardwareDecodedVideoFrames > 0 ||
                report.Timing.SoftwareDecodedVideoFrames > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.hardwareDecodedVideoFrames");
                AddUnique(analysis.EvidenceSignals, "timing.softwareDecodedVideoFrames");
            }

            if (report.Timing.PresentDurationMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.presentDurationMsP50");
            }

            if (report.Timing.PresentDurationMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.presentDurationMsP95");
            }

            if (report.Timing.PresentDurationMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.presentDurationMsP99");
            }

            if (report.Timing.PresentDurationMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.presentDurationMsMax");
            }

            if (report.Timing.VideoDecodeDurationMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeDurationMsP50");
            }

            if (report.Timing.VideoDecodeDurationMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeDurationMsP95");
            }

            if (report.Timing.VideoDecodeDurationMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeDurationMsP99");
            }

            if (report.Timing.VideoDecodeDurationMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeDurationMsMax");
            }

            if (!string.IsNullOrWhiteSpace(report.Timing.VideoDecodeDeviceMode) &&
                report.Timing.VideoDecodeDeviceMode != "unknown")
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeDeviceMode");
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeSynchronizationMode");
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeWorkerActive");
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeQueueCapacity");
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeQueueMaxDepth");
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeQueueProducerWaitCount");
                AddUnique(analysis.EvidenceSignals, "timing.videoDecoderSendPacketEagainCount");
                AddUnique(analysis.EvidenceSignals, "timing.videoDecoderDoubleEagainRetryCount");
                AddUnique(analysis.EvidenceSignals, "timing.videoDecoderDoubleEagainRecoveryCount");
                AddUnique(analysis.EvidenceSignals, "timing.videoDecoderDoubleEagainExhaustedCount");
            }

            if (report.Timing.VideoDecodePacketReadDurationMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodePacketReadDurationMsP50");
            }

            if (report.Timing.VideoDecodePacketReadDurationMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodePacketReadDurationMsP95");
            }

            if (report.Timing.VideoDecodeSendPacketDurationMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeSendPacketDurationMsP50");
            }

            if (report.Timing.VideoDecodeSendPacketDurationMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeSendPacketDurationMsP95");
            }

            if (report.Timing.VideoDecodeReceiveFrameDurationMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeReceiveFrameDurationMsP50");
            }

            if (report.Timing.VideoDecodeReceiveFrameDurationMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeReceiveFrameDurationMsP95");
            }

            if (report.Timing.VideoDecodeFrameMaterializeDurationMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeFrameMaterializeDurationMsP50");
            }

            if (report.Timing.VideoDecodeFrameMaterializeDurationMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoDecodeFrameMaterializeDurationMsP95");
            }

            if (report.Timing.VideoRenderDurationMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoRenderDurationMsP50");
            }

            if (report.Timing.VideoRenderDurationMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoRenderDurationMsP95");
            }

            if (report.Timing.VideoRenderDurationMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoRenderDurationMsP99");
            }

            if (report.Timing.VideoRenderDurationMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoRenderDurationMsMax");
            }

            if (PlaybackQualityVideoRenderPhaseEvidence.HasPathSample(report.Timing))
            {
                foreach (var signal in PlaybackQualityVideoRenderPhaseEvidence.Signals)
                {
                    AddUnique(analysis.EvidenceSignals, signal);
                }
            }

            if (report.Timing.AudioAheadWaitDurationMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitDurationMsP50");
            }

            if (report.Timing.AudioAheadWaitDurationMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitDurationMsP95");
            }

            if (report.Timing.AudioAheadWaitDurationMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitDurationMsP99");
            }

            if (report.Timing.AudioAheadWaitDurationMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitDurationMsMax");
            }

            if (report.Timing.AudioAheadWaitTargetMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitTargetMsP50");
            }

            if (report.Timing.AudioAheadWaitTargetMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitTargetMsP95");
            }

            if (report.Timing.AudioAheadWaitTargetMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitTargetMsP99");
            }

            if (report.Timing.AudioAheadWaitTargetMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitTargetMsMax");
            }

            if (report.Timing.AudioAheadWaitOversleepMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitOversleepMsP50");
            }

            if (report.Timing.AudioAheadWaitOversleepMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitOversleepMsP95");
            }

            if (report.Timing.AudioAheadWaitOversleepMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitOversleepMsP99");
            }

            if (report.Timing.AudioAheadWaitOversleepMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitOversleepMsMax");
            }

            if (report.Timing.AudioAheadWaitFinalDeltaAbsMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitFinalDeltaAbsMsP50");
            }

            if (report.Timing.AudioAheadWaitFinalDeltaAbsMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitFinalDeltaAbsMsP95");
            }

            if (report.Timing.AudioAheadWaitFinalDeltaAbsMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitFinalDeltaAbsMsP99");
            }

            if (report.Timing.AudioAheadWaitFinalDeltaAbsMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitFinalDeltaAbsMsMax");
            }

            if (report.Timing.AudioAheadWaitEpisodeCount > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitEpisodeCount");
            }

            if (report.Timing.AudioAheadWaitPassesPerEpisodeP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassesPerEpisodeP50");
            }

            if (report.Timing.AudioAheadWaitPassesPerEpisodeP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassesPerEpisodeP95");
            }

            if (report.Timing.AudioAheadWaitPassesPerEpisodeP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassesPerEpisodeP99");
            }

            if (report.Timing.AudioAheadWaitPassesPerEpisodeMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassesPerEpisodeMax");
            }

            if (report.Timing.AudioAheadWaitPassDurationMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassDurationMsP50");
            }

            if (report.Timing.AudioAheadWaitPassDurationMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassDurationMsP95");
            }

            if (report.Timing.AudioAheadWaitPassDurationMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassDurationMsP99");
            }

            if (report.Timing.AudioAheadWaitPassDurationMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassDurationMsMax");
            }

            if (report.Timing.AudioAheadWaitPassTargetMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassTargetMsP50");
            }

            if (report.Timing.AudioAheadWaitPassTargetMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassTargetMsP95");
            }

            if (report.Timing.AudioAheadWaitPassTargetMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassTargetMsP99");
            }

            if (report.Timing.AudioAheadWaitPassTargetMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassTargetMsMax");
            }

            if (report.Timing.AudioAheadWaitPassOversleepMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassOversleepMsP50");
            }

            if (report.Timing.AudioAheadWaitPassOversleepMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassOversleepMsP95");
            }

            if (report.Timing.AudioAheadWaitPassOversleepMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassOversleepMsP99");
            }

            if (report.Timing.AudioAheadWaitPassOversleepMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitPassOversleepMsMax");
            }

            if (report.Timing.RenderIntervalAfterAudioAheadWaitSampleCount > 0 ||
                report.Timing.RenderIntervalAfterNonAudioWaitSampleCount > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalAfterAudioAheadWaitSampleCount");
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalAfterNonAudioWaitSampleCount");
            }

            if (report.Timing.RenderIntervalAfterAudioAheadWaitMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalAfterAudioAheadWaitMsP95");
            }

            if (report.Timing.RenderIntervalAfterAudioAheadWaitMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalAfterAudioAheadWaitMsP99");
            }

            if (report.Timing.RenderIntervalAfterAudioAheadWaitMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalAfterAudioAheadWaitMsMax");
            }

            if (report.Timing.AudioAheadWaitCount > 0 ||
                report.Timing.AudioAheadWaitEndToPresentSampleCount > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitEndToPresentSampleCount");
            }

            if (report.Timing.AudioAheadWaitEndToPresentMsP50 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitEndToPresentMsP50");
            }

            if (report.Timing.AudioAheadWaitEndToPresentMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitEndToPresentMsP95");
            }

            if (report.Timing.AudioAheadWaitEndToPresentMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitEndToPresentMsP99");
            }

            if (report.Timing.AudioAheadWaitEndToPresentMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitEndToPresentMsMax");
            }

            if (report.Timing.RenderIntervalAfterNonAudioWaitMsP95 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalAfterNonAudioWaitMsP95");
            }

            if (report.Timing.RenderIntervalAfterNonAudioWaitMsP99 > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalAfterNonAudioWaitMsP99");
            }

            if (report.Timing.RenderIntervalAfterNonAudioWaitMsMax > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.renderIntervalAfterNonAudioWaitMsMax");
            }

            if (report.Timing.DroppedVideoFrames.HasValue)
                AddUnique(analysis.EvidenceSignals, "timing.droppedVideoFrames");
            if (report.Timing.SeekPrerollDroppedFrames.HasValue)
                AddUnique(analysis.EvidenceSignals, "timing.seekPrerollDroppedFrames");
            if (report.Timing.NonPrerollDroppedFrames.HasValue)
                AddUnique(analysis.EvidenceSignals, "timing.nonPrerollDroppedFrames");

            if (report.Timing.VideoAheadWaitCount > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.videoAheadWaitCount");
                AddUnique(analysis.EvidenceSignals, "timing.audioAheadWaitCount");
                AddUnique(analysis.EvidenceSignals, "timing.videoClockWaitCount");
            }

            if (report.Timing.ExpectedFrameDurationMs > 0)
            {
                AddUnique(analysis.EvidenceSignals, "timing.expectedFrameDurationMs");
            }
        }

        private static void RemoveAbsentCapturedReportSignals(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualitySignalPresence signalPresence)
        {
            if (!signalPresence.HasCapturedSignals)
            {
                return;
            }

            analysis.EvidenceSignals.RemoveAll(signal =>
                PlaybackQualitySignalCatalog.IsReportSignal(signal) &&
                !signalPresence.Has(signal));
        }

        private static PlaybackQualityCheck CloneCheck(PlaybackQualityCheck check)
        {
            return new PlaybackQualityCheck
            {
                Name = check.Name,
                Signal = check.Signal,
                Status = check.Status,
                FailureArea = check.FailureArea,
                FailureClass = check.FailureClass,
                Expected = check.Expected,
                Actual = check.Actual,
                Message = check.Message
            };
        }

        private static void AddMissingTimelineEvidence(
            PlaybackQualityModelAnalysis analysis,
            bool present,
            string signal)
        {
            if (!present)
            {
                AddUnique(analysis.MissingEvidence, signal);
            }
        }

        private static void AddSeekStageEvidenceSignals(
            PlaybackQualityModelAnalysis analysis,
            PlaybackQualityPosition position)
        {
            var signals = new (string Name, double? Value)[]
            {
                ("position.seekLockWaitDurationMs", position.SeekLockWaitDurationMs),
                ("position.seekExecutionDurationMs", position.SeekExecutionDurationMs),
                ("position.seekQuiesceDurationMs", position.SeekQuiesceDurationMs),
                ("position.seekReplayPreparationDurationMs", position.SeekReplayPreparationDurationMs),
                ("position.seekStateResetDurationMs", position.SeekStateResetDurationMs),
                ("position.seekMediaRepositionDurationMs", position.SeekMediaRepositionDurationMs),
                ("position.seekDependentDecoderFlushDurationMs", position.SeekDependentDecoderFlushDurationMs),
                ("position.seekPrerollRenderDurationMs", position.SeekPrerollRenderDurationMs),
                ("position.seekWorkerRestartDurationMs", position.SeekWorkerRestartDurationMs)
            };

            foreach (var signal in signals)
            {
                if (signal.Value.HasValue)
                {
                    AddUnique(analysis.EvidenceSignals, signal.Name);
                }
            }
        }

        private static bool RequiresObservedSourceMetadata(PlaybackQualityReport report)
        {
            var execution = report.Execution;
            return execution != null &&
                PlaybackQualityEvidenceLevel.MeetsMinimum(
                    execution.EvidenceLevel,
                    PlaybackQualityEvidenceLevel.NativePlayback) &&
                string.Equals(
                    execution.Status,
                    PlaybackQualityExecutionStatus.Completed,
                    StringComparison.Ordinal) &&
                execution.SourceOpened &&
                execution.NativeGraphOpened &&
                execution.PlaybackSampleObserved;
        }

        private static void AddUnique(List<string> values, string value)
        {
            if (!values.Contains(value))
            {
                values.Add(value);
            }
        }

        private sealed class PlaybackQualitySignalPresence
        {
            public PlaybackQualitySignalPresence(IEnumerable<string>? signals)
            {
                HasCapturedSignals = signals != null;
                if (signals == null)
                {
                    return;
                }

                foreach (var signal in signals)
                {
                    AddUnique(Signals, signal);
                }
            }

            public bool HasCapturedSignals { get; }

            private List<string> Signals { get; } = new List<string>();

            public bool Has(string signal)
            {
                foreach (var existing in Signals)
                {
                    if (string.Equals(existing, signal, System.StringComparison.Ordinal))
                    {
                        return true;
                    }
                }

                return false;
            }
        }
    }
}
