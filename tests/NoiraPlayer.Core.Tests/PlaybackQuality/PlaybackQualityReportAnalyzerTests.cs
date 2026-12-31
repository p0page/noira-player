using System.Collections.Generic;
using System.Linq;
using NoiraPlayer.Core.PlaybackQuality;
using Xunit;

namespace NoiraPlayer.Core.Tests.PlaybackQuality;

public sealed class PlaybackQualityReportAnalyzerTests
{
    [Fact]
    public void Analyze_Does_Not_Require_Pause_Resume_For_Ordinary_Playback()
    {
        var report = new PlaybackQualityReport { Result = "pass" };
        report.Lifecycle.Events.Add(new PlaybackQualityLifecycleEvent { Operation = "load", Status = "completed" });
        report.Lifecycle.Events.Add(new PlaybackQualityLifecycleEvent { Operation = "play", Status = "completed" });
        report.Lifecycle.Events.Add(new PlaybackQualityLifecycleEvent { Operation = "stop", Status = "completed" });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("observed", analysis.Lifecycle.Status);
        Assert.DoesNotContain("pause", analysis.Lifecycle.MissingOperations);
        Assert.DoesNotContain("resume", analysis.Lifecycle.MissingOperations);
        Assert.DoesNotContain("lifecycle.pause", analysis.MissingEvidence);
        Assert.DoesNotContain("lifecycle.resume", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Requires_Paired_Resume_When_Pause_Was_Observed()
    {
        var report = new PlaybackQualityReport { Result = "fail" };
        report.Lifecycle.Events.Add(new PlaybackQualityLifecycleEvent { Operation = "load", Status = "completed" });
        report.Lifecycle.Events.Add(new PlaybackQualityLifecycleEvent { Operation = "play", Status = "completed" });
        report.Lifecycle.Events.Add(new PlaybackQualityLifecycleEvent { Operation = "pause", Status = "completed" });
        report.Lifecycle.Events.Add(new PlaybackQualityLifecycleEvent { Operation = "stop", Status = "completed" });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("partial", analysis.Lifecycle.Status);
        Assert.Contains("resume", analysis.Lifecycle.MissingOperations);
        Assert.Contains("lifecycle.resume", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Exposes_Structured_PauseResume_Recovery()
    {
        var report = new PlaybackQualityReport
        {
            Result = "pass",
            Interaction = new PlaybackQualityInteractionEvidence
            {
                Scenario = "pause-resume",
                Attempted = true,
                RequestedPauseDurationMs = 30_000,
                ActualPauseDurationMs = 30_014.9,
                RecoveryDurationMs = 59.994,
                PositionBeforeTicks = 15_000_000,
                PositionAfterTicks = 45_600_000,
                DecodedVideoFramesBefore = 47,
                DecodedVideoFramesAfter = 139,
                RenderedVideoFramesBefore = 46,
                RenderedVideoFramesAfter = 135,
                PlaybackFailed = false,
                PositionDeltaTicks = 30_600_000,
                DecodedVideoFrameDelta = 92,
                RenderedVideoFrameDelta = 89
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("recovered", analysis.Interaction.Status);
        Assert.Equal("pause-resume", analysis.Interaction.Scenario);
        Assert.Equal(30_014.9, analysis.Interaction.ActualPauseDurationMs);
        Assert.Equal(59.994, analysis.Interaction.RecoveryDurationMs);
        Assert.Equal(92UL, analysis.Interaction.DecodedVideoFrameDelta);
        Assert.Equal(89UL, analysis.Interaction.RenderedVideoFrameDelta);
        Assert.False(analysis.Interaction.PlaybackFailed);
        Assert.Contains("interaction.actualPauseDurationMs", analysis.EvidenceSignals);
        Assert.DoesNotContain("interaction.actualPauseDurationMs", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Classifies_Observed_NoProgress_PauseResume_As_Failed_Not_Missing()
    {
        var report = new PlaybackQualityReport
        {
            Result = "fail",
            Interaction = PlaybackQualityInteractionCapture.CreatePauseResume(
                requestedPauseDurationMs: 1_000,
                actualPauseDurationMs: 1_010,
                recoveryDurationMs: 2_000,
                positionBeforeTicks: 20_000_000,
                positionAfterTicks: 20_000_000,
                decodedVideoFramesBefore: 90,
                decodedVideoFramesAfter: 90,
                renderedVideoFramesBefore: 88,
                renderedVideoFramesAfter: 88,
                playbackFailed: true)
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("failed", analysis.Interaction.Status);
        Assert.Empty(analysis.Interaction.MissingSignals);
        Assert.DoesNotContain("interaction.decodedVideoFrameDelta", analysis.MissingEvidence);
        Assert.DoesNotContain("interaction.renderedVideoFrameDelta", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Emits_Current_Analyzer_Version()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "analyzer-version",
            Result = "pass"
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal(9, PlaybackQualityReportAnalyzer.CurrentAnalyzerVersion);
        Assert.Equal(PlaybackQualityReportAnalyzer.CurrentAnalyzerVersion, analysis.AnalyzerVersion);
    }

    [Fact]
    public void Analyze_Summarizes_Expected_And_Actual_Behavior_For_Failed_Checks()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "behavior-summary",
            Result = "fail",
            Analysis = new PlaybackQualityAnalysis
            {
                PrimaryFailureArea = "color-pipeline"
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "ActualHdrOutput",
            Status = "fail",
            FailureArea = "color-pipeline",
            FailureClass = "player-core bug",
            Signal = "colorPipeline.actualHdrOutput",
            Expected = "Hdr10",
            Actual = "Sdr"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("colorPipeline.actualHdrOutput expected Hdr10.", analysis.ExpectedBehavior);
        Assert.Equal("colorPipeline.actualHdrOutput actual Sdr.", analysis.ActualBehavior);
    }

    [Fact]
    public void Analyze_Summarizes_Expected_And_Actual_Behavior_For_Error_Reports()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "error-summary",
            Result = "error",
            Error = new PlaybackQualityError
            {
                Code = "source.open.missing-file",
                Message = "The media file was not found.",
                Operation = "open",
                FailureClass = "sample issue",
                FailureArea = "error-handling",
                IsTerminal = true
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("Playback operation completed without a terminal runtime error.", analysis.ExpectedBehavior);
        Assert.Equal("open failed with source.open.missing-file: The media file was not found.", analysis.ActualBehavior);
    }

    [Fact]
    public void Analyze_Exposes_Source_Container_And_Bitrate_Evidence()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "source-container-bitrate",
            Result = "pass",
            Source = new PlaybackQualitySource
            {
                Codec = "hevc",
                HasDirectStreamUrl = true,
                DirectStreamProtocol = "https",
                Container = "mkv",
                Bitrate = 76_000_000,
                DurationTicks = 70_200_000_000,
                Width = 3840,
                Height = 2160,
                FrameRate = 23.976,
                VideoRange = "HDR10",
                ColorPrimaries = "bt2020",
                ColorTransfer = "smpte2084",
                ColorSpace = "bt2020nc",
                HasChapterMetadata = true,
                ChapterCount = 2,
                HdrKind = "Hdr10"
            }
        };
        report.Source.Chapters.Add(new PlaybackQualityChapter
        {
            Name = "Opening",
            StartPositionTicks = 0,
            ImageTag = "chapter-0"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("mkv", analysis.Source.Container);
        Assert.True(analysis.Source.HasDirectStreamUrl);
        Assert.Equal("https", analysis.Source.DirectStreamProtocol);
        Assert.Equal(76_000_000, analysis.Source.Bitrate);
        Assert.Equal(70_200_000_000, analysis.Source.DurationTicks);
        Assert.Equal("HDR10", analysis.Source.VideoRange);
        Assert.Equal("bt2020", analysis.Source.ColorPrimaries);
        Assert.Equal("smpte2084", analysis.Source.ColorTransfer);
        Assert.Equal("bt2020nc", analysis.Source.ColorSpace);
        Assert.True(analysis.Source.HasChapterMetadata);
        Assert.Equal(2, analysis.Source.ChapterCount);
        Assert.Contains("source.container", analysis.Source.Signals);
        Assert.Contains("source.hasDirectStreamUrl", analysis.Source.Signals);
        Assert.Contains("source.directStreamProtocol", analysis.Source.Signals);
        Assert.Contains("source.bitrate", analysis.Source.Signals);
        Assert.Contains("source.durationTicks", analysis.Source.Signals);
        Assert.Contains("source.videoRange", analysis.Source.Signals);
        Assert.Contains("source.colorPrimaries", analysis.Source.Signals);
        Assert.Contains("source.colorTransfer", analysis.Source.Signals);
        Assert.Contains("source.colorSpace", analysis.Source.Signals);
        Assert.Contains("source.hasChapterMetadata", analysis.Source.Signals);
        Assert.Contains("source.chapterCount", analysis.Source.Signals);
        Assert.Contains("source.chapters.startPositionTicks", analysis.Source.Signals);
        Assert.Contains("source.chapters.name", analysis.Source.Signals);
        Assert.Contains("source.container", analysis.EvidenceSignals);
        Assert.Contains("source.hasDirectStreamUrl", analysis.EvidenceSignals);
        Assert.Contains("source.directStreamProtocol", analysis.EvidenceSignals);
        Assert.Contains("source.bitrate", analysis.EvidenceSignals);
        Assert.Contains("source.durationTicks", analysis.EvidenceSignals);
        Assert.Contains("source.videoRange", analysis.EvidenceSignals);
        Assert.Contains("source.colorPrimaries", analysis.EvidenceSignals);
        Assert.Contains("source.colorTransfer", analysis.EvidenceSignals);
        Assert.Contains("source.colorSpace", analysis.EvidenceSignals);
        Assert.Contains("source.hasChapterMetadata", analysis.EvidenceSignals);
        Assert.Contains("source.chapterCount", analysis.EvidenceSignals);
        Assert.Contains("source.chapters.startPositionTicks", analysis.EvidenceSignals);
        Assert.Contains("source.chapters.name", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Does_Not_Emit_Chapter_Evidence_When_Metadata_Was_Not_Observed()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "source-without-chapter-metadata",
            Result = "pass",
            Source = new PlaybackQualitySource
            {
                Codec = "hevc",
                FrameRate = 23.976,
                HdrKind = "Sdr"
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.False(analysis.Source.HasChapterMetadata);
        Assert.Null(analysis.Source.ChapterCount);
        Assert.DoesNotContain("source.hasChapterMetadata", analysis.Source.Signals);
        Assert.DoesNotContain("source.hasChapterMetadata", analysis.EvidenceSignals);
        Assert.DoesNotContain("source.chapterCount", analysis.Source.Signals);
        Assert.DoesNotContain("source.chapterCount", analysis.EvidenceSignals);
        Assert.DoesNotContain("source.chapters.startPositionTicks", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Preserves_Secondary_Failure_Areas_For_Model_Triage()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "hdr-and-pacing",
            Result = "fail",
            Analysis = new PlaybackQualityAnalysis
            {
                PrimaryFailureArea = "color-pipeline",
                SuggestedNextAction = "Inspect HDR display switch and DXGI color-space mapping."
            }
        };
        report.FailureReasons.Add("ActualHdrOutput Sdr did not match expected Hdr10.");
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "ActualHdrOutput",
            Status = "fail",
            FailureArea = "color-pipeline",
            FailureClass = "player-core bug",
            Signal = "colorPipeline.actualHdrOutput",
            Expected = "Hdr10",
            Actual = "Sdr",
            Message = "ActualHdrOutput Sdr did not match expected Hdr10."
        });
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "MaxFrameGapMs",
            Status = "fail",
            FailureArea = "frame-pacing",
            FailureClass = "player-core bug",
            Signal = "timing.maxFrameGapMs",
            Expected = "105.000",
            Actual = "180.000",
            Message = "MaxFrameGapMs 180.000 exceeded MaxFrameGapMs 105.000."
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("hdr-and-pacing", analysis.RunId);
        Assert.Equal("fail", analysis.Result);
        Assert.Equal("color-pipeline", analysis.PrimaryFailureArea);
        Assert.Equal("player-core bug", analysis.PrimaryFailureClass);
        Assert.Equal(new[] { "color-pipeline", "frame-pacing" }, analysis.FailureAreas);
        Assert.Equal(new[] { "player-core bug" }, analysis.FailureClasses);
        Assert.Contains("colorPipeline.actualHdrOutput", analysis.EvidenceSignals);
        Assert.Contains("timing.maxFrameGapMs", analysis.EvidenceSignals);
        Assert.Contains("ActualHdrOutput Sdr did not match expected Hdr10.", analysis.FailureReasons);
        Assert.Contains(analysis.FailedChecks, check =>
            check.Name == "MaxFrameGapMs" &&
            check.Expected == "105.000" &&
            check.Actual == "180.000");
        Assert.Equal("Inspect HDR display switch and DXGI color-space mapping.", analysis.SuggestedNextAction);
    }

    [Fact]
    public void Analyze_Adds_Investigation_Hints_For_Each_Failure_Area()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "model-hints",
            Result = "fail",
            Analysis = new PlaybackQualityAnalysis
            {
                PrimaryFailureArea = "color-pipeline"
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "ActualHdrOutput",
            Status = "fail",
            FailureArea = "color-pipeline",
            Signal = "colorPipeline.actualHdrOutput",
            Expected = "Hdr10",
            Actual = "Sdr"
        });
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "MaxFrameGapMs",
            Status = "fail",
            FailureArea = "frame-pacing",
            Signal = "timing.maxFrameGapMs",
            Expected = "105.000",
            Actual = "180.000"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("color-pipeline", analysis.InvestigationHints[0].FailureArea);
        Assert.Contains(analysis.InvestigationHints, hint =>
            hint.FailureArea == "color-pipeline" &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Native/Media/DxgiColorSpaceMapper.cpp") &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Native/DxDeviceResources.cpp") &&
            hint.Signals.Contains("colorPipeline.actualHdrOutput") &&
            hint.Signals.Contains("colorPipeline.isTenBitSwapChain"));
        Assert.Contains(analysis.InvestigationHints, hint =>
            hint.FailureArea == "frame-pacing" &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Native/Media/FramePacing.h") &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Native/Media/PlaybackGraph.cpp") &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Quality/PlaybackQuality/PlaybackRefreshRatePolicy.cs") &&
            hint.Signals.Contains("timing.maxFrameGapMs"));
    }

    [Fact]
    public void Analyze_Classifies_Unclassified_Failed_Checks_For_Older_Raw_Reports()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "legacy-missing-evidence",
            Result = "fail",
            Analysis = new PlaybackQualityAnalysis
            {
                PrimaryFailureArea = "color-pipeline"
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "DxgiInput",
            Status = "fail",
            FailureArea = "color-pipeline",
            Signal = "colorPipeline.dxgiInput",
            Expected = "YCBCR_STUDIO_G2084_TOPLEFT_P2020",
            Actual = "",
            Message = "DxgiInput is missing for color-pipeline validation."
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal(new[] { "insufficient instrumentation" }, analysis.FailureClasses);
        Assert.Contains(analysis.FailedChecks, check =>
            check.Name == "DxgiInput" &&
            check.FailureClass == "insufficient instrumentation");
    }

    [Fact]
    public void Analyze_Adds_Hdr_Strategy_Signals_For_Unsupported_Source_Hint()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "unsupported-dv",
            Result = "fail",
            Analysis = new PlaybackQualityAnalysis
            {
                PrimaryFailureArea = "unsupported-source"
            },
            Source = new PlaybackQualitySource
            {
                Codec = "hevc",
                FrameRate = 23.976,
                HdrKind = "DolbyVisionUnsupported",
                HdrPlaybackStrategy = "Unsupported Dolby Vision profile",
                IsHdr = true,
                IsDirectPlayable = false,
                IsDolbyVision = true,
                DolbyVisionProfile = 5,
                HasHdr10BaseLayer = false,
                HasHlgBaseLayer = false
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "HdrKind",
            Status = "fail",
            FailureArea = "unsupported-source",
            Signal = "source.hdrKind",
            Expected = "Hdr10",
            Actual = "DolbyVisionUnsupported"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains(analysis.InvestigationHints, hint =>
            hint.FailureArea == "unsupported-source" &&
            hint.Signals.Contains("source.hdrKind") &&
            hint.Signals.Contains("source.hdrPlaybackStrategy") &&
            hint.Signals.Contains("source.isHdr") &&
            hint.Signals.Contains("source.isDirectPlayable") &&
            hint.Signals.Contains("source.isDolbyVision") &&
            hint.Signals.Contains("source.dolbyVisionProfile") &&
            hint.Signals.Contains("source.dolbyVisionCompatibilityId") &&
            hint.Signals.Contains("source.hasHdr10BaseLayer") &&
            hint.Signals.Contains("source.hasHlgBaseLayer"));
    }

    [Fact]
    public void Analyze_Summarizes_Track_And_Subtitle_Evidence_For_Model()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "tracks-ready",
            Result = "pass",
            Tracks = new PlaybackQualityTracks
            {
                VideoTrackCount = 1,
                AudioTrackCount = 2,
                SubtitleTrackCount = 1,
                SelectedVideoStreamIndex = 0,
                SelectedAudioStreamIndex = 2,
                SelectedSubtitleStreamIndex = 7,
                IsSubtitleDisabled = false
            }
        };
        report.Tracks.Video.Add(new PlaybackQualityTrack
        {
            Index = 0,
            Codec = "hevc",
            Language = "und",
            IsDefault = true,
            IsForced = false
        });
        report.Tracks.Audio.Add(new PlaybackQualityTrack
        {
            Index = 2,
            Codec = "truehd",
            Language = "eng",
            ChannelLayout = "7.1",
            Channels = 8,
            IsDefault = true,
            IsForced = false
        });
        report.Tracks.Subtitles.Add(new PlaybackQualityTrack
        {
            Index = 7,
            Codec = "srt",
            Language = "zho",
            IsExternal = true,
            IsDefault = false,
            IsForced = true
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("ready", analysis.Tracks.Status);
        Assert.Equal(1, analysis.Tracks.VideoTrackCount);
        Assert.Equal(2, analysis.Tracks.AudioTrackCount);
        Assert.Equal(1, analysis.Tracks.SubtitleTrackCount);
        Assert.Equal(0, analysis.Tracks.SelectedVideoStreamIndex);
        Assert.Equal(2, analysis.Tracks.SelectedAudioStreamIndex);
        Assert.Equal(7, analysis.Tracks.SelectedSubtitleStreamIndex);
        Assert.False(analysis.Tracks.IsSubtitleDisabled);
        Assert.Contains("tracks.videoTrackCount", analysis.Tracks.Signals);
        Assert.Contains("tracks.audioTrackCount", analysis.Tracks.Signals);
        Assert.Contains("tracks.subtitleTrackCount", analysis.Tracks.Signals);
        Assert.Contains("tracks.selectedAudioStreamIndex", analysis.EvidenceSignals);
        Assert.Contains("tracks.selectedSubtitleStreamIndex", analysis.EvidenceSignals);
        Assert.Contains("tracks.audio.channels", analysis.Tracks.Signals);
        Assert.Contains("tracks.audio.channels", analysis.EvidenceSignals);
        Assert.Contains("tracks.video.isExternal", analysis.EvidenceSignals);
        Assert.Contains("tracks.video.isDefault", analysis.EvidenceSignals);
        Assert.Contains("tracks.video.isForced", analysis.EvidenceSignals);
        Assert.Contains("tracks.audio.isExternal", analysis.EvidenceSignals);
        Assert.Contains("tracks.audio.isDefault", analysis.EvidenceSignals);
        Assert.Contains("tracks.audio.isForced", analysis.EvidenceSignals);
        Assert.Contains("tracks.subtitles.isExternal", analysis.EvidenceSignals);
        Assert.Contains("tracks.subtitles.isDefault", analysis.EvidenceSignals);
        Assert.Contains("tracks.subtitles.isForced", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Adds_Evidence_Collection_Hint_When_Failed_Report_Has_Missing_Evidence()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "missing-while-failed",
            Result = "fail",
            Analysis = new PlaybackQualityAnalysis
            {
                PrimaryFailureArea = "frame-pacing"
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "MaxFrameGapMs",
            Status = "fail",
            FailureArea = "frame-pacing",
            Signal = "timing.maxFrameGapMs"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains(analysis.InvestigationHints, hint =>
            hint.FailureArea == "frame-pacing");
        Assert.Contains(analysis.InvestigationHints, hint =>
            hint.FailureArea == "evidence-collection" &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualityReportMapper.cs") &&
            hint.Signals.Contains("colorPipeline.dxgiInput"));
    }

    [Fact]
    public void Analyze_Orders_Triage_Steps_By_Failure_Priority_For_Multi_Failure_Report()
    {
        var report = CreateOptimizationReadyFailure();
        report.Analysis.PrimaryFailureArea = "color-pipeline";
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "ActualHdrOutput",
            Status = "fail",
            FailureArea = "color-pipeline",
            Signal = "colorPipeline.actualHdrOutput",
            Expected = "Hdr10",
            Actual = "Sdr"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal(2, analysis.TriageSteps.Count);
        Assert.Equal(1, analysis.TriageSteps[0].Rank);
        Assert.Equal("failure", analysis.TriageSteps[0].Kind);
        Assert.Equal("color-pipeline", analysis.TriageSteps[0].FailureArea);
        Assert.Contains("colorPipeline.actualHdrOutput", analysis.TriageSteps[0].Signals);
        Assert.Contains("src/NoiraPlayer.Native/Media/DxgiColorSpaceMapper.cpp", analysis.TriageSteps[0].CodeTargets);
        Assert.Equal(2, analysis.TriageSteps[1].Rank);
        Assert.Equal("frame-pacing", analysis.TriageSteps[1].FailureArea);
    }

    [Fact]
    public void Analyze_Puts_Evidence_Collection_First_When_Optimization_Is_Blocked_By_Missing_Evidence()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "blocked-triage",
            Result = "fail",
            Analysis = new PlaybackQualityAnalysis
            {
                PrimaryFailureArea = "frame-pacing"
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240,
                MaxFrameGapMs = 180
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "MaxFrameGapMs",
            Status = "fail",
            FailureArea = "frame-pacing",
            Signal = "timing.maxFrameGapMs",
            Expected = "105.000",
            Actual = "180.000"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("blocked", analysis.OptimizationGate.Status);
        Assert.NotEmpty(analysis.TriageSteps);
        Assert.Equal(1, analysis.TriageSteps[0].Rank);
        Assert.Equal("blocker", analysis.TriageSteps[0].Kind);
        Assert.Equal("evidence-collection", analysis.TriageSteps[0].FailureArea);
        Assert.Contains("colorPipeline.dxgiInput", analysis.TriageSteps[0].Signals);
        Assert.Contains("Collect missing telemetry", analysis.TriageSteps[0].SuggestedAction);
        Assert.Equal(2, analysis.TriageSteps[1].Rank);
        Assert.Equal("failure", analysis.TriageSteps[1].Kind);
        Assert.Equal("frame-pacing", analysis.TriageSteps[1].FailureArea);
    }

    [Fact]
    public void Analyze_Marks_Sample_Insufficient_When_Rendered_Frames_Are_Below_Minimum()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "short-sample",
            Result = "fail",
            Expected = new PlaybackQualityExpected
            {
                MinRenderedVideoFrames = 120
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 24
            },
            Source = new PlaybackQualitySource
            {
                FrameRate = 23.976
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "RenderedVideoFrames",
            Status = "fail",
            FailureArea = "frame-pacing",
            Signal = "timing.renderedVideoFrames",
            Expected = "120",
            Actual = "24"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("insufficient", analysis.Sample.Status);
        Assert.Equal(24UL, analysis.Sample.RenderedVideoFrames);
        Assert.Equal(120, analysis.Sample.MinRenderedVideoFrames);
        Assert.Equal(96, analysis.Sample.AdditionalRenderedFramesRequired);
        Assert.Equal(1001.001, analysis.Sample.ObservedSampleDurationMs, 3);
        Assert.Equal(5005.005, analysis.Sample.MinimumSampleDurationMs, 3);
        Assert.Equal(
            "Rendered frame sample is below the expected minimum; do not tune frame pacing from this run alone.",
            analysis.Sample.Reason);
    }

    [Fact]
    public void Analyze_Marks_Sample_Sufficient_When_Rendered_Frames_Meet_Minimum()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "long-sample",
            Result = "pass",
            Expected = new PlaybackQualityExpected
            {
                MinRenderedVideoFrames = 120
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("sufficient", analysis.Sample.Status);
        Assert.Equal(240UL, analysis.Sample.RenderedVideoFrames);
        Assert.Equal(120, analysis.Sample.MinRenderedVideoFrames);
        Assert.Equal(0, analysis.Sample.AdditionalRenderedFramesRequired);
    }

    [Fact]
    public void Analyze_Marks_Sample_Insufficient_When_Requested_Observation_Window_Was_Not_Reached()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "short-requested-window",
            Result = "pass",
            Execution = new PlaybackQualityExecutionEvidence
            {
                RequestedSampleDurationMs = 5000
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 24
            },
            Source = new PlaybackQualitySource
            {
                FrameRate = 24
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("insufficient", analysis.Sample.Status);
        Assert.Equal(1000, analysis.Sample.ObservedSampleDurationMs, 3);
        Assert.Equal(5000, analysis.Sample.MinimumSampleDurationMs, 3);
        Assert.Equal(
            "Rendered playback sample did not cover the requested observation window; do not compare this run as complete evidence.",
            analysis.Sample.Reason);
    }

    [Fact]
    public void Analyze_Counts_Dropped_Frames_Toward_Requested_Observation_Coverage()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "requested-window-with-drops",
            Result = "fail",
            Execution = new PlaybackQualityExecutionEvidence
            {
                RequestedSampleDurationMs = 5000
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 96,
                DroppedVideoFrames = 24,
                SeekPrerollDroppedFrames = 0
            },
            Source = new PlaybackQualitySource
            {
                FrameRate = 24
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("sufficient", analysis.Sample.Status);
        Assert.Equal(5000, analysis.Sample.ObservedSampleDurationMs, 3);
    }

    [Fact]
    public void Analyze_Allows_Bounded_First_Frame_Capture_Boundary_Tolerance()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "requested-window-with-capture-boundary",
            Result = "pass",
            Execution = new PlaybackQualityExecutionEvidence
            {
                RequestedSampleDurationMs = 5000
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 297
            },
            Source = new PlaybackQualitySource
            {
                FrameRate = 60
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("sufficient", analysis.Sample.Status);
        Assert.Equal(4950, analysis.Sample.ObservedSampleDurationMs, 3);
    }

    [Fact]
    public void Analyze_Summarizes_Hdr_Source_Strategy_For_Model()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "source-summary",
            Result = "pass",
            Source = new PlaybackQualitySource
            {
                Codec = "hevc",
                Width = 3840,
                Height = 2160,
                FrameRate = 23.976,
                HdrKind = "DolbyVisionWithHdr10Fallback",
                HdrPlaybackStrategy = "HDR10 fallback from Dolby Vision",
                IsHdr = true,
                IsDirectPlayable = true,
                IsDolbyVision = true,
                DolbyVisionProfile = 8,
                DolbyVisionCompatibilityId = 1,
                HasHdr10BaseLayer = true,
                HasHlgBaseLayer = false
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            },
            ColorPipeline = new PlaybackQualityColorPipeline
            {
                DxgiInput = "YCBCR_STUDIO_G2084_TOPLEFT_P2020"
            },
            Display = new PlaybackQualityDisplay
            {
                HdrStatus = "On",
                RefreshRateHz = 59.94006
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("matched", analysis.Source.Status);
        Assert.Equal("DolbyVisionWithHdr10Fallback", analysis.Source.HdrKind);
        Assert.Equal("HDR10 fallback from Dolby Vision", analysis.Source.HdrPlaybackStrategy);
        Assert.True(analysis.Source.IsDirectPlayable);
        Assert.True(analysis.Source.IsDolbyVision);
        Assert.Equal(8, analysis.Source.DolbyVisionProfile);
        Assert.Equal(1, analysis.Source.DolbyVisionCompatibilityId);
        Assert.True(analysis.Source.HasHdr10BaseLayer);
        Assert.False(analysis.Source.HasHlgBaseLayer);
        Assert.Contains("source.hdrPlaybackStrategy", analysis.Source.Signals);
        Assert.Contains("source.dolbyVisionProfile", analysis.Source.Signals);
    }

    [Fact]
    public void Analyze_Marks_Completed_Native_Source_As_Unverified_When_Metadata_Is_Declared()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "declared-native-source",
            Result = "fail",
            Execution = new PlaybackQualityExecutionEvidence
            {
                EvidenceLevel = PlaybackQualityEvidenceLevel.NativePlayback,
                Status = PlaybackQualityExecutionStatus.Completed,
                SourceOpened = true,
                NativeGraphOpened = true,
                PlaybackSampleObserved = true
            },
            Source = new PlaybackQualitySource
            {
                VideoMetadataProvider = "descriptor",
                VideoMetadataStatus = "declared",
                Codec = "hevc",
                Width = 3840,
                Height = 2160,
                FrameRate = 23.976,
                HdrKind = "Hdr10"
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("unverified", analysis.Source.Status);
        Assert.Equal("descriptor", analysis.Source.VideoMetadataProvider);
        Assert.Equal("declared", analysis.Source.VideoMetadataStatus);
        Assert.Contains("source.videoMetadataProvider", analysis.Source.Signals);
        Assert.Contains("source.videoMetadataStatus", analysis.Source.Signals);
        Assert.Contains("source.videoMetadataStatus", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Marks_Source_Mismatch_From_Unsupported_Source_Checks()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "source-mismatch",
            Result = "fail",
            Source = new PlaybackQualitySource
            {
                Codec = "hevc",
                FrameRate = 23.976,
                HdrKind = "DolbyVisionUnsupported",
                HdrPlaybackStrategy = "Dolby Vision unsupported",
                IsHdr = true,
                IsDirectPlayable = false,
                IsDolbyVision = true,
                DolbyVisionProfile = 5
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "ExpectedDolbyVisionProfile",
            Status = "fail",
            FailureArea = "unsupported-source",
            Signal = "source.dolbyVisionProfile",
            Expected = "8",
            Actual = "5"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("mismatch", analysis.Source.Status);
        Assert.Contains("source.dolbyVisionProfile", analysis.Source.MismatchedSignals);
        Assert.Contains("source.dolbyVisionProfile", analysis.Source.Signals);
        Assert.Contains("Source metadata did not match expected reference metadata.", analysis.Source.Reason);
    }

    [Fact]
    public void Analyze_Summarizes_Color_Pipeline_For_Model()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "color-summary",
            Result = "pass",
            Source = new PlaybackQualitySource
            {
                Codec = "hevc",
                FrameRate = 23.976,
                HdrKind = "Hdr10"
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            },
            ColorPipeline = new PlaybackQualityColorPipeline
            {
                ActualHdrOutput = "Hdr10",
                SwapChainFormat = "R10G10B10A2_UNORM",
                SwapChainColorSpace = "RGB_FULL_G2084_NONE_P2020",
                IsTenBitSwapChain = true,
                DxgiInput = "YCBCR_STUDIO_G2084_TOPLEFT_P2020",
                DxgiOutput = "RGB_FULL_G2084_NONE_P2020",
                ConversionStatus = "validated",
                IsVideoProcessorColorSpaceValidated = true
            },
            Display = new PlaybackQualityDisplay
            {
                HdrStatus = "On",
                RefreshRateHz = 59.94006
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("matched", analysis.ColorPipeline.Status);
        Assert.Equal("Hdr10", analysis.ColorPipeline.ActualHdrOutput);
        Assert.Equal("YCBCR_STUDIO_G2084_TOPLEFT_P2020", analysis.ColorPipeline.DxgiInput);
        Assert.Equal("RGB_FULL_G2084_NONE_P2020", analysis.ColorPipeline.DxgiOutput);
        Assert.Equal("validated", analysis.ColorPipeline.ConversionStatus);
        Assert.True(analysis.ColorPipeline.IsTenBitSwapChain);
        Assert.True(analysis.ColorPipeline.IsVideoProcessorColorSpaceValidated);
        Assert.Contains("colorPipeline.actualHdrOutput", analysis.ColorPipeline.Signals);
        Assert.Contains("colorPipeline.swapChainFormat", analysis.ColorPipeline.Signals);
        Assert.Contains("colorPipeline.swapChainColorSpace", analysis.ColorPipeline.Signals);
        Assert.Contains("colorPipeline.isTenBitSwapChain", analysis.ColorPipeline.Signals);
        Assert.Contains("colorPipeline.dxgiInput", analysis.ColorPipeline.Signals);
        Assert.Contains("colorPipeline.conversionStatus", analysis.ColorPipeline.Signals);
    }

    [Fact]
    public void Analyze_Marks_Color_Mismatch_From_Color_Pipeline_Checks()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "color-mismatch",
            Result = "fail",
            ColorPipeline = new PlaybackQualityColorPipeline
            {
                ActualHdrOutput = "Sdr",
                DxgiInput = "YCBCR_STUDIO_G22_LEFT_P709",
                DxgiOutput = "RGB_FULL_G22_NONE_P709"
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "ActualHdrOutput",
            Status = "fail",
            FailureArea = "color-pipeline",
            Signal = "colorPipeline.actualHdrOutput",
            Expected = "Hdr10",
            Actual = "Sdr"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("mismatch", analysis.ColorPipeline.Status);
        Assert.Contains("colorPipeline.actualHdrOutput", analysis.ColorPipeline.MismatchedSignals);
        Assert.Contains("colorPipeline.actualHdrOutput", analysis.ColorPipeline.Signals);
        Assert.Contains("Color pipeline observations did not match expected output.", analysis.ColorPipeline.Reason);
    }

    [Fact]
    public void Analyze_Summarizes_Buffering_For_Model()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "buffering-summary",
            Result = "pass",
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            },
            Buffers = new PlaybackQualityBuffers
            {
                SubmittedAudioFrames = 2048,
                QueuedAudioBuffers = 4,
                VideoStarvedPasses = 0,
                AudioStarvedPasses = 0
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("stable", analysis.Buffering.Status);
        Assert.Equal(2048UL, analysis.Buffering.SubmittedAudioFrames);
        Assert.Equal(4UL, analysis.Buffering.QueuedAudioBuffers);
        Assert.Equal(0UL, analysis.Buffering.VideoStarvedPasses);
        Assert.Equal(0UL, analysis.Buffering.AudioStarvedPasses);
        Assert.Contains("buffers.submittedAudioFrames", analysis.Buffering.Signals);
        Assert.Contains("buffers.queuedAudioBuffers", analysis.Buffering.Signals);
        Assert.Contains("buffers.videoStarvedPasses", analysis.Buffering.Signals);
        Assert.Contains("buffers.audioStarvedPasses", analysis.Buffering.Signals);
        Assert.Contains("buffers.submittedAudioFrames", analysis.EvidenceSignals);
        Assert.Contains("buffers.queuedAudioBuffers", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Attributes_Incomplete_Sample_To_Dominant_Transport_Wait()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "transport-wait-dominant",
            Result = "pass",
            Execution = new PlaybackQualityExecutionEvidence
            {
                RequestedSampleDurationMs = 30_000
            },
            Source = new PlaybackQualitySource
            {
                FrameRate = 60
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 900
            },
            Buffers = new PlaybackQualityBuffers
            {
                SubmittedAudioFrames = 900,
                PlaybackDemuxReadDurationMs = 14_000,
                PlaybackDemuxPacketCount = 1_800,
                PlaybackDemuxBytes = 20_000_000,
                PlaybackTransportProvider = "instrumented-ffmpeg-avio",
                PlaybackTransportCallEvidenceStatus = "available",
                PlaybackTransportReadCalls = 400,
                PlaybackTransportReadWaitMs = 12_000
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("insufficient", analysis.Sample.Status);
        Assert.Equal("transport-wait-dominant", analysis.Buffering.ThroughputAttribution);
        Assert.Equal(0.4, analysis.Buffering.PlaybackTransportReadWaitRatio, 3);
        Assert.Equal(0.4667, analysis.Buffering.PlaybackDemuxReadRatio, 3);
        Assert.Contains("buffers.playbackTransportReadWaitMs", analysis.Buffering.Signals);
        Assert.Contains("buffers.playbackDemuxReadDurationMs", analysis.Buffering.Signals);
    }

    [Fact]
    public void Analyze_Does_Not_Guess_Transport_Cause_When_Incomplete_Sample_Lacks_Call_Evidence()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "transport-evidence-unavailable",
            Result = "pass",
            Execution = new PlaybackQualityExecutionEvidence
            {
                RequestedSampleDurationMs = 30_000
            },
            Source = new PlaybackQualitySource
            {
                FrameRate = 60
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 900
            },
            Buffers = new PlaybackQualityBuffers
            {
                SubmittedAudioFrames = 900,
                PlaybackDemuxReadDurationMs = 14_000,
                PlaybackTransportProvider = "ffmpeg-builtin",
                PlaybackTransportCallEvidenceStatus = "unavailable"
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("transport-evidence-unavailable", analysis.Buffering.ThroughputAttribution);
        Assert.Equal(0, analysis.Buffering.PlaybackTransportReadWaitRatio);
        Assert.Contains("Transport call timing is unavailable", analysis.Buffering.ThroughputReason);
    }

    [Fact]
    public void Analyze_Treats_Explicit_Zero_Starvation_Counters_As_Buffering_Evidence_When_Signal_Presence_Is_Captured()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "zero-starvation",
            Result = "observed",
            Buffers = new PlaybackQualityBuffers
            {
                VideoStarvedPasses = 0,
                AudioStarvedPasses = 0
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(
            report,
            new[]
            {
                "buffers.videoStarvedPasses",
                "buffers.audioStarvedPasses"
            });

        Assert.Equal("stable", analysis.Buffering.Status);
        Assert.Contains("buffers.videoStarvedPasses", analysis.Buffering.Signals);
        Assert.Contains("buffers.audioStarvedPasses", analysis.Buffering.Signals);
        Assert.DoesNotContain("buffers.queuedAudioBuffers", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Marks_Buffering_Starved_From_Buffering_Checks()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "buffering-starved",
            Result = "fail",
            Buffers = new PlaybackQualityBuffers
            {
                SubmittedAudioFrames = 512,
                QueuedAudioBuffers = 0,
                VideoStarvedPasses = 7,
                AudioStarvedPasses = 3
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "VideoStarvedPasses",
            Status = "fail",
            FailureArea = "buffering",
            Signal = "buffers.videoStarvedPasses",
            Expected = "0",
            Actual = "7"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("starved", analysis.Buffering.Status);
        Assert.Contains("buffers.videoStarvedPasses", analysis.Buffering.FailedSignals);
        Assert.Contains("buffers.videoStarvedPasses", analysis.Buffering.Signals);
        Assert.Contains("Playback supply starvation failed expected buffering thresholds.", analysis.Buffering.Reason);
    }

    [Fact]
    public void Analyze_Summarizes_AvSync_For_Model()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "av-sync-summary",
            Result = "pass",
            Sync = new PlaybackQualitySync
            {
                AudioClockTicks = 2_000_000,
                VideoPositionTicks = 2_010_000,
                AudioVideoDriftMsP50 = 4,
                AudioVideoDriftMsP95 = 16,
                AudioVideoDriftMsP99 = 24,
                AudioVideoDriftMsMax = 32
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("synced", analysis.AvSync.Status);
        Assert.Equal(16, analysis.AvSync.AudioVideoDriftMsP95);
        Assert.Equal(32, analysis.AvSync.AudioVideoDriftMsMax);
        Assert.Contains("sync.audioVideoDriftMsP50", analysis.AvSync.Signals);
        Assert.Contains("sync.audioVideoDriftMsP95", analysis.AvSync.Signals);
        Assert.Contains("sync.audioVideoDriftMsMax", analysis.AvSync.Signals);
    }

    [Fact]
    public void Analyze_Does_Not_Treat_Video_Only_Position_As_AvSync_Evidence()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "video-only-sync",
            Result = "pass",
            Tracks = new PlaybackQualityTracks
            {
                VideoTrackCount = 1,
                AudioTrackCount = 0
            },
            Sync = new PlaybackQualitySync
            {
                AudioClockTicks = 0,
                VideoPositionTicks = 2_000_000,
                AudioVideoDriftMsP50 = 0,
                AudioVideoDriftMsP95 = 0,
                AudioVideoDriftMsP99 = 0,
                AudioVideoDriftMsMax = 0
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("not-applicable", analysis.AvSync.Status);
        Assert.Contains("No audio track was discovered; A/V sync cannot be evaluated.", analysis.AvSync.Reason);
        Assert.DoesNotContain("sync.audioClockTicks", analysis.AvSync.Signals);
        Assert.DoesNotContain("sync.videoPositionTicks", analysis.AvSync.Signals);
        Assert.DoesNotContain("sync.audioClockTicks", analysis.EvidenceSignals);
        Assert.DoesNotContain("sync.videoPositionTicks", analysis.EvidenceSignals);
    }

    [Theory]
    [InlineData(2_000_000, 2_010_000, 10_000, 1.0, "video-ahead")]
    [InlineData(2_010_000, 2_000_000, -10_000, -1.0, "audio-ahead")]
    [InlineData(2_000_000, 2_000_000, 0, 0.0, "aligned")]
    public void Analyze_Derives_AvSync_Clock_Delta_Direction_For_Model(
        long audioClockTicks,
        long videoPositionTicks,
        long expectedDeltaTicks,
        double expectedDeltaMs,
        string expectedDirection)
    {
        var report = new PlaybackQualityReport
        {
            RunId = "av-sync-direction",
            Result = "pass",
            Sync = new PlaybackQualitySync
            {
                AudioClockTicks = audioClockTicks,
                VideoPositionTicks = videoPositionTicks,
                AudioVideoDriftMsP95 = expectedDeltaMs < 0 ? -expectedDeltaMs : expectedDeltaMs
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal(expectedDeltaTicks, analysis.AvSync.ClockDeltaTicks);
        Assert.Equal(expectedDeltaMs, analysis.AvSync.ClockDeltaMs);
        Assert.Equal(expectedDirection, analysis.AvSync.DriftDirection);
        Assert.Contains("sync.clockDeltaMs", analysis.AvSync.Signals);
        Assert.Contains("sync.driftDirection", analysis.AvSync.Signals);
        Assert.Contains("sync.clockDeltaMs", analysis.EvidenceSignals);
        Assert.Contains("sync.driftDirection", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Marks_AvSync_Drift_From_AvSync_Checks()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "av-sync-drift",
            Result = "fail",
            Sync = new PlaybackQualitySync
            {
                AudioVideoDriftMsP95 = 55,
                AudioVideoDriftMsMax = 80
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "AudioVideoDriftMsP95",
            Status = "fail",
            FailureArea = "av-sync",
            Signal = "sync.audioVideoDriftMsP95",
            Expected = "40.000",
            Actual = "55.000"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("drift", analysis.AvSync.Status);
        Assert.Contains("sync.audioVideoDriftMsP95", analysis.AvSync.FailedSignals);
        Assert.Contains("sync.audioVideoDriftMsP95", analysis.AvSync.Signals);
        Assert.Contains("A/V sync drift failed expected thresholds.", analysis.AvSync.Reason);
    }

    [Fact]
    public void Analyze_Summarizes_Startup_For_Model()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "startup-summary",
            Result = "pass",
            Startup = new PlaybackQualityStartup
            {
                CommandReceivedAt = "2026-07-07T10:00:00Z",
                PlaybackStartedAt = "2026-07-07T10:00:01Z",
                StartupDurationMs = 1000
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("ready", analysis.Startup.Status);
        Assert.Equal("2026-07-07T10:00:00Z", analysis.Startup.CommandReceivedAt);
        Assert.Equal("2026-07-07T10:00:01Z", analysis.Startup.PlaybackStartedAt);
        Assert.Equal(1000, analysis.Startup.StartupDurationMs);
        Assert.Contains("startup.commandReceivedAt", analysis.Startup.Signals);
        Assert.Contains("startup.playbackStartedAt", analysis.Startup.Signals);
        Assert.Contains("startup.startupDurationMs", analysis.Startup.Signals);
    }

    [Fact]
    public void Analyze_Emits_Structured_Seek_Latency_Evidence()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "seek-latency",
            Result = "pass",
            Position = new PlaybackQualityPosition
            {
                SeekOperationDurationMs = 4800,
                SeekRecoveryDurationMs = 5100,
                SeekPacketCacheEnabled = true,
                SeekPacketCacheHit = true,
                SeekPacketCachePacketCount = 128,
                SeekPacketCacheBytes = 1048576,
                SeekPacketCacheWindowDurationTicks = 80000000,
                SeekFallbackReason = "none"
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("position.seekOperationDurationMs", analysis.EvidenceSignals);
        Assert.Contains("position.seekRecoveryDurationMs", analysis.EvidenceSignals);
        Assert.Contains("position.seekPacketCacheEnabled", analysis.EvidenceSignals);
        Assert.Contains("position.seekPacketCacheHit", analysis.EvidenceSignals);
        Assert.Contains("position.seekPacketCachePacketCount", analysis.EvidenceSignals);
        Assert.Contains("position.seekPacketCacheBytes", analysis.EvidenceSignals);
        Assert.Contains("position.seekPacketCacheWindowDurationTicks", analysis.EvidenceSignals);
        Assert.Contains("position.seekFallbackReason", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Summarizes_Startup_Stages_And_Dominant_Stage_For_Model()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "startup-stage-summary",
            Result = "pass",
            Startup = new PlaybackQualityStartup
            {
                StartupDurationMs = 1800
            }
        };
        report.Startup.Stages.Add(new PlaybackQualityStartupStage
        {
            Name = "emby.playback-info",
            DurationMs = 300
        });
        report.Startup.Stages.Add(new PlaybackQualityStartupStage
        {
            Name = "native.open",
            DurationMs = 1400
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("native.open", analysis.Startup.DominantStage);
        Assert.Equal(1400, analysis.Startup.DominantStageDurationMs);
        Assert.Equal(1700, analysis.Startup.AttributedDurationMs);
        Assert.Equal(100, analysis.Startup.UnattributedDurationMs);
        Assert.Collection(
            analysis.Startup.Stages,
            stage =>
            {
                Assert.Equal("emby.playback-info", stage.Name);
                Assert.Equal(300, stage.DurationMs);
            },
            stage =>
            {
                Assert.Equal("native.open", stage.Name);
                Assert.Equal(1400, stage.DurationMs);
            });
        Assert.Contains("startup.stage.emby.playback-info.durationMs", analysis.Startup.Signals);
        Assert.Contains("startup.stage.native.open.durationMs", analysis.Startup.Signals);
    }

    [Fact]
    public void Analyze_Summarizes_Native_Open_Components_For_Model()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "startup-component-summary",
            Result = "pass",
            Startup = new PlaybackQualityStartup { StartupDurationMs = 5000 }
        };
        var nativeOpen = new PlaybackQualityStartupStage
        {
            Name = "native.open",
            DurationMs = 5000
        };
        nativeOpen.Components.Add(new PlaybackQualityStartupComponent
        {
            Name = "ffmpeg.open-input",
            DurationMs = 4000
        });
        nativeOpen.Components.Add(new PlaybackQualityStartupComponent
        {
            Name = "native.initialize-first-frame",
            DurationMs = 1000
        });
        report.Startup.Stages.Add(nativeOpen);

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        var stage = Assert.Single(analysis.Startup.Stages);
        Assert.Equal("ffmpeg.open-input", stage.DominantComponent);
        Assert.Equal(4000, stage.DominantComponentDurationMs);
        Assert.Equal(5000, stage.ComponentAttributedDurationMs);
        Assert.Equal(0, stage.ComponentUnattributedDurationMs);
        Assert.Contains(
            "startup.stage.native.open.component.ffmpeg.open-input.durationMs",
            analysis.Startup.Signals);
    }

    [Fact]
    public void Analyze_Preserves_Startup_Transport_Attribution_For_Model()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "startup-transport-attribution",
            Expected = new PlaybackQualityExpected
            {
                MaxStartupDurationMs = 5000,
                RequireValidatedConversion = false
            },
            Startup = new PlaybackQualityStartup
            {
                StartupDurationMs = 6500
            }
        };
        var nativeOpen = new PlaybackQualityStartupStage
        {
            Name = "native.open",
            DurationMs = 6500
        };
        nativeOpen.Components.Add(new PlaybackQualityStartupComponent
        {
            Name = "ffmpeg.open-input",
            DurationMs = 4000,
            TransportProvider = "instrumented-ffmpeg-avio",
            TransportCallEvidenceStatus = "measured",
            TransportReadCalls = 2,
            TransportSeekCalls = 3,
            TransportReadWaitMs = 500,
            TransportSeekWaitMs = 1800,
            TransportSeekDistanceBytes = 11_267_416
        });
        nativeOpen.Components.Add(new PlaybackQualityStartupComponent
        {
            Name = "ffmpeg.find-stream-info",
            DurationMs = 2400,
            TransportProvider = "instrumented-ffmpeg-avio",
            TransportCallEvidenceStatus = "measured",
            TransportReadCalls = 1,
            TransportSeekCalls = 4,
            TransportReadWaitMs = 400,
            TransportSeekWaitMs = 1700,
            TransportSeekDistanceBytes = 11_308_958
        });
        report.Startup.Stages.Add(nativeOpen);
        PlaybackQualityEvaluator.Evaluate(report);

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("transport-wait-dominant", analysis.Startup.TransportAttribution);
        Assert.Equal(4400, analysis.Startup.TransportWaitDurationMs);
        Assert.Equal(0.6769, analysis.Startup.TransportWaitRatio, 4);
        Assert.Equal(2, analysis.Startup.MeasuredTransportComponentCount);
        var component = Assert.Single(
            Assert.Single(analysis.Startup.Stages).Components,
            item => item.Name == "ffmpeg.open-input");
        Assert.Equal("instrumented-ffmpeg-avio", component.TransportProvider);
        Assert.Equal("measured", component.TransportCallEvidenceStatus);
        Assert.Equal(2UL, component.TransportReadCalls);
        Assert.Equal(3UL, component.TransportSeekCalls);
        Assert.Equal(500, component.TransportReadWaitMs);
        Assert.Equal(1800, component.TransportSeekWaitMs);
        Assert.Equal(11_267_416UL, component.TransportSeekDistanceBytes);
        Assert.Contains(
            "startup.stage.native.open.component.ffmpeg.open-input.transportSeekWaitMs",
            analysis.Startup.Signals);
    }

    [Fact]
    public void Analyze_Labels_Startup_Within_Threshold_Without_Causal_Overclaim()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "startup-within-threshold",
            Expected = new PlaybackQualityExpected
            {
                MaxStartupDurationMs = 5000,
                RequireValidatedConversion = false
            },
            Startup = new PlaybackQualityStartup
            {
                StartupDurationMs = 4400
            }
        };
        var nativeOpen = new PlaybackQualityStartupStage
        {
            Name = "native.open",
            DurationMs = 4400
        };
        nativeOpen.Components.Add(new PlaybackQualityStartupComponent
        {
            Name = "ffmpeg.open-input",
            DurationMs = 4300,
            TransportProvider = "instrumented-ffmpeg-avio",
            TransportCallEvidenceStatus = "measured",
            TransportReadCalls = 2,
            TransportSeekCalls = 3,
            TransportReadWaitMs = 800,
            TransportSeekWaitMs = 2100
        });
        report.Startup.Stages.Add(nativeOpen);
        PlaybackQualityEvaluator.Evaluate(report);

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("pass", report.Result);
        Assert.Equal("within-threshold", analysis.Startup.TransportAttribution);
        Assert.Equal(2900, analysis.Startup.TransportWaitDurationMs);
        Assert.Contains("did not exceed", analysis.Startup.TransportAttributionReason);
    }

    [Fact]
    public void Analyze_Marks_Startup_Slow_From_Startup_Checks()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "startup-slow",
            Result = "fail",
            Startup = new PlaybackQualityStartup
            {
                StartupDurationMs = 3500
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "StartupDurationMs",
            Status = "fail",
            FailureArea = "startup",
            Signal = "startup.startupDurationMs",
            Expected = "2000.000",
            Actual = "3500.000"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("slow", analysis.Startup.Status);
        Assert.Contains("startup.startupDurationMs", analysis.Startup.FailedSignals);
        Assert.Contains("startup.startupDurationMs", analysis.Startup.Signals);
        Assert.Contains("Startup timing failed expected thresholds.", analysis.Startup.Reason);
    }

    [Fact]
    public void Analyze_Blocks_Playback_Core_Optimization_When_Sample_Is_Insufficient()
    {
        var report = CreateOptimizationReadyFailure();
        report.Expected!.MinRenderedVideoFrames = 120;
        report.Timing.RenderedVideoFrames = 24;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.False(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Equal("blocked", analysis.OptimizationGate.Status);
        Assert.Contains("sample.insufficient", analysis.OptimizationGate.Blockers);
        Assert.DoesNotContain("frame-pacing", analysis.OptimizationGate.TargetFailureAreas);
    }

    [Fact]
    public void Analyze_Allows_Core_Optimization_When_Incomplete_Progress_Is_The_Classified_Core_Failure()
    {
        var report = CreateOptimizationReadyFailure();
        report.Checks.Clear();
        report.Expected = new PlaybackQualityExpected
        {
            RequireValidatedConversion = false
        };
        report.Execution = new PlaybackQualityExecutionEvidence
        {
            Status = PlaybackQualityExecutionStatus.Completed,
            Scenario = PlaybackQualityExecutionScenario.Playback,
            RequestedSampleDurationMs = 5000,
            ObservedSampleWallClockDurationMs = 5000,
            PlaybackSampleObserved = true
        };
        report.Source.FrameRate = 60;
        report.Timing.RenderedVideoFrames = 60;
        report.Buffers.PlaybackTransportProvider = "instrumented-ffmpeg-avio";
        report.Buffers.PlaybackTransportCallEvidenceStatus = "available";
        report.Buffers.PlaybackTransportReadWaitMs = 50;
        report.Buffers.PlaybackDemuxReadDurationMs = 75;
        PlaybackQualityEvaluator.Evaluate(report);

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("insufficient", analysis.Sample.Status);
        Assert.Equal("downstream-or-scheduling", analysis.Buffering.ThroughputAttribution);
        Assert.Equal("media-progress-shortfall", analysis.FramePacing.Pattern);
        Assert.True(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Equal("ready", analysis.OptimizationGate.Status);
        Assert.DoesNotContain("sample.insufficient", analysis.OptimizationGate.Blockers);
        Assert.Contains("frame-pacing", analysis.OptimizationGate.TargetFailureAreas);
    }

    [Fact]
    public void Analyze_Blocks_Core_Optimization_When_Incomplete_Progress_Is_Transport_Dominated()
    {
        var report = CreateOptimizationReadyFailure();
        report.Checks.Clear();
        report.Expected = new PlaybackQualityExpected
        {
            RequireValidatedConversion = false
        };
        report.Execution = new PlaybackQualityExecutionEvidence
        {
            Status = PlaybackQualityExecutionStatus.Completed,
            Scenario = PlaybackQualityExecutionScenario.Playback,
            RequestedSampleDurationMs = 5000,
            ObservedSampleWallClockDurationMs = 5000,
            PlaybackSampleObserved = true
        };
        report.Source.FrameRate = 60;
        report.Timing.RenderedVideoFrames = 60;
        report.Buffers.PlaybackTransportProvider = "instrumented-ffmpeg-avio";
        report.Buffers.PlaybackTransportCallEvidenceStatus = "available";
        report.Buffers.PlaybackTransportReadWaitMs = 4000;
        report.Buffers.PlaybackDemuxReadDurationMs = 4100;
        PlaybackQualityEvaluator.Evaluate(report);

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("transport-wait-dominant", analysis.Buffering.ThroughputAttribution);
        Assert.False(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Equal("blocked", analysis.OptimizationGate.Status);
        Assert.Contains(
            "failureClass.environment issue",
            analysis.OptimizationGate.Blockers);
        Assert.DoesNotContain("frame-pacing", analysis.OptimizationGate.TargetFailureAreas);
    }

    [Fact]
    public void Analyze_Treats_Explicit_Zero_Rendered_Frames_As_Evidence_Not_Missing()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.RenderedVideoFrames = 0;
        report.Sync.AudioVideoDriftMsP95 = 0;
        report.Buffers.QueuedAudioBuffers = 0;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(
            report,
            new[]
            {
                "timing.renderedVideoFrames",
                "sync.audioVideoDriftMsP95",
                "buffers.queuedAudioBuffers"
            });

        Assert.Equal("insufficient", analysis.Sample.Status);
        Assert.Contains("sample.insufficient", analysis.OptimizationGate.Blockers);
        Assert.DoesNotContain("timing.renderedVideoFrames", analysis.MissingEvidence);
        Assert.DoesNotContain("missingEvidence", analysis.OptimizationGate.Blockers);
    }

    [Fact]
    public void Analyze_Blocks_Playback_Core_Optimization_When_Required_Evidence_Is_Missing()
    {
        var report = CreateOptimizationReadyFailure();
        report.ColorPipeline.DxgiInput = "";

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.False(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Equal("blocked", analysis.OptimizationGate.Status);
        Assert.Contains("missingEvidence", analysis.OptimizationGate.Blockers);
        Assert.Contains("colorPipeline.dxgiInput", analysis.OptimizationGate.BlockerSignals);
    }

    [Fact]
    public void Analyze_Allows_Playback_Core_Optimization_When_Failing_Run_Has_Sufficient_Sample_And_Evidence()
    {
        var report = CreateOptimizationReadyFailure();

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.True(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Equal("ready", analysis.OptimizationGate.Status);
        Assert.Empty(analysis.OptimizationGate.Blockers);
        Assert.Contains("frame-pacing", analysis.OptimizationGate.TargetFailureAreas);
    }

    [Fact]
    public void Analyze_Blocks_Playback_Core_Optimization_When_Runtime_Metrics_Are_Unavailable()
    {
        var report = CreateOptimizationReadyFailure();
        report.RuntimeMetrics = PlaybackQualityRuntimeMetricsFactory.Unavailable("source-only");

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.False(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Equal("blocked", analysis.OptimizationGate.Status);
        Assert.Contains("runtimeMetrics.unavailable", analysis.OptimizationGate.Blockers);
        Assert.Contains("runtimeMetrics.status", analysis.OptimizationGate.BlockerSignals);
        Assert.Contains("runtimeMetrics.providerStatus", analysis.OptimizationGate.BlockerSignals);
        Assert.DoesNotContain("frame-pacing", analysis.OptimizationGate.TargetFailureAreas);
    }

    [Fact]
    public void Analyze_Reports_Runtime_Process_Cost_Evidence()
    {
        var report = CreateOptimizationReadyFailure();
        report.RuntimeMetrics.ProcessWallClockMs = 5123.4;
        report.RuntimeMetrics.ProcessCpuTimeMs = 245.6;
        report.RuntimeMetrics.ProcessCpuUtilizationRatio = 0.048;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal(5123.4, analysis.RuntimeMetrics.ProcessWallClockMs);
        Assert.Equal(245.6, analysis.RuntimeMetrics.ProcessCpuTimeMs);
        Assert.Equal(0.048, analysis.RuntimeMetrics.ProcessCpuUtilizationRatio);
        Assert.Contains("runtimeMetrics.processWallClockMs", analysis.EvidenceSignals);
        Assert.Contains("runtimeMetrics.processCpuTimeMs", analysis.EvidenceSignals);
        Assert.Contains("runtimeMetrics.processCpuUtilizationRatio", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Blocks_Playback_Core_Optimization_When_Runtime_Metrics_Snapshot_Is_Empty()
    {
        var report = CreateOptimizationReadyFailure();
        report.RuntimeMetrics = PlaybackQualityRuntimeMetricsFactory.FromSnapshot(
            new PlaybackQualityMetricsSnapshot(),
            "returned-snapshot");

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.False(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Equal("blocked", analysis.OptimizationGate.Status);
        Assert.Contains("runtimeMetrics.empty-snapshot", analysis.OptimizationGate.Blockers);
        Assert.Contains("runtimeMetrics.status", analysis.OptimizationGate.BlockerSignals);
        Assert.Contains("runtimeMetrics.hasPlaybackSample", analysis.OptimizationGate.BlockerSignals);
        Assert.DoesNotContain("frame-pacing", analysis.OptimizationGate.TargetFailureAreas);
    }

    [Fact]
    public void Runtime_Metrics_Factory_Treats_Audio_Ahead_Wait_End_To_Present_As_Playback_Evidence()
    {
        var runtimeMetrics = PlaybackQualityRuntimeMetricsFactory.FromSnapshot(
            new PlaybackQualityMetricsSnapshot
            {
                AudioAheadWaitEndToPresentSampleCount = 1,
                AudioAheadWaitEndToPresentMsP50 = 2.0,
                AudioAheadWaitEndToPresentMsP95 = 3.0,
                AudioAheadWaitEndToPresentMsP99 = 4.0,
                AudioAheadWaitEndToPresentMsMax = 5.0
            },
            "returned-snapshot");

        Assert.Equal("captured", runtimeMetrics.Status);
        Assert.True(runtimeMetrics.HasPlaybackSample);
    }

    [Fact]
    public void Runtime_Metrics_Factory_Treats_Video_Pipeline_Stage_Timing_As_Playback_Evidence()
    {
        var runtimeMetrics = PlaybackQualityRuntimeMetricsFactory.FromSnapshot(
            new PlaybackQualityMetricsSnapshot
            {
                VideoDecodeDurationMsP95 = 12.0,
                VideoRenderDurationMsP95 = 8.0
            },
            "returned-snapshot");

        Assert.Equal("captured", runtimeMetrics.Status);
        Assert.True(runtimeMetrics.HasPlaybackSample);
    }

    [Fact]
    public void Runtime_Metrics_Factory_Treats_Video_Render_Path_Count_As_Playback_Evidence()
    {
        var runtimeMetrics = PlaybackQualityRuntimeMetricsFactory.FromSnapshot(
            new PlaybackQualityMetricsSnapshot
            {
                VideoRenderVideoProcessorFrameCount = 1
            },
            "returned-snapshot");

        Assert.Equal("captured", runtimeMetrics.Status);
        Assert.True(runtimeMetrics.HasPlaybackSample);
    }

    [Fact]
    public void Analyze_Targets_Highest_Priority_Failure_Area_When_Frame_Pacing_Also_Fails()
    {
        var report = CreateOptimizationReadyFailure();
        report.Analysis.PrimaryFailureArea = "color-pipeline";
        report.ColorPipeline.ActualHdrOutput = "Sdr";
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "ActualHdrOutput",
            Status = "fail",
            FailureArea = "color-pipeline",
            Signal = "colorPipeline.actualHdrOutput",
            Expected = "Hdr10",
            Actual = "Sdr"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.True(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Equal("ready", analysis.OptimizationGate.Status);
        Assert.Contains("color-pipeline", analysis.OptimizationGate.TargetFailureAreas);
        Assert.DoesNotContain("frame-pacing", analysis.OptimizationGate.TargetFailureAreas);
        Assert.Contains("colorPipeline.actualHdrOutput", analysis.OptimizationGate.BlockerSignals);
    }

    [Fact]
    public void Analyze_Blocks_Core_Optimization_When_Source_Metadata_Mismatches()
    {
        var report = CreateOptimizationReadyFailure();
        report.Analysis.PrimaryFailureArea = "unsupported-source";
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "ExpectedHdrKind",
            Status = "fail",
            FailureArea = "unsupported-source",
            Signal = "source.hdrKind",
            Expected = "Hdr10",
            Actual = "DolbyVisionUnsupported"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.False(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Equal("blocked", analysis.OptimizationGate.Status);
        Assert.Contains("source.mismatch", analysis.OptimizationGate.Blockers);
        Assert.Contains("source.hdrKind", analysis.OptimizationGate.BlockerSignals);
        Assert.DoesNotContain("frame-pacing", analysis.OptimizationGate.TargetFailureAreas);
    }

    [Fact]
    public void Analyze_Classifies_Frame_Pacing_As_Isolated_Gap_When_Only_Max_Frame_Gap_Fails()
    {
        var report = CreateOptimizationReadyFailure();
        report.Display.RefreshRateHz = 23.976024;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("isolated-gap", analysis.FramePacing.Pattern);
        Assert.Contains("timing.maxFrameGapMs", analysis.FramePacing.Signals);
        Assert.Contains("Single max frame gap failed without sustained render interval failures.", analysis.FramePacing.Reasons);
    }

    [Fact]
    public void Analyze_Classifies_Frame_Pacing_As_Fractional_Cadence_When_Pulldown_Display_Is_Selected()
    {
        var report = CreateOptimizationReadyFailure();

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("fractional-cadence", analysis.FramePacing.Pattern);
        Assert.Contains("cadence.isFractionalCadence", analysis.FramePacing.Signals);
        Assert.Contains("display.refreshRateHz", analysis.FramePacing.Signals);
        Assert.Contains("Fractional display cadence coincided with frame pacing failure.", analysis.FramePacing.Reasons);
    }

    [Fact]
    public void Analyze_Reports_Normalized_Frame_Pacing_Severity_For_Model_Diagnosis()
    {
        var report = CreateOptimizationReadyFailure();
        var frameDurationMs = 1000.0 / 23.976;
        report.Timing.RenderedVideoFrames = 240;
        report.Timing.DroppedVideoFrames = 6;
        report.Timing.SeekPrerollDroppedFrames = 0;
        report.Timing.ExpectedFrameDurationMs = frameDurationMs;
        report.Timing.RenderIntervalMsP95 = frameDurationMs * 1.5;
        report.Timing.RenderIntervalMsP99 = frameDurationMs * 2.5;
        report.Timing.MaxFrameGapMs = frameDurationMs * 4.0;
        report.Timing.FramePacingSourceFrameRate = 23.976;
        report.Timing.LateFrameDropToleranceMs = frameDurationMs * 2.5;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal(frameDurationMs, analysis.FramePacing.ExpectedFrameDurationMs, precision: 3);
        Assert.Equal(1.5, analysis.FramePacing.RenderIntervalP95FrameRatio, precision: 3);
        Assert.Equal(2.5, analysis.FramePacing.RenderIntervalP99FrameRatio, precision: 3);
        Assert.Equal(4.0, analysis.FramePacing.MaxFrameGapFrameRatio, precision: 3);
        Assert.Equal(2.439, analysis.FramePacing.DroppedVideoFramePercent!.Value, precision: 3);
        Assert.Equal(frameDurationMs * 2.5, analysis.FramePacing.LateFrameDropToleranceMs, precision: 3);
        Assert.Equal(2.5, analysis.FramePacing.LateFrameDropToleranceFrameRatio, precision: 3);
        Assert.Contains("timing.framePacingSourceFrameRate", analysis.EvidenceSignals);
        Assert.Contains("timing.lateFrameDropToleranceMs", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Reports_Present_Duration_Timing_Evidence()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.PresentDurationMsP50 = 2.0;
        report.Timing.PresentDurationMsP95 = 16.7;
        report.Timing.PresentDurationMsP99 = 33.4;
        report.Timing.PresentDurationMsMax = 50.1;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.presentDurationMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.presentDurationMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.presentDurationMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.presentDurationMsMax", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Reports_Video_Pipeline_Stage_Timing_Evidence()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.VideoDecodeDurationMsP50 = 4.0;
        report.Timing.VideoDecodeDurationMsP95 = 12.0;
        report.Timing.VideoDecodeDurationMsP99 = 18.0;
        report.Timing.VideoDecodeDurationMsMax = 24.0;
        report.Timing.VideoDecodePacketReadDurationMsP50 = 0.5;
        report.Timing.VideoDecodePacketReadDurationMsP95 = 2.5;
        report.Timing.VideoDecodeSendPacketDurationMsP50 = 0.25;
        report.Timing.VideoDecodeSendPacketDurationMsP95 = 1.25;
        report.Timing.VideoDecodeReceiveFrameDurationMsP50 = 2.0;
        report.Timing.VideoDecodeReceiveFrameDurationMsP95 = 18.0;
        report.Timing.VideoDecodeFrameMaterializeDurationMsP50 = 1.0;
        report.Timing.VideoDecodeFrameMaterializeDurationMsP95 = 9.0;
        report.Timing.VideoRenderDurationMsP50 = 2.0;
        report.Timing.VideoRenderDurationMsP95 = 8.0;
        report.Timing.VideoRenderDurationMsP99 = 14.0;
        report.Timing.VideoRenderDurationMsMax = 20.0;
        report.Timing.VideoRenderVideoProcessorFrameCount = 120;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.videoDecodeDurationMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodeDurationMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodeDurationMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodeDurationMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodePacketReadDurationMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodePacketReadDurationMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodeSendPacketDurationMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodeSendPacketDurationMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodeReceiveFrameDurationMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodeReceiveFrameDurationMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodeFrameMaterializeDurationMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.videoDecodeFrameMaterializeDurationMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.videoRenderDurationMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.videoRenderDurationMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.videoRenderDurationMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.videoRenderDurationMsMax", analysis.EvidenceSignals);
        Assert.All(
            PlaybackQualityVideoRenderPhaseEvidence.Signals,
            signal => Assert.Contains(signal, analysis.EvidenceSignals));
    }

    [Fact]
    public void Analyze_Reports_Decode_Mode_Timing_Evidence()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.DecodedVideoFrames = 120;
        report.Timing.HardwareDecodedVideoFrames = 120;
        report.Timing.SoftwareDecodedVideoFrames = 0;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.hardwareDecodedVideoFrames", analysis.EvidenceSignals);
        Assert.Contains("timing.softwareDecodedVideoFrames", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Does_Not_Infer_Missing_Timing_Fields_From_Other_Metrics()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.DecodedVideoFrames = 120;
        report.Timing.HardwareDecodedVideoFrames = 120;
        report.Timing.SoftwareDecodedVideoFrames = 0;
        report.Timing.AudioAheadWaitPassDurationMsP95 = 8.0;
        report.Timing.AudioAheadWaitFinalDeltaAbsMsP95 = 12.0;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(
            report,
            new[]
            {
                "timing.renderedVideoFrames",
                "timing.decodedVideoFrames"
            });

        Assert.DoesNotContain("timing.hardwareDecodedVideoFrames", analysis.EvidenceSignals);
        Assert.DoesNotContain("timing.softwareDecodedVideoFrames", analysis.EvidenceSignals);
        Assert.DoesNotContain("timing.audioAheadWaitPassDurationMsP95", analysis.EvidenceSignals);
        Assert.DoesNotContain("timing.audioAheadWaitFinalDeltaAbsMsP95", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Reports_Audio_Ahead_Wait_Duration_Timing_Evidence()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.AudioAheadWaitDurationMsP50 = 5.0;
        report.Timing.AudioAheadWaitDurationMsP95 = 15.0;
        report.Timing.AudioAheadWaitDurationMsP99 = 20.0;
        report.Timing.AudioAheadWaitDurationMsMax = 25.0;
        report.Timing.AudioAheadWaitTargetMsP50 = 1.0;
        report.Timing.AudioAheadWaitTargetMsP95 = 4.0;
        report.Timing.AudioAheadWaitTargetMsP99 = 5.0;
        report.Timing.AudioAheadWaitTargetMsMax = 6.0;
        report.Timing.AudioAheadWaitOversleepMsP50 = 4.0;
        report.Timing.AudioAheadWaitOversleepMsP95 = 11.0;
        report.Timing.AudioAheadWaitOversleepMsP99 = 15.0;
        report.Timing.AudioAheadWaitOversleepMsMax = 19.0;
        report.Timing.AudioAheadWaitFinalDeltaAbsMsP50 = 100.0;
        report.Timing.AudioAheadWaitFinalDeltaAbsMsP95 = 105.0;
        report.Timing.AudioAheadWaitFinalDeltaAbsMsP99 = 110.0;
        report.Timing.AudioAheadWaitFinalDeltaAbsMsMax = 120.0;
        report.Timing.AudioAheadWaitPassDurationMsP50 = 7.0;
        report.Timing.AudioAheadWaitPassDurationMsP95 = 12.0;
        report.Timing.AudioAheadWaitPassDurationMsP99 = 16.0;
        report.Timing.AudioAheadWaitPassDurationMsMax = 18.0;
        report.Timing.AudioAheadWaitPassTargetMsP50 = 3.0;
        report.Timing.AudioAheadWaitPassTargetMsP95 = 4.0;
        report.Timing.AudioAheadWaitPassTargetMsP99 = 5.0;
        report.Timing.AudioAheadWaitPassTargetMsMax = 6.0;
        report.Timing.AudioAheadWaitPassOversleepMsP50 = 4.0;
        report.Timing.AudioAheadWaitPassOversleepMsP95 = 8.0;
        report.Timing.AudioAheadWaitPassOversleepMsP99 = 11.0;
        report.Timing.AudioAheadWaitPassOversleepMsMax = 12.0;
        report.Timing.RenderIntervalAfterAudioAheadWaitSampleCount = 2;
        report.Timing.RenderIntervalAfterAudioAheadWaitMsP95 = 43.0;
        report.Timing.RenderIntervalAfterAudioAheadWaitMsP99 = 44.0;
        report.Timing.RenderIntervalAfterAudioAheadWaitMsMax = 45.0;
        report.Timing.AudioAheadWaitEndToPresentSampleCount = 2;
        report.Timing.AudioAheadWaitEndToPresentMsP50 = 2.0;
        report.Timing.AudioAheadWaitEndToPresentMsP95 = 3.0;
        report.Timing.AudioAheadWaitEndToPresentMsP99 = 4.0;
        report.Timing.AudioAheadWaitEndToPresentMsMax = 5.0;
        report.Timing.RenderIntervalAfterNonAudioWaitSampleCount = 3;
        report.Timing.RenderIntervalAfterNonAudioWaitMsP95 = 34.0;
        report.Timing.RenderIntervalAfterNonAudioWaitMsP99 = 35.0;
        report.Timing.RenderIntervalAfterNonAudioWaitMsMax = 36.0;
        report.Timing.VideoAheadWaitCount = 7;
        report.Timing.AudioAheadWaitCount = 5;
        report.Timing.VideoClockWaitCount = 2;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.videoAheadWaitCount", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitCount", analysis.EvidenceSignals);
        Assert.Contains("timing.videoClockWaitCount", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitDurationMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitDurationMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitDurationMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitDurationMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitTargetMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitTargetMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitTargetMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitTargetMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitOversleepMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitOversleepMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitOversleepMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitOversleepMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitFinalDeltaAbsMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitFinalDeltaAbsMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitFinalDeltaAbsMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitFinalDeltaAbsMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassDurationMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassDurationMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassDurationMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassDurationMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassTargetMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassTargetMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassTargetMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassTargetMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassOversleepMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassOversleepMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassOversleepMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitPassOversleepMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterAudioAheadWaitSampleCount", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterAudioAheadWaitMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterAudioAheadWaitMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterAudioAheadWaitMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitEndToPresentSampleCount", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitEndToPresentMsP50", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitEndToPresentMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitEndToPresentMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitEndToPresentMsMax", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterNonAudioWaitSampleCount", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterNonAudioWaitMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterNonAudioWaitMsP99", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterNonAudioWaitMsMax", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Reports_Zero_Wait_Reason_Count_As_Timing_Evidence_When_Total_Wait_Exists()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.VideoAheadWaitCount = 5;
        report.Timing.AudioAheadWaitCount = 5;
        report.Timing.VideoClockWaitCount = 0;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.videoAheadWaitCount", analysis.EvidenceSignals);
        Assert.Contains("timing.audioAheadWaitCount", analysis.EvidenceSignals);
        Assert.Contains("timing.videoClockWaitCount", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Reports_Zero_Render_Bucket_Count_When_Paired_Bucket_Has_Samples()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.RenderIntervalAfterAudioAheadWaitSampleCount = 45;
        report.Timing.RenderIntervalAfterAudioAheadWaitMsP95 = 39.7;
        report.Timing.RenderIntervalAfterNonAudioWaitSampleCount = 0;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.renderIntervalAfterAudioAheadWaitSampleCount", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterAudioAheadWaitMsP95", analysis.EvidenceSignals);
        Assert.Contains("timing.renderIntervalAfterNonAudioWaitSampleCount", analysis.EvidenceSignals);
        Assert.DoesNotContain("timing.renderIntervalAfterNonAudioWaitMsP95", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Reports_Zero_End_To_Present_Count_When_Audio_Ahead_Waits_Exist()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.AudioAheadWaitCount = 5;
        report.Timing.AudioAheadWaitEndToPresentSampleCount = 0;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.audioAheadWaitEndToPresentSampleCount", analysis.EvidenceSignals);
        Assert.DoesNotContain("timing.audioAheadWaitEndToPresentMsP95", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Reports_Missing_Frame_Pacing_Policy_When_Frame_Pacing_Fails()
    {
        var report = CreateOptimizationReadyFailure();
        report.Timing.FramePacingSourceFrameRate = 0;
        report.Timing.LateFrameDropToleranceMs = 0;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.framePacingSourceFrameRate", analysis.MissingEvidence);
        Assert.Contains("timing.lateFrameDropToleranceMs", analysis.MissingEvidence);
        Assert.False(analysis.OptimizationGate.CanOptimizePlaybackCore);
        Assert.Contains("missingEvidence", analysis.OptimizationGate.Blockers);
    }

    [Fact]
    public void Analyze_Classifies_Frame_Pacing_As_Sustained_Jitter_When_P95_Render_Interval_Fails()
    {
        var report = CreateOptimizationReadyFailure();
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "RenderIntervalMsP95",
            Status = "fail",
            FailureArea = "frame-pacing",
            Signal = "timing.renderIntervalMsP95",
            Expected = "52.000",
            Actual = "75.000"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("sustained-jitter", analysis.FramePacing.Pattern);
        Assert.Contains("timing.renderIntervalMsP95", analysis.FramePacing.Signals);
    }

    [Fact]
    public void Analyze_Classifies_Frame_Pacing_As_Refresh_Mismatch_When_Display_Refresh_Fails()
    {
        var report = CreateOptimizationReadyFailure();
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "DisplayRefreshRateHz",
            Status = "fail",
            FailureArea = "frame-pacing",
            Signal = "display.refreshRateHz",
            Expected = "matched to source.frameRate 23.976",
            Actual = "50.000"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("refresh-mismatch", analysis.FramePacing.Pattern);
        Assert.Contains("display.refreshRateHz", analysis.FramePacing.Signals);
    }

    [Fact]
    public void Analyze_Reports_Cadence_Match_For_Cinema_Source_On_5994Hz_Display()
    {
        var report = CreateOptimizationReadyFailure();

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("matched", analysis.Cadence.Status);
        Assert.Equal(23.976, analysis.Cadence.SourceFrameRate, precision: 3);
        Assert.Equal(59.94006, analysis.Cadence.DisplayRefreshRateHz, precision: 5);
        Assert.Equal(2.5, analysis.Cadence.BestMultiplier, precision: 3);
        Assert.Equal(59.94, analysis.Cadence.BestTargetRefreshRateHz, precision: 2);
        Assert.InRange(analysis.Cadence.RefreshDeltaHz, 0, 0.01);
        Assert.Equal(0.15, analysis.Cadence.ToleranceHz, precision: 3);
        Assert.Contains("source.frameRate", analysis.Cadence.Signals);
        Assert.Contains("display.refreshRateHz", analysis.Cadence.Signals);
    }

    [Fact]
    public void Analyze_Flags_Fractional_Cadence_For_Cinema_Source_On_Pulldown_Display()
    {
        var report = CreateOptimizationReadyFailure();

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.True(analysis.Cadence.IsFractionalCadence);
        Assert.Contains("cadence.isFractionalCadence", analysis.Cadence.Signals);
        Assert.Contains("fractional", analysis.Cadence.Reason);
    }

    [Fact]
    public void Analyze_Reports_Cadence_Clock_Speed_Adjustment_When_Display_Is_Whole_Number_Cinema_Mode()
    {
        var report = CreateOptimizationReadyFailure();
        report.Display.RefreshRateHz = 60.0;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("matched", analysis.Cadence.Status);
        Assert.True(analysis.Cadence.IsClockSpeedAdjustmentRequired);
        Assert.Equal(1.001, analysis.Cadence.ClockSpeedMultiplier, precision: 3);
        Assert.Equal(0.1001, analysis.Cadence.ClockSpeedAdjustmentPercent, precision: 3);
        Assert.Contains("cadence.clockSpeedAdjustmentPercent", analysis.Cadence.Signals);
    }

    [Fact]
    public void Analyze_Reports_Cadence_Mismatch_With_Nearest_Target()
    {
        var report = CreateOptimizationReadyFailure();
        report.Display.RefreshRateHz = 50.0;

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("mismatch", analysis.Cadence.Status);
        Assert.Equal(2.0, analysis.Cadence.BestMultiplier, precision: 3);
        Assert.Equal(47.952, analysis.Cadence.BestTargetRefreshRateHz, precision: 3);
        Assert.Equal(2.048, analysis.Cadence.RefreshDeltaHz, precision: 3);
        Assert.Contains("Display refresh rate is outside cadence tolerance.", analysis.Cadence.Reason);
    }

    [Fact]
    public void Analyze_Classifies_Frame_Pacing_As_Starvation_Driven_When_Buffering_Fails_With_Frame_Pacing()
    {
        var report = CreateOptimizationReadyFailure();
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "VideoStarvedPasses",
            Status = "fail",
            FailureArea = "buffering",
            Signal = "buffers.videoStarvedPasses",
            Expected = "0",
            Actual = "3"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("starvation-driven", analysis.FramePacing.Pattern);
        Assert.Contains("buffers.videoStarvedPasses", analysis.FramePacing.Signals);
        Assert.Contains("Playback starvation coincided with frame pacing failure.", analysis.FramePacing.Reasons);
    }

    [Fact]
    public void Analyze_Uses_Starvation_Driven_Frame_Pacing_Hint_When_Buffering_Fails_With_Frame_Pacing()
    {
        var report = CreateOptimizationReadyFailure();
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "VideoStarvedPasses",
            Status = "fail",
            FailureArea = "buffering",
            Signal = "buffers.videoStarvedPasses",
            Expected = "0",
            Actual = "3"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains(analysis.InvestigationHints, hint =>
            hint.FailureArea == "frame-pacing" &&
            hint.SuggestedAction.Contains("Inspect demux, decode, network supply") &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Native/Media/VideoDecoder.cpp") &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Native/Media/AudioDecoder.cpp") &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Native/Media/AudioRenderer.cpp") &&
            hint.Signals.Contains("buffers.videoStarvedPasses") &&
            hint.Signals.Contains("buffers.audioStarvedPasses") &&
            hint.Signals.Contains("buffers.queuedAudioBuffers"));
    }

    [Fact]
    public void Analyze_Classifies_Frame_Pacing_As_Sample_Insufficient_When_Rendered_Frame_Sample_Is_Too_Short()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "short-frame-sample",
            Result = "fail",
            Analysis = new PlaybackQualityAnalysis
            {
                PrimaryFailureArea = "frame-pacing"
            },
            Expected = new PlaybackQualityExpected
            {
                MinRenderedVideoFrames = 120
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 24
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "RenderedVideoFrames",
            Status = "fail",
            FailureArea = "frame-pacing",
            Signal = "timing.renderedVideoFrames",
            Expected = "120",
            Actual = "24"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("sample-insufficient", analysis.FramePacing.Pattern);
        Assert.Contains("timing.renderedVideoFrames", analysis.FramePacing.Signals);
        Assert.Contains("Frame pacing sample is too short to diagnose timing thresholds.", analysis.FramePacing.Reasons);
        Assert.Contains(analysis.InvestigationHints, hint =>
            hint.FailureArea == "frame-pacing" &&
            hint.SuggestedAction.Contains("Collect a longer rendered-frame sample") &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualityReportComposer.cs") &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Native/NativePlaybackQualityMetrics.cpp") &&
            hint.CodeTargets.Contains("src/NoiraPlayer.Native/Media/PlaybackGraph.cpp") &&
            hint.Signals.Contains("timing.renderedVideoFrames") &&
            hint.Signals.Contains("sample.status"));
    }

    [Fact]
    public void Analyze_Reports_Missing_Evidence_For_Unset_Critical_Signals()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "missing-evidence",
            Result = "observed"
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("source.codec", analysis.MissingEvidence);
        Assert.Contains("source.frameRate", analysis.MissingEvidence);
        Assert.Contains("timing.renderedVideoFrames", analysis.MissingEvidence);
        Assert.Contains("sync.audioVideoDriftMsP95", analysis.MissingEvidence);
        Assert.Contains("buffers.queuedAudioBuffers", analysis.MissingEvidence);
        Assert.Contains("colorPipeline.dxgiInput", analysis.MissingEvidence);
        Assert.Contains("display.hdrStatus", analysis.MissingEvidence);
        Assert.Contains("display.refreshRateHz", analysis.MissingEvidence);
        Assert.Contains("software-only: does not verify actual HDMI InfoFrame output", analysis.Limitations);
    }

    [Fact]
    public void Analyze_Reports_Missing_Frame_Duration_When_Source_Frame_Rate_Is_Known()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "missing-frame-duration",
            Result = "observed",
            Source = new PlaybackQualitySource
            {
                Codec = "hevc",
                FrameRate = 23.976
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 10
            },
            ColorPipeline = new PlaybackQualityColorPipeline
            {
                DxgiInput = "YCBCR_STUDIO_G2084_TOPLEFT_P2020",
                ConversionStatus = "validated"
            },
            Display = new PlaybackQualityDisplay
            {
                HdrStatus = "On",
                RefreshRateHz = 59.94006
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.expectedFrameDurationMs", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Reports_Missing_Startup_Duration_When_Startup_Threshold_Is_Expected()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "missing-startup-duration",
            Result = "observed",
            Expected = new PlaybackQualityExpected
            {
                MaxStartupDurationMs = 2000
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("startup.startupDurationMs", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Reports_Missing_Render_Intervals_When_Interval_Thresholds_Are_Expected()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "missing-render-intervals",
            Result = "observed",
            Expected = new PlaybackQualityExpected
            {
                MaxRenderIntervalMsP95 = 50,
                MaxRenderIntervalMsP99 = 70
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.renderIntervalMsP95", analysis.MissingEvidence);
        Assert.Contains("timing.renderIntervalMsP99", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Reports_Missing_Max_Frame_Gap_When_Max_Frame_Gap_Threshold_Is_Expected()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "missing-max-frame-gap",
            Result = "observed",
            Expected = new PlaybackQualityExpected
            {
                MaxFrameGapMs = 105
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.maxFrameGapMs", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Reports_Missing_Audio_Video_Drift_When_Drift_Threshold_Is_Expected()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "missing-av-drift",
            Result = "observed",
            Expected = new PlaybackQualityExpected
            {
                MaxAudioVideoDriftMsP95 = 40
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("sync.audioVideoDriftMsP95", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Does_Not_Report_Missing_Audio_Video_Drift_When_Source_Is_Video_Only()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "video-only-missing-av-drift",
            Result = "pass",
            Expected = new PlaybackQualityExpected
            {
                MaxAudioVideoDriftMsP95 = 40
            },
            Tracks = new PlaybackQualityTracks
            {
                VideoTrackCount = 1,
                AudioTrackCount = 0
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240
            },
            Sync = new PlaybackQualitySync
            {
                VideoPositionTicks = 2_000_000,
                AudioVideoDriftMsP95 = 0
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("not-applicable", analysis.AvSync.Status);
        Assert.DoesNotContain("sync.audioVideoDriftMsP95", analysis.MissingEvidence);
        Assert.DoesNotContain("sync.audioVideoDriftMsP95", analysis.EvidenceSignals);
    }

    [Fact]
    public void Analyze_Reports_Missing_Color_Pipeline_Evidence_When_Color_Expectations_Are_Set()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "missing-color-pipeline",
            Result = "observed",
            Expected = new PlaybackQualityExpected
            {
                HdrOutput = "Hdr10",
                DxgiInput = "YCBCR_STUDIO_G2084_TOPLEFT_P2020",
                DxgiOutput = "RGB_FULL_G2084_NONE_P2020",
                RequireValidatedConversion = true
            }
        };

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("colorPipeline.actualHdrOutput", analysis.MissingEvidence);
        Assert.Contains("display.hdrStatus", analysis.MissingEvidence);
        Assert.Contains("colorPipeline.swapChainFormat", analysis.MissingEvidence);
        Assert.Contains("colorPipeline.swapChainColorSpace", analysis.MissingEvidence);
        Assert.Contains("colorPipeline.isTenBitSwapChain", analysis.MissingEvidence);
        Assert.Contains("colorPipeline.dxgiInput", analysis.MissingEvidence);
        Assert.Contains("colorPipeline.dxgiOutput", analysis.MissingEvidence);
        Assert.Contains("colorPipeline.conversionStatus", analysis.MissingEvidence);
    }

    [Fact]
    public void Analyze_Does_Not_Request_Color_Pipeline_Evidence_For_Expected_Unsupported_Source()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "dv-profile5-unsupported",
            Result = "unsupported",
            Expected = new PlaybackQualityExpected
            {
                Codec = "hevc",
                Width = 3840,
                Height = 2160,
                FrameRate = 60,
                HdrKind = "DolbyVisionUnsupported",
                HdrPlaybackStrategy = "Dolby Vision unsupported",
                IsHdr = true,
                IsDirectPlayable = false,
                IsDolbyVision = true,
                DolbyVisionProfile = 5,
                HasHdr10BaseLayer = false,
                HasHlgBaseLayer = false,
                RequireValidatedConversion = true
            },
            Source = new PlaybackQualitySource
            {
                Codec = "hevc",
                Width = 3840,
                Height = 2160,
                FrameRate = 60,
                HdrKind = "DolbyVisionUnsupported",
                HdrPlaybackStrategy = "Dolby Vision unsupported",
                IsHdr = true,
                IsDirectPlayable = false,
                IsDolbyVision = true,
                DolbyVisionProfile = 5,
                HasHdr10BaseLayer = false,
                HasHlgBaseLayer = false
            },
            Startup = new PlaybackQualityStartup
            {
                StartupDurationMs = 250
            }
        };

        PlaybackQualityEvaluator.Evaluate(report);
        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("unsupported", report.Result);
        Assert.Equal("unsupported", analysis.Result);
        Assert.Equal("unsupported", analysis.Source.Status);
        Assert.Contains("source.isDirectPlayable", analysis.EvidenceSignals);
        Assert.DoesNotContain("colorPipeline.dxgiInput", analysis.MissingEvidence);
        Assert.DoesNotContain("colorPipeline.dxgiOutput", analysis.MissingEvidence);
        Assert.DoesNotContain("colorPipeline.conversionStatus", analysis.MissingEvidence);
        Assert.DoesNotContain(analysis.InvestigationHints, hint =>
            hint.FailureArea == "evidence-collection" &&
            hint.Signals.Contains("colorPipeline.conversionStatus"));
    }

    [Fact]
    public void Analyze_Adds_Expected_Frame_Duration_As_Frame_Pacing_Evidence()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "pacing-evidence",
            Result = "fail",
            Timing = new PlaybackQualityTiming
            {
                ExpectedFrameDurationMs = 41.708,
                MaxFrameGapMs = 125
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "MaxFrameGapMs",
            Status = "fail",
            FailureArea = "frame-pacing",
            Signal = "timing.maxFrameGapMs"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Contains("timing.maxFrameGapMs", analysis.EvidenceSignals);
        Assert.Contains("timing.expectedFrameDurationMs", analysis.EvidenceSignals);
    }

    [Fact]
    public void Serializer_Writes_Model_Analysis_With_CamelCase_Field_Names()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "json-analysis",
            Result = "fail"
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Status = "fail",
            FailureArea = "av-sync",
            FailureClass = "player-core bug",
            Signal = "sync.audioVideoDriftMsP95"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);
        var json = PlaybackQualityReportSerializer.Serialize(analysis);

        Assert.Contains("\"runId\"", json);
        Assert.Contains("\"primaryFailureArea\"", json);
        Assert.Contains("\"source\"", json);
        Assert.Contains("\"colorPipeline\"", json);
        Assert.Contains("\"buffering\"", json);
        Assert.Contains("\"avSync\"", json);
        Assert.Contains("\"startup\"", json);
        Assert.Contains("\"sample\"", json);
        Assert.Contains("\"cadence\"", json);
        Assert.Contains("\"optimizationGate\"", json);
        Assert.Contains("\"framePacing\"", json);
        Assert.Contains("\"triageSteps\"", json);
        Assert.Contains("\"failureAreas\"", json);
        Assert.Contains("\"failureClasses\"", json);
        Assert.Contains("\"failureClass\"", json);
        Assert.Contains("\"player-core bug\"", json);
        Assert.Contains("\"investigationHints\"", json);
        Assert.Contains("\"evidenceSignals\"", json);
        Assert.Contains("\"missingEvidence\"", json);
        Assert.Contains("\"sync.audioVideoDriftMsP95\"", json);
    }

    [Fact]
    public void Analyze_Only_Emits_Known_Model_Facing_Signals()
    {
        var analyses = new[]
        {
            PlaybackQualityReportAnalyzer.Analyze(CreateOptimizationReadyFailure()),
            PlaybackQualityReportAnalyzer.Analyze(new PlaybackQualityReport
            {
                RunId = "missing-evidence",
                Result = "fail"
            }),
            PlaybackQualityReportAnalyzer.Analyze(new PlaybackQualityReport
            {
                RunId = "startup-evidence",
                Result = "pass",
                Startup = new PlaybackQualityStartup
                {
                    CommandReceivedAt = "2026-07-07T01:00:00Z",
                    PlaybackStartedAt = "2026-07-07T01:00:01Z",
                    StartupDurationMs = 1000
                }
            }),
            PlaybackQualityReportAnalyzer.Analyze(new PlaybackQualityReport
            {
                RunId = "sync-evidence",
                Result = "pass",
                Sync = new PlaybackQualitySync
                {
                    AudioClockTicks = 100,
                    VideoPositionTicks = 90,
                    AudioVideoDriftMsP50 = 4,
                    AudioVideoDriftMsP95 = 8,
                    AudioVideoDriftMsP99 = 12,
                    AudioVideoDriftMsMax = 18
                }
            })
        };
        var knownSignals = new HashSet<string>(
            PlaybackQualitySignalCatalog.KnownSignals.Select(signal => signal.Signal));
        var emittedSignals = new HashSet<string>();
        foreach (var analysis in analyses)
        {
            AddAnalysisSignals(emittedSignals, analysis);
        }

        Assert.All(emittedSignals, signal => Assert.Contains(signal, knownSignals));
    }

    [Theory]
    [InlineData("color-pipeline")]
    [InlineData("frame-pacing")]
    public void Analyze_Keeps_Primary_Area_Class_And_Gate_Consistent_Regardless_Of_Check_Order(string area)
    {
        var report = CreateOptimizationReadyFailure();
        report.Analysis.PrimaryFailureArea = "unknown";
        report.Analysis.SuggestedNextAction = "Stale action";
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "DisplayCapability",
            Status = "fail",
            FailureArea = area,
            Signal = "display.hdrStatus",
            Expected = "On",
            Actual = "Off",
            FailureClass = PlaybackQualityFailureClassification.EnvironmentIssue
        });

        for (var i = 0; i < 2; i++)
        {
            var analysis = PlaybackQualityReportAnalyzer.Analyze(report);
            Assert.Equal(area, analysis.PrimaryFailureArea);
            Assert.Equal("display.hdrStatus expected On.", analysis.ExpectedBehavior);
            Assert.Equal("display.hdrStatus actual Off.", analysis.ActualBehavior);
            Assert.NotEqual("Stale action", analysis.SuggestedNextAction);
            Assert.Equal(PlaybackQualityFailureClassification.EnvironmentIssue, analysis.PrimaryFailureClass);
            Assert.Equal("blocked", analysis.OptimizationGate.Status);
            Assert.False(analysis.OptimizationGate.CanOptimizePlaybackCore);
            report.Checks.Reverse();
        }
    }

    [Fact]
    public void Analyze_Does_Not_Add_A_Failure_Step_For_Missing_Context_On_A_Passing_Report()
    {
        var analysis = PlaybackQualityReportAnalyzer.Analyze(new PlaybackQualityReport { Result = "pass" });

        Assert.NotEmpty(analysis.MissingEvidence);
        Assert.Empty(analysis.TriageSteps);
    }

    [Fact]
    public void Analyze_Identifies_Decoder_Recovery_Before_Frame_Pacing()
    {
        var report = CreateOptimizationReadyFailure();
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "VideoDecoderDoubleEagainExhaustedCount",
            Status = "fail",
            FailureArea = "decoder-recovery",
            Signal = "timing.videoDecoderDoubleEagainExhaustedCount",
            Expected = "0",
            Actual = "1"
        });

        var analysis = PlaybackQualityReportAnalyzer.Analyze(report);

        Assert.Equal("decoder-recovery", analysis.PrimaryFailureArea);
        Assert.Equal("decoder-recovery", analysis.TriageSteps[0].FailureArea);
        Assert.Contains("timing.videoDecoderDoubleEagainExhaustedCount", analysis.TriageSteps[0].Signals);
    }

    private static PlaybackQualityReport CreateOptimizationReadyFailure()
    {
        var report = new PlaybackQualityReport
        {
            RunId = "optimization-ready",
            Result = "fail",
            Expected = new PlaybackQualityExpected
            {
                MinRenderedVideoFrames = 120
            },
            Source = new PlaybackQualitySource
            {
                Codec = "hevc",
                FrameRate = 23.976,
                HdrKind = "Hdr10"
            },
            Timing = new PlaybackQualityTiming
            {
                RenderedVideoFrames = 240,
                ExpectedFrameDurationMs = 1000.0 / 23.976,
                FramePacingSourceFrameRate = 23.976,
                LateFrameDropToleranceMs = (1000.0 / 23.976) * 2.5
            },
            ColorPipeline = new PlaybackQualityColorPipeline
            {
                DxgiInput = "YCBCR_STUDIO_G2084_TOPLEFT_P2020",
                ConversionStatus = "validated"
            },
            Display = new PlaybackQualityDisplay
            {
                HdrStatus = "On",
                RefreshRateHz = 59.94006
            }
        };
        report.Checks.Add(new PlaybackQualityCheck
        {
            Name = "MaxFrameGapMs",
            Status = "fail",
            FailureArea = "frame-pacing",
            Signal = "timing.maxFrameGapMs",
            Expected = "105.000",
            Actual = "180.000"
        });
        AddObservedLifecycle(report);

        return report;
    }

    private static void AddObservedLifecycle(PlaybackQualityReport report)
    {
        AddObservedLifecycleEvent(report, "load");
        AddObservedLifecycleEvent(report, "play");
        AddObservedLifecycleEvent(report, "pause");
        AddObservedLifecycleEvent(report, "resume");
        AddObservedLifecycleEvent(report, "stop");
    }

    private static void AddObservedLifecycleEvent(
        PlaybackQualityReport report,
        string operation)
    {
        report.Lifecycle.Events.Add(new PlaybackQualityLifecycleEvent
        {
            Operation = operation,
            Status = "observed"
        });
    }

    private static void AddAnalysisSignals(
        HashSet<string> signals,
        PlaybackQualityModelAnalysis analysis)
    {
        AddSignals(signals, analysis.EvidenceSignals);
        AddSignals(signals, analysis.MissingEvidence);
        AddSignals(signals, analysis.Startup.Signals);
        AddSignals(signals, analysis.Startup.FailedSignals);
        AddSignals(signals, analysis.Lifecycle.Signals);
        AddSignals(signals, analysis.Source.Signals);
        AddSignals(signals, analysis.Source.MismatchedSignals);
        AddSignals(signals, analysis.ColorPipeline.Signals);
        AddSignals(signals, analysis.ColorPipeline.MismatchedSignals);
        AddSignals(signals, analysis.Buffering.Signals);
        AddSignals(signals, analysis.Buffering.FailedSignals);
        AddSignals(signals, analysis.AvSync.Signals);
        AddSignals(signals, analysis.AvSync.FailedSignals);
        AddSignals(signals, analysis.Cadence.Signals);
        AddSignals(signals, analysis.OptimizationGate.BlockerSignals);
        AddSignals(signals, analysis.FramePacing.Signals);
        foreach (var hint in analysis.InvestigationHints)
        {
            AddSignals(signals, hint.Signals);
        }

        foreach (var step in analysis.TriageSteps)
        {
            AddSignals(signals, step.Signals);
        }
    }

    private static void AddSignals(
        HashSet<string> target,
        IEnumerable<string> signals)
    {
        foreach (var signal in signals)
        {
            target.Add(signal);
        }
    }
}
