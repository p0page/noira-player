using System;
using System.IO;
using System.Linq;
using Xunit;

namespace NoiraPlayer.Core.Tests.PlaybackQuality;

public sealed class AppHostedQualityCaptureContractTests
{
    [Fact]
    public void Debug_Quality_Run_Route_Is_Wired_To_Playback_Capture()
    {
        var root = FindRepositoryRoot();
        var mainPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "MainPage.xaml.cs"));
        var webBridge = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Web", "NoiraWebBridge.cs"));
        var launchRequest = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Navigation", "PlaybackLaunchRequest.cs"));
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
        Assert.Contains("PlaybackLaunchRequest.FromDevelopmentQualityRun", mainPage, StringComparison.Ordinal);
        Assert.DoesNotContain(
            "command.Route != \"quality-run\" ||\r\n                    string.IsNullOrWhiteSpace(command.StreamUrl)",
            mainPage,
            StringComparison.Ordinal);

        Assert.Contains("public string QualityRunId { get; }", launchRequest, StringComparison.Ordinal);
        Assert.Contains("public string DirectStreamUrl { get; }", launchRequest, StringComparison.Ordinal);
        Assert.Contains("public bool HasDirectStreamUrl", launchRequest, StringComparison.Ordinal);
        Assert.Contains("public bool IsQualityRun", launchRequest, StringComparison.Ordinal);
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
        Assert.Contains("RunQualityRunScenarioAsync", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityExecutionScenario.SubtitleSwitch", playbackPage, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.SwitchSubtitleStreamAsync", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SubtitleCueRenderCount", playbackPage, StringComparison.Ordinal);
        Assert.Contains(
            "PlaybackQualityInteractionEvidencePolicy.IsPauseResumeRecovered",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains(
            "PlaybackQualityInteractionEvidencePolicy.IsAudioSwitchRecovered",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains("SubmittedAudioFrames", playbackPage, StringComparison.Ordinal);
        Assert.Contains("beforeMetrics.SelectedAudioStreamIndex", playbackPage, StringComparison.Ordinal);
        Assert.Contains("RenderedVideoFrames", playbackPage, StringComparison.Ordinal);
        Assert.Contains("request.QualityPauseSeconds", playbackPage, StringComparison.Ordinal);
        Assert.Contains("request.QualitySourceLocator", playbackPage, StringComparison.Ordinal);
        Assert.Contains("request.QualitySourceRevision", playbackPage, StringComparison.Ordinal);
        Assert.Contains("requestedPauseSeconds=", playbackPage, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.PauseAsync()", playbackPage, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.ResumeAsync()", playbackPage, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.SeekAsync", playbackPage, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.StopAsync()", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityCaptureReferenceCaseFactory.Create", playbackPage, StringComparison.Ordinal);
        Assert.Contains("Scenario = referenceCase.ExecutionRequirement.Scenario", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityRuntimeEvidenceCollector.ComposeRunResult", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityInteractionCapture.Create", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityInteractionCapture.CreatePauseResume", playbackPage, StringComparison.Ordinal);
        Assert.Contains("interaction", playbackPage, StringComparison.Ordinal);
        Assert.Contains("WriteQualityRunErrorReportAsync", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityRuntimeEvidenceCollector.ComposeErrorRunResult", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityCapturedReportPath.GetReportRelativePath", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PlaybackQualityReportSerializer.Serialize", playbackPage, StringComparison.Ordinal);
        Assert.Contains("lifecycle.Events.Add", playbackPage, StringComparison.Ordinal);
        Assert.Contains("\"pause\"", playbackPage, StringComparison.Ordinal);
        Assert.Contains("\"resume\"", playbackPage, StringComparison.Ordinal);
        Assert.Contains("\"seek\"", playbackPage, StringComparison.Ordinal);
        Assert.Contains("\"stop\"", playbackPage, StringComparison.Ordinal);
        Assert.Contains("quality-run", playbackPage, StringComparison.Ordinal);
        Assert.Contains("captured", playbackPage, StringComparison.Ordinal);
    }

    [Fact]
    public void Debug_Quality_Run_Native_Open_Failure_Is_Exported_As_Error_Evidence()
    {
        var root = FindRepositoryRoot();
        var playbackPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));
        var scheduleMethod = ExtractMethodBody(playbackPage, "private void ScheduleQualityRunCapture");
        var stateChangedMethod = ExtractMethodBody(playbackPage, "private async void Orchestrator_OnStateChanged");

        Assert.Contains("_lastPlaybackFailureMessage = args.Message", stateChangedMethod, StringComparison.Ordinal);
        Assert.Contains("WriteQualityRunErrorReportAsync", scheduleMethod, StringComparison.Ordinal);
        Assert.Contains("_lastPlaybackFailureMessage", scheduleMethod, StringComparison.Ordinal);
        Assert.DoesNotContain("capture-skipped", scheduleMethod, StringComparison.Ordinal);
    }

    [Fact]
    public void Debug_Quality_Run_Captures_Runtime_Evidence_Before_Stopping_Playback()
    {
        var root = FindRepositoryRoot();
        var playbackPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));
        var captureMethod = ExtractMethodBody(playbackPage, "CaptureQualityRunAsync");
        var scenarioMethod = ExtractMethodBody(
            playbackPage,
            "private async Task<PlaybackQualityInteractionEvidence?> RunQualityRunScenarioAsync");
        var seekProbeMethod = ExtractMethodBody(playbackPage, "private async Task RunQualityRunSeekProbeAsync");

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
        Assert.Contains("ObservedSampleWallClockDurationMs", playbackPage, StringComparison.Ordinal);
        Assert.Contains("_orchestrator.SeekAsync", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("Stopwatch.StartNew()", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("SeekOperationDurationMs = seekStartedAt.Elapsed.TotalMilliseconds", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("await WaitForQualityRunSeekPresentationAsync", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("SeekRecoveryDurationMs = seekStartedAt.Elapsed.TotalMilliseconds", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("SeekLockWaitDurationMs = metrics.SeekLockWaitDurationMs", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekExecutionDurationMs = metrics.SeekExecutionDurationMs", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekMediaRepositionDurationMs = metrics.SeekMediaRepositionDurationMs", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekPrerollRenderDurationMs = metrics.SeekPrerollRenderDurationMs", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekWorkerRestartDurationMs = metrics.SeekWorkerRestartDurationMs", playbackPage, StringComparison.Ordinal);
        Assert.DoesNotContain("await Task.Delay(shortDelay)", seekProbeMethod, StringComparison.Ordinal);
        Assert.Contains("request.QualitySeekTargetPositionTicks", seekProbeMethod, StringComparison.Ordinal);
        Assert.DoesNotContain("CalculateQualityRunSeekTargetTicks", playbackPage, StringComparison.Ordinal);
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
        Assert.Contains("SeekDemuxTargetTicks = metrics.SeekDemuxTargetTicks", playbackPage, StringComparison.Ordinal);
        Assert.Contains("FirstPresentedPositionTicks = metrics.FirstPresentedPositionTicks", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekRecoveryDurationMs = metrics.SeekRecoveryDurationMs", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekRecoveryDurationMs = source.SeekRecoveryDurationMs", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekPacketCacheEnabled = metrics.SeekPacketCacheEnabled", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekPacketCacheHit = metrics.SeekPacketCacheHit", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekPacketCachePacketCount = metrics.SeekPacketCachePacketCount", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekPacketCacheBytes = metrics.SeekPacketCacheBytes", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekPacketCacheWindowDurationTicks = metrics.SeekPacketCacheWindowDurationTicks", playbackPage, StringComparison.Ordinal);
        Assert.Contains("SeekFallbackReason =", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PostSeekPositionTicks = metrics.VideoPositionTicks", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PostSeekAdvanced =", playbackPage, StringComparison.Ordinal);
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
        Assert.Contains("OpenedSourceHash = \"\"", playbackPage, StringComparison.Ordinal);
        Assert.DoesNotContain("OpenedSourceHash = sourceOpened ? locatorHash : \"\"", playbackPage, StringComparison.Ordinal);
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
            "playbackInfoClient.GetPlaybackInfoAsync(playbackInfoSession,playbackInfoItemId,request.IsQualityRun?request.MediaSourceId:string.Empty,cancellation)",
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
        var captureMethod = ExtractMethodBody(playbackPage, "CaptureQualityRunAsync");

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
        var root = FindRepositoryRoot();
        var playbackPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));

        Assert.Contains(
            "NativeGraphOpenDurationMs = source.NativeGraphOpenDurationMs",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains(
            "FfmpegOpenInputDurationMs = source.FfmpegOpenInputDurationMs",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains(
            "FfmpegStreamInfoDurationMs = source.FfmpegStreamInfoDurationMs",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains(
            "FfmpegOpenInputBytesRead = source.FfmpegOpenInputBytesRead",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains(
            "FfmpegStreamInfoBytesRead = source.FfmpegStreamInfoBytesRead",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains(
            "NativeStartupSeekBytesRead = source.NativeStartupSeekBytesRead",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains(
            "NativeFirstFrameTransportBytesRead = source.NativeFirstFrameTransportBytesRead",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains(
            "HardwareDecodedVideoFrames = source.HardwareDecodedVideoFrames",
            playbackPage,
            StringComparison.Ordinal);
        Assert.Contains(
            "SoftwareDecodedVideoFrames = source.SoftwareDecodedVideoFrames",
            playbackPage,
            StringComparison.Ordinal);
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
        var playbackPage = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));
        var captureEvidenceMethod = ExtractMethodBody(
            playbackPage,
            "private static QualityRunEvidence CaptureQualityRunEvidence");

        Assert.Contains("CaptureQualityRunEvidence(", playbackPage, StringComparison.Ordinal);
        Assert.Contains("IPlaybackBackend backend", playbackPage, StringComparison.Ordinal);
        Assert.Contains("PlaybackDescriptor descriptor", playbackPage, StringComparison.Ordinal);
        Assert.Contains("CreateQualityRunDisplayStatus", captureEvidenceMethod, StringComparison.Ordinal);
        Assert.Contains("PlaybackRefreshRatePolicy.SelectSoftwareOnlyRefreshRateSnapshot", playbackPage, StringComparison.Ordinal);
        Assert.Contains("descriptor.MediaSource.VideoFrameRate", playbackPage, StringComparison.Ordinal);
    }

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
                File.Exists(Path.Combine(directory.FullName, "src", "NoiraPlayer.Core", "PlaybackQuality", "PlaybackQualityReport.cs")))
            {
                return directory.FullName;
            }

            directory = directory.Parent;
        }

        throw new DirectoryNotFoundException("Repository root was not found.");
    }
}
