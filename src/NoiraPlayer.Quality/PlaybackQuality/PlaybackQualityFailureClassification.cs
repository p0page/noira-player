using System;
using System.Collections.Generic;
using System.Linq;

namespace NoiraPlayer.Core.PlaybackQuality
{
    public static class PlaybackQualityFailureClassification
    {
        public const string PlayerCoreBug = "player-core bug";
        public const string UnsupportedByCurrentMvp = "unsupported by current MVP";
        public const string EvaluationHarnessBug = "evaluation harness bug";
        public const string SampleIssue = "sample issue";
        public const string EnvironmentIssue = "environment issue";
        public const string ExternalServiceOrProtocolIssue = "external service/protocol issue";
        public const string InsufficientInstrumentation = "insufficient instrumentation";
        public const string AmbiguousExpectation = "ambiguous expectation";
        public const string FlakyOrNondeterministic = "flaky / nondeterministic";
        public const string NeedsHumanConfirmation = "needs human confirmation";

        public static readonly string[] KnownFailureClasses =
        {
            PlayerCoreBug,
            UnsupportedByCurrentMvp,
            EvaluationHarnessBug,
            SampleIssue,
            EnvironmentIssue,
            ExternalServiceOrProtocolIssue,
            InsufficientInstrumentation,
            AmbiguousExpectation,
            FlakyOrNondeterministic,
            NeedsHumanConfirmation
        };

        internal static readonly IReadOnlyList<string> FailurePriority = new[]
        {
            "evidence-collection",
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
            "decoder-recovery",
            "frame-pacing",
            "unknown",
        };

        // Keep the area and class on the same check. Within an area a blocker
        // takes precedence over a potentially actionable player-core failure.
        internal static PlaybackQualityCheck? PrimaryFailure(IEnumerable<PlaybackQualityCheck> checks)
        {
            return checks
                .Where(c => c.Status == "fail" && !string.IsNullOrWhiteSpace(c.FailureArea))
                .OrderBy(c => FailureRank(c.FailureArea))
                .ThenBy(c => c.FailureClass == PlayerCoreBug)
                .ThenBy(c => c.FailureArea, StringComparer.Ordinal)
                .ThenBy(c => c.Signal, StringComparer.Ordinal)
                .ThenBy(c => c.Name, StringComparer.Ordinal)
                .ThenBy(c => c.FailureClass, StringComparer.Ordinal)
                .ThenBy(c => c.Expected, StringComparer.Ordinal)
                .ThenBy(c => c.Actual, StringComparer.Ordinal)
                .FirstOrDefault();
        }

        private static int FailureRank(string area)
        {
            for (var i = 0; i < FailurePriority.Count; i++)
            {
                if (FailurePriority[i] == area)
                    return i;
            }
            return FailurePriority.Count;
        }

        internal static string SuggestedNextAction(PlaybackQualityCheck check)
        {
            if (check.Name is "SampleWindowCoverage" or "SamplePlaybackRate")
            {
                return check.FailureArea switch
                {
                    "buffering" when check.FailureClass == EnvironmentIssue =>
                        "Verify source/network throughput before changing Core playback policy.",
                    "buffering" =>
                        "Inspect demux processing and packet delivery before changing frame pacing.",
                    "frame-pacing" =>
                        "Inspect decode, render, clock, and scheduling throughput.",
                    _ =>
                        "Collect playback transport timing before attributing incomplete media progress."
                };
            }

            return check.FailureArea switch
            {
                "unsupported-source" => "Inspect container, codec, Dolby Vision profile, and media source selection.",
                "color-pipeline" => "Inspect HDR display switch and DXGI color-space mapping.",
                "startup" when check.FailureClass == EnvironmentIssue =>
                    "Verify startup transport latency before changing Core open or demux policy.",
                "startup" => "Inspect Emby request, source open, demux initialization, and first-frame readiness.",
                "timeline" when check.Name == "LifecycleOperation" =>
                    "Inspect seek/resume timeline state and playback position reporting.",
                "timeline" => "Inspect seek/resume timeline state, demux seek completion, and playback position reporting.",
                "buffering" => "Inspect demux/network stalls before changing render pacing.",
                "av-sync" => "Inspect audio renderer clock and queued buffer depth.",
                "evidence-collection" when check.Name == "DropCounterEvidence" =>
                    "Capture both drop counters in the same sampling window.",
                "evidence-collection" when check.Name == "SampleWallClockCoverage" =>
                    "Capture the full requested observation window before evaluating media progress.",
                "evidence-collection" => "Check the missing or inconsistent measurements in the report.",
                "frame-pacing" => "Inspect frame pacing wait/drop thresholds around PlaybackFramePacing.",
                "tracks" when check.Name == "InteractionRecoveryDurationMs" =>
                    "Inspect audio decoder replacement, renderer continuity, and post-switch recovery timing.",
                "tracks" => "Inspect audio track selection and decoder/renderer switch continuity.",
                "subtitles" when check.Name == "InteractionRecoveryDurationMs" =>
                    "Inspect subtitle switch operation and post-switch video recovery timing.",
                "subtitles" => "Inspect subtitle stream switching, cue decode timing, and overlay presentation.",
                "playback-lifecycle" => "Inspect playback lifecycle state transitions and post-operation progress.",
                "decoder-recovery" => "Inspect decoder EAGAIN retry and recovery counters.",
                _ => "Inspect raw metrics and failure reasons."
            };
        }

        public static bool IsKnown(string failureClass)
        {
            if (string.IsNullOrWhiteSpace(failureClass))
            {
                return false;
            }

            foreach (var known in KnownFailureClasses)
            {
                if (string.Equals(
                    known,
                    failureClass,
                    System.StringComparison.Ordinal))
                {
                    return true;
                }
            }

            return false;
        }

        public static string Classify(PlaybackQualityCheck check)
        {
            if (check == null || check.Status != "fail")
            {
                return "";
            }

            if (!string.IsNullOrWhiteSpace(check.FailureClass))
            {
                return check.FailureClass;
            }

            if (string.IsNullOrWhiteSpace(check.Actual))
            {
                return InsufficientInstrumentation;
            }

            if (IsUnsupportedByCurrentMvp(check))
            {
                return UnsupportedByCurrentMvp;
            }

            if (string.IsNullOrWhiteSpace(check.FailureArea) ||
                string.IsNullOrWhiteSpace(check.Expected))
            {
                return AmbiguousExpectation;
            }

            return PlayerCoreBug;
        }

        private static bool IsUnsupportedByCurrentMvp(PlaybackQualityCheck check)
        {
            if (check.FailureArea != "unsupported-source")
            {
                return false;
            }

            if (check.Name == "ExpectedIsDirectPlayable" &&
                check.Expected == "True" &&
                check.Actual == "False")
            {
                return true;
            }

            return check.Name == "ExpectedHdrPlaybackStrategy" &&
                check.Actual.IndexOf(
                    "Unsupported",
                    System.StringComparison.OrdinalIgnoreCase) >= 0;
        }
    }
}
