using System.Text.Json;
using System.Text.Json.Serialization;
using NoiraPlayer.Core.Diagnostics;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using NoiraPlayer.Core.PlaybackQuality;

namespace NoiraPlayer.PlaybackQuality.Cli;

internal static class Program
{
    private static readonly JsonSerializerOptions JsonOptions = new JsonSerializerOptions
    {
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PreferredObjectCreationHandling = JsonObjectCreationHandling.Populate,
        WriteIndented = true
    };

    public static int Main(string[] args)
    {
        try
        {
            if (args.Length == 0 || args[0] == "--help" || args[0] == "-h")
            {
                WriteUsage(Console.Out);
                return args.Length == 0 ? 1 : 0;
            }

            if (string.Equals(args[0], "compare", StringComparison.OrdinalIgnoreCase))
            {
                return RunCompare(args);
            }

            if (string.Equals(args[0], "analyze-report", StringComparison.OrdinalIgnoreCase))
            {
                return RunAnalyzeReport(args);
            }

            if (string.Equals(args[0], "materialize-run-result", StringComparison.OrdinalIgnoreCase))
            {
                return RunMaterializeRunResult(args);
            }

            if (string.Equals(args[0], "compute-opened-source-signature", StringComparison.OrdinalIgnoreCase))
            {
                return RunComputeOpenedSourceSignature(args);
            }

            if (string.Equals(args[0], "materialize-baseline-report-set", StringComparison.OrdinalIgnoreCase))
            {
                return RunMaterializeBaselineReportSet(args);
            }

            if (string.Equals(args[0], "materialize-evaluator-self-test-report-set", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(args[0], "materialize-core-probe-report-set", StringComparison.OrdinalIgnoreCase))
            {
                return RunMaterializeCoreProbeReportSet(args);
            }

            if (string.Equals(args[0], "materialize-native-harness-report-set", StringComparison.OrdinalIgnoreCase))
            {
                return RunMaterializeNativeHarnessReportSet(args);
            }

            if (string.Equals(args[0], "analyze-report-set", StringComparison.OrdinalIgnoreCase))
            {
                return RunAnalyzeReportSet(args);
            }

            if (string.Equals(args[0], "summarize", StringComparison.OrdinalIgnoreCase))
            {
                return RunSummarize(args);
            }

            if (string.Equals(args[0], "compare-suite", StringComparison.OrdinalIgnoreCase))
            {
                return RunCompareSuite(args);
            }

            if (string.Equals(args[0], "compare-render-phases", StringComparison.OrdinalIgnoreCase))
            {
                return RunCompareRenderPhases(args);
            }

            if (string.Equals(args[0], "validate-manifest", StringComparison.OrdinalIgnoreCase))
            {
                return RunValidateManifest(args);
            }

            if (string.Equals(args[0], "validate-report-set", StringComparison.OrdinalIgnoreCase))
            {
                return RunValidateReportSet(args);
            }

            if (string.Equals(args[0], "plan-runs", StringComparison.OrdinalIgnoreCase))
            {
                return RunPlanRuns(args);
            }

            if (string.Equals(args[0], "evaluate-candidate", StringComparison.OrdinalIgnoreCase))
            {
                return RunEvaluateCandidate(args);
            }

            throw new ArgumentException("Unknown command: " + args[0]);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.Message);
            return 2;
        }
    }

    private static int RunCompare(string[] args)
    {
        var options = ParseCompareOptions(args);
        var baseline = ReadPlaybackQualityReportEnvelopeForCurrentEvaluation(options.BaselinePath);
        var candidate = ReadPlaybackQualityReportEnvelopeForCurrentEvaluation(options.CandidatePath);
        var context = new PlaybackQualityComparisonContext
        {
            StallComparisonCountThreshold = options.StallComparisonCountThreshold
        };

        foreach (var previousPath in options.PreviousComparisonPaths)
        {
            context.PreviousComparisons.Add(ReadJson<PlaybackQualityRunComparison>(previousPath));
        }

        var comparison = PlaybackQualityRunComparator.Compare(
            baseline.Report,
            candidate.Report,
            baseline.PresentSignals,
            candidate.PresentSignals,
            context);
        WriteJson(comparison, options.OutputPath);
        return 0;
    }

    private static int RunAnalyzeReport(string[] args)
    {
        var options = ParseAnalyzeReportOptions(args);
        var envelope = ReadPlaybackQualityReportEnvelope(
            options.ReportPath,
            Path.GetFileName(options.ReportPath));
        var analysis = AnalyzeReport(envelope);
        WriteJson(analysis, options.OutputPath);
        return 0;
    }

    private static int RunMaterializeRunResult(string[] args)
    {
        var options = ParseReportInputOutputOptions(args, "materialize-run-result");
        var envelope = ReadPlaybackQualityReportEnvelope(
            options.ReportPath,
            Path.GetFileName(options.ReportPath));
        var result = new PlaybackQualityRunResult(
            envelope.Report,
            AnalyzeReport(envelope),
            envelope.CaseMetadata);
        WriteJson(result, options.OutputPath);
        return 0;
    }

    private static int RunComputeOpenedSourceSignature(string[] args)
    {
        var options = ParseReportInputOutputOptions(args, "compute-opened-source-signature");
        var envelope = ReadPlaybackQualityReportEnvelope(
            options.ReportPath,
            Path.GetFileName(options.ReportPath));
        WriteJson(
            new OpenedSourceSignatureOutput
            {
                Kind = PlaybackQualitySourceFingerprint.OpenedMediaSignatureKind,
                Hash = PlaybackQualitySourceFingerprint.ComputeOpenedMediaSignature(envelope.Report)
            },
            options.OutputPath);
        return 0;
    }

    private static int RunMaterializeBaselineReportSet(string[] args)
    {
        var options = ParseMaterializeBaselineReportSetOptions(args);
        var manifest = ReadJson<PlaybackQualityReferenceManifest>(options.ManifestPath);
        var validation = PlaybackQualityReferenceManifestValidator.Validate(manifest);
        var output = MaterializeBaselineReportSet(validation, options);
        WriteJson(output, options.OutputPath);
        return validation.IsValid ? 0 : 2;
    }

    private static int RunMaterializeCoreProbeReportSet(string[] args)
    {
        var options = ParseMaterializeCoreProbeReportSetOptions(args);
        var manifest = ReadJson<PlaybackQualityReferenceManifest>(options.ManifestPath);
        var validation = PlaybackQualityReferenceManifestValidator.Validate(manifest);
        var output = MaterializeCoreProbeReportSet(validation, options);
        WriteJson(output, options.OutputPath);
        return validation.IsValid ? 0 : 2;
    }

    private static int RunMaterializeNativeHarnessReportSet(string[] args)
    {
        var options = ParseMaterializeNativeHarnessReportSetOptions(args);
        var manifest = ReadJson<PlaybackQualityReferenceManifest>(options.ManifestPath);
        var validation = PlaybackQualityReferenceManifestValidator.Validate(manifest);
        var output = MaterializeNativeHarnessReportSet(validation, options);
        WriteJson(output, options.OutputPath);
        return validation.IsValid ? 0 : 2;
    }

    private static int RunAnalyzeReportSet(string[] args)
    {
        var options = ParseAnalyzeReportSetOptions(args);
        var envelopes = ReadPlaybackQualityReportEnvelopes(options.ReportsDirectory);
        var analyzedEnvelopes = EnsureModelAnalysis(envelopes);
        WriteJson(CreateReportAnalysisSummary(analyzedEnvelopes), options.OutputPath);
        return 0;
    }

    private static int RunSummarize(string[] args)
    {
        var options = ParseSummarizeOptions(args);
        var comparisons = new List<PlaybackQualityRunComparison>();
        foreach (var comparisonPath in options.ComparisonPaths)
        {
            comparisons.Add(ReadJson<PlaybackQualityRunComparison>(comparisonPath));
        }

        WriteJson(PlaybackQualityComparisonSuiteAggregator.Summarize(comparisons), options.OutputPath);
        return 0;
    }

    private static int RunCompareSuite(string[] args)
    {
        var options = ParseCompareSuiteOptions(args);
        WriteJson(CompareSuite(options), options.OutputPath);
        return 0;
    }

    private static int RunCompareRenderPhases(string[] args)
    {
        var options = ParseCompareRenderPhasesOptions(args);
        var manifest = ReadJson<PlaybackQualityReferenceManifest>(options.ManifestPath);
        var output = new RenderPhaseDiagnosticSuiteOutput
        {
            ManifestValidation = PlaybackQualityReferenceManifestValidator.Validate(manifest),
            RepeatCount = options.BaselineDirectories.Count,
            CaseCount = manifest.Cases.Count,
            ExpectedPairCount = manifest.Cases.Count * options.BaselineDirectories.Count
        };

        if (!output.ManifestValidation.IsValid)
        {
            AddUnique(output.Blockers, "manifest.invalid");
        }

        for (var index = 0; index < options.BaselineDirectories.Count; index++)
        {
            var repeatIndex = index + 1;
            var baselineEnvelopes = ReadPlaybackQualityReportEnvelopes(options.BaselineDirectories[index]);
            var candidateEnvelopes = ReadPlaybackQualityReportEnvelopes(options.CandidateDirectories[index]);
            var baselineEntries = SelectManifestReportSetEntries(manifest, baselineEnvelopes);
            var candidateEntries = SelectManifestReportSetEntries(manifest, candidateEnvelopes);
            var repeat = new RenderPhaseDiagnosticRepeat
            {
                RepeatIndex = repeatIndex,
                BaselineReportSetValidation = PlaybackQualityReferenceReportSetValidator.Validate(
                    manifest,
                    baselineEntries),
                CandidateReportSetValidation = PlaybackQualityReferenceReportSetValidator.Validate(
                    manifest,
                    candidateEntries)
            };
            output.Repeats.Add(repeat);

            if (!repeat.BaselineReportSetValidation.IsValid)
            {
                repeat.Status = "insufficient-evidence";
                AddUnique(repeat.Blockers, "baseline-report-set.invalid");
                AddUnique(output.Blockers, "repeat-" + repeatIndex + ".baseline-report-set.invalid");
            }

            if (!repeat.CandidateReportSetValidation.IsValid)
            {
                repeat.Status = "insufficient-evidence";
                AddUnique(repeat.Blockers, "candidate-report-set.invalid");
                AddUnique(output.Blockers, "repeat-" + repeatIndex + ".candidate-report-set.invalid");
            }

            if (repeat.Blockers.Count > 0 || !output.ManifestValidation.IsValid)
            {
                continue;
            }

            var baselineByRunId = CreateUniqueReportMap(baselineEntries);
            var candidateByRunId = CreateUniqueReportMap(candidateEntries);
            foreach (var referenceCase in manifest.Cases)
            {
                if (!baselineByRunId.TryGetValue(referenceCase.CaseId, out var baseline) ||
                    !candidateByRunId.TryGetValue(referenceCase.CaseId, out var candidate))
                {
                    repeat.Status = "insufficient-evidence";
                    AddUnique(repeat.Blockers, "case-pair.missing:" + referenceCase.CaseId);
                    AddUnique(output.Blockers, "repeat-" + repeatIndex + ".case-pair.missing");
                    continue;
                }

                var comparison = PlaybackQualityRenderPhaseComparator.Compare(
                    baseline.Report,
                    candidate.Report,
                    referenceCase.CaseId,
                    repeatIndex);
                output.Comparisons.Add(comparison);
                repeat.ComparisonCount++;
                if (comparison.Status == "comparable")
                {
                    repeat.ComparableCount++;
                    output.ComparablePairCount++;
                }
                else
                {
                    repeat.InsufficientEvidenceCount++;
                    output.InsufficientEvidencePairCount++;
                    AddUnique(
                        output.Blockers,
                        "repeat-" + repeatIndex + ".case.insufficient-evidence:" + referenceCase.CaseId);
                }
            }

            repeat.Status = repeat.ComparisonCount == manifest.Cases.Count &&
                repeat.InsufficientEvidenceCount == 0
                    ? "complete"
                    : "insufficient-evidence";
        }

        output.Status = output.Blockers.Count == 0 &&
            output.Comparisons.Count == output.ExpectedPairCount &&
            output.ComparablePairCount == output.ExpectedPairCount
                ? "complete"
                : "insufficient-evidence";
        output.CaseSummaries.AddRange(
            PlaybackQualityRenderPhaseSummaryAggregator.Summarize(
                output.Comparisons,
                manifest.Cases.Select(referenceCase => referenceCase.CaseId),
                output.RepeatCount));
        WriteJson(output, options.OutputPath);
        return output.Status == "complete" ? 0 : 2;
    }

    private static PlaybackQualityComparisonSuite CompareSuite(
        CompareSuiteOptions options)
    {
        var reportPairs = FindReportPairs(options);
        var comparisons = new List<PlaybackQualityRunComparison>();

        foreach (var pair in reportPairs)
        {
            var baseline = ReadPlaybackQualityReportEnvelopeForCurrentEvaluation(pair.BaselinePath);
            var candidate = ReadPlaybackQualityReportEnvelopeForCurrentEvaluation(pair.CandidatePath);
            var context = new PlaybackQualityComparisonContext
            {
                StallComparisonCountThreshold = options.StallComparisonCountThreshold
            };
            AddPreviousComparisonIfPresent(options, pair, context);

            var comparison = PlaybackQualityRunComparator.Compare(
                baseline.Report,
                candidate.Report,
                baseline.PresentSignals,
                candidate.PresentSignals,
                context);
            comparison.CaseId = pair.CaseId;
            comparisons.Add(comparison);

            if (!string.IsNullOrWhiteSpace(options.ComparisonsDirectory))
            {
                var comparisonOutputPath = Path.Combine(
                    options.ComparisonsDirectory,
                    pair.OutputRelativePath);
                WriteJson(comparison, comparisonOutputPath);
            }
        }

        return PlaybackQualityComparisonSuiteAggregator.Summarize(comparisons);
    }

    private static int RunValidateManifest(string[] args)
    {
        var options = ParseValidateManifestOptions(args);
        var manifest = ReadJson<PlaybackQualityReferenceManifest>(options.ManifestPath);
        var validation = PlaybackQualityReferenceManifestValidator.Validate(manifest);
        WriteJson(validation, options.OutputPath);
        return validation.IsValid ? 0 : 2;
    }

    private static int RunValidateReportSet(string[] args)
    {
        var options = ParseValidateReportSetOptions(args);
        var manifest = ReadJson<PlaybackQualityReferenceManifest>(options.ManifestPath);
        var reports = ReadPlaybackQualityReportSetEntries(options.ReportsDirectory);

        var validation = PlaybackQualityReferenceReportSetValidator.Validate(
            manifest,
            reports);
        WriteJson(validation, options.OutputPath);
        return validation.IsValid ? 0 : 2;
    }

    private static int RunPlanRuns(string[] args)
    {
        var options = ParsePlanRunsOptions(args);
        var manifest = ReadJson<PlaybackQualityReferenceManifest>(options.ManifestPath);
        var validation = PlaybackQualityReferenceManifestValidator.Validate(manifest);
        var plan = CreateRunPlan(validation, options);
        WriteJson(plan, options.OutputPath);
        return validation.IsValid ? 0 : 2;
    }

    private static int RunEvaluateCandidate(string[] args)
    {
        var options = ParseEvaluateCandidateOptions(args);
        var manifest = ReadJson<PlaybackQualityReferenceManifest>(options.ManifestPath);
        var baselineEnvelopes = RefreshIncompleteModelAnalysis(
            ReadPlaybackQualityReportEnvelopes(options.BaselineDirectory));
        var baselineReports = ExtractReports(baselineEnvelopes);
        var baselineReportEntries = ExtractReportSetEntries(baselineEnvelopes);
        var candidateEnvelopes = RefreshIncompleteModelAnalysis(
            ReadPlaybackQualityReportEnvelopes(options.CandidateDirectory));
        var candidateReports = ExtractReports(candidateEnvelopes);
        var candidateReportEntries = ExtractReportSetEntries(candidateEnvelopes);
        var baselineReportAnalysis = CreateReportAnalysisSummary(baselineEnvelopes);
        var candidateReportAnalysis = CreateReportAnalysisSummary(candidateEnvelopes);
        var evaluation = new CandidateEvaluationOutput
        {
            EvaluationScope = options.EvaluationScope,
            ManifestValidation = PlaybackQualityReferenceManifestValidator.Validate(manifest),
            BaselineReportSetValidation = PlaybackQualityReferenceReportSetValidator.Validate(
                manifest,
                baselineReportEntries),
            CandidateReportSetValidation = PlaybackQualityReferenceReportSetValidator.Validate(
                manifest,
                candidateReportEntries),
            BaselineReportAnalysis = baselineReportAnalysis,
            CandidateReportAnalysis = candidateReportAnalysis
        };

        if (!evaluation.ManifestValidation.IsValid)
        {
            AddUnique(evaluation.Blockers, "manifest.invalid");
        }

        var manifestCoverageGate = CreateManifestCoverageGate(
            evaluation.ManifestValidation.Coverage,
            options.EvaluationScope);
        if (manifestCoverageGate.Status == "blocked")
        {
            AddUnique(evaluation.Blockers, "manifest-coverage.incomplete");
            CopyValues(manifestCoverageGate.Blockers, evaluation.Blockers);
        }

        if (!evaluation.BaselineReportSetValidation.IsValid)
        {
            AddUnique(evaluation.Blockers, "baseline-report-set.invalid");
        }

        if (!evaluation.CandidateReportSetValidation.IsValid)
        {
            AddUnique(evaluation.Blockers, "candidate-report-set.invalid");
        }

        var baselineReportAnalysisGate = CreateReportAnalysisGate(
            "baseline-report-analysis",
            baselineReportAnalysis);
        if (baselineReportAnalysisGate.Status == "blocked")
        {
            AddUnique(evaluation.Blockers, "baseline-report-analysis.blocked");
            CopyValues(baselineReportAnalysisGate.Blockers, evaluation.Blockers);
        }

        var candidateReportAnalysisGate = CreateReportAnalysisGate(
            "candidate-report-analysis",
            candidateReportAnalysis);
        if (candidateReportAnalysisGate.Status == "blocked")
        {
            AddUnique(evaluation.Blockers, "candidate-report-analysis.blocked");
            CopyValues(candidateReportAnalysisGate.Blockers, evaluation.Blockers);
        }

        var baselinePlaybackEvidenceGate = CreatePlaybackEvidenceGate(
            "baseline-playback-evidence",
            baselineReportAnalysis);
        if (baselinePlaybackEvidenceGate.Status == "blocked")
        {
            AddUnique(evaluation.Blockers, "baseline-playback-evidence.insufficient");
            CopyValues(baselinePlaybackEvidenceGate.Blockers, evaluation.Blockers);
        }

        var candidatePlaybackEvidenceGate = CreatePlaybackEvidenceGate(
            "candidate-playback-evidence",
            candidateReportAnalysis);
        if (candidatePlaybackEvidenceGate.Status == "blocked")
        {
            AddUnique(evaluation.Blockers, "candidate-playback-evidence.insufficient");
            CopyValues(candidatePlaybackEvidenceGate.Blockers, evaluation.Blockers);
        }

        evaluation.EvidenceGates.Add(CreateManifestGate(evaluation.ManifestValidation));
        evaluation.EvidenceGates.Add(manifestCoverageGate);
        evaluation.EvidenceGates.Add(CreateReportSetGate(
            "baseline-report-set",
            "baseline-report-set.invalid",
            evaluation.BaselineReportSetValidation));
        evaluation.EvidenceGates.Add(CreateReportSetGate(
            "candidate-report-set",
            "candidate-report-set.invalid",
            evaluation.CandidateReportSetValidation));
        evaluation.EvidenceGates.Add(baselineReportAnalysisGate);
        evaluation.EvidenceGates.Add(candidateReportAnalysisGate);
        evaluation.EvidenceGates.Add(baselinePlaybackEvidenceGate);
        evaluation.EvidenceGates.Add(candidatePlaybackEvidenceGate);

        if (evaluation.Blockers.Count == 0)
        {
            evaluation.Suite = CompareSuite(options);
            evaluation.Action = evaluation.Suite.Action;
            evaluation.Risk = evaluation.Suite.Risk;
            CopyValues(evaluation.Suite.Reasons, evaluation.Reasons);
            CopyValues(evaluation.Suite.Blockers, evaluation.Blockers);
            evaluation.EvidenceGates.Add(CreateSuiteGate(evaluation.Suite));
        }
        else
        {
            evaluation.Action = "collect-comparable-evidence";
            evaluation.Risk = "high";
            AddUnique(
                evaluation.Reasons,
                "candidate evaluation has blocked evidence gates");
            evaluation.EvidenceGates.Add(CreateSkippedSuiteGate());
        }

        ApplyDefaultGateRisks(evaluation.EvidenceGates);
        ApplyDefaultGateNextActions(evaluation.EvidenceGates);
        evaluation.ActiveGate = SelectActiveGate(evaluation.EvidenceGates);
        evaluation.Decision = CreateCandidateEvaluationDecision(evaluation.Action);
        WriteJson(evaluation, options.OutputPath);
        return evaluation.Blockers.Count == 0 ? 0 : 2;
    }

    private static CompareOptions ParseCompareOptions(string[] args)
    {
        var options = new CompareOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--baseline":
                    options.BaselinePath = ReadValue(args, ref index, arg);
                    break;
                case "--candidate":
                    options.CandidatePath = ReadValue(args, ref index, arg);
                    break;
                case "--previous":
                    options.PreviousComparisonPaths.Add(ReadValue(args, ref index, arg));
                    break;
                case "--stall-threshold":
                    options.StallComparisonCountThreshold = int.Parse(
                        ReadValue(args, ref index, arg),
                        System.Globalization.CultureInfo.InvariantCulture);
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown compare option: " + arg);
            }
        }

        if (string.IsNullOrWhiteSpace(options.BaselinePath))
        {
            throw new ArgumentException("Missing required option --baseline.");
        }

        if (string.IsNullOrWhiteSpace(options.CandidatePath))
        {
            throw new ArgumentException("Missing required option --candidate.");
        }

        if (options.StallComparisonCountThreshold < 1)
        {
            throw new ArgumentException("--stall-threshold must be at least 1.");
        }

        return options;
    }

    private static AnalyzeReportOptions ParseAnalyzeReportOptions(string[] args)
    {
        var options = ParseReportInputOutputOptions(args, "analyze-report");
        return new AnalyzeReportOptions
        {
            ReportPath = options.ReportPath,
            OutputPath = options.OutputPath
        };
    }

    private static ReportInputOutputOptions ParseReportInputOutputOptions(
        string[] args,
        string commandName)
    {
        var options = new ReportInputOutputOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--report":
                    options.ReportPath = ReadValue(args, ref index, arg);
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown " + commandName + " option: " + arg);
            }
        }

        if (string.IsNullOrWhiteSpace(options.ReportPath))
        {
            throw new ArgumentException("Missing required option --report.");
        }

        return options;
    }

    private static AnalyzeReportSetOptions ParseAnalyzeReportSetOptions(string[] args)
    {
        var options = new AnalyzeReportSetOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--reports-dir":
                    options.ReportsDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown analyze-report-set option: " + arg);
            }
        }

        if (string.IsNullOrWhiteSpace(options.ReportsDirectory))
        {
            throw new ArgumentException("Missing required option --reports-dir.");
        }

        return options;
    }

    private static MaterializeBaselineReportSetOptions ParseMaterializeBaselineReportSetOptions(
        string[] args)
    {
        return ParseMaterializeReportSetOptions(args, "materialize-baseline-report-set");
    }

    private static MaterializeBaselineReportSetOptions ParseMaterializeCoreProbeReportSetOptions(
        string[] args)
    {
        return ParseMaterializeReportSetOptions(args, args[0]);
    }

    private static MaterializeBaselineReportSetOptions ParseMaterializeNativeHarnessReportSetOptions(
        string[] args)
    {
        return ParseMaterializeReportSetOptions(args, "materialize-native-harness-report-set");
    }

    private static MaterializeBaselineReportSetOptions ParseMaterializeReportSetOptions(
        string[] args,
        string commandName)
    {
        var options = new MaterializeBaselineReportSetOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--manifest":
                    options.ManifestPath = ReadValue(args, ref index, arg);
                    break;
                case "--reports-dir":
                    options.ReportsDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--captured-reports-dir":
                    options.CapturedReportsDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--collector-version":
                    options.CollectorVersion = ReadValue(args, ref index, arg);
                    break;
                case "--player-core-version":
                    options.PlayerCoreVersion = ReadValue(args, ref index, arg);
                    break;
                case "--source-revision":
                    options.SourceRevision = ReadValue(args, ref index, arg);
                    break;
                case "--build-configuration":
                    options.BuildConfiguration = ReadValue(args, ref index, arg);
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException(
                        "Unknown " + commandName + " option: " + arg);
            }
        }

        if (string.IsNullOrWhiteSpace(options.ManifestPath))
        {
            throw new ArgumentException("Missing required option --manifest.");
        }

        if (string.IsNullOrWhiteSpace(options.ReportsDirectory))
        {
            throw new ArgumentException("Missing required option --reports-dir.");
        }

        return options;
    }

    private static SummarizeOptions ParseSummarizeOptions(string[] args)
    {
        var options = new SummarizeOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--comparison":
                    options.ComparisonPaths.Add(ReadValue(args, ref index, arg));
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown summarize option: " + arg);
            }
        }

        if (options.ComparisonPaths.Count == 0)
        {
            throw new ArgumentException("Missing required option --comparison.");
        }

        return options;
    }

    private static CompareSuiteOptions ParseCompareSuiteOptions(string[] args)
    {
        var options = new CompareSuiteOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--baseline-dir":
                    options.BaselineDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--candidate-dir":
                    options.CandidateDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--comparisons-dir":
                    options.ComparisonsDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--previous-comparisons-dir":
                    options.PreviousComparisonsDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--match-by":
                    options.MatchBy = ReadValue(args, ref index, arg);
                    break;
                case "--stall-threshold":
                    options.StallComparisonCountThreshold = int.Parse(
                        ReadValue(args, ref index, arg),
                        System.Globalization.CultureInfo.InvariantCulture);
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown compare-suite option: " + arg);
            }
        }

        ValidateCompareSuiteOptions(options);
        return options;
    }

    private static CompareRenderPhasesOptions ParseCompareRenderPhasesOptions(string[] args)
    {
        var options = new CompareRenderPhasesOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--manifest":
                    options.ManifestPath = ReadValue(args, ref index, arg);
                    break;
                case "--baseline-dir":
                    options.BaselineDirectories.Add(ReadValue(args, ref index, arg));
                    break;
                case "--candidate-dir":
                    options.CandidateDirectories.Add(ReadValue(args, ref index, arg));
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown compare-render-phases option: " + arg);
            }
        }

        if (string.IsNullOrWhiteSpace(options.ManifestPath))
        {
            throw new ArgumentException("Missing required option --manifest.");
        }

        if (options.BaselineDirectories.Count == 0)
        {
            throw new ArgumentException("At least one --baseline-dir is required.");
        }

        if (options.BaselineDirectories.Count != options.CandidateDirectories.Count)
        {
            throw new ArgumentException(
                "--baseline-dir and --candidate-dir must be provided in equal counts and paired order.");
        }

        return options;
    }

    private static PlanRunsOptions ParsePlanRunsOptions(string[] args)
    {
        var options = new PlanRunsOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--manifest":
                    options.ManifestPath = ReadValue(args, ref index, arg);
                    break;
                case "--reports-dir":
                    options.ReportsDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--duration":
                    options.DurationSeconds = int.Parse(
                        ReadValue(args, ref index, arg),
                        System.Globalization.CultureInfo.InvariantCulture);
                    break;
                case "--source-revision":
                    options.SourceRevision = ReadValue(args, ref index, arg).Trim();
                    break;
                case "--purpose":
                    options.Purposes.Add(ReadValue(args, ref index, arg));
                    break;
                case "--max-tier":
                    options.MaxTier = int.Parse(
                        ReadValue(args, ref index, arg),
                        System.Globalization.CultureInfo.InvariantCulture);
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown plan-runs option: " + arg);
            }
        }

        if (string.IsNullOrWhiteSpace(options.ManifestPath))
        {
            throw new ArgumentException("Missing required option --manifest.");
        }
        if (options.DurationSeconds < 10 || options.DurationSeconds > 600)
        {
            throw new ArgumentException("--duration must be between 10 and 600 seconds.");
        }

        if (options.MaxTier.HasValue &&
            (options.MaxTier.Value < 0 || options.MaxTier.Value > 4))
        {
            throw new ArgumentException("--max-tier must be between 0 and 4.");
        }

        return options;
    }

    private static EvaluateCandidateOptions ParseEvaluateCandidateOptions(string[] args)
    {
        var options = new EvaluateCandidateOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--manifest":
                    options.ManifestPath = ReadValue(args, ref index, arg);
                    break;
                case "--baseline-dir":
                    options.BaselineDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--candidate-dir":
                    options.CandidateDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--comparisons-dir":
                    options.ComparisonsDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--previous-comparisons-dir":
                    options.PreviousComparisonsDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--match-by":
                    options.MatchBy = ReadValue(args, ref index, arg);
                    break;
                case "--stall-threshold":
                    options.StallComparisonCountThreshold = int.Parse(
                        ReadValue(args, ref index, arg),
                        System.Globalization.CultureInfo.InvariantCulture);
                    break;
                case "--evaluation-scope":
                    options.EvaluationScope = ReadValue(args, ref index, arg).Trim().ToLowerInvariant();
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown evaluate-candidate option: " + arg);
            }
        }

        ValidateCompareSuiteOptions(options);
        if (string.IsNullOrWhiteSpace(options.ManifestPath))
        {
            throw new ArgumentException("Missing required option --manifest.");
        }
        if (options.EvaluationScope != "corpus" && options.EvaluationScope != "focused")
        {
            throw new ArgumentException("--evaluation-scope must be corpus or focused.");
        }

        return options;
    }

    private static void ValidateCompareSuiteOptions(CompareSuiteOptions options)
    {
        if (string.IsNullOrWhiteSpace(options.BaselineDirectory))
        {
            throw new ArgumentException("Missing required option --baseline-dir.");
        }

        if (string.IsNullOrWhiteSpace(options.CandidateDirectory))
        {
            throw new ArgumentException("Missing required option --candidate-dir.");
        }

        if (options.StallComparisonCountThreshold < 1)
        {
            throw new ArgumentException("--stall-threshold must be at least 1.");
        }

        if (options.MatchBy != "relative-path" && options.MatchBy != "run-id")
        {
            throw new ArgumentException("--match-by must be relative-path or run-id.");
        }
    }

    private static ValidateManifestOptions ParseValidateManifestOptions(string[] args)
    {
        var options = new ValidateManifestOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--manifest":
                    options.ManifestPath = ReadValue(args, ref index, arg);
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown validate-manifest option: " + arg);
            }
        }

        if (string.IsNullOrWhiteSpace(options.ManifestPath))
        {
            throw new ArgumentException("Missing required option --manifest.");
        }

        return options;
    }

    private static ValidateReportSetOptions ParseValidateReportSetOptions(string[] args)
    {
        var options = new ValidateReportSetOptions();
        for (var index = 1; index < args.Length; index++)
        {
            var arg = args[index];
            switch (arg)
            {
                case "--manifest":
                    options.ManifestPath = ReadValue(args, ref index, arg);
                    break;
                case "--reports-dir":
                    options.ReportsDirectory = ReadValue(args, ref index, arg);
                    break;
                case "--output":
                    options.OutputPath = ReadValue(args, ref index, arg);
                    break;
                default:
                    throw new ArgumentException("Unknown validate-report-set option: " + arg);
            }
        }

        if (string.IsNullOrWhiteSpace(options.ManifestPath))
        {
            throw new ArgumentException("Missing required option --manifest.");
        }

        if (string.IsNullOrWhiteSpace(options.ReportsDirectory))
        {
            throw new ArgumentException("Missing required option --reports-dir.");
        }

        if (!Directory.Exists(options.ReportsDirectory))
        {
            throw new DirectoryNotFoundException(
                "Reports directory not found: " + options.ReportsDirectory);
        }

        return options;
    }

    private static void AddPreviousComparisonIfPresent(
        CompareSuiteOptions options,
        ReportPair pair,
        PlaybackQualityComparisonContext context)
    {
        if (string.IsNullOrWhiteSpace(options.PreviousComparisonsDirectory))
        {
            return;
        }

        if (!Directory.Exists(options.PreviousComparisonsDirectory))
        {
            throw new DirectoryNotFoundException(
                "Previous comparisons directory not found: " +
                options.PreviousComparisonsDirectory);
        }

        var previousPath = Path.Combine(
            options.PreviousComparisonsDirectory,
            pair.OutputRelativePath);
        if (File.Exists(previousPath))
        {
            context.PreviousComparisons.Add(
                ReadJson<PlaybackQualityRunComparison>(previousPath));
        }
    }

    private static List<ReportPair> FindReportPairs(CompareSuiteOptions options)
    {
        if (options.MatchBy == "run-id")
        {
            return FindReportPairsByRunId(options.BaselineDirectory, options.CandidateDirectory);
        }

        return FindReportPairsByRelativePath(options.BaselineDirectory, options.CandidateDirectory);
    }

    private static List<ReportPair> FindReportPairsByRelativePath(
        string baselineDirectory,
        string candidateDirectory)
    {
        if (!Directory.Exists(baselineDirectory))
        {
            throw new DirectoryNotFoundException("Baseline directory not found: " + baselineDirectory);
        }

        if (!Directory.Exists(candidateDirectory))
        {
            throw new DirectoryNotFoundException("Candidate directory not found: " + candidateDirectory);
        }

        var baselineFiles = EnumerateJsonFilesByRelativePath(baselineDirectory);
        var candidateFiles = EnumerateJsonFilesByRelativePath(candidateDirectory);
        var pairs = new List<ReportPair>();

        foreach (var baselineFile in baselineFiles)
        {
            if (!candidateFiles.TryGetValue(baselineFile.Key, out var candidatePath))
            {
                throw new FileNotFoundException(
                    "Candidate report not found for relative path: " + baselineFile.Key);
            }

            pairs.Add(new ReportPair(
                baselineFile.Key,
                baselineFile.Key,
                baselineFile.Value,
                candidatePath));
        }

        foreach (var candidateFile in candidateFiles)
        {
            if (!baselineFiles.ContainsKey(candidateFile.Key))
            {
                throw new FileNotFoundException(
                    "Baseline report not found for relative path: " + candidateFile.Key);
            }
        }

        if (pairs.Count == 0)
        {
            throw new ArgumentException("No JSON reports found in baseline directory.");
        }

        pairs.Sort((left, right) => string.Compare(
            left.CaseId,
            right.CaseId,
            StringComparison.OrdinalIgnoreCase));
        return pairs;
    }

    private static List<ReportPair> FindReportPairsByRunId(
        string baselineDirectory,
        string candidateDirectory)
    {
        if (!Directory.Exists(baselineDirectory))
        {
            throw new DirectoryNotFoundException("Baseline directory not found: " + baselineDirectory);
        }

        if (!Directory.Exists(candidateDirectory))
        {
            throw new DirectoryNotFoundException("Candidate directory not found: " + candidateDirectory);
        }

        var baselineFiles = EnumerateJsonFilesByRelativePath(baselineDirectory);
        var candidateFiles = EnumerateJsonFilesByRelativePath(candidateDirectory);
        var baselineByRunId = CreateRunIdReportFileMap(baselineFiles, "baseline");
        var candidateByRunId = CreateRunIdReportFileMap(candidateFiles, "candidate");
        var pairs = new List<ReportPair>();

        foreach (var baselineFile in baselineByRunId)
        {
            if (!candidateByRunId.TryGetValue(baselineFile.Key, out var candidatePath))
            {
                throw new FileNotFoundException(
                    "Candidate report not found for runId: " + baselineFile.Key);
            }

            pairs.Add(new ReportPair(
                baselineFile.Key,
                GetRunIdComparisonRelativePath(baselineFile.Key),
                baselineFile.Value,
                candidatePath));
        }

        foreach (var candidateFile in candidateByRunId)
        {
            if (!baselineByRunId.ContainsKey(candidateFile.Key))
            {
                throw new FileNotFoundException(
                    "Baseline report not found for runId: " + candidateFile.Key);
            }
        }

        if (pairs.Count == 0)
        {
            throw new ArgumentException("No JSON reports found in baseline directory.");
        }

        pairs.Sort((left, right) => string.Compare(
            left.CaseId,
            right.CaseId,
            StringComparison.OrdinalIgnoreCase));
        return pairs;
    }

    private static Dictionary<string, string> CreateRunIdReportFileMap(
        Dictionary<string, string> files,
        string role)
    {
        var byRunId = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var file in files)
        {
            var report = ReadPlaybackQualityReport(file.Value);
            if (string.IsNullOrWhiteSpace(report.RunId))
            {
                throw new ArgumentException(
                    role + " report is missing runId: " + file.Key);
            }

            if (byRunId.ContainsKey(report.RunId))
            {
                throw new ArgumentException(
                    role + " report runId is duplicated: " + report.RunId);
            }

            byRunId.Add(report.RunId, file.Value);
        }

        return byRunId;
    }

    private static string GetRunIdComparisonRelativePath(string runId)
    {
        return PlaybackQualityCapturedReportPath.GetReportRelativePath(runId);
    }

    private static Dictionary<string, string> EnumerateJsonFilesByRelativePath(string directory)
    {
        var fullRoot = Path.GetFullPath(directory);
        var files = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        foreach (var path in Directory.EnumerateFiles(
            fullRoot,
            "*.json",
            SearchOption.AllDirectories))
        {
            var relativePath = Path.GetRelativePath(fullRoot, path);
            files.Add(relativePath, path);
        }

        return files;
    }

    private static List<PlaybackQualityReport> ReadPlaybackQualityReports(string directory)
    {
        return ExtractReports(ReadPlaybackQualityReportEnvelopes(directory));
    }

    private static List<PlaybackQualityReferenceReportSetEntry> ReadPlaybackQualityReportSetEntries(string directory)
    {
        return ExtractReportSetEntries(ReadPlaybackQualityReportEnvelopes(directory));
    }

    private static List<PlaybackQualityReport> ExtractReports(
        List<PlaybackQualityReportEnvelope> envelopes)
    {
        var reports = new List<PlaybackQualityReport>();
        foreach (var envelope in envelopes)
        {
            reports.Add(envelope.Report);
        }

        return reports;
    }

    private static List<PlaybackQualityReferenceReportSetEntry> ExtractReportSetEntries(
        List<PlaybackQualityReportEnvelope> envelopes)
    {
        var entries = new List<PlaybackQualityReferenceReportSetEntry>();
        foreach (var envelope in envelopes)
        {
            var entry = new PlaybackQualityReferenceReportSetEntry(envelope.Report)
            {
                HasSignalPresenceEvidence = envelope.HasSignalPresenceEvidence
            };
            foreach (var signal in envelope.PresentSignals)
            {
                AddUnique(entry.PresentSignals, signal);
            }

            entries.Add(entry);
        }

        return entries;
    }

    private static List<PlaybackQualityReferenceReportSetEntry> SelectManifestReportSetEntries(
        PlaybackQualityReferenceManifest manifest,
        List<PlaybackQualityReportEnvelope> envelopes)
    {
        var caseIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var referenceCase in manifest.Cases)
        {
            caseIds.Add(referenceCase.CaseId ?? "");
        }

        var selected = new List<PlaybackQualityReferenceReportSetEntry>();
        foreach (var envelope in envelopes)
        {
            if (!caseIds.Contains(envelope.Report.RunId ?? ""))
            {
                continue;
            }

            var entry = new PlaybackQualityReferenceReportSetEntry(envelope.Report)
            {
                HasSignalPresenceEvidence = envelope.HasSignalPresenceEvidence
            };
            foreach (var signal in envelope.PresentSignals)
            {
                AddUnique(entry.PresentSignals, signal);
            }

            selected.Add(entry);
        }

        return selected;
    }

    private static Dictionary<string, PlaybackQualityReferenceReportSetEntry> CreateUniqueReportMap(
        List<PlaybackQualityReferenceReportSetEntry> entries)
    {
        var reports = new Dictionary<string, PlaybackQualityReferenceReportSetEntry>(StringComparer.Ordinal);
        foreach (var entry in entries)
        {
            var runId = entry.Report.RunId ?? "";
            if (!reports.TryAdd(runId, entry))
            {
                throw new InvalidOperationException(
                    "Playback quality report runId is duplicated after strict validation: " + runId);
            }
        }

        return reports;
    }

    private static List<PlaybackQualityReportEnvelope> ReadPlaybackQualityReportEnvelopes(
        string directory)
    {
        var envelopes = new List<PlaybackQualityReportEnvelope>();
        foreach (var item in EnumerateJsonFilesByRelativePath(directory))
        {
            if (!IsPlaybackQualityReportDocument(item.Value))
            {
                continue;
            }

            envelopes.Add(ReadPlaybackQualityReportEnvelope(item.Value, item.Key));
        }

        return envelopes;
    }

    private static bool IsPlaybackQualityReportDocument(string path)
    {
        using (var document = JsonDocument.Parse(File.ReadAllText(path)))
        {
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            if (TryGetPropertyIgnoreCase(root, "report", out var reportElement) &&
                reportElement.ValueKind == JsonValueKind.Object)
            {
                return true;
            }

            var isRawReport = TryGetPropertyIgnoreCase(root, "runId", out _) ||
                TryGetPropertyIgnoreCase(root, "metricVersion", out _) ||
                TryGetPropertyIgnoreCase(root, "execution", out _) ||
                TryGetPropertyIgnoreCase(root, "timing", out _) ||
                TryGetPropertyIgnoreCase(root, "checks", out _);
            return isRawReport || IsKnownPlaybackQualityAuxiliaryDocument(root, path);
        }
    }

    private static bool IsKnownPlaybackQualityAuxiliaryDocument(
        JsonElement root,
        string path)
    {
        var isRunnerSummary =
            TryGetPropertyIgnoreCase(root, "runnerVersion", out _) &&
            TryGetPropertyIgnoreCase(root, "attempts", out _);
        var isValidation =
            TryGetPropertyIgnoreCase(root, "isValid", out _) &&
            TryGetPropertyIgnoreCase(root, "errors", out _);
        var isMaterializationSummary =
            TryGetPropertyIgnoreCase(root, "reportsDirectory", out _) &&
            TryGetPropertyIgnoreCase(root, "manifestValidation", out _);
        var isAnalysisSummary =
            TryGetPropertyIgnoreCase(root, "totalReportCount", out _) &&
            TryGetPropertyIgnoreCase(root, "analyzedReportCount", out _) &&
            TryGetPropertyIgnoreCase(root, "cases", out _);
        if (isRunnerSummary || isValidation || isMaterializationSummary || isAnalysisSummary)
        {
            return false;
        }

        throw new InvalidOperationException(
            "Unrecognized JSON document in playback report directory: " + path);
    }

    private static string ReadValue(string[] args, ref int index, string optionName)
    {
        if (index + 1 >= args.Length || args[index + 1].StartsWith("--", StringComparison.Ordinal))
        {
            throw new ArgumentException("Missing value for " + optionName + ".");
        }

        index++;
        return args[index];
    }

    private static T ReadJson<T>(string path)
    {
        if (!File.Exists(path))
        {
            throw new FileNotFoundException("File not found: " + path, path);
        }

        return JsonSerializer.Deserialize<T>(File.ReadAllText(path), JsonOptions) ??
            throw new InvalidOperationException("Could not parse JSON file: " + path);
    }

    private static PlaybackQualityReport ReadPlaybackQualityReport(string path)
    {
        return ReadPlaybackQualityReportEnvelope(path, Path.GetFileName(path)).Report;
    }

    private static PlaybackQualityReport ReadPlaybackQualityReportForCurrentEvaluation(string path)
    {
        var report = ReadPlaybackQualityReport(path);
        EvaluateReportWithCurrentRules(report);
        return report;
    }

    private static PlaybackQualityReportEnvelope ReadPlaybackQualityReportEnvelopeForCurrentEvaluation(
        string path)
    {
        var envelope = ReadPlaybackQualityReportEnvelope(path, Path.GetFileName(path));
        EvaluateReportWithCurrentRules(envelope.Report);
        return envelope;
    }

    private static PlaybackQualityReportEnvelope ReadPlaybackQualityReportEnvelope(
        string path,
        string relativePath)
    {
        if (!File.Exists(path))
        {
            throw new FileNotFoundException("File not found: " + path, path);
        }

        var json = File.ReadAllText(path);
        using (var document = JsonDocument.Parse(json))
        {
            if (document.RootElement.ValueKind == JsonValueKind.Object &&
                TryGetPropertyIgnoreCase(document.RootElement, "report", out var reportElement) &&
                reportElement.ValueKind == JsonValueKind.Object)
            {
                var report = reportElement.Deserialize<PlaybackQualityReport>(JsonOptions) ??
                    throw new InvalidOperationException(
                        "Could not parse report property in JSON file: " + path);
                PlaybackQualityModelAnalysis? modelAnalysis = null;
                PlaybackQualityCaseMetadata? caseMetadata = null;
                if (TryGetPropertyIgnoreCase(
                    document.RootElement,
                    "caseMetadata",
                    out var caseMetadataElement) &&
                    caseMetadataElement.ValueKind == JsonValueKind.Object)
                {
                    caseMetadata =
                        caseMetadataElement.Deserialize<PlaybackQualityCaseMetadata>(JsonOptions);
                }

                if (TryGetPropertyIgnoreCase(
                    document.RootElement,
                    "modelAnalysis",
                    out var modelAnalysisElement) &&
                    modelAnalysisElement.ValueKind == JsonValueKind.Object)
                {
                    modelAnalysis =
                        modelAnalysisElement.Deserialize<PlaybackQualityModelAnalysis>(JsonOptions);
                }

                return new PlaybackQualityReportEnvelope(
                    relativePath,
                    report,
                    modelAnalysis,
                    NormalizeCaseMetadata(caseMetadata, report.RunId),
                    CollectPresentReportSignals(reportElement),
                    hasSignalPresenceEvidence: true);
            }

            var rawReport = document.RootElement.Deserialize<PlaybackQualityReport>(JsonOptions) ??
                throw new InvalidOperationException("Could not parse JSON file: " + path);
            return new PlaybackQualityReportEnvelope(
                relativePath,
                rawReport,
                null,
                NormalizeCaseMetadata(null, rawReport.RunId),
                CollectPresentReportSignals(document.RootElement),
                hasSignalPresenceEvidence: true);
        }
    }

    private static PlaybackQualityCaseMetadata NormalizeCaseMetadata(
        PlaybackQualityCaseMetadata? caseMetadata,
        string runId)
    {
        if (caseMetadata == null)
        {
            return new PlaybackQualityCaseMetadata
            {
                CaseId = runId ?? ""
            };
        }

        return new PlaybackQualityCaseMetadata
        {
            CaseId = string.IsNullOrWhiteSpace(caseMetadata.CaseId)
                ? runId ?? ""
                : caseMetadata.CaseId,
            Category = string.IsNullOrWhiteSpace(caseMetadata.Category)
                ? "stable"
                : caseMetadata.Category,
            Severity = string.IsNullOrWhiteSpace(caseMetadata.Severity)
                ? "medium"
                : caseMetadata.Severity,
            Stability = string.IsNullOrWhiteSpace(caseMetadata.Stability)
                ? "stable"
                : caseMetadata.Stability
        };
    }

    private static List<PlaybackQualityReportEnvelope> EnsureModelAnalysis(
        List<PlaybackQualityReportEnvelope> envelopes)
    {
        var analyzed = new List<PlaybackQualityReportEnvelope>();
        foreach (var envelope in envelopes)
        {
            var modelAnalysis = HasUsableModelAnalysis(envelope.ModelAnalysis)
                ? envelope.ModelAnalysis
                : AnalyzeReport(envelope);
            analyzed.Add(new PlaybackQualityReportEnvelope(
                envelope.RelativePath,
                envelope.Report,
                modelAnalysis,
                envelope.CaseMetadata,
                envelope.PresentSignals,
                envelope.HasSignalPresenceEvidence));
        }

        return analyzed;
    }

    private static List<PlaybackQualityReportEnvelope> RefreshIncompleteModelAnalysis(
        List<PlaybackQualityReportEnvelope> envelopes)
    {
        var refreshed = new List<PlaybackQualityReportEnvelope>();
        foreach (var envelope in envelopes)
        {
            var modelAnalysis = envelope.ModelAnalysis;
            if (modelAnalysis != null && !HasUsableModelAnalysis(modelAnalysis))
            {
                modelAnalysis = AnalyzeReport(envelope);
            }

            refreshed.Add(new PlaybackQualityReportEnvelope(
                envelope.RelativePath,
                envelope.Report,
                modelAnalysis,
                envelope.CaseMetadata,
                envelope.PresentSignals,
                envelope.HasSignalPresenceEvidence));
        }

        return refreshed;
    }

    private static PlaybackQualityModelAnalysis AnalyzeReport(
        PlaybackQualityReportEnvelope envelope)
    {
        return envelope.HasSignalPresenceEvidence
            ? PlaybackQualityReportAnalyzer.Analyze(envelope.Report, envelope.PresentSignals)
            : PlaybackQualityReportAnalyzer.Analyze(envelope.Report);
    }

    private static bool HasUsableModelAnalysis(PlaybackQualityModelAnalysis? modelAnalysis)
    {
        return modelAnalysis != null &&
            modelAnalysis.AnalyzerVersion == PlaybackQualityReportAnalyzer.CurrentAnalyzerVersion &&
            !string.IsNullOrWhiteSpace(modelAnalysis.RunId) &&
            !string.IsNullOrWhiteSpace(modelAnalysis.Result);
    }

    private static bool TryGetPropertyIgnoreCase(
        JsonElement element,
        string propertyName,
        out JsonElement property)
    {
        foreach (var item in element.EnumerateObject())
        {
            if (string.Equals(item.Name, propertyName, StringComparison.OrdinalIgnoreCase))
            {
                property = item.Value;
                return true;
            }
        }

        property = default;
        return false;
    }

    private static List<string> CollectPresentReportSignals(JsonElement reportElement)
    {
        var signals = new List<string>();
        foreach (var descriptor in PlaybackQualitySignalCatalog.ReportSignals)
        {
            if (PlaybackQualityStartupTransportCallEvidence.TryParseSignal(
                descriptor.Signal,
                out _,
                out _))
            {
                continue;
            }

            AddNestedPresentSignal(
                signals,
                reportElement,
                descriptor.Section,
                descriptor.Property,
                descriptor.Signal);
        }

        AddLifecyclePresentSignals(signals, reportElement);
        AddTrackPresentSignals(signals, reportElement);
        AddStartupTransportCallPresentSignals(signals, reportElement);
        AddCheckOnlyPresentSignals(signals, reportElement);
        return signals;
    }

    private static void AddStartupTransportCallPresentSignals(
        List<string> signals,
        JsonElement reportElement)
    {
        if (reportElement.ValueKind != JsonValueKind.Object ||
            !TryGetPropertyIgnoreCase(reportElement, "startup", out var startup) ||
            startup.ValueKind != JsonValueKind.Object ||
            !TryGetPropertyIgnoreCase(startup, "stages", out var stages) ||
            stages.ValueKind != JsonValueKind.Array)
        {
            return;
        }

        foreach (var stage in stages.EnumerateArray())
        {
            if (stage.ValueKind != JsonValueKind.Object ||
                !TryGetPropertyIgnoreCase(stage, "name", out var stageName) ||
                stageName.ValueKind != JsonValueKind.String ||
                !string.Equals(
                    stageName.GetString(),
                    PlaybackQualityStartupTransportCallEvidence.StageName,
                    StringComparison.Ordinal) ||
                !TryGetPropertyIgnoreCase(stage, "components", out var components) ||
                components.ValueKind != JsonValueKind.Array)
            {
                continue;
            }

            foreach (var component in components.EnumerateArray())
            {
                if (component.ValueKind != JsonValueKind.Object ||
                    !TryGetPropertyIgnoreCase(component, "name", out var componentNameElement) ||
                    componentNameElement.ValueKind != JsonValueKind.String)
                {
                    continue;
                }

                var componentName = componentNameElement.GetString() ?? "";
                if (!PlaybackQualityStartupTransportCallEvidence.ComponentNames.Contains(
                    componentName,
                    StringComparer.Ordinal))
                {
                    continue;
                }

                foreach (var fieldName in PlaybackQualityStartupTransportCallEvidence.FieldNames)
                {
                    if (TryGetPropertyIgnoreCase(component, fieldName, out _))
                    {
                        AddUnique(
                            signals,
                            PlaybackQualityStartupTransportCallEvidence.CreateSignal(
                                componentName,
                                fieldName));
                    }
                }
            }
        }
    }

    private static void AddCheckOnlyPresentSignals(
        List<string> signals,
        JsonElement reportElement)
    {
        if (reportElement.ValueKind != JsonValueKind.Object ||
            !TryGetPropertyIgnoreCase(reportElement, "checks", out var checks) ||
            checks.ValueKind != JsonValueKind.Array)
        {
            return;
        }

        foreach (var item in checks.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.Object &&
                TryGetPropertyIgnoreCase(item, "signal", out var signalElement) &&
                signalElement.ValueKind == JsonValueKind.String)
            {
                var signal = signalElement.GetString();
                if (!string.IsNullOrWhiteSpace(signal) &&
                    !PlaybackQualitySignalCatalog.IsReportSignal(signal))
                {
                    AddUnique(signals, signal);
                }
            }
        }
    }

    private static void AddLifecyclePresentSignals(
        List<string> signals,
        JsonElement reportElement)
    {
        if (reportElement.ValueKind != JsonValueKind.Object ||
            !TryGetPropertyIgnoreCase(reportElement, "lifecycle", out var lifecycle) ||
            lifecycle.ValueKind != JsonValueKind.Object ||
            !TryGetPropertyIgnoreCase(lifecycle, "events", out var events) ||
            events.ValueKind != JsonValueKind.Array)
        {
            return;
        }

        foreach (var item in events.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object ||
                !TryGetPropertyIgnoreCase(item, "operation", out var operationElement) ||
                operationElement.ValueKind != JsonValueKind.String)
            {
                continue;
            }

            var operation = operationElement.GetString();
            if (!string.IsNullOrWhiteSpace(operation))
            {
                AddUnique(signals, "lifecycle." + operation);
            }

            if (TryGetPropertyIgnoreCase(item, "status", out var statusElement) &&
                statusElement.ValueKind == JsonValueKind.String)
            {
                var status = statusElement.GetString();
                if (string.Equals(status, "error", StringComparison.Ordinal) ||
                    string.Equals(status, "failed", StringComparison.Ordinal))
                {
                    AddUnique(signals, "lifecycle.error");
                }

                if (string.Equals(status, "skip", StringComparison.Ordinal) ||
                    string.Equals(status, "skipped", StringComparison.Ordinal))
                {
                    AddUnique(signals, "lifecycle.skip");
                }
            }
        }
    }

    private static void AddTrackPresentSignals(
        List<string> signals,
        JsonElement reportElement)
    {
        if (reportElement.ValueKind != JsonValueKind.Object ||
            !TryGetPropertyIgnoreCase(reportElement, "tracks", out var tracks) ||
            tracks.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        AddTrackCollectionPresentSignals(signals, tracks, "video", "tracks.video");
        AddTrackCollectionPresentSignals(signals, tracks, "audio", "tracks.audio");
        AddTrackCollectionPresentSignals(signals, tracks, "subtitles", "tracks.subtitles");
    }

    private static void AddTrackCollectionPresentSignals(
        List<string> signals,
        JsonElement tracks,
        string collectionName,
        string signalPrefix)
    {
        if (!TryGetPropertyIgnoreCase(tracks, collectionName, out var collection) ||
            collection.ValueKind != JsonValueKind.Array)
        {
            return;
        }

        foreach (var item in collection.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            AddTrackPropertyPresentSignal(signals, item, "index", signalPrefix + ".index");
            AddTrackPropertyPresentSignal(signals, item, "codec", signalPrefix + ".codec");
            AddTrackPropertyPresentSignal(signals, item, "language", signalPrefix + ".language");
            AddTrackPropertyPresentSignal(signals, item, "channelLayout", signalPrefix + ".channelLayout");
            AddTrackPropertyPresentSignal(signals, item, "displayTitle", signalPrefix + ".displayTitle");
            AddTrackPropertyPresentSignal(signals, item, "isExternal", signalPrefix + ".isExternal");
            AddTrackPropertyPresentSignal(signals, item, "isDefault", signalPrefix + ".isDefault");
            AddTrackPropertyPresentSignal(signals, item, "isForced", signalPrefix + ".isForced");
            AddTrackPropertyPresentSignal(signals, item, "realFrameRate", signalPrefix + ".realFrameRate");
            AddTrackPropertyPresentSignal(signals, item, "averageFrameRate", signalPrefix + ".averageFrameRate");
        }
    }

    private static void AddTrackPropertyPresentSignal(
        List<string> signals,
        JsonElement track,
        string propertyName,
        string signal)
    {
        if (TryGetPropertyIgnoreCase(track, propertyName, out _))
        {
            AddUnique(signals, signal);
        }
    }

    private static void AddNestedPresentSignal(
        List<string> signals,
        JsonElement reportElement,
        string sectionName,
        string propertyName,
        string signal)
    {
        var path = string.IsNullOrWhiteSpace(sectionName)
            ? propertyName
            : sectionName + "." + propertyName;
        if (!HasNestedProperty(reportElement, path.Split('.'), index: 0))
        {
            return;
        }

        AddUnique(signals, signal);
    }

    private static bool HasNestedProperty(
        JsonElement element,
        string[] path,
        int index)
    {
        if (index >= path.Length)
        {
            return true;
        }

        if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in element.EnumerateArray())
            {
                if (HasNestedProperty(item, path, index))
                {
                    return true;
                }
            }

            return false;
        }

        if (element.ValueKind != JsonValueKind.Object ||
            !TryGetPropertyIgnoreCase(element, path[index], out var next))
        {
            return false;
        }

        return HasNestedProperty(next, path, index + 1);
    }

    private static void WriteJson<T>(T value, string outputPath)
    {
        var json = JsonSerializer.Serialize(value, JsonOptions);
        if (string.IsNullOrWhiteSpace(outputPath))
        {
            Console.Out.WriteLine(json);
            return;
        }

        var directory = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrWhiteSpace(directory))
        {
            Directory.CreateDirectory(directory);
        }

        File.WriteAllText(outputPath, json);
    }

    private static MaterializedBaselineReportSet MaterializeBaselineReportSet(
        PlaybackQualityReferenceManifestValidation validation,
        MaterializeBaselineReportSetOptions options)
    {
        var output = new MaterializedBaselineReportSet
        {
            ReportsDirectory = options.ReportsDirectory,
            ManifestValidation = validation,
            Environment = CreateBaselineEnvironment(options)
        };
        AddUnique(
            output.Limitations,
            "source-only: playback execution was not run by this command");
        AddUnique(
            output.Limitations,
            "source-only: display, timing, buffering, sync, startup, and seek telemetry may be missing");

        if (!validation.IsValid)
        {
            return output;
        }

        Directory.CreateDirectory(options.ReportsDirectory);
        foreach (var referenceCase in validation.Cases)
        {
            var reportRelativePath = GetRunIdComparisonRelativePath(referenceCase.CaseId);
            var reportPath = Path.Combine(options.ReportsDirectory, reportRelativePath);
            var request = PlaybackQualityReferenceCaseReportRequestFactory.CreateRequest(
                referenceCase,
                CreateSourceOnlyDescriptor(referenceCase));
            request.Environment = output.Environment;
            request.RuntimeMetrics =
                PlaybackQualityRuntimeMetricsFactory.Unavailable("source-only");

            var result = HasPurpose(referenceCase, "error-handling")
                ? PlaybackQualityRuntimeEvidenceCollector.ComposeErrorRunResult(
                    referenceCase,
                    new PlaybackQualityError
                    {
                        Code = "source-only.error-case",
                        Message = "Source-only materialization does not open playback; this synthetic error keeps error-handling cases in the first-class error report shape.",
                        Operation = "materialize-baseline",
                        FailureClass = "insufficient instrumentation",
                        FailureArea = "error-handling",
                        IsTerminal = true,
                        IsRetriable = false
                    },
                    output.Environment)
                : PlaybackQualityReportComposer.Compose(request);
            AddUnique(
                result.Report.Limitations,
                "source-only: playback execution was not run by this command");
            AddUnique(
                result.ModelAnalysis.Limitations,
                "source-only: playback execution was not run by this command");
            WriteJson(result, reportPath);
            output.Cases.Add(CreateMaterializedBaselineCase(
                referenceCase,
                reportRelativePath,
                reportPath,
                result));
        }

        output.CaseCount = output.Cases.Count;
        return output;
    }

    private static bool HasPurpose(
        PlaybackQualityReferenceCase referenceCase,
        string purpose)
    {
        return referenceCase.Purpose.Any(item =>
            string.Equals(item, purpose, StringComparison.OrdinalIgnoreCase));
    }

    private static MaterializedBaselineReportSet MaterializeCoreProbeReportSet(
        PlaybackQualityReferenceManifestValidation validation,
        MaterializeBaselineReportSetOptions options)
    {
        var output = new MaterializedBaselineReportSet
        {
            ReportsDirectory = options.ReportsDirectory,
            ManifestValidation = validation,
            Environment = CreateCoreProbeEnvironment(options)
        };
        AddUnique(
            output.Limitations,
            "core-probe: PlaybackOrchestrator lifecycle was executed with an in-process diagnostic backend");
        AddUnique(
            output.Limitations,
            "core-probe: native playback graph, decoder, renderer, network I/O, and HDMI output were not opened");
        AddUnique(
            output.Limitations,
            "core-probe: startup, display, timing, buffering, and A/V sync values are deterministic probe telemetry");

        if (!validation.IsValid)
        {
            return output;
        }

        Directory.CreateDirectory(options.ReportsDirectory);
        foreach (var referenceCase in validation.Cases)
        {
            var reportRelativePath = GetRunIdComparisonRelativePath(referenceCase.CaseId);
            var reportPath = Path.Combine(options.ReportsDirectory, reportRelativePath);
            var result = PlaybackQualityOrchestratorProbe
                .RunAsync(referenceCase, output.Environment)
                .GetAwaiter()
                .GetResult();
            WriteJson(result, reportPath);
            output.Cases.Add(CreateMaterializedBaselineCase(
                referenceCase,
                reportRelativePath,
                reportPath,
                result));
        }

        output.CaseCount = output.Cases.Count;
        return output;
    }

    private static MaterializedBaselineReportSet MaterializeNativeHarnessReportSet(
        PlaybackQualityReferenceManifestValidation validation,
        MaterializeBaselineReportSetOptions options)
    {
        var output = new MaterializedBaselineReportSet
        {
            ReportsDirectory = options.ReportsDirectory,
            ManifestValidation = validation,
            Environment = CreateNativeHarnessEnvironment(options)
        };
        var hasCapturedReportsDirectory =
            !string.IsNullOrWhiteSpace(options.CapturedReportsDirectory);
        if (hasCapturedReportsDirectory)
        {
            AddUnique(
                output.Limitations,
                "native-harness: imported captured playback evidence; CLI did not open native playback graph");
        }
        else
        {
            AddUnique(
                output.Limitations,
                "native-harness: native playback graph was not opened by this command");
            AddUnique(
                output.Limitations,
                "native-harness: report is a standard skip envelope for the missing real native collector");
        }

        if (!validation.IsValid)
        {
            return output;
        }

        Directory.CreateDirectory(options.ReportsDirectory);
        foreach (var referenceCase in validation.Cases)
        {
            var reportRelativePath = GetRunIdComparisonRelativePath(referenceCase.CaseId);
            var reportPath = Path.Combine(options.ReportsDirectory, reportRelativePath);
            PlaybackQualityRunResult result;
            if (hasCapturedReportsDirectory &&
                TryReadCapturedNativeHarnessRunResult(
                    options,
                    referenceCase,
                    reportRelativePath,
                    out var capturedResult))
            {
                result = capturedResult;
                AddNativeHarnessImportedLimitations(result);
            }
            else
            {
                result = PlaybackQualityRuntimeEvidenceCollector.ComposeSkipRunResult(
                    referenceCase,
                    CreateNativeHarnessSkip(hasCapturedReportsDirectory),
                    output.Environment);
                if (hasCapturedReportsDirectory)
                {
                    AddNativeHarnessImportedLimitations(result);
                }
                else
                {
                    AddNativeHarnessSkipLimitations(result);
                }
            }

            WriteJson(result, reportPath);
            output.Cases.Add(CreateMaterializedBaselineCase(
                referenceCase,
                reportRelativePath,
                reportPath,
                result));
        }

        output.CaseCount = output.Cases.Count;
        return output;
    }

    private static bool TryReadCapturedNativeHarnessRunResult(
        MaterializeBaselineReportSetOptions options,
        PlaybackQualityReferenceCase referenceCase,
        string reportRelativePath,
        out PlaybackQualityRunResult result)
    {
        var capturedPath = Path.Combine(
            options.CapturedReportsDirectory,
            reportRelativePath);
        if (!File.Exists(capturedPath))
        {
            result = null!;
            return false;
        }

        var envelope = ReadPlaybackQualityReportEnvelope(
            capturedPath,
            reportRelativePath);
        envelope.Report.RunId = referenceCase.CaseId ?? envelope.Report.RunId;
        envelope.Report.Expected = referenceCase.Expected ?? new PlaybackQualityExpected();
        envelope.Report.Environment = MergeImportedNativeHarnessEnvironment(
            envelope.Report.Environment,
            options);
        EvaluateReportWithCurrentRules(envelope.Report);

        var normalizedEnvelope = new PlaybackQualityReportEnvelope(
            reportRelativePath,
            envelope.Report,
            null,
            CreateCaseMetadata(referenceCase),
            envelope.PresentSignals,
            envelope.HasSignalPresenceEvidence);
        result = new PlaybackQualityRunResult(
            normalizedEnvelope.Report,
            AnalyzeReport(normalizedEnvelope),
            normalizedEnvelope.CaseMetadata);
        return true;
    }

    private static void EvaluateReportWithCurrentRules(
        PlaybackQualityReport report)
    {
        if (report.Expected == null ||
            string.Equals(report.Result, "skip", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(report.Result, "error", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        PlaybackQualityEvaluator.Evaluate(report);
    }

    private static PlaybackQualityEnvironment MergeImportedNativeHarnessEnvironment(
        PlaybackQualityEnvironment captured,
        MaterializeBaselineReportSetOptions options)
    {
        return new PlaybackQualityEnvironment
        {
            CollectorVersion = !string.IsNullOrWhiteSpace(options.CollectorVersion)
                ? options.CollectorVersion
                : captured.CollectorVersion,
            PlayerCoreVersion = !string.IsNullOrWhiteSpace(options.PlayerCoreVersion)
                ? options.PlayerCoreVersion
                : captured.PlayerCoreVersion,
            SourceRevision = !string.IsNullOrWhiteSpace(options.SourceRevision)
                ? options.SourceRevision
                : captured.SourceRevision,
            BuildConfiguration = !string.IsNullOrWhiteSpace(options.BuildConfiguration)
                ? options.BuildConfiguration
                : captured.BuildConfiguration
        };
    }

    private static PlaybackQualityCaseMetadata CreateCaseMetadata(
        PlaybackQualityReferenceCase referenceCase)
    {
        return new PlaybackQualityCaseMetadata
        {
            CaseId = referenceCase.CaseId ?? "",
            Category = string.IsNullOrWhiteSpace(referenceCase.Category)
                ? "stable"
                : referenceCase.Category,
            Severity = string.IsNullOrWhiteSpace(referenceCase.Severity)
                ? "medium"
                : referenceCase.Severity,
            Stability = string.IsNullOrWhiteSpace(referenceCase.Stability)
                ? "stable"
                : referenceCase.Stability
        };
    }

    private static PlaybackQualitySkip CreateNativeHarnessSkip(
        bool hasCapturedReportsDirectory)
    {
        if (hasCapturedReportsDirectory)
        {
            return new PlaybackQualitySkip
            {
                Code = "native-harness.capture-missing",
                Reason = "Native harness captured report was not found for this manifest case.",
                Operation = "materialize-native-harness-import",
                FailureClass = "insufficient instrumentation",
                FailureArea = "evidence-collection",
                IsExpected = false,
                IsRetriable = true
            };
        }

        return new PlaybackQualitySkip
        {
            Code = "native-harness.not-implemented",
            Reason = "Native playback harness is not implemented in this software-only evaluator yet.",
            Operation = "materialize-native-harness",
            FailureClass = "insufficient instrumentation",
            FailureArea = "evidence-collection",
            IsExpected = true,
            IsRetriable = true
        };
    }

    private static void AddNativeHarnessImportedLimitations(
        PlaybackQualityRunResult result)
    {
        AddUnique(
            result.Report.Limitations,
            "native-harness: imported captured playback evidence; CLI did not open native playback graph");
        AddUnique(
            result.ModelAnalysis.Limitations,
            "native-harness: imported captured playback evidence; CLI did not open native playback graph");
    }

    private static void AddNativeHarnessSkipLimitations(
        PlaybackQualityRunResult result)
    {
        AddUnique(
            result.Report.Limitations,
            "native-harness: native playback graph was not opened by this command");
        AddUnique(
            result.Report.Limitations,
            "native-harness: report is a standard skip envelope for the missing real native collector");
        AddUnique(
            result.ModelAnalysis.Limitations,
            "native-harness: native playback graph was not opened by this command");
        AddUnique(
            result.ModelAnalysis.Limitations,
            "native-harness: report is a standard skip envelope for the missing real native collector");
    }

    private static PlaybackQualityEnvironment CreateBaselineEnvironment(
        MaterializeBaselineReportSetOptions options)
    {
        return new PlaybackQualityEnvironment
        {
            CollectorVersion = string.IsNullOrWhiteSpace(options.CollectorVersion)
                ? "materialize-baseline-report-set-v1"
                : options.CollectorVersion,
            PlayerCoreVersion = options.PlayerCoreVersion,
            SourceRevision = options.SourceRevision,
            BuildConfiguration = options.BuildConfiguration
        };
    }

    private static PlaybackQualityEnvironment CreateCoreProbeEnvironment(
        MaterializeBaselineReportSetOptions options)
    {
        return new PlaybackQualityEnvironment
        {
            CollectorVersion = string.IsNullOrWhiteSpace(options.CollectorVersion)
                ? "materialize-core-probe-report-set-v1"
                : options.CollectorVersion,
            PlayerCoreVersion = options.PlayerCoreVersion,
            SourceRevision = options.SourceRevision,
            BuildConfiguration = options.BuildConfiguration
        };
    }

    private static PlaybackQualityEnvironment CreateNativeHarnessEnvironment(
        MaterializeBaselineReportSetOptions options)
    {
        return new PlaybackQualityEnvironment
        {
            CollectorVersion = string.IsNullOrWhiteSpace(options.CollectorVersion)
                ? "materialize-native-harness-report-set-v1"
                : options.CollectorVersion,
            PlayerCoreVersion = options.PlayerCoreVersion,
            SourceRevision = options.SourceRevision,
            BuildConfiguration = options.BuildConfiguration
        };
    }

    private static MaterializedBaselineReportCase CreateMaterializedBaselineCase(
        PlaybackQualityReferenceCase referenceCase,
        string reportRelativePath,
        string reportPath,
        PlaybackQualityRunResult result)
    {
        var item = new MaterializedBaselineReportCase
        {
            CaseId = referenceCase.CaseId,
            Category = referenceCase.Category,
            Severity = referenceCase.Severity,
            Stability = referenceCase.Stability,
            Status = result.Report.Result,
            ReportRelativePath = reportRelativePath,
            ReportPath = reportPath,
            PrimaryFailureArea = result.ModelAnalysis.PrimaryFailureArea
        };
        CopyValues(result.ModelAnalysis.FailureAreas, item.FailureAreas);
        CopyValues(result.ModelAnalysis.FailureClasses, item.FailureClasses);
        CopyValues(result.ModelAnalysis.EvidenceSignals, item.EvidenceSignals);
        CopyValues(result.ModelAnalysis.MissingEvidence, item.MissingEvidence);
        CopyValues(result.ModelAnalysis.OptimizationGate.Blockers, item.Blockers);
        return item;
    }

    private static PlaybackDescriptor CreateSourceOnlyDescriptor(
        PlaybackQualityReferenceCase referenceCase)
    {
        var expected = referenceCase.Expected ?? new PlaybackQualityExpected();
        var mediaSource = new EmbyMediaSource
        {
            Id = string.IsNullOrWhiteSpace(referenceCase.MediaSourceId)
                ? referenceCase.CaseId
                : referenceCase.MediaSourceId,
            DirectStreamUrl = referenceCase.Uri,
            Width = expected.Width,
            Height = expected.Height,
            VideoFrameRate = expected.FrameRate,
            HdrProfile = CreateHdrPlaybackProfile(expected)
        };
        mediaSource.Streams.Add(new EmbyMediaStream
        {
            Kind = EmbyStreamKind.Video,
            Codec = expected.Codec,
            Index = 0,
            VideoRange = expected.VideoRange,
            ColorPrimaries = expected.ColorPrimaries,
            ColorTransfer = expected.ColorTransfer,
            ColorSpace = expected.ColorSpace,
            RealFrameRate = expected.FrameRate,
            AverageFrameRate = expected.FrameRate,
            IsDefault = true,
            IsForced = false
        });
        mediaSource.Streams.Add(new EmbyMediaStream
        {
            Kind = EmbyStreamKind.Audio,
            Codec = "unknown",
            Index = 1,
            IsDefault = true,
            IsForced = false
        });

        var subtitleStreamIndex = ShouldIncludeSourceOnlySubtitleTrack(referenceCase)
            ? 2
            : (int?)null;
        if (subtitleStreamIndex.HasValue)
        {
            mediaSource.Streams.Add(new EmbyMediaStream
            {
                Kind = EmbyStreamKind.Subtitle,
                Codec = "unknown",
                Index = subtitleStreamIndex.Value,
                IsDefault = false,
                IsForced = false
            });
        }

        return new PlaybackDescriptor(
            string.IsNullOrWhiteSpace(referenceCase.ItemId)
                ? referenceCase.CaseId
                : referenceCase.ItemId,
            mediaSource,
            new[] { mediaSource },
            referenceCase.StartPositionTicks,
            audioStreamIndex: 1,
            subtitleStreamIndex: null);
    }

    private static bool ShouldIncludeSourceOnlySubtitleTrack(
        PlaybackQualityReferenceCase referenceCase)
    {
        return referenceCase.Purpose.Contains("subtitles");
    }

    private static HdrPlaybackProfile CreateHdrPlaybackProfile(PlaybackQualityExpected expected)
    {
        var profile = new HdrPlaybackProfile
        {
            Kind = ParseHdrPlaybackKind(expected.HdrKind),
            Codec = expected.Codec,
            IsDolbyVision = expected.IsDolbyVision == true,
            DolbyVisionProfile = expected.DolbyVisionProfile,
            DolbyVisionCompatibilityId = expected.DolbyVisionCompatibilityId,
            HasHdr10BaseLayer = expected.HasHdr10BaseLayer == true,
            HasHlgBaseLayer = expected.HasHlgBaseLayer == true
        };
        return profile;
    }

    private static HdrPlaybackKind ParseHdrPlaybackKind(string hdrKind)
    {
        if (string.Equals(hdrKind, "Hdr10", StringComparison.Ordinal))
        {
            return HdrPlaybackKind.Hdr10;
        }

        if (string.Equals(hdrKind, "Hlg", StringComparison.Ordinal))
        {
            return HdrPlaybackKind.Hlg;
        }

        if (string.Equals(hdrKind, "DolbyVisionWithHdr10Fallback", StringComparison.Ordinal))
        {
            return HdrPlaybackKind.DolbyVisionWithHdr10Fallback;
        }

        if (string.Equals(hdrKind, "DolbyVisionWithHlgFallback", StringComparison.Ordinal))
        {
            return HdrPlaybackKind.DolbyVisionWithHlgFallback;
        }

        if (string.Equals(hdrKind, "DolbyVisionUnsupported", StringComparison.Ordinal))
        {
            return HdrPlaybackKind.DolbyVisionUnsupported;
        }

        if (string.Equals(hdrKind, "UnknownHdr", StringComparison.Ordinal))
        {
            return HdrPlaybackKind.UnknownHdr;
        }

        return HdrPlaybackKind.Sdr;
    }

    private static PlaybackQualityRunPlan CreateRunPlan(
        PlaybackQualityReferenceManifestValidation validation,
        PlanRunsOptions options)
    {
        var plan = new PlaybackQualityRunPlan
        {
            DurationSeconds = options.DurationSeconds,
            SourceRevision = options.SourceRevision,
            ReportsDirectory = options.ReportsDirectory,
            ManifestValidation = validation,
            Filters = CreateRunPlanFilters(options)
        };
        AddUnique(
            plan.EvidenceRequirements,
            "capture one PlaybackQualityRunResult envelope per planned case");
        AddUnique(
            plan.EvidenceRequirements,
            "capture environment.playerCoreVersion and environment.sourceRevision for every report");
        AddUnique(
            plan.EvidenceRequirements,
            "write each report to reportPath using runId as the comparison key");
        AddUnique(
            plan.EvidenceRequirements,
            "run validate-report-set before compare-suite or evaluate-candidate");
        AddUnique(
            plan.EvidenceRequirements,
            "capture every requiredSignals entry or let analyze-report classify it as missing evidence");

        if (!validation.IsValid)
        {
            return plan;
        }

        foreach (var referenceCase in validation.Cases)
        {
            if (!MatchesRunPlanFilters(referenceCase, options))
            {
                continue;
            }

            var relativePath = GetRunIdComparisonRelativePath(referenceCase.CaseId);
            var hasEmbyItem = !string.IsNullOrWhiteSpace(referenceCase.ItemId);
            var hasDirectStreamUri = IsDirectStreamRunUri(referenceCase.Uri);
            var planCase = new PlaybackQualityRunPlanCase
            {
                CaseId = referenceCase.CaseId,
                Category = referenceCase.Category,
                Severity = referenceCase.Severity,
                Stability = referenceCase.Stability,
                RunId = referenceCase.CaseId,
                Scenario = referenceCase.ExecutionRequirement.Scenario,
                SourceUri = referenceCase.Uri,
                Tier = referenceCase.Tier,
                DurationSeconds = options.DurationSeconds,
                PauseSeconds = referenceCase.PauseSeconds,
                SourceRevision = options.SourceRevision,
                CaptureMode = hasEmbyItem ? "emby-item" : "direct-uri",
                ReportRelativePath = relativePath,
                ReportPath = string.IsNullOrWhiteSpace(options.ReportsDirectory)
                    ? relativePath
                    : Path.Combine(options.ReportsDirectory, relativePath),
                Expected = CloneExpected(referenceCase.Expected)
            };

            if (hasEmbyItem || hasDirectStreamUri)
            {
                planCase.DevCommand = CreateQualityRunCommand(
                    referenceCase,
                    options.DurationSeconds,
                    options.SourceRevision);
            }

            foreach (var purpose in referenceCase.Purpose)
            {
                AddUnique(planCase.Purpose, purpose);
            }

            foreach (var signal in PlaybackQualityRequiredSignalPolicy.CreateRequiredSignals(referenceCase))
            {
                AddUnique(planCase.RequiredSignals, signal);
            }

            plan.Cases.Add(planCase);
        }

        plan.CaseCount = plan.Cases.Count;
        return plan;
    }

    private static PlaybackQualityRunPlanFilters CreateRunPlanFilters(
        PlanRunsOptions options)
    {
        var filters = new PlaybackQualityRunPlanFilters
        {
            MaxTier = options.MaxTier
        };
        CopyValues(options.Purposes, filters.Purposes);
        return filters;
    }

    private static bool MatchesRunPlanFilters(
        PlaybackQualityReferenceCase referenceCase,
        PlanRunsOptions options)
    {
        if (options.MaxTier.HasValue && referenceCase.Tier > options.MaxTier.Value)
        {
            return false;
        }

        if (options.Purposes.Count == 0)
        {
            return true;
        }

        foreach (var purpose in referenceCase.Purpose)
        {
            foreach (var requestedPurpose in options.Purposes)
            {
                if (string.Equals(purpose, requestedPurpose, StringComparison.Ordinal))
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static bool IsDirectStreamRunUri(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var parsed))
        {
            return false;
        }

        return string.Equals(parsed.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(parsed.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);
    }

    private static DevelopmentNavigationCommand CreateQualityRunCommand(
        PlaybackQualityReferenceCase referenceCase,
        int durationSeconds,
        string sourceRevision)
    {
        return new DevelopmentNavigationCommand
        {
            Route = "quality-run",
            ItemId = referenceCase.ItemId,
            MediaSourceId = referenceCase.MediaSourceId,
            StreamUrl = string.IsNullOrWhiteSpace(referenceCase.ItemId) ? referenceCase.Uri : "",
            StartPositionTicks = Math.Max(0, referenceCase.StartPositionTicks),
            SeekTargetPositionTicks = referenceCase.SeekTargetPositionTicks,
            ForceSdrOutput = referenceCase.ForceSdrOutput,
            RunId = referenceCase.CaseId,
            Scenario = referenceCase.ExecutionRequirement.Scenario,
            DurationSeconds = durationSeconds,
            PauseSeconds = referenceCase.PauseSeconds,
            SourceLocator = referenceCase.Uri,
            SourceRevision = sourceRevision,
            Expected = CloneExpected(referenceCase.Expected)
        };
    }

    private static PlaybackQualityExpected CloneExpected(PlaybackQualityExpected source)
    {
        if (source == null)
        {
            return new PlaybackQualityExpected();
        }

        return new PlaybackQualityExpected
        {
            Codec = source.Codec,
            Width = source.Width,
            Height = source.Height,
            FrameRate = source.FrameRate,
            HdrKind = source.HdrKind,
            VideoRange = source.VideoRange,
            ColorPrimaries = source.ColorPrimaries,
            ColorTransfer = source.ColorTransfer,
            ColorSpace = source.ColorSpace,
            HdrPlaybackStrategy = source.HdrPlaybackStrategy,
            IsHdr = source.IsHdr,
            IsDirectPlayable = source.IsDirectPlayable,
            IsDolbyVision = source.IsDolbyVision,
            DolbyVisionProfile = source.DolbyVisionProfile,
            DolbyVisionCompatibilityId = source.DolbyVisionCompatibilityId,
            HasHdr10BaseLayer = source.HasHdr10BaseLayer,
            HasHlgBaseLayer = source.HasHlgBaseLayer,
            HdrOutput = source.HdrOutput,
            DxgiInput = source.DxgiInput,
            DxgiOutput = source.DxgiOutput,
            SdrDisplayFallback = CloneColorExpected(source.SdrDisplayFallback),
            MaxStartupDurationMs = source.MaxStartupDurationMs,
            MaxInteractionRecoveryDurationMs = source.MaxInteractionRecoveryDurationMs,
            MinRenderedVideoFrames = source.MinRenderedVideoFrames,
            MaxDroppedFrames = source.MaxDroppedFrames,
            MaxFrameGapMs = source.MaxFrameGapMs,
            MaxRenderIntervalMsP95 = source.MaxRenderIntervalMsP95,
            MaxRenderIntervalMsP99 = source.MaxRenderIntervalMsP99,
            MaxAudioVideoDriftMsP95 = source.MaxAudioVideoDriftMsP95,
            MaxSeekPositionErrorMs = source.MaxSeekPositionErrorMs,
            MaxSeekRecoveryDurationMs = source.MaxSeekRecoveryDurationMs,
            MaxVideoStarvedPasses = source.MaxVideoStarvedPasses,
            MaxAudioStarvedPasses = source.MaxAudioStarvedPasses,
            RequireValidatedConversion = source.RequireValidatedConversion,
            RequireMatchedDisplayRefreshRate = source.RequireMatchedDisplayRefreshRate
        };
    }

    private static PlaybackQualityColorExpected? CloneColorExpected(
        PlaybackQualityColorExpected? source)
    {
        if (source == null)
        {
            return null;
        }

        var clone = new PlaybackQualityColorExpected
        {
            HdrOutput = source.HdrOutput,
            DxgiOutput = source.DxgiOutput,
            IsTenBitSwapChain = source.IsTenBitSwapChain,
            RequireValidatedConversion = source.RequireValidatedConversion,
            RequiredConversionStatus = source.RequiredConversionStatus
        };
        clone.DxgiInputAnyOf.AddRange(source.DxgiInputAnyOf);
        return clone;
    }

    private static CandidateEvaluationGate CreateManifestGate(
        PlaybackQualityReferenceManifestValidation validation)
    {
        var gate = new CandidateEvaluationGate
        {
            Name = "manifest",
            Status = validation.IsValid ? "pass" : "blocked",
            Action = validation.IsValid ? "continue" : "fix-manifest",
            Summary = validation.IsValid
                ? "reference manifest is valid"
                : "reference manifest is invalid"
        };

        if (!validation.IsValid)
        {
            AddUnique(gate.Blockers, "manifest.invalid");
            foreach (var error in validation.Errors)
            {
                AddUnique(gate.Signals, error.Signal);
                AddUnique(gate.CaseIds, error.CaseId);
            }

            MarkWeakGateConfidence(
                gate,
                "manifest validation failed before comparison evidence was usable");
        }

        return gate;
    }

    private static CandidateEvaluationGate CreateManifestCoverageGate(
        PlaybackQualityReferenceManifestCoverage coverage,
        string evaluationScope)
    {
        if (coverage == null)
        {
            coverage = new PlaybackQualityReferenceManifestCoverage();
        }

        var isFocused = string.Equals(evaluationScope, "focused", StringComparison.Ordinal);
        var isReady = coverage.Status == "ready" && coverage.IsCoreEvaluationReady;
        var gate = new CandidateEvaluationGate
        {
            Name = "manifest-coverage",
            Status = isReady || isFocused ? "pass" : "blocked",
            Action = isReady || isFocused ? "continue" : "collect-comparable-evidence",
            Summary = isReady
                ? "reference corpus covers playback Core evaluation purposes"
                : isFocused
                    ? "focused evaluation covers only the supplied manifest and does not claim corpus readiness"
                : "reference corpus is missing playback Core evaluation purposes"
        };

        if (isReady)
        {
            CopyValues(coverage.CoveredPurposes, gate.Signals);
            return gate;
        }

        if (isFocused)
        {
            CopyValues(coverage.CoveredPurposes, gate.Signals);
            AddUnique(
                gate.SuggestedNextActions,
                "Use corpus scope before making broad playback Core readiness claims.");
            return gate;
        }

        AddUnique(gate.Blockers, "manifest-coverage.incomplete");
        AddUnique(gate.SuggestedNextActions, coverage.SuggestedNextAction);
        PlaybackQualityCodeTargetCatalog.AddForFailureArea(
            gate.CodeTargets,
            "evidence-collection");
        foreach (var purpose in coverage.MissingPurposes)
        {
            AddUnique(gate.Signals, purpose);
        }

        MarkWeakGateConfidence(
            gate,
            "manifest coverage is incomplete before comparison evidence is usable");
        return gate;
    }

    private static CandidateEvaluationGate CreateReportSetGate(
        string name,
        string blocker,
        PlaybackQualityReferenceReportSetValidation validation)
    {
        var gate = new CandidateEvaluationGate
        {
            Name = name,
            Status = validation.IsValid ? "pass" : "blocked",
            Action = validation.IsValid ? "continue" : "fix-" + name,
            Summary = validation.IsValid
                ? name + " matches reference manifest"
                : name + " does not match reference manifest"
        };

        if (!validation.IsValid)
        {
            AddUnique(gate.Blockers, blocker);
            foreach (var error in validation.Errors)
            {
                AddUnique(gate.Signals, error.Signal);
                AddUnique(gate.CaseIds, error.CaseId);
                CopyValues(error.CodeTargets, gate.CodeTargets);
                AddUnique(gate.SuggestedNextActions, error.SuggestedNextAction);
            }

            if (gate.CodeTargets.Count == 0)
            {
                PlaybackQualityCodeTargetCatalog.AddForFailureArea(
                    gate.CodeTargets,
                    "evidence-collection");
            }

            MarkWeakGateConfidence(
                gate,
                name + " validation failed before comparison evidence was usable");
        }

        return gate;
    }

    private static CandidateEvaluationGate CreateReportAnalysisGate(
        string name,
        ReportAnalysisSummary summary)
    {
        var label = name.Replace("-", " ", StringComparison.Ordinal);
        var gate = new CandidateEvaluationGate
        {
            Name = name,
            Status = "pass",
            Action = "continue",
            Summary = label + " has no optimization blockers"
        };

        var hasActionableCoreTarget = HasActionableCoreTarget(summary);
        var hasOnlyIsolatedNonCoreBlockers = HasOnlyIsolatedNonCoreBlockers(summary);
        if (summary.BlockedReportCount > 0 &&
            PlaybackQualityCandidateEvidenceGatePolicy.CanContinueReportAnalysis(
                summary.BlockedReportCount,
                hasActionableCoreTarget,
                hasOnlyIsolatedNonCoreBlockers))
        {
            gate.Summary = label + " has isolated non-Core blockers and actionable playback Core targets";
            CopyValues(summary.Signals, gate.Signals);
            CopyValues(summary.TargetFailureAreas, gate.TargetFailureAreas);
            CopyValues(summary.TargetCaseIds, gate.TargetCaseIds);
            CopyValues(summary.CodeTargets, gate.CodeTargets);
            CopyValues(summary.SuggestedNextActions, gate.SuggestedNextActions);
            return gate;
        }

        foreach (var item in summary.Cases)
        {
            if (!item.IsBlocked)
            {
                continue;
            }

            gate.Status = "blocked";
            gate.Action = "fix-" + name;
            gate.Summary = label + " has optimization blockers";
            foreach (var blocker in item.Blockers)
            {
                AddUnique(gate.Blockers, blocker);
            }

            foreach (var signal in item.Signals)
            {
                AddUnique(gate.Signals, signal);
            }

            foreach (var area in item.FailureAreas)
            {
                AddUnique(gate.FailureAreas, area);
            }

            foreach (var area in item.TargetFailureAreas)
            {
                AddUnique(gate.TargetFailureAreas, area);
            }

            CopyValues(item.CodeTargets, gate.CodeTargets);
            CopyValues(item.SuggestedNextActions, gate.SuggestedNextActions);
            AddUnique(gate.CaseIds, item.CaseId);
            AddUnique(gate.TargetCaseIds, item.CaseId);
        }

        if (gate.Status == "blocked" && gate.CodeTargets.Count == 0)
        {
            PlaybackQualityCodeTargetCatalog.AddForFailureArea(
                gate.CodeTargets,
                "evidence-collection");
        }

        if (gate.Status == "blocked")
        {
            MarkWeakGateConfidence(
                gate,
                label + " blocked playback Core optimization evidence");
        }

        if (summary.AnalyzedReportCount == 0)
        {
            gate.Summary =
                label + " is unavailable; continuing with report-set and suite evidence";
        }

        return gate;
    }

    private static CandidateEvaluationGate CreatePlaybackEvidenceGate(
        string name,
        ReportAnalysisSummary summary)
    {
        var label = name.Replace("-", " ", StringComparison.Ordinal);
        var hasNativePlaybackEvidence =
            summary.PlaybackEvidence.CanEvaluateNativePlayback;
        var gate = new CandidateEvaluationGate
        {
            Name = name,
            Status = hasNativePlaybackEvidence ? "pass" : "blocked",
            Action = hasNativePlaybackEvidence
                ? "continue"
                : "collect-comparable-evidence",
            Summary = hasNativePlaybackEvidence
                ? label + " has native/App software playback evidence"
                : label + " lacks native/App software playback evidence"
        };

        CopyValues(summary.EvidenceSources, gate.Signals);
        CopyValues(summary.Limitations, gate.SuggestedNextActions);
        CopyValues(summary.PlaybackEvidence.Reasons, gate.SuggestedNextActions);

        if (gate.Status == "blocked")
        {
            AddUnique(gate.Blockers, name + ".insufficient");
            PlaybackQualityCodeTargetCatalog.AddForFailureArea(
                gate.CodeTargets,
                "evidence-collection");
            MarkWeakGateConfidence(
                gate,
                label + " is not sufficient for native playback candidate comparison");
        }

        return gate;
    }

    private static ReportAnalysisSummary CreateReportAnalysisSummary(
        List<PlaybackQualityReportEnvelope> envelopes)
    {
        var summary = new ReportAnalysisSummary
        {
            TotalReportCount = envelopes.Count
        };

        foreach (var envelope in envelopes)
        {
            var item = new ReportAnalysisCase
            {
                CaseId = GetReportEnvelopeCaseId(envelope),
                HasModelAnalysis = envelope.ModelAnalysis != null
            };
            AddReportAnalysisEvidenceSource(summary, envelope.Report);
            CopyValues(envelope.Report.Limitations, summary.Limitations);

            if (envelope.ModelAnalysis == null)
            {
                item.Status = "unavailable";
                summary.UnavailableReportCount++;
                summary.Cases.Add(item);
                continue;
            }

            summary.AnalyzedReportCount++;
            var optimizationGate = envelope.ModelAnalysis.OptimizationGate;
            item.Status = string.IsNullOrWhiteSpace(optimizationGate.Status)
                ? "unknown"
                : optimizationGate.Status;
            item.Result = envelope.ModelAnalysis.Result ?? "";
            if (string.Equals(item.Result, "skip", StringComparison.OrdinalIgnoreCase))
            {
                summary.SkippedReportCount++;
            }

            item.ExpectedBehavior = envelope.ModelAnalysis.ExpectedBehavior ?? "";
            item.ActualBehavior = envelope.ModelAnalysis.ActualBehavior ?? "";
            item.PrimaryFailureClass =
                envelope.ModelAnalysis.PrimaryFailureClass ?? "";
            item.PrimaryFailureArea =
                envelope.ModelAnalysis.PrimaryFailureArea ?? "";
            item.CanOptimizePlaybackCore = optimizationGate.CanOptimizePlaybackCore;
            item.IsBlocked = IsOptimizationGateBlocked(optimizationGate);
            if (item.IsBlocked)
            {
                summary.BlockedReportCount++;
            }

            CopyValues(envelope.ModelAnalysis.FailureAreas, item.FailureAreas);
            CopyValues(envelope.ModelAnalysis.EvidenceSignals, item.Signals);
            CopyValues(envelope.ModelAnalysis.MissingEvidence, item.MissingSignals);
            CopyValues(optimizationGate.Blockers, item.Blockers);
            CopyValues(optimizationGate.BlockerSignals, item.Signals);
            CopyValues(optimizationGate.TargetFailureAreas, item.TargetFailureAreas);
            AddModelAnalysisCodeTargets(envelope.ModelAnalysis, item.CodeTargets);
            AddModelAnalysisSuggestedNextActions(
                envelope.ModelAnalysis,
                item.SuggestedNextActions);
            PlaybackQualityCodeTargetCatalog.AddForSignals(
                item.CodeTargets,
                optimizationGate.BlockerSignals);
            PlaybackQualityCodeTargetCatalog.AddForFailureAreas(
                item.CodeTargets,
                item.TargetFailureAreas);
            PlaybackQualityCodeTargetCatalog.AddForFailureAreas(
                item.CodeTargets,
                item.FailureAreas);
            if (item.IsBlocked && item.CodeTargets.Count == 0)
            {
                PlaybackQualityCodeTargetCatalog.AddForFailureArea(
                    item.CodeTargets,
                    "evidence-collection");
            }

            AddReportAnalysisSummaryEvidence(summary, item);
            summary.Cases.Add(item);
        }

        AddReportAnalysisCapabilityCoverage(summary);
        AddReportAnalysisPlaybackEvidence(summary);
        AddReportAnalysisTargets(summary);
        ApplyReportAnalysisDecision(summary);
        AddReportAnalysisNextAction(summary);
        return summary;
    }

    private static void AddReportAnalysisEvidenceSource(
        ReportAnalysisSummary summary,
        PlaybackQualityReport report)
    {
        var providerStatus = report.RuntimeMetrics.ProviderStatus;
        if (!string.IsNullOrWhiteSpace(providerStatus) &&
            !string.Equals(
                providerStatus,
                "unknown",
                StringComparison.OrdinalIgnoreCase))
        {
            AddUnique(summary.EvidenceSources, providerStatus);
        }
    }

    private static void AddReportAnalysisPlaybackEvidence(
        ReportAnalysisSummary summary)
    {
        var hasNative = HasNativeSoftwarePlaybackEvidence(summary);
        var hasCoreProbe = HasEvidenceSourcePrefix(summary, "core-probe:");
        var hasSourceOnly = summary.EvidenceSources.Contains("source-only");

        if (hasNative && !hasCoreProbe && !hasSourceOnly &&
            summary.SkippedReportCount == 0)
        {
            summary.PlaybackEvidence.Scope = "native-software";
            summary.PlaybackEvidence.Status = "available";
            summary.PlaybackEvidence.CanEvaluateNativePlayback = true;
            summary.PlaybackEvidence.CanEvaluateOrchestration = true;
            AddUnique(
                summary.PlaybackEvidence.Reasons,
                "native software runtime metrics provider evidence is present");
            return;
        }

        if (hasCoreProbe && !hasNative)
        {
            summary.PlaybackEvidence.Scope = "orchestration-only";
            summary.PlaybackEvidence.Status = "limited";
            summary.PlaybackEvidence.CanEvaluateNativePlayback = false;
            summary.PlaybackEvidence.CanEvaluateOrchestration = true;
            AddUnique(
                summary.PlaybackEvidence.Reasons,
                "core-probe evidence does not open the native playback graph");
            return;
        }

        if (hasSourceOnly && !hasNative && !hasCoreProbe)
        {
            summary.PlaybackEvidence.Scope = "source-only";
            summary.PlaybackEvidence.Status = "missing";
            AddUnique(
                summary.PlaybackEvidence.Reasons,
                "source-only reports do not execute playback");
            return;
        }

        if (summary.SkippedReportCount > 0 &&
            summary.EvidenceSources.Count == 0)
        {
            summary.PlaybackEvidence.Scope = "none";
            summary.PlaybackEvidence.Status = "missing";
            AddUnique(
                summary.PlaybackEvidence.Reasons,
                "all playback evidence was skipped or not collected");
            return;
        }

        if (summary.EvidenceSources.Count > 1 ||
            summary.SkippedReportCount > 0)
        {
            summary.PlaybackEvidence.Scope = "mixed";
            summary.PlaybackEvidence.Status = hasNative ? "partial" : "limited";
            summary.PlaybackEvidence.CanEvaluateNativePlayback = hasNative;
            summary.PlaybackEvidence.CanEvaluateOrchestration =
                hasNative || hasCoreProbe;
            AddUnique(
                summary.PlaybackEvidence.Reasons,
                "report set contains mixed playback evidence sources");
        }
    }

    private static bool HasNativeSoftwarePlaybackEvidence(
        ReportAnalysisSummary summary)
    {
        return HasEvidenceSourcePrefix(summary, "native-winrt:") ||
            HasEvidenceSourcePrefix(summary, "native-headless:") ||
            HasEvidenceSourcePrefix(summary, "native-win32-harness:");
    }

    private static bool HasEvidenceSourcePrefix(
        ReportAnalysisSummary summary,
        string prefix)
    {
        foreach (var source in summary.EvidenceSources)
        {
            if (source.StartsWith(prefix, StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    private static void AddReportAnalysisSummaryEvidence(
        ReportAnalysisSummary summary,
        ReportAnalysisCase item)
    {
        CopyValues(item.Blockers, summary.Blockers);
        CopyValues(item.Signals, summary.Signals);
        CopyValues(item.FailureAreas, summary.FailureAreas);
        CopyValues(item.TargetFailureAreas, summary.TargetFailureAreas);
        CopyValues(item.CodeTargets, summary.CodeTargets);
        CopyValues(item.SuggestedNextActions, summary.SuggestedNextActions);
    }

    private static void AddReportAnalysisCapabilityCoverage(ReportAnalysisSummary summary)
    {
        foreach (var definition in CreateReportAnalysisCapabilityDefinitions())
        {
            var coverage = new ReportAnalysisCapabilityCoverage
            {
                Capability = definition.Capability,
                FailureArea = definition.FailureArea
            };
            CopyValues(definition.Signals, coverage.RequiredSignals);

            foreach (var item in summary.Cases)
            {
                var evidenceSignals = GetMatchingSignals(item.Signals, definition.Signals);
                var missingSignals = GetMatchingSignals(item.MissingSignals, definition.Signals);
                if (ShouldTreatAbsentCapabilityAsMissing(item, definition) &&
                    evidenceSignals.Count == 0 &&
                    missingSignals.Count == 0)
                {
                    AddUnique(missingSignals, definition.PrimarySignal);
                }

                if (evidenceSignals.Count > 0)
                {
                    coverage.EvidenceCaseCount++;
                    AddUnique(coverage.CaseIds, item.CaseId);
                    CopyValues(evidenceSignals, coverage.EvidenceSignals);
                }

                if (missingSignals.Count > 0)
                {
                    coverage.MissingCaseCount++;
                    AddUnique(coverage.CaseIds, item.CaseId);
                    CopyValues(missingSignals, coverage.MissingSignals);
                }

                if (!IsReportAnalysisCapabilityBlocked(item, definition))
                {
                    continue;
                }

                coverage.BlockedCaseCount++;
                AddUnique(coverage.CaseIds, item.CaseId);
                CopyValues(item.Blockers, coverage.Blockers);
                CopyValues(item.SuggestedNextActions, coverage.SuggestedNextActions);
            }

            coverage.Status = GetReportAnalysisCapabilityStatus(coverage);
            if (coverage.Status != "evidence-present")
            {
                AddUnique(
                    coverage.SuggestedNextActions,
                    definition.SuggestedNextAction);
            }

            summary.CapabilityCoverage.Add(coverage);
        }
    }

    private static bool IsReportAnalysisCapabilityBlocked(
        ReportAnalysisCase item,
        ReportAnalysisCapabilityDefinition definition)
    {
        if (!item.IsBlocked)
        {
            return false;
        }

        if (!string.IsNullOrWhiteSpace(definition.FailureArea) &&
            (item.TargetFailureAreas.Contains(definition.FailureArea) ||
                item.FailureAreas.Contains(definition.FailureArea)))
        {
            return true;
        }

        foreach (var signal in item.MissingSignals)
        {
            if (MatchesAnySignal(signal, definition.Signals))
            {
                return true;
            }
        }

        if (definition.Capability == "runtime-metrics")
        {
            foreach (var blocker in item.Blockers)
            {
                if (blocker.StartsWith("runtimeMetrics.", StringComparison.Ordinal))
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static bool ShouldTreatAbsentCapabilityAsMissing(
        ReportAnalysisCase item,
        ReportAnalysisCapabilityDefinition definition)
    {
        if (!definition.MissingWhenAbsent)
        {
            return false;
        }

        return item.Result != "skip" &&
            item.Result != "error" &&
            item.Result != "unsupported";
    }

    private static List<string> GetMatchingSignals(
        IEnumerable<string> signals,
        IEnumerable<string> requiredSignals)
    {
        var matches = new List<string>();
        foreach (var signal in signals)
        {
            if (MatchesAnySignal(signal, requiredSignals))
            {
                AddUnique(matches, signal);
            }
        }

        return matches;
    }

    private static bool MatchesAnySignal(
        string signal,
        IEnumerable<string> requiredSignals)
    {
        foreach (var requiredSignal in requiredSignals)
        {
            if (string.Equals(signal, requiredSignal, StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    private static string GetReportAnalysisCapabilityStatus(
        ReportAnalysisCapabilityCoverage coverage)
    {
        if (coverage.BlockedCaseCount > 0)
        {
            return "blocked";
        }

        if (coverage.MissingCaseCount > 0 && coverage.EvidenceCaseCount > 0)
        {
            return "partial";
        }

        if (coverage.MissingCaseCount > 0)
        {
            return "missing-evidence";
        }

        if (coverage.EvidenceCaseCount > 0)
        {
            return "evidence-present";
        }

        return "not-observed";
    }

    private static IEnumerable<ReportAnalysisCapabilityDefinition>
        CreateReportAnalysisCapabilityDefinitions()
    {
        return new[]
        {
            new ReportAnalysisCapabilityDefinition(
                "media-loading",
                "startup",
                "Collect startup and source-open evidence before diagnosing media loading.",
                false,
                "source.codec",
                "startup.commandReceivedAt",
                "startup.playbackStartedAt",
                "startup.startupDurationMs",
                "error.operation"),
            new ReportAnalysisCapabilityDefinition(
                "metadata-duration",
                "metadata",
                "Collect source metadata, duration, bitrate, and frame-rate evidence.",
                false,
                "source.container",
                "source.bitrate",
                "source.durationTicks",
                "source.codec",
                "source.width",
                "source.height",
                "source.frameRate",
                "source.hasChapterMetadata",
                "source.chapterCount",
                "source.chapters.startPositionTicks",
                "source.chapters.name"),
            new ReportAnalysisCapabilityDefinition(
                "source-capability",
                "unsupported-source",
                "Collect codec, HDR/Dolby Vision, and direct-play classification evidence.",
                false,
                "source.hdrKind",
                "source.hdrPlaybackStrategy",
                "source.isHdr",
                "source.isDirectPlayable",
                "source.isDolbyVision",
                "source.dolbyVisionProfile",
                "source.dolbyVisionCompatibilityId",
                "source.hasHdr10BaseLayer",
                "source.hasHlgBaseLayer"),
            new ReportAnalysisCapabilityDefinition(
                "lifecycle",
                "startup",
                "Collect structured lifecycle operation evidence before diagnosing playback state transitions.",
                false,
                "lifecycle.load",
                "lifecycle.play",
                "lifecycle.pause",
                "lifecycle.resume",
                "lifecycle.seek",
                "lifecycle.stop",
                "lifecycle.endOfStream",
                "lifecycle.error"),
            new ReportAnalysisCapabilityDefinition(
                "seek-resume",
                "timeline",
                "Collect requested start, seek target, actual position, and seek error evidence.",
                false,
                "position.requestedStartPositionTicks",
                "position.seekTargetPositionTicks",
                "position.actualPositionTicks",
                "position.seekPositionErrorMs"),
            new ReportAnalysisCapabilityDefinition(
                "tracks",
                "tracks",
                "Collect video/audio/subtitle track discovery and selected-track evidence.",
                false,
                "tracks.videoTrackCount",
                "tracks.audioTrackCount",
                "tracks.subtitleTrackCount",
                "tracks.selectedVideoStreamIndex",
                "tracks.selectedAudioStreamIndex",
                "tracks.video.codec",
                "tracks.video.isExternal",
                "tracks.video.isDefault",
                "tracks.video.isForced",
                "tracks.audio.codec",
                "tracks.audio.isExternal",
                "tracks.audio.isDefault",
                "tracks.audio.isForced"),
            new ReportAnalysisCapabilityDefinition(
                "subtitles",
                "subtitles",
                "Collect subtitle track discovery, selected subtitle, and subtitle-off state evidence.",
                false,
                "tracks.subtitleTrackCount",
                "tracks.selectedSubtitleStreamIndex",
                "tracks.isSubtitleDisabled",
                "tracks.subtitles.codec",
                "tracks.subtitles.language",
                "tracks.subtitles.isExternal",
                "tracks.subtitles.isDefault",
                "tracks.subtitles.isForced"),
            new ReportAnalysisCapabilityDefinition(
                "runtime-metrics",
                "evidence-collection",
                "Collect runtime metrics provider evidence before optimizing playback Core.",
                true,
                "runtimeMetrics.status",
                "runtimeMetrics.providerStatus",
                "runtimeMetrics.reason",
                "runtimeMetrics.hasSnapshot",
                "runtimeMetrics.hasPlaybackSample"),
            new ReportAnalysisCapabilityDefinition(
                "buffering",
                "buffering",
                "Collect audio queue and video/audio starvation evidence before tuning frame pacing.",
                false,
                "buffers.submittedAudioFrames",
                "buffers.queuedAudioBuffers",
                "buffers.videoStarvedPasses",
                "buffers.audioStarvedPasses"),
            new ReportAnalysisCapabilityDefinition(
                "frame-pacing",
                "frame-pacing",
                "Resolve frame-pacing evidence blockers before editing playback timing.",
                false,
                "timing.renderedVideoFrames",
                "timing.droppedVideoFrames",
                "timing.seekPrerollDroppedFrames",
                "timing.nonPrerollDroppedFrames",
                "timing.expectedFrameDurationMs",
                "timing.maxFrameGapMs",
                "timing.framePacingSourceFrameRate",
                "timing.lateFrameDropToleranceMs",
                "timing.renderIntervalMsP95",
                "timing.renderIntervalMsP99",
                "display.refreshRateHz",
                "cadence.clockSpeedAdjustmentPercent",
                "cadence.isFractionalCadence",
                "framePacing.renderIntervalP95FrameRatio",
                "framePacing.renderIntervalP99FrameRatio",
                "framePacing.maxFrameGapFrameRatio",
                "framePacing.droppedVideoFramePercent",
                "framePacing.dropCounterStatus",
                "framePacing.lateFrameDropToleranceFrameRatio"),
            new ReportAnalysisCapabilityDefinition(
                "av-sync",
                "av-sync",
                "Collect audio/video clock and drift evidence before changing sync behavior.",
                false,
                "sync.audioClockTicks",
                "sync.videoPositionTicks",
                "sync.audioVideoDriftMsP50",
                "sync.audioVideoDriftMsP95",
                "sync.audioVideoDriftMsP99",
                "sync.audioVideoDriftMsMax",
                "sync.clockDeltaMs",
                "sync.driftDirection"),
            new ReportAnalysisCapabilityDefinition(
                "color",
                "color-pipeline",
                "Collect HDR display, swapchain, DXGI, and conversion evidence before changing color behavior.",
                false,
                "source.hdrKind",
                "colorPipeline.actualHdrOutput",
                "colorPipeline.swapChainFormat",
                "colorPipeline.swapChainColorSpace",
                "colorPipeline.isTenBitSwapChain",
                "colorPipeline.dxgiInput",
                "colorPipeline.dxgiOutput",
                "colorPipeline.conversionStatus",
                "colorPipeline.isVideoProcessorColorSpaceValidated",
                "colorPipeline.forceSdrOutput",
                "display.hdrStatus"),
            new ReportAnalysisCapabilityDefinition(
                "error-handling",
                "error-handling",
                "Collect structured error code, operation, class, and area evidence for failed playback operations.",
                false,
                "error.code",
                "error.message",
                "error.operation",
                "error.exceptionType",
                "error.failureClass",
                "error.failureArea",
                "error.isTerminal",
                "error.isRetriable"),
            new ReportAnalysisCapabilityDefinition(
                "skip-handling",
                "evidence-collection",
                "Collect structured skip reason evidence for intentionally unexecuted cases.",
                false,
                "skip.code",
                "skip.reason",
                "skip.operation",
                "skip.failureClass",
                "skip.failureArea",
                "skip.isExpected",
                "skip.isRetriable")
        };
    }

    private static void AddReportAnalysisTargets(ReportAnalysisSummary summary)
    {
        var targetArea = GetHighestPriorityArea(summary.TargetFailureAreas);
        if (string.IsNullOrWhiteSpace(targetArea))
        {
            targetArea = GetHighestPriorityArea(summary.FailureAreas);
        }

        if (string.IsNullOrWhiteSpace(targetArea))
        {
            return;
        }

        summary.TargetFailureAreas.Clear();
        AddUnique(summary.TargetFailureAreas, targetArea);
        PlaybackQualityCodeTargetCatalog.AddForFailureArea(
            summary.CodeTargets,
            targetArea);
        foreach (var item in summary.Cases)
        {
            if (item.TargetFailureAreas.Contains(targetArea) ||
                item.FailureAreas.Contains(targetArea))
            {
                AddUnique(summary.TargetCaseIds, item.CaseId);
            }
        }
    }

    private static void ApplyReportAnalysisDecision(ReportAnalysisSummary summary)
    {
        summary.Confidence.TotalCount = summary.TotalReportCount;

        if (summary.AnalyzedReportCount == 0)
        {
            summary.Action = "collect-comparable-evidence";
            summary.Decision = "collect-comparable-evidence";
            summary.Risk = "high";
            summary.Confidence.Level = "weak";
            summary.Confidence.WeakCount = summary.TotalReportCount;
            AddUnique(
                summary.Confidence.Reasons,
                "report analysis is unavailable");
            return;
        }

        if (summary.BlockedReportCount > 0)
        {
            if (HasActionableCoreTarget(summary) &&
                HasOnlyIsolatedNonCoreBlockers(summary))
            {
                summary.Action = "continue-next-triage-step";
                summary.Decision = "no-change";
                summary.Risk = "medium";
                summary.Confidence.Level = "partial";
                summary.Confidence.StrongCount =
                    summary.AnalyzedReportCount - summary.BlockedReportCount;
                summary.Confidence.PartialCount = summary.BlockedReportCount;
                AddUnique(
                    summary.Confidence.Reasons,
                    "actionable player-core targets remain after isolating environment or external-service failures");
                return;
            }

            summary.Action = "fix-report-analysis";
            summary.Decision = "fix-report-analysis";
            summary.Risk = "high";
            summary.Confidence.Level = "weak";
            summary.Confidence.StrongCount =
                summary.AnalyzedReportCount - summary.BlockedReportCount;
            summary.Confidence.WeakCount =
                summary.BlockedReportCount + summary.UnavailableReportCount;
            AddUnique(
                summary.Confidence.Reasons,
                "report analysis has optimization blockers");
            CopyValues(summary.Signals, summary.Confidence.Signals);
            CopyValues(summary.Blockers, summary.Confidence.Reasons);
            return;
        }

        if (summary.UnavailableReportCount > 0)
        {
            summary.Action = "collect-comparable-evidence";
            summary.Decision = "collect-comparable-evidence";
            summary.Risk = "high";
            summary.Confidence.Level = "weak";
            summary.Confidence.StrongCount = summary.AnalyzedReportCount;
            summary.Confidence.WeakCount = summary.UnavailableReportCount;
            AddUnique(
                summary.Confidence.Reasons,
                "some report analysis is unavailable");
            return;
        }

        if (summary.SkippedReportCount > 0)
        {
            summary.Action = "collect-comparable-evidence";
            summary.Decision = "collect-comparable-evidence";
            summary.Risk = "high";
            summary.Confidence.Level = "weak";
            summary.Confidence.StrongCount =
                summary.AnalyzedReportCount - summary.SkippedReportCount;
            summary.Confidence.WeakCount = summary.SkippedReportCount;
            AddUnique(
                summary.Confidence.Reasons,
                "one or more reports were explicitly skipped");
            CopyValues(summary.Signals, summary.Confidence.Signals);
            CopyValues(summary.Blockers, summary.Confidence.Reasons);
            return;
        }

        summary.Action = "continue-next-triage-step";
        summary.Decision = "no-change";
        summary.Risk = "low";
        summary.Confidence.Level = "strong";
        summary.Confidence.StrongCount = summary.AnalyzedReportCount;
        AddUnique(
            summary.Confidence.Reasons,
            "report analysis has no optimization blockers");
    }

    private static bool HasActionableCoreTarget(ReportAnalysisSummary summary)
    {
        foreach (var item in summary.Cases)
        {
            if (item.CanOptimizePlaybackCore && item.TargetFailureAreas.Count > 0)
            {
                return true;
            }
        }

        return false;
    }

    private static bool HasOnlyIsolatedNonCoreBlockers(ReportAnalysisSummary summary)
    {
        var foundBlockedCase = false;
        foreach (var item in summary.Cases)
        {
            if (!item.IsBlocked)
            {
                continue;
            }

            foundBlockedCase = true;
            if (!string.Equals(
                    item.PrimaryFailureClass,
                    PlaybackQualityFailureClassification.EnvironmentIssue,
                    StringComparison.Ordinal) &&
                !string.Equals(
                    item.PrimaryFailureClass,
                    PlaybackQualityFailureClassification.ExternalServiceOrProtocolIssue,
                    StringComparison.Ordinal))
            {
                return false;
            }
        }

        return foundBlockedCase;
    }

    private static void AddReportAnalysisNextAction(ReportAnalysisSummary summary)
    {
        var action = new PlaybackQualitySuiteNextAction
        {
            Rank = 1,
            Action = summary.Action,
            Risk = summary.Risk,
            FailureArea = summary.TargetFailureAreas.Count > 0
                ? summary.TargetFailureAreas[0]
                : summary.FailureAreas.Count > 0
                    ? summary.FailureAreas[0]
                    : ""
        };

        if (summary.TargetCaseIds.Count > 0)
        {
            CopyValues(summary.TargetCaseIds, action.CaseIds);
        }
        else
        {
            foreach (var item in summary.Cases)
            {
                AddUnique(action.CaseIds, item.CaseId);
            }
        }

        CopyValues(summary.Signals, action.Signals);
        CopyValues(summary.Blockers, action.Blockers);
        CopyValues(summary.CodeTargets, action.CodeTargets);
        CopyValues(summary.Confidence.Reasons, action.Reasons);
        CopyValues(summary.SuggestedNextActions, action.Reasons);
        summary.NextActions.Add(action);
    }

    private static void AddModelAnalysisCodeTargets(
        PlaybackQualityModelAnalysis analysis,
        List<string> codeTargets)
    {
        foreach (var step in analysis.TriageSteps)
        {
            CopyValues(step.CodeTargets, codeTargets);
        }

        foreach (var hint in analysis.InvestigationHints)
        {
            CopyValues(hint.CodeTargets, codeTargets);
        }
    }

    private static void AddModelAnalysisSuggestedNextActions(
        PlaybackQualityModelAnalysis analysis,
        List<string> suggestedNextActions)
    {
        AddUnique(suggestedNextActions, analysis.SuggestedNextAction);
        foreach (var step in analysis.TriageSteps)
        {
            AddUnique(suggestedNextActions, step.SuggestedAction);
        }

        foreach (var hint in analysis.InvestigationHints)
        {
            AddUnique(suggestedNextActions, hint.SuggestedAction);
        }
    }

    private static string GetHighestPriorityArea(List<string> areas)
    {
        var priorityAreas = new[]
        {
            "unsupported-source",
            "color-pipeline",
            "startup",
            "buffering",
            "av-sync",
            "frame-pacing",
            "evidence-collection",
            "unknown"
        };

        foreach (var area in priorityAreas)
        {
            if (areas.Contains(area))
            {
                return area;
            }
        }

        return "";
    }

    private static bool IsOptimizationGateBlocked(
        PlaybackQualityOptimizationGate optimizationGate)
    {
        if (string.Equals(optimizationGate.Status, "blocked", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return !optimizationGate.CanOptimizePlaybackCore &&
            optimizationGate.Blockers.Count > 0 &&
            !string.Equals(
                optimizationGate.Status,
                "not-needed",
                StringComparison.OrdinalIgnoreCase);
    }

    private static string GetReportEnvelopeCaseId(PlaybackQualityReportEnvelope envelope)
    {
        if (!string.IsNullOrWhiteSpace(envelope.ModelAnalysis?.RunId))
        {
            return envelope.ModelAnalysis.RunId;
        }

        if (!string.IsNullOrWhiteSpace(envelope.Report.RunId))
        {
            return envelope.Report.RunId;
        }

        return envelope.RelativePath;
    }

    private static CandidateEvaluationGate CreateSuiteGate(
        PlaybackQualityComparisonSuite suite)
    {
        var gate = new CandidateEvaluationGate
        {
            Name = "suite",
            Status = suite.Blockers.Count == 0 ? "pass" : "blocked",
            Action = suite.Action,
            Risk = suite.Risk,
            Summary = "comparison suite action: " + suite.Action
        };

        CopyValues(suite.Blockers, gate.Blockers);
        CopyValues(suite.Signals, gate.Signals);
        CopyValues(suite.FailureAreas, gate.FailureAreas);
        CopyValues(suite.TargetFailureAreas, gate.TargetFailureAreas);
        CopyValues(suite.TargetCaseIds, gate.TargetCaseIds);
        CopyValues(suite.CodeTargets, gate.CodeTargets);
        ApplySuiteGateConfidence(gate, suite);
        ApplySuiteGateResultCounts(gate, suite);
        CopySuiteSignalSummaries(suite.SignalSummaries, gate.SignalSummaries);
        CopySuiteNextActions(suite.NextActions, gate.NextActions);
        gate.Environment = suite.Environment;
        foreach (var summary in suite.Cases)
        {
            AddUnique(gate.CaseIds, summary.CaseId);
            AddUnique(gate.SuggestedNextActions, summary.SuggestedNextAction);
        }

        return gate;
    }

    private static CandidateEvaluationGate CreateSkippedSuiteGate()
    {
        var gate = new CandidateEvaluationGate
        {
            Name = "suite",
            Status = "skipped",
            Action = "collect-comparable-evidence",
            Risk = "high",
            Summary = "comparison suite skipped because an earlier evidence gate failed"
        };
        AddUnique(gate.Blockers, "suite.skipped");
        AddUnique(
            gate.SuggestedNextActions,
            "Resolve earlier evidence gates before running the comparison suite.");
        var nextAction = new PlaybackQualitySuiteNextAction
        {
            Rank = 1,
            Action = gate.Action,
            Risk = "high"
        };
        AddUnique(nextAction.Blockers, "suite.skipped");
        AddUnique(
            nextAction.Reasons,
            "comparison suite was skipped because earlier evidence gates failed");
        gate.NextActions.Add(nextAction);
        MarkWeakGateConfidence(
            gate,
            "comparison suite was skipped because earlier evidence gates failed");
        return gate;
    }

    private static void ApplySuiteGateConfidence(
        CandidateEvaluationGate gate,
        PlaybackQualityComparisonSuite suite)
    {
        gate.Confidence.TotalCount = suite.TotalComparisonCount;
        gate.Confidence.StrongCount = suite.StrongConfidenceCount;
        gate.Confidence.PartialCount = suite.PartialConfidenceCount;
        gate.Confidence.WeakCount = suite.WeakConfidenceCount;
        gate.Confidence.InsufficientEvidenceCount = suite.InsufficientEvidenceCount;

        if (suite.WeakConfidenceCount > 0 || suite.InsufficientEvidenceCount > 0)
        {
            gate.Confidence.Level = "weak";
        }
        else if (suite.PartialConfidenceCount > 0)
        {
            gate.Confidence.Level = "partial";
        }
        else if (suite.StrongConfidenceCount > 0)
        {
            gate.Confidence.Level = "strong";
        }
        else
        {
            gate.Confidence.Level = "weak";
        }

        CopyValues(suite.Signals, gate.Confidence.Signals);
        CopyValues(suite.Reasons, gate.Confidence.Reasons);
        CopyValues(suite.Blockers, gate.Confidence.Reasons);
    }

    private static void CopySuiteSignalSummaries(
        List<PlaybackQualitySuiteSignalSummary> source,
        List<PlaybackQualitySuiteSignalSummary> target)
    {
        foreach (var summary in source)
        {
            var clone = new PlaybackQualitySuiteSignalSummary
            {
                Signal = summary.Signal,
                FailureArea = summary.FailureArea,
                Outcome = summary.Outcome,
                ImprovementCount = summary.ImprovementCount,
                RegressionCount = summary.RegressionCount,
                PolicyChangeCount = summary.PolicyChangeCount
            };

            CopyValues(summary.CaseIds, clone.CaseIds);
            CopyValues(summary.Directions, clone.Directions);
            target.Add(clone);
        }
    }

    private static void CopySuiteNextActions(
        List<PlaybackQualitySuiteNextAction> source,
        List<PlaybackQualitySuiteNextAction> target)
    {
        foreach (var action in source)
        {
            var clone = new PlaybackQualitySuiteNextAction
            {
                Rank = action.Rank,
                Action = action.Action,
                Risk = action.Risk,
                FailureArea = action.FailureArea
            };

            CopyValues(action.CaseIds, clone.CaseIds);
            CopyValues(action.Signals, clone.Signals);
            CopyValues(action.Reasons, clone.Reasons);
            CopyValues(action.Blockers, clone.Blockers);
            CopyValues(action.CodeTargets, clone.CodeTargets);
            target.Add(clone);
        }
    }

    private static void ApplySuiteGateResultCounts(
        CandidateEvaluationGate gate,
        PlaybackQualityComparisonSuite suite)
    {
        gate.ResultCounts.TotalCount = suite.TotalComparisonCount;
        gate.ResultCounts.ImprovedCount = suite.ImprovedCount;
        gate.ResultCounts.RegressedCount = suite.RegressedCount;
        gate.ResultCounts.MixedCount = suite.MixedCount;
        gate.ResultCounts.UnchangedCount = suite.UnchangedCount;
        gate.ResultCounts.InsufficientEvidenceCount = suite.InsufficientEvidenceCount;
        gate.ResultCounts.PolicyChangeCount = suite.PolicyChangeCount;
    }

    private static void MarkWeakGateConfidence(
        CandidateEvaluationGate gate,
        string reason)
    {
        gate.Confidence.Level = "weak";
        AddUnique(gate.Confidence.Reasons, reason);
        CopyValues(gate.Signals, gate.Confidence.Signals);
        CopyValues(gate.Blockers, gate.Confidence.Reasons);
    }

    private static void ApplyDefaultGateRisks(
        List<CandidateEvaluationGate> gates)
    {
        foreach (var gate in gates)
        {
            if (!string.IsNullOrWhiteSpace(gate.Risk))
            {
                continue;
            }

            gate.Risk = string.Equals(gate.Status, "pass", StringComparison.OrdinalIgnoreCase)
                ? "low"
                : "high";
        }
    }

    private static void ApplyDefaultGateNextActions(
        List<CandidateEvaluationGate> gates)
    {
        foreach (var gate in gates)
        {
            if (gate.NextActions.Count > 0)
            {
                continue;
            }

            var action = new PlaybackQualitySuiteNextAction
            {
                Rank = 1,
                Action = gate.Action,
                Risk = string.IsNullOrWhiteSpace(gate.Risk) ? "high" : gate.Risk,
                FailureArea = gate.TargetFailureAreas.Count > 0
                    ? gate.TargetFailureAreas[0]
                    : gate.FailureAreas.Count > 0
                        ? gate.FailureAreas[0]
                        : ""
            };

            if (gate.TargetCaseIds.Count > 0)
            {
                CopyValues(gate.TargetCaseIds, action.CaseIds);
            }
            else
            {
                CopyValues(gate.CaseIds, action.CaseIds);
            }

            CopyValues(gate.Signals, action.Signals);
            CopyValues(gate.Blockers, action.Blockers);
            CopyValues(gate.CodeTargets, action.CodeTargets);
            AddUnique(action.Reasons, gate.Summary);
            CopyValues(gate.SuggestedNextActions, action.Reasons);
            gate.NextActions.Add(action);
        }
    }

    private static string CreateCandidateEvaluationDecision(string action)
    {
        switch (action)
        {
            case "accept-candidate":
                return "keep-candidate";
            case "reject-candidate":
                return "reject-candidate";
            case "split-candidate":
                return "split-candidate";
            case "continue-next-triage-step":
                return "no-change";
            case "collect-comparable-evidence":
            case "review-unmatched-signals":
            case "change-optimization-strategy":
                return action;
            default:
                return "collect-comparable-evidence";
        }
    }

    private static CandidateEvaluationGate SelectActiveGate(
        List<CandidateEvaluationGate> gates)
    {
        foreach (var gate in gates)
        {
            if (!string.Equals(gate.Status, "pass", StringComparison.OrdinalIgnoreCase))
            {
                return gate;
            }
        }

        if (gates.Count == 0)
        {
            return new CandidateEvaluationGate();
        }

        return gates[gates.Count - 1];
    }

    private static void CopyValues(List<string> source, List<string> target)
    {
        foreach (var value in source)
        {
            AddUnique(target, value);
        }
    }

    private static void AddUnique(List<string> values, string value)
    {
        if (!string.IsNullOrWhiteSpace(value) && !values.Contains(value))
        {
            values.Add(value);
        }
    }

    private static void WriteUsage(TextWriter writer)
    {
        writer.WriteLine("Usage:");
        writer.WriteLine("  playback-quality analyze-report --report <report.json> [--output <analysis.json>]");
        writer.WriteLine("  playback-quality materialize-run-result --report <report.json> [--output <run-result.json>]");
        writer.WriteLine("  playback-quality compute-opened-source-signature --report <report.json> [--output <signature.json>]");
        writer.WriteLine("  playback-quality materialize-baseline-report-set --manifest <reference-manifest.json> --reports-dir <reports-dir> [--collector-version <version>] [--player-core-version <version>] [--source-revision <revision>] [--build-configuration <config>] [--output <summary.json>]");
        writer.WriteLine("  playback-quality materialize-evaluator-self-test-report-set --manifest <reference-manifest.json> --reports-dir <reports-dir> [--collector-version <version>] [--player-core-version <version>] [--source-revision <revision>] [--build-configuration <config>] [--output <summary.json>]");
        writer.WriteLine("  playback-quality materialize-native-harness-report-set --manifest <reference-manifest.json> [--captured-reports-dir <captured-reports-dir>] --reports-dir <reports-dir> [--collector-version <version>] [--player-core-version <version>] [--source-revision <revision>] [--build-configuration <config>] [--output <summary.json>]");
        writer.WriteLine("  playback-quality analyze-report-set --reports-dir <reports-dir> [--output <analysis-summary.json>]");
        writer.WriteLine("  playback-quality compare --baseline <report.json> --candidate <report.json> [--previous <comparison.json>...] [--stall-threshold <n>] [--output <comparison.json>]");
        writer.WriteLine("  playback-quality summarize --comparison <comparison.json> [--comparison <comparison.json>...] [--output <suite.json>]");
        writer.WriteLine("  playback-quality compare-suite --baseline-dir <reports-dir> --candidate-dir <reports-dir> [--match-by relative-path|run-id] [--previous-comparisons-dir <comparison-dir>] [--comparisons-dir <comparison-dir>] [--stall-threshold <n>] [--output <suite.json>]");
        writer.WriteLine("  playback-quality compare-render-phases --manifest <reference-manifest.json> --baseline-dir <reports-dir> --candidate-dir <reports-dir> [--baseline-dir <repeat-2-reports-dir> --candidate-dir <repeat-2-reports-dir> ...] [--output <diagnostic.json>]");
        writer.WriteLine("  playback-quality validate-manifest --manifest <reference-manifest.json> [--output <validation.json>]");
        writer.WriteLine("  playback-quality validate-report-set --manifest <reference-manifest.json> --reports-dir <reports-dir> [--output <validation.json>]");
        writer.WriteLine("  playback-quality plan-runs --manifest <reference-manifest.json> [--reports-dir <reports-dir>] [--duration <seconds>] [--source-revision <revision>] [--purpose <purpose>...] [--max-tier <0-4>] [--output <run-plan.json>]");
        writer.WriteLine("  playback-quality evaluate-candidate --manifest <reference-manifest.json> --baseline-dir <reports-dir> --candidate-dir <reports-dir> [--match-by relative-path|run-id] [--previous-comparisons-dir <comparison-dir>] [--comparisons-dir <comparison-dir>] [--stall-threshold <n>] [--output <evaluation.json>]");
    }

    private sealed class CompareOptions
    {
        public string BaselinePath { get; set; } = "";
        public string CandidatePath { get; set; } = "";
        public string OutputPath { get; set; } = "";
        public int StallComparisonCountThreshold { get; set; } = 2;
        public List<string> PreviousComparisonPaths { get; } = new List<string>();
    }

    private sealed class AnalyzeReportOptions
    {
        public string ReportPath { get; set; } = "";
        public string OutputPath { get; set; } = "";
    }

    private sealed class ReportInputOutputOptions
    {
        public string ReportPath { get; set; } = "";
        public string OutputPath { get; set; } = "";
    }

    private sealed class OpenedSourceSignatureOutput
    {
        public int SchemaVersion { get; set; } = 1;
        public string Kind { get; set; } = "";
        public string Hash { get; set; } = "";
    }

    private sealed class AnalyzeReportSetOptions
    {
        public string ReportsDirectory { get; set; } = "";
        public string OutputPath { get; set; } = "";
    }

    private sealed class MaterializeBaselineReportSetOptions
    {
        public string ManifestPath { get; set; } = "";
        public string ReportsDirectory { get; set; } = "";
        public string CapturedReportsDirectory { get; set; } = "";
        public string CollectorVersion { get; set; } = "";
        public string PlayerCoreVersion { get; set; } = "";
        public string SourceRevision { get; set; } = "";
        public string BuildConfiguration { get; set; } = "";
        public string OutputPath { get; set; } = "";
    }

    private sealed class SummarizeOptions
    {
        public string OutputPath { get; set; } = "";
        public List<string> ComparisonPaths { get; } = new List<string>();
    }

    private class CompareSuiteOptions
    {
        public string BaselineDirectory { get; set; } = "";
        public string CandidateDirectory { get; set; } = "";
        public string ComparisonsDirectory { get; set; } = "";
        public string PreviousComparisonsDirectory { get; set; } = "";
        public string OutputPath { get; set; } = "";
        public string MatchBy { get; set; } = "relative-path";
        public int StallComparisonCountThreshold { get; set; } = 2;
    }

    private sealed class CompareRenderPhasesOptions
    {
        public string ManifestPath { get; set; } = "";
        public string OutputPath { get; set; } = "";
        public List<string> BaselineDirectories { get; } = new List<string>();
        public List<string> CandidateDirectories { get; } = new List<string>();
    }

    private sealed class RenderPhaseDiagnosticSuiteOutput
    {
        public int SchemaVersion { get; set; } = 1;
        public string EvaluationVersion { get; set; } =
            PlaybackQualityRunResult.CurrentEvaluationVersion;
        public string DiagnosticScope { get; set; } = "video-render-phases";
        public string DecisionAuthority { get; set; } = "none";
        public string Status { get; set; } = "insufficient-evidence";
        public int RepeatCount { get; set; }
        public int CaseCount { get; set; }
        public int ExpectedPairCount { get; set; }
        public int ComparablePairCount { get; set; }
        public int InsufficientEvidencePairCount { get; set; }
        public PlaybackQualityReferenceManifestValidation ManifestValidation { get; set; } =
            new PlaybackQualityReferenceManifestValidation();
        public List<RenderPhaseDiagnosticRepeat> Repeats { get; } =
            new List<RenderPhaseDiagnosticRepeat>();
        public List<PlaybackQualityRenderPhaseComparison> Comparisons { get; } =
            new List<PlaybackQualityRenderPhaseComparison>();
        public List<PlaybackQualityRenderPhaseCaseSummary> CaseSummaries { get; } =
            new List<PlaybackQualityRenderPhaseCaseSummary>();
        public List<string> Blockers { get; } = new List<string>();
        public List<string> Limitations { get; } = new List<string>
        {
            "diagnostic-only: this output cannot accept or reject the overall playback candidate",
            "every repeat is strict-validated against the same manifest before phase comparison",
            "extra reports outside the manifest are ignored; missing or duplicate manifest reports block that repeat"
        };
    }

    private sealed class RenderPhaseDiagnosticRepeat
    {
        public int RepeatIndex { get; set; }
        public string Status { get; set; } = "complete";
        public int ComparisonCount { get; set; }
        public int ComparableCount { get; set; }
        public int InsufficientEvidenceCount { get; set; }
        public PlaybackQualityReferenceReportSetValidation BaselineReportSetValidation { get; set; } =
            new PlaybackQualityReferenceReportSetValidation();
        public PlaybackQualityReferenceReportSetValidation CandidateReportSetValidation { get; set; } =
            new PlaybackQualityReferenceReportSetValidation();
        public List<string> Blockers { get; } = new List<string>();
    }

    private sealed class EvaluateCandidateOptions : CompareSuiteOptions
    {
        public string ManifestPath { get; set; } = "";
        public string EvaluationScope { get; set; } = "corpus";

        public EvaluateCandidateOptions()
        {
            MatchBy = "run-id";
        }
    }

    private sealed class PlanRunsOptions
    {
        public string ManifestPath { get; set; } = "";
        public string ReportsDirectory { get; set; } = "";
        public string OutputPath { get; set; } = "";
        public string SourceRevision { get; set; } = "";
        public int DurationSeconds { get; set; } = 30;
        public int? MaxTier { get; set; }
        public List<string> Purposes { get; } = new List<string>();
    }

    private sealed class ValidateManifestOptions
    {
        public string ManifestPath { get; set; } = "";
        public string OutputPath { get; set; } = "";
    }

    private sealed class ValidateReportSetOptions
    {
        public string ManifestPath { get; set; } = "";
        public string ReportsDirectory { get; set; } = "";
        public string OutputPath { get; set; } = "";
    }

    private sealed class ReportPair
    {
        public ReportPair(
            string caseId,
            string outputRelativePath,
            string baselinePath,
            string candidatePath)
        {
            CaseId = caseId;
            OutputRelativePath = outputRelativePath;
            BaselinePath = baselinePath;
            CandidatePath = candidatePath;
        }

        public string CaseId { get; }
        public string OutputRelativePath { get; }
        public string BaselinePath { get; }
        public string CandidatePath { get; }
    }

    private sealed class MaterializedBaselineReportSet
    {
        public int SchemaVersion { get; set; } = 1;
        public string EvaluationVersion { get; set; } =
            PlaybackQualityRunResult.CurrentEvaluationVersion;

        public int CaseCount { get; set; }

        public string ReportsDirectory { get; set; } = "";

        public PlaybackQualityEnvironment Environment { get; set; } =
            new PlaybackQualityEnvironment();

        public PlaybackQualityReferenceManifestValidation ManifestValidation { get; set; } =
            new PlaybackQualityReferenceManifestValidation();

        public List<string> Limitations { get; } = new List<string>();

        public List<MaterializedBaselineReportCase> Cases { get; } =
            new List<MaterializedBaselineReportCase>();
    }

    private sealed class MaterializedBaselineReportCase
    {
        public string CaseId { get; set; } = "";

        public string Category { get; set; } = "stable";
        public string Severity { get; set; } = "medium";
        public string Stability { get; set; } = "stable";

        public string Status { get; set; } = "";

        public string ReportRelativePath { get; set; } = "";

        public string ReportPath { get; set; } = "";

        public string PrimaryFailureArea { get; set; } = "";

        public List<string> FailureAreas { get; } = new List<string>();

        public List<string> FailureClasses { get; } = new List<string>();

        public List<string> EvidenceSignals { get; } = new List<string>();

        public List<string> MissingEvidence { get; } = new List<string>();

        public List<string> Blockers { get; } = new List<string>();
    }

    private sealed class CandidateEvaluationOutput
    {
        public int SchemaVersion { get; set; } = 1;
        public string EvaluationVersion { get; set; } =
            PlaybackQualityRunResult.CurrentEvaluationVersion;
        public string EvaluationScope { get; set; } = "corpus";
        public string Action { get; set; } = "collect-comparable-evidence";
        public string Decision { get; set; } = "collect-comparable-evidence";
        public string Risk { get; set; } = "high";
        public List<string> Reasons { get; } = new List<string>();
        public List<string> Blockers { get; } = new List<string>();
        public CandidateEvaluationGate ActiveGate { get; set; } = new CandidateEvaluationGate();
        public List<CandidateEvaluationGate> EvidenceGates { get; } =
            new List<CandidateEvaluationGate>();
        public PlaybackQualityReferenceManifestValidation ManifestValidation { get; set; } =
            new PlaybackQualityReferenceManifestValidation();
        public PlaybackQualityReferenceReportSetValidation BaselineReportSetValidation { get; set; } =
            new PlaybackQualityReferenceReportSetValidation();
        public PlaybackQualityReferenceReportSetValidation CandidateReportSetValidation { get; set; } =
            new PlaybackQualityReferenceReportSetValidation();
        public ReportAnalysisSummary BaselineReportAnalysis { get; set; } =
            new ReportAnalysisSummary();
        public ReportAnalysisSummary CandidateReportAnalysis { get; set; } =
            new ReportAnalysisSummary();
        public PlaybackQualityComparisonSuite Suite { get; set; } =
            new PlaybackQualityComparisonSuite();
    }

    private sealed class PlaybackQualityReportEnvelope
    {
        public PlaybackQualityReportEnvelope(
            string relativePath,
            PlaybackQualityReport report,
            PlaybackQualityModelAnalysis? modelAnalysis,
            PlaybackQualityCaseMetadata caseMetadata,
            IEnumerable<string>? presentSignals = null,
            bool hasSignalPresenceEvidence = false)
        {
            RelativePath = relativePath;
            Report = report;
            ModelAnalysis = modelAnalysis;
            CaseMetadata = caseMetadata;
            HasSignalPresenceEvidence = hasSignalPresenceEvidence;
            if (presentSignals != null)
            {
                foreach (var signal in presentSignals)
                {
                    AddUnique(PresentSignals, signal);
                }
            }
        }

        public string RelativePath { get; }
        public PlaybackQualityReport Report { get; }
        public PlaybackQualityModelAnalysis? ModelAnalysis { get; }
        public PlaybackQualityCaseMetadata CaseMetadata { get; }
        public bool HasSignalPresenceEvidence { get; }
        public List<string> PresentSignals { get; } = new List<string>();
    }

    private sealed class ReportAnalysisSummary
    {
        public int SchemaVersion { get; set; } = 1;
        public string EvaluationVersion { get; set; } =
            PlaybackQualityRunResult.CurrentEvaluationVersion;
        public string Action { get; set; } = "";
        public string Decision { get; set; } = "";
        public string Risk { get; set; } = "";
        public CandidateEvaluationGateConfidence Confidence { get; set; } =
            new CandidateEvaluationGateConfidence();
        public int TotalReportCount { get; set; }
        public int AnalyzedReportCount { get; set; }
        public int UnavailableReportCount { get; set; }
        public int BlockedReportCount { get; set; }
        public int SkippedReportCount { get; set; }
        public List<string> Blockers { get; } = new List<string>();
        public List<string> Signals { get; } = new List<string>();
        public List<string> FailureAreas { get; } = new List<string>();
        public List<string> TargetFailureAreas { get; } = new List<string>();
        public List<string> TargetCaseIds { get; } = new List<string>();
        public List<string> CodeTargets { get; } = new List<string>();
        public List<string> SuggestedNextActions { get; } = new List<string>();
        public List<string> EvidenceSources { get; } = new List<string>();
        public List<string> Limitations { get; } = new List<string>();
        public ReportAnalysisPlaybackEvidence PlaybackEvidence { get; set; } =
            new ReportAnalysisPlaybackEvidence();
        public List<ReportAnalysisCapabilityCoverage> CapabilityCoverage { get; } =
            new List<ReportAnalysisCapabilityCoverage>();
        public List<PlaybackQualitySuiteNextAction> NextActions { get; } =
            new List<PlaybackQualitySuiteNextAction>();
        public List<ReportAnalysisCase> Cases { get; } =
            new List<ReportAnalysisCase>();
    }

    private sealed class ReportAnalysisPlaybackEvidence
    {
        public string Scope { get; set; } = "none";
        public string Status { get; set; } = "missing";
        public bool CanEvaluateNativePlayback { get; set; }
        public bool CanEvaluateOrchestration { get; set; }
        public List<string> Reasons { get; } = new List<string>();
    }

    private sealed class ReportAnalysisCapabilityCoverage
    {
        public string Capability { get; set; } = "";
        public string FailureArea { get; set; } = "";
        public string Status { get; set; } = "not-observed";
        public int EvidenceCaseCount { get; set; }
        public int MissingCaseCount { get; set; }
        public int BlockedCaseCount { get; set; }
        public List<string> RequiredSignals { get; } = new List<string>();
        public List<string> EvidenceSignals { get; } = new List<string>();
        public List<string> MissingSignals { get; } = new List<string>();
        public List<string> Blockers { get; } = new List<string>();
        public List<string> CaseIds { get; } = new List<string>();
        public List<string> SuggestedNextActions { get; } = new List<string>();
    }

    private sealed class ReportAnalysisCapabilityDefinition
    {
        public ReportAnalysisCapabilityDefinition(
            string capability,
            string failureArea,
            string suggestedNextAction,
            bool missingWhenAbsent,
            params string[] signals)
        {
            Capability = capability;
            FailureArea = failureArea;
            SuggestedNextAction = suggestedNextAction;
            MissingWhenAbsent = missingWhenAbsent;
            foreach (var signal in signals)
            {
                AddUnique(Signals, signal);
            }
        }

        public string Capability { get; }

        public string FailureArea { get; }

        public string SuggestedNextAction { get; }

        public bool MissingWhenAbsent { get; }

        public string PrimarySignal => Signals.Count == 0 ? "" : Signals[0];

        public List<string> Signals { get; } = new List<string>();
    }

    private sealed class ReportAnalysisCase
    {
        public string CaseId { get; set; } = "";
        public bool HasModelAnalysis { get; set; }
        public string Status { get; set; } = "";
        public string Result { get; set; } = "";
        public string ExpectedBehavior { get; set; } = "";
        public string ActualBehavior { get; set; } = "";
        public string PrimaryFailureClass { get; set; } = "";
        public string PrimaryFailureArea { get; set; } = "";
        public bool CanOptimizePlaybackCore { get; set; }
        public bool IsBlocked { get; set; }
        public List<string> Blockers { get; } = new List<string>();
        public List<string> Signals { get; } = new List<string>();
        public List<string> MissingSignals { get; } = new List<string>();
        public List<string> FailureAreas { get; } = new List<string>();
        public List<string> TargetFailureAreas { get; } = new List<string>();
        public List<string> CodeTargets { get; } = new List<string>();
        public List<string> SuggestedNextActions { get; } = new List<string>();
    }

    private sealed class CandidateEvaluationGate
    {
        public string Name { get; set; } = "";
        public string Status { get; set; } = "";
        public string Action { get; set; } = "";
        public string Risk { get; set; } = "";
        public string Summary { get; set; } = "";
        public CandidateEvaluationGateConfidence Confidence { get; set; } =
            new CandidateEvaluationGateConfidence();
        public CandidateEvaluationGateResultCounts ResultCounts { get; set; } =
            new CandidateEvaluationGateResultCounts();
        public List<string> Blockers { get; } = new List<string>();
        public List<string> Signals { get; } = new List<string>();
        public PlaybackQualityComparisonSuiteEnvironment? Environment { get; set; }
        public List<string> FailureAreas { get; } = new List<string>();
        public List<string> TargetFailureAreas { get; } = new List<string>();
        public List<string> TargetCaseIds { get; } = new List<string>();
        public List<string> CaseIds { get; } = new List<string>();
        public List<PlaybackQualitySuiteSignalSummary> SignalSummaries { get; } =
            new List<PlaybackQualitySuiteSignalSummary>();
        public List<string> CodeTargets { get; } = new List<string>();
        public List<string> SuggestedNextActions { get; } = new List<string>();
        public List<PlaybackQualitySuiteNextAction> NextActions { get; } =
            new List<PlaybackQualitySuiteNextAction>();
    }

    private sealed class CandidateEvaluationGateConfidence
    {
        public string Level { get; set; } = "";
        public int TotalCount { get; set; }
        public int StrongCount { get; set; }
        public int PartialCount { get; set; }
        public int WeakCount { get; set; }
        public int InsufficientEvidenceCount { get; set; }
        public List<string> Signals { get; } = new List<string>();
        public List<string> Reasons { get; } = new List<string>();
    }

    private sealed class CandidateEvaluationGateResultCounts
    {
        public int TotalCount { get; set; }
        public int ImprovedCount { get; set; }
        public int RegressedCount { get; set; }
        public int MixedCount { get; set; }
        public int UnchangedCount { get; set; }
        public int InsufficientEvidenceCount { get; set; }
        public int PolicyChangeCount { get; set; }
    }

    private sealed class PlaybackQualityRunPlan
    {
        public int SchemaVersion { get; set; } = 1;
        public string EvaluationVersion { get; set; } =
            PlaybackQualityRunResult.CurrentEvaluationVersion;
        public int CaseCount { get; set; }
        public int DurationSeconds { get; set; }
        public string SourceRevision { get; set; } = "";
        public string ReportsDirectory { get; set; } = "";
        public PlaybackQualityRunPlanFilters Filters { get; set; } =
            new PlaybackQualityRunPlanFilters();
        public List<string> EvidenceRequirements { get; } = new List<string>();
        public List<PlaybackQualityRunPlanCase> Cases { get; } =
            new List<PlaybackQualityRunPlanCase>();
        public PlaybackQualityReferenceManifestValidation ManifestValidation { get; set; } =
            new PlaybackQualityReferenceManifestValidation();
    }

    private sealed class PlaybackQualityRunPlanFilters
    {
        public List<string> Purposes { get; } = new List<string>();
        public int? MaxTier { get; set; }
    }

    private sealed class PlaybackQualityRunPlanCase
    {
        public string CaseId { get; set; } = "";
        public string Category { get; set; } = "stable";
        public string Severity { get; set; } = "medium";
        public string Stability { get; set; } = "stable";
        public string RunId { get; set; } = "";
        public string Scenario { get; set; } = "";
        public string SourceUri { get; set; } = "";
        public int Tier { get; set; }
        public List<string> Purpose { get; } = new List<string>();
        public int DurationSeconds { get; set; }
        public int PauseSeconds { get; set; }
        public string SourceRevision { get; set; } = "";
        public string CaptureMode { get; set; } = "";
        public string ReportRelativePath { get; set; } = "";
        public string ReportPath { get; set; } = "";
        public List<string> RequiredSignals { get; } = new List<string>();
        public PlaybackQualityExpected Expected { get; set; } =
            new PlaybackQualityExpected();
        public DevelopmentNavigationCommand? DevCommand { get; set; }
    }
}
