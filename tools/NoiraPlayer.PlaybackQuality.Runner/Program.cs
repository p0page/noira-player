using System.Reflection;
using NoiraPlayer.Core.PlaybackQuality;

namespace NoiraPlayer.PlaybackQuality.Runner;

internal static class Program
{
    private const string CollectorVersion = "native-manifest-runner-v0.1";

    // Headless manifests never authenticate. This tool only writes structured
    // failures for logical sources lacking a controlled runtime mapping.
    public static int Main(string[] args) =>
        args.Length > 0 && args[0] == "write-source-resolution-error"
            ? WriteSourceResolutionError(args)
            : Fail("command-invalid");

    private static int WriteSourceResolutionError(string[] args)
    {
        if (!TryReadOption(args, "--case-id", out var caseId) ||
            string.IsNullOrWhiteSpace(caseId) ||
            !TryReadOption(args, "--source-locator-hash", out var locatorHash) ||
            !System.Text.RegularExpressions.Regex.IsMatch(locatorHash, @"\Asha256:[a-f0-9]{64}\z") ||
            !TryReadOption(args, "--reports-dir", out var reportsDir) ||
            string.IsNullOrWhiteSpace(reportsDir) ||
            !TryReadOption(args, "--error-code", out var errorCode) ||
            errorCode is not ("runtime-source-map-required" or "emby-source-map-required") ||
            !TryReadOption(args, "--scenario", out var scenario) ||
            !PlaybackQualityExecutionScenario.IsKnown(scenario))
        {
            return Fail("error-report-options-invalid");
        }

        try
        {
            var startedAt = DateTimeOffset.UtcNow;
            var isRuntimeSourceMapRequired = string.Equals(
                errorCode.Trim(),
                "runtime-source-map-required",
                StringComparison.OrdinalIgnoreCase);
            var referenceCase = new PlaybackQualityReferenceCase
            {
                CaseId = caseId.Trim(),
                Category = "stable",
                Severity = "high",
                Stability = "stable"
            };
            referenceCase.ExecutionRequirement.Scenario = scenario;
            referenceCase.Purpose.Add("error-handling");
            var runResult = PlaybackQualityRuntimeEvidenceCollector.ComposeErrorRunResult(
                referenceCase,
                new PlaybackQualityError
                {
                    Code = "manifest-runner.source-resolution-failed",
                    Message = "The manifest source locator could not be resolved: " + errorCode + ".",
                    Operation = isRuntimeSourceMapRequired
                        ? "resolve-runtime-source"
                        : "map-emby-source",
                    ExceptionType = isRuntimeSourceMapRequired
                        ? "harness-source-resolution"
                        : "source-resolution",
                    FailureClass = isRuntimeSourceMapRequired
                        ? PlaybackQualityFailureClassification.EvaluationHarnessBug
                        : PlaybackQualityFailureClassification.ExternalServiceOrProtocolIssue,
                    FailureArea = isRuntimeSourceMapRequired
                        ? "evidence-collection"
                        : "unsupported-source",
                    IsTerminal = true,
                    IsRetriable = false
                },
                CreateEnvironment(),
                execution: new PlaybackQualityExecutionEvidence
                {
                    AttemptId = Guid.NewGuid().ToString("N"),
                    Runner = "native-manifest-runner",
                    Scenario = scenario,
                    EvidenceLevel = PlaybackQualityEvidenceLevel.Orchestration,
                    Status = PlaybackQualityExecutionStatus.Failed,
                    SourceLocatorHash = locatorHash,
                    OpenedSourceHash = "",
                    StartedAtUtc = startedAt.ToString("O"),
                    DurationMs = Math.Max(0, (DateTimeOffset.UtcNow - startedAt).TotalMilliseconds),
                    SourceOpenAttempted = false,
                    SourceOpened = false,
                    NativeGraphOpened = false,
                    DemuxStarted = false,
                    DecoderOpened = false,
                    PlaybackSampleObserved = false
                });

            var relativePath = PlaybackQualityCapturedReportPath.GetReportRelativePath(caseId.Trim());
            var reportPath = Path.GetFullPath(Path.Combine(reportsDir, relativePath));
            var reportsRoot = Path.GetFullPath(reportsDir)
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!reportPath.StartsWith(reportsRoot, StringComparison.OrdinalIgnoreCase))
            {
                return Fail("report-path-invalid");
            }

            Directory.CreateDirectory(Path.GetDirectoryName(reportPath) ?? reportsRoot);
            File.WriteAllText(reportPath, PlaybackQualityReportSerializer.Serialize(runResult));
            Console.Out.WriteLine("report-written");
            return 0;
        }
        catch
        {
            return Fail("error-report-write-failed");
        }
    }

    private static PlaybackQualityEnvironment CreateEnvironment()
    {
        var assembly = typeof(PlaybackQualityRuntimeEvidenceCollector).Assembly;
        var informationalVersion = assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?
            .InformationalVersion ?? "";
        var revision = Environment.GetEnvironmentVariable("NOIRAPLAYER_SOURCE_REVISION") ?? "";
        if (string.IsNullOrWhiteSpace(revision))
        {
            var separator = informationalVersion.LastIndexOf('+');
            revision = separator >= 0 && separator + 1 < informationalVersion.Length
                ? informationalVersion[(separator + 1)..]
                : "unknown-source-revision";
        }

        return new PlaybackQualityEnvironment
        {
            CollectorVersion = CollectorVersion,
            PlayerCoreVersion = assembly.GetName().Version?.ToString() ?? informationalVersion,
            SourceRevision = revision,
#if DEBUG
            BuildConfiguration = "Debug"
#else
            BuildConfiguration = "Release"
#endif
        };
    }

    private static bool TryReadOption(string[] args, string name, out string value)
    {
        value = "";
        for (var index = 1; index < args.Length; index++)
        {
            if (!string.Equals(args[index], name, StringComparison.Ordinal))
            {
                continue;
            }

            if (index + 1 >= args.Length)
            {
                return false;
            }

            value = args[index + 1].Trim();
            return true;
        }

        return false;
    }

    private static int Fail(string code)
    {
        Console.Error.WriteLine("manifest-error:" + code);
        return 2;
    }
}
