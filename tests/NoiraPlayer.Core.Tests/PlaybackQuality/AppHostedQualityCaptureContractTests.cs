using System;
using System.IO;
using System.Linq;
using NoiraPlayer.Core.PlaybackQuality;
using NoiraPlayer.Core.Playback;
using System.Xml.Linq;
#if DEBUG
using System.Threading.Tasks;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.App.Playback;
using NoiraPlayer.Core.Diagnostics;
#endif
using Xunit;

namespace NoiraPlayer.Core.Tests.PlaybackQuality;

public sealed class AppHostedQualityCaptureContractTests
{
    [Fact]
    public void Only_debug_and_tools_reference_quality_analysis()
    {
        var core = typeof(PlaybackOrchestrator).Assembly;
        var quality = typeof(PlaybackQualityEvaluator).Assembly;
        Assert.Equal("NoiraPlayer.Quality", quality.GetName().Name);
        Assert.Same(core, typeof(PlaybackQualityMetricsSnapshot).Assembly);
        Assert.DoesNotContain(core.GetReferencedAssemblies(), a => a.Name == quality.GetName().Name);
        Assert.Contains(quality.GetReferencedAssemblies(), a => a.Name == core.GetName().Name);
        var root = FindRepositoryRoot();
        var app = XDocument.Load(Path.Combine(root, "src", "NoiraPlayer.App", "NoiraPlayer.App.Modern.csproj"));
        var reference = Assert.Single(app.Descendants("ProjectReference"),
            r => ((string?)r.Attribute("Include"))?.EndsWith("NoiraPlayer.Quality.csproj", StringComparison.Ordinal) == true);
        Assert.Equal("'$(Configuration)' == 'Debug'", (string?)reference.Attribute("Condition"));
        foreach (var tool in new[] { "Cli", "Headless", "Runner" })
        {
            var name = "NoiraPlayer.PlaybackQuality." + tool;
            var project = XDocument.Load(Path.Combine(root, "tools", name, name + ".csproj"));
            Assert.Contains(project.Descendants("ProjectReference"),
                r => ((string?)r.Attribute("Include"))?.EndsWith("NoiraPlayer.Quality.csproj", StringComparison.Ordinal) == true);
        }
    }

#if DEBUG
    [Fact]
    public async Task Debug_open_failure_is_attributed_to_the_original_run_without_Windows_storage()
    {
        const string json = """
            {"route":"quality-run","runId":"sample","itemId":"item","scenario":"playback","durationSeconds":1}
            """;
        Assert.True(DevelopmentNavigationCommand.TryParseJson(json, out var command, out var error), error);
        var request = new DebugQualityLaunchRequest(command!, DateTimeOffset.UtcNow);
        Assert.Equal(10, request.QualityRunDurationSeconds);
        Assert.IsType<PlaybackLaunchRequest>(request.ForRetry(100));
        var backend = new IdleBackend();
        var output = new TestOutput();
        var capture = new DebugQualityCapture(request, backend, new PlaybackOrchestrator(backend),
            () => 0, () => false, output);
        await capture.WriteQualityRunErrorReportAsync(new InvalidOperationException("fixture"));
        Assert.Equal("sample", output.RunId);
        Assert.Equal("capture-error", output.Status);
        Assert.Equal("app-hosted-quality-run.playback-command-failed", output.Report!.Error.Code);
        Assert.False(output.Report.Execution.SourceOpened);
        Assert.False(output.Report.Execution.PlaybackSampleObserved);
    }

    private sealed class IdleBackend : IPlaybackBackend
    {
        public event EventHandler<PlaybackStateChangedEventArgs>? StateChanged { add { } remove { } }
        public long CurrentPositionTicks => 0;
        public long DurationTicks => 0;
        public Task StartAsync(PlaybackDescriptor descriptor) => throw new NotSupportedException();
        public Task PauseAsync() => throw new NotSupportedException();
        public Task ResumeAsync() => throw new NotSupportedException();
        public Task SeekAsync(long positionTicks) => throw new NotSupportedException();
        public Task StopAsync() => throw new NotSupportedException();
    }

    private sealed class TestOutput : IDebugQualityOutput
    {
        public string? Status { get; private set; }
        public string? RunId { get; private set; }
        public PlaybackQualityReport? Report { get; private set; }
        public Task LogAsync(string message) => throw new InvalidOperationException(message);
        public Task<string> WriteQualityRunReportAsync(string runId, PlaybackQualityRunResult result)
        {
            RunId = runId;
            Report = result.Report;
            return Task.FromResult("fixture.json");
        }
        public Task WriteQualityRunCommandResultAsync(string status, string detail)
        {
            Status = status;
            return Task.CompletedTask;
        }
    }
#endif

    [Fact]
    public void Debug_Quality_Run_Route_Is_Wired_To_Playback_Capture()
    {
        var root = FindRepositoryRoot();
        var mainPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "MainPage.xaml.cs"));
        var webBridge = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Web", "NoiraWebBridge.cs"));
        var launchRequest = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Navigation", "DebugQualityLaunchRequest.cs"));
        var regular = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Navigation", "PlaybackLaunchRequest.cs"));
        Assert.DoesNotContain("Quality", regular, StringComparison.Ordinal);
        Assert.DoesNotContain("DevelopmentNavigationCommand", regular, StringComparison.Ordinal);
        var playbackPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));
        var qualityCli = File.ReadAllText(Path.Combine(root, "tools", "NoiraPlayer.PlaybackQuality.Cli", "Program.cs"));

        Assert.Contains("PostWebMessageAsJson", mainPage, StringComparison.Ordinal);
        Assert.Contains("case Wire.PlaybackNativePlayItem:", webBridge, StringComparison.Ordinal);
        Assert.Contains("Frame.Navigate(", mainPage, StringComparison.Ordinal);
        Assert.Contains("typeof(PlaybackPage)", mainPage, StringComparison.Ordinal);
        Assert.Contains("new PlaybackLaunchRequest(", webBridge, StringComparison.Ordinal);
        Assert.Contains("play.ItemId", webBridge, StringComparison.Ordinal);
        Assert.Contains("play.ItemName", webBridge, StringComparison.Ordinal);
        Assert.Contains("play.StartPositionTicks", webBridge, StringComparison.Ordinal);
        Assert.Contains("play.MediaSourceId", webBridge, StringComparison.Ordinal);
        // A diagnostic pin must check what arrived from the details page. Filtering
        // PlaybackInfo to the expected ID here would conceal a lost selection.
        Assert.Contains("launch.ItemId!=HarnessSession.Item||launch.MediaSourceId!=HarnessSession.Source",
            new string(mainPage.Where(c => !char.IsWhiteSpace(c)).ToArray()), StringComparison.Ordinal);
        Assert.DoesNotContain("sources.Where(s => s.Id == HarnessSession.Source)", playbackPage, StringComparison.Ordinal);
        Assert.Contains("descriptor.MediaSource.Id != HarnessSession.Source", playbackPage, StringComparison.Ordinal);
        Assert.Contains("play.RuntimeTicks", webBridge, StringComparison.Ordinal);
        Assert.DoesNotContain("playback.getDirectStream", webBridge, StringComparison.Ordinal);
        Assert.DoesNotContain("<video", File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.Web", "src", "App.tsx")), StringComparison.Ordinal);
        Assert.Contains("command.Route != \"quality-run\"", mainPage, StringComparison.Ordinal);
        Assert.Contains("new DebugQualityLaunchRequest", mainPage, StringComparison.Ordinal);
        Assert.DoesNotContain(
            "command.Route != \"quality-run\" ||\r\n                    string.IsNullOrWhiteSpace(command.StreamUrl)",
            mainPage,
            StringComparison.Ordinal);

        Assert.Contains("public string QualityRunId { get; }", launchRequest, StringComparison.Ordinal);
        Assert.Contains("public string DirectStreamUrl { get; }", launchRequest, StringComparison.Ordinal);
        Assert.Contains("public bool HasDirectStreamUrl", launchRequest, StringComparison.Ordinal);
        Assert.Contains("DebugQualityLaunchRequest : PlaybackLaunchRequest", launchRequest, StringComparison.Ordinal);
        Assert.Contains("public string QualityScenario { get; }", launchRequest, StringComparison.Ordinal);
        Assert.Contains("public long? QualitySeekTargetPositionTicks { get; }", launchRequest, StringComparison.Ordinal);
        Assert.Contains("command.SeekTargetPositionTicks", launchRequest, StringComparison.Ordinal);
        Assert.Contains(
            "SeekTargetPositionTicks = referenceCase.SeekTargetPositionTicks",
            qualityCli,
            StringComparison.Ordinal);
        Assert.Contains("public int QualityPauseSeconds { get; }", launchRequest, StringComparison.Ordinal);
        Assert.Contains("command.PauseSeconds", launchRequest, StringComparison.Ordinal);
        Assert.Contains("command.SourceLocator", launchRequest, StringComparison.Ordinal);
        Assert.Contains("command.SourceRevision", launchRequest, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityExpected?", launchRequest, StringComparison.Ordinal);

        Assert.Contains("StartLaunchRequestPlaybackAsync", playbackPage, StringComparison.Ordinal);
        Assert.Contains("StartDirectStreamQualityRunPlaybackAsync", playbackPage, StringComparison.Ordinal);
        Assert.Contains("CreateDirectStreamQualityRunSource", playbackPage, StringComparison.Ordinal);
        Assert.Contains("ScheduleQualityRunCapture", playbackPage, StringComparison.Ordinal);
        Assert.DoesNotContain("RunQualityRunScenarioAsync", playbackPage, StringComparison.Ordinal);
        Assert.DoesNotContain("ComposeRunResult", playbackPage, StringComparison.Ordinal);
        var capture = ReadCapture(root);
        var output = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Playback", "DebugQualityOutput.cs"));
        Assert.Contains("RunQualityRunScenarioAsync", capture, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityExecutionScenario.SubtitleSwitch", capture, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.SwitchSubtitleStreamAsync", capture, StringComparison.Ordinal);
        Assert.Contains("SubtitleCueRenderCount", capture, StringComparison.Ordinal);
        Assert.Contains(
            "PlaybackQualityInteractionEvidencePolicy.IsPauseResumeRecovered",
            capture,
            StringComparison.Ordinal);
        Assert.Contains(
            "PlaybackQualityInteractionEvidencePolicy.IsAudioSwitchRecovered",
            capture,
            StringComparison.Ordinal);
        Assert.Contains("SubmittedAudioFrames", capture, StringComparison.Ordinal);
        Assert.Contains("beforeMetrics.SelectedAudioStreamIndex", capture, StringComparison.Ordinal);
        Assert.Contains("RenderedVideoFrames", capture, StringComparison.Ordinal);
        Assert.Contains("request.QualityPauseSeconds", capture, StringComparison.Ordinal);
        Assert.Contains("request.QualitySourceLocator", capture, StringComparison.Ordinal);
        Assert.Contains("request.QualitySourceRevision", capture, StringComparison.Ordinal);
        Assert.Contains("requestedPauseSeconds=", capture, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.PauseAsync()", capture, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.ResumeAsync()", capture, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.SeekAsync", capture, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.StopAsync()", capture, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityCaptureReferenceCaseFactory.Create", capture, StringComparison.Ordinal);
        Assert.Contains("Scenario = referenceCase.ExecutionRequirement.Scenario", capture, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityRuntimeEvidenceCollector.ComposeRunResult", capture, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityInteractionCapture.Create", capture, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityInteractionCapture.CreatePauseResume", capture, StringComparison.Ordinal);
        Assert.Contains("interaction", capture, StringComparison.Ordinal);
        Assert.Contains("WriteQualityRunErrorReportAsync", capture, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityRuntimeEvidenceCollector.ComposeErrorRunResult", capture, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityCapturedReportPath.GetReportRelativePath", output, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityReportSerializer.Serialize", output, StringComparison.Ordinal);
        Assert.Contains("lifecycle.Events.Add", capture, StringComparison.Ordinal);
        Assert.Contains("\"pause\"", capture, StringComparison.Ordinal);
        Assert.Contains("\"resume\"", capture, StringComparison.Ordinal);
        Assert.Contains("\"seek\"", capture, StringComparison.Ordinal);
        Assert.Contains("\"stop\"", capture, StringComparison.Ordinal);
        Assert.Contains("quality-run", output, StringComparison.Ordinal);
        Assert.Contains("captured", output, StringComparison.Ordinal);
    }

    [Fact]
    public void Debug_Quality_Run_Native_Open_Failure_Is_Exported_As_Error_Evidence()
    {
        var root = FindRepositoryRoot();
        var playbackPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));
        var scheduleMethod = ExtractMethodBody(ReadCapture(root), "internal void ScheduleQualityRunCapture");
        var stateChangedMethod = ExtractMethodBody(playbackPage, "private async void Orchestrator_OnStateChanged");

        Assert.Contains("_lastPlaybackFailureMessage = args.Message", stateChangedMethod, StringComparison.Ordinal);
        Assert.Contains("WriteQualityRunErrorReportAsync", scheduleMethod, StringComparison.Ordinal);
        Assert.Contains("lastPlaybackFailureMessage", scheduleMethod, StringComparison.Ordinal);
        Assert.DoesNotContain("capture-skipped", scheduleMethod, StringComparison.Ordinal);
    }

    [Fact]
    public void Debug_Quality_Run_Captures_Runtime_Evidence_Before_Stopping_Playback()
    {
        var root = FindRepositoryRoot();
        var capture = ReadCapture(root);
        var captureMethod = ExtractMethodBody(capture, "private async Task CaptureQualityRunAsync");
        var scenarioMethod = ExtractMethodBody(
            capture,
            "private async Task<PlaybackQualityInteractionEvidence?> RunQualityRunScenarioAsync");
        var seekProbeMethod = ExtractMethodBody(capture, "private async Task RunQualityRunSeekProbeAsync");

        var captureEvidenceIndex = captureMethod.IndexOf(
            "CaptureQualityRunEvidence(_backend, capturedDescriptor)",
            StringComparison.Ordinal);
        var scenarioIndex = captureMethod.IndexOf(
            "await RunQualityRunScenarioAsync",
            StringComparison.Ordinal);
        var stopIndex = captureMethod.IndexOf(
            "await StopQualityRunPlaybackAsync",
            StringComparison.Ordinal);

        Assert.DoesNotContain("_orchestrator.StopAsync()", scenarioMethod, StringComparison.Ordinal);
        Assert.Contains("Stopwatch.StartNew()", captureMethod, StringComparison.Ordinal);
        Assert.Contains("sampleObservationClock.Elapsed", scenarioMethod, StringComparison.Ordinal);
        Assert.Contains("sampleObservationClock.Stop()", scenarioMethod, StringComparison.Ordinal);
        Assert.Contains("sampleObservationClock.Start()", scenarioMethod, StringComparison.Ordinal);
        Assert.Contains(
            "sampleObservationClock.Elapsed.TotalMilliseconds",
            captureMethod,
            StringComparison.Ordinal);
        Assert.DoesNotContain("sampleObservedAtUtc - sampleStartedAtUtc", captureMethod, StringComparison.Ordinal);
        Assert.Contains("ObservedSampleWallClockDurationMs", capture, StringComparison.Ordinal);
        var seek = seekProbeMethod.IndexOf("await _orchestrator.SeekAsync", StringComparison.Ordinal);
        Assert.True(seek > 0);
        var beforeSeek = seekProbeMethod[..seek];
        Assert.Contains("position.PreSeekDroppedVideoFrames = beforeSeek.DroppedVideoFrames", beforeSeek, StringComparison.Ordinal);
        Assert.Contains("position.PreSeekPrerollDroppedFrames = beforeSeek.SeekPrerollDroppedFrames", beforeSeek, StringComparison.Ordinal);
        Assert.Contains("Stopwatch.StartNew()", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("SeekOperationDurationMs = seekStartedAt.Elapsed.TotalMilliseconds", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("await WaitForQualityRunSeekPresentationAsync", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("SeekRecoveryDurationMs = seekStartedAt.Elapsed.TotalMilliseconds", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("SeekLockWaitDurationMs = metrics.SeekLockWaitDurationMs", capture, StringComparison.Ordinal);
        Assert.Contains("SeekExecutionDurationMs = metrics.SeekExecutionDurationMs", capture, StringComparison.Ordinal);
        Assert.Contains("SeekMediaRepositionDurationMs = metrics.SeekMediaRepositionDurationMs", capture, StringComparison.Ordinal);
        Assert.Contains("SeekPrerollRenderDurationMs = metrics.SeekPrerollRenderDurationMs", capture, StringComparison.Ordinal);
        Assert.Contains("SeekWorkerRestartDurationMs = metrics.SeekWorkerRestartDurationMs", capture, StringComparison.Ordinal);
        Assert.DoesNotContain("await Task.Delay(shortDelay)", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("request.QualitySeekTargetPositionTicks", seekProbeMethod, StringComparison.Ordinal);
        Assert.DoesNotContain("CalculateQualityRunSeekTargetTicks", capture, StringComparison.Ordinal);
        Assert.True(captureEvidenceIndex >= 0, "quality-run capture must sample runtime evidence.");
        Assert.True(scenarioIndex >= 0, "quality-run capture must execute the selected scenario.");
        Assert.True(stopIndex >= 0, "quality-run capture must stop playback after evidence is captured.");
        Assert.True(
            scenarioIndex < captureEvidenceIndex,
            "quality-run must capture evidence after the selected scenario has executed.");
        Assert.True(
            captureEvidenceIndex < stopIndex,
            "quality-run must sample playback metrics before StopAsync resets native runtime metrics.");
        Assert.Contains("EnrichQualityRunTimelineEvidence(position, evidence.MetricsProvider)", captureMethod, StringComparison.Ordinal);
        Assert.Contains("SeekDemuxTargetTicks = metrics.SeekDemuxTargetTicks", capture, StringComparison.Ordinal);
        Assert.Contains("FirstPresentedPositionTicks = metrics.FirstPresentedPositionTicks", capture, StringComparison.Ordinal);
        Assert.Contains("SeekRecoveryDurationMs = metrics.SeekRecoveryDurationMs", capture, StringComparison.Ordinal);
        var sample = new PlaybackQualityMetricsSnapshot { SeekRecoveryDurationMs = 125 };
        Assert.Equal(sample.SeekRecoveryDurationMs, sample.Copy().SeekRecoveryDurationMs);
        Assert.Contains("SeekPacketCacheEnabled = metrics.SeekPacketCacheEnabled", capture, StringComparison.Ordinal);
        Assert.Contains("SeekPacketCacheHit = metrics.SeekPacketCacheHit", capture, StringComparison.Ordinal);
        Assert.Contains("SeekPacketCachePacketCount = metrics.SeekPacketCachePacketCount", capture, StringComparison.Ordinal);
        Assert.Contains("SeekPacketCacheBytes = metrics.SeekPacketCacheBytes", capture, StringComparison.Ordinal);
        Assert.Contains("SeekPacketCacheWindowDurationTicks = metrics.SeekPacketCacheWindowDurationTicks", capture, StringComparison.Ordinal);
        Assert.Contains("SeekFallbackReason =", capture, StringComparison.Ordinal);
        Assert.Contains("PostSeekPositionTicks = metrics.VideoPositionTicks", capture, StringComparison.Ordinal);
        Assert.Contains("PostSeekAdvanced =", capture, StringComparison.Ordinal);
        Assert.Contains("evidence.Diagnostics", captureMethod, StringComparison.Ordinal);
        Assert.Contains("evidence.MetricsProvider", captureMethod, StringComparison.Ordinal);
        Assert.Contains("result.Report.Execution.OpenedSourceHash =", captureMethod, StringComparison.Ordinal);
        Assert.Contains(
            "PlaybackQualitySourceFingerprint.ComputeOpenedMediaSignature(result.Report)",
            captureMethod,
            StringComparison.Ordinal);
        Assert.Contains(
            "result.Report.Execution.OpenedSourceHashKind =",
            captureMethod,
            StringComparison.Ordinal);
        Assert.Contains("OpenedSourceHash = \"\"", capture, StringComparison.Ordinal);
        Assert.DoesNotContain("OpenedSourceHash = sourceOpened ? locatorHash : \"\"", capture, StringComparison.Ordinal);
    }

    [Fact]
    public void Interactive_Playback_Requests_All_Versions_And_Only_Pins_Diagnostics()
    {
        var root = FindRepositoryRoot();
        var playbackPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));
        var startItemPlaybackMethod = ExtractMethodBody(playbackPage, "private async Task StartItemPlaybackAsync");

        Assert.Contains("InteractiveRequestGuard.WithTimeoutAsync", startItemPlaybackMethod, StringComparison.Ordinal);
        Assert.Contains("() =>", startItemPlaybackMethod, StringComparison.Ordinal);
        Assert.Contains("playbackInfoClient.GetPlaybackInfoAsync", startItemPlaybackMethod, StringComparison.Ordinal);
        Assert.Contains("playbackInfoSession", startItemPlaybackMethod, StringComparison.Ordinal);
        Assert.Contains("playbackInfoItemId", startItemPlaybackMethod, StringComparison.Ordinal);
        var compactMethod = new string(startItemPlaybackMethod.Where(value => !char.IsWhiteSpace(value)).ToArray());
        Assert.Contains(
            "playbackInfoClient.GetPlaybackInfoAsync(playbackInfoSession,playbackInfoItemId,IsQualityRun(request)?request.MediaSourceId:string.Empty,cancellation)",
            compactMethod,
            StringComparison.Ordinal);
        Assert.Contains("varcancellation=_playback.OpenToken;", compactMethod, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.StartAsync(request.ItemId,sources,request.StartPositionTicks,request.MediaSourceId,", compactMethod, StringComparison.Ordinal);
        Assert.Contains("EmbyRequestTimeoutPolicy.InteractiveRequestTimeout", startItemPlaybackMethod, StringComparison.Ordinal);
    }

    [Fact]
    public void Debug_Quality_Run_Captures_Attributable_Startup_Stages()
    {
        var root = FindRepositoryRoot();
        var playbackPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));
        var startItemPlaybackMethod = ExtractMethodBody(playbackPage, "private async Task StartItemPlaybackAsync");
        var startDirectStreamMethod = ExtractMethodBody(playbackPage, "private async Task StartDirectStreamQualityRunPlaybackAsync");
        var captureMethod = ExtractMethodBody(ReadCapture(root), "private async Task CaptureQualityRunAsync");

        Assert.Contains("emby.playback-info", startItemPlaybackMethod, StringComparison.Ordinal);
        Assert.Contains("app.native-surface", startItemPlaybackMethod, StringComparison.Ordinal);
        Assert.Contains("app.open-dispatch", startItemPlaybackMethod, StringComparison.Ordinal);
        Assert.Contains("native.open", startItemPlaybackMethod, StringComparison.Ordinal);
        Assert.Contains("app.native-surface", startDirectStreamMethod, StringComparison.Ordinal);
        Assert.Contains("app.open-dispatch", startDirectStreamMethod, StringComparison.Ordinal);
        Assert.Contains("native.open", startDirectStreamMethod, StringComparison.Ordinal);
        Assert.Contains("startup.Stages", captureMethod, StringComparison.Ordinal);
    }

    [Fact]
    public void Debug_Quality_Run_Frozen_Metrics_Preserve_Native_Open_Timing()
    {
        var capture = ReadCapture(FindRepositoryRoot());
        Assert.Contains("metrics.Copy()", capture, StringComparison.Ordinal);
        Assert.Contains("metrics = _metrics.Copy()", capture, StringComparison.Ordinal);
        var sample = new PlaybackQualityMetricsSnapshot();
        // Exercise all scalar and nested samples, including newly added counters.
        static void Fill(object target)
        {
            foreach (var property in target.GetType().GetProperties().Where(p => p.CanWrite))
            {
                var type = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;
                if (type == typeof(string)) property.SetValue(target, "sample");
                else if (type.IsPrimitive) property.SetValue(target, Convert.ChangeType(1, type));
                else
                {
                    var nested = Activator.CreateInstance(type)!;
                    Fill(nested);
                    property.SetValue(target, nested);
                }
            }
        }
        Fill(sample);
        var frozen = sample.Copy();
        Assert.NotSame(sample, frozen);
        Assert.Equal(System.Text.Json.JsonSerializer.Serialize(sample), System.Text.Json.JsonSerializer.Serialize(frozen));
        foreach (var property in typeof(PlaybackQualityMetricsSnapshot).GetProperties())
        {
            if (property.PropertyType.IsClass && property.PropertyType != typeof(string))
                Assert.NotSame(property.GetValue(sample), property.GetValue(frozen));
        }
        sample.PlaybackTransportCalls.ReadWaitMs = 99;
        Assert.Equal(1, frozen.PlaybackTransportCalls.ReadWaitMs);
    }

    [Fact]
    public void Debug_Quality_Run_Direct_Stream_Source_Projects_Expected_Metadata()
    {
        var root = FindRepositoryRoot();
        var playbackPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));
        var sourceMethod = ExtractMethodBody(
            playbackPage,
            "private static EmbyMediaSource CreateDirectStreamQualityRunSource");

        Assert.Contains("Width = expected == null ? 0 : expected.Width", sourceMethod, StringComparison.Ordinal);
        Assert.Contains("Height = expected == null ? 0 : expected.Height", sourceMethod, StringComparison.Ordinal);
        Assert.Contains("HdrProfile = CreateQualityRunHdrProfile(expected)", sourceMethod, StringComparison.Ordinal);
        Assert.Contains("Codec = expected == null ? \"\" : expected.Codec", sourceMethod, StringComparison.Ordinal);
        Assert.Contains("VideoRange = expected == null ? \"\" : expected.VideoRange", sourceMethod, StringComparison.Ordinal);
        Assert.Contains("ColorPrimaries = expected == null ? \"\" : expected.ColorPrimaries", sourceMethod, StringComparison.Ordinal);
        Assert.Contains("ColorTransfer = expected == null ? \"\" : expected.ColorTransfer", sourceMethod, StringComparison.Ordinal);
        Assert.Contains("ColorSpace = expected == null ? \"\" : expected.ColorSpace", sourceMethod, StringComparison.Ordinal);
        Assert.Contains("CreateQualityRunHdrProfile", playbackPage, StringComparison.Ordinal);
        Assert.Contains("ParseQualityRunHdrKind", playbackPage, StringComparison.Ordinal);
    }

    [Fact]
    public void Debug_Native_WinRt_Display_Status_Projects_Refresh_Rate()
    {
        var root = FindRepositoryRoot();
        var playbackEngine = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Playback", "WinRtNativePlaybackEngine.cs"));
        var displayStatusProperty = ExtractMethodBody(
            playbackEngine,
            "public PlaybackDisplayStatus DisplayStatus");

        Assert.Contains("status.RefreshRateHz", displayStatusProperty, StringComparison.Ordinal);
    }

    [Fact]
    public void Debug_Quality_Run_Uses_Software_Refresh_Snapshot_When_Display_Refresh_Is_Missing()
    {
        var root = FindRepositoryRoot();
        var capture = ReadCapture(root);
        var captureEvidenceMethod = ExtractMethodBody(
            capture,
            "private static QualityRunEvidence CaptureQualityRunEvidence");

        Assert.Contains("CaptureQualityRunEvidence(", capture, StringComparison.Ordinal);
        Assert.Contains("IPlaybackBackend backend", capture, StringComparison.Ordinal);
        Assert.Contains("PlaybackDescriptor descriptor", capture, StringComparison.Ordinal);
        Assert.Contains("CreateQualityRunDisplayStatus", captureEvidenceMethod, StringComparison.Ordinal);
        Assert.Contains("PlaybackRefreshRatePolicy.SelectSoftwareOnlyRefreshRateSnapshot", capture, StringComparison.Ordinal);
        Assert.Contains("descriptor.MediaSource.VideoFrameRate", capture, StringComparison.Ordinal);
    }

    private static string ReadCapture(string root) =>
        File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Playback", "DebugQualityCapture.cs"));

    private static string ExtractMethodBody(string source, string methodName)
    {
        var methodIndex = source.IndexOf(methodName, StringComparison.Ordinal);
        if (methodIndex < 0)
        {
            throw new InvalidOperationException(methodName + " was not found.");
        }

        var openBraceIndex = source.IndexOf('{', methodIndex);
        if (openBraceIndex < 0)
        {
            throw new InvalidOperationException(methodName + " has no opening brace.");
        }

        var depth = 0;
        for (var index = openBraceIndex; index < source.Length; index++)
        {
            if (source[index] == '{')
            {
                depth++;
            }
            else if (source[index] == '}')
            {
                depth--;
                if (depth == 0)
                {
                    return source.Substring(openBraceIndex, index - openBraceIndex + 1);
                }
            }
        }

        throw new InvalidOperationException(methodName + " has no closing brace.");
    }

    private static string FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null)
        {
            if (File.Exists(Path.Combine(directory.FullName, "src", "NoiraPlayer.App", "MainPage.xaml.cs")) &&
                File.Exists(Path.Combine(directory.FullName, "src", "NoiraPlayer.Quality", "PlaybackQuality", "PlaybackQualityReport.cs")))
            {
                return directory.FullName;
            }

            directory = directory.Parent;
        }

        throw new DirectoryNotFoundException("Repository root was not found.");
    }
}
