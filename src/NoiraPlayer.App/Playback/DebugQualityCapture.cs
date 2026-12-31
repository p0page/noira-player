#if DEBUG
using System;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using NoiraPlayer.Core.PlaybackQuality;

namespace NoiraPlayer.App.Playback
{
    internal interface IDebugQualityOutput
    {
        Task LogAsync(string message);
        Task<string> WriteQualityRunReportAsync(string runId, PlaybackQualityRunResult result);
        Task WriteQualityRunCommandResultAsync(string status, string detail);
    }

    // One capture owns one command. It never looks up a later navigation request.
    internal sealed class DebugQualityCapture
    {
        private readonly DebugQualityLaunchRequest _request;
        private readonly IPlaybackBackend _backend;
        private readonly PlaybackOrchestrator _orchestrator;
        private readonly Func<long> _currentPosition;
        private readonly Func<bool> _isSeekable;
        private readonly PlaybackQualityStartup _startup;
        private readonly IDebugQualityOutput _output;

        internal DebugQualityCapture(DebugQualityLaunchRequest request, IPlaybackBackend backend,
            PlaybackOrchestrator orchestrator, Func<long> currentPosition, Func<bool> isSeekable, IDebugQualityOutput output)
        {
            _request = request;
            _output = output;
            _backend = backend;
            _orchestrator = orchestrator;
            _currentPosition = currentPosition;
            _isSeekable = isSeekable;
            _startup = new PlaybackQualityStartup
            {
                CommandReceivedAt = request.QualityCommandReceivedAtUtc.ToString("O")
            };
        }

        private bool TryReadQualityRunMetrics(out PlaybackQualityMetricsSnapshot metrics) =>
            TryReadMetrics(_backend, out metrics);

        internal static bool TryReadMetrics(IPlaybackBackend backend, out PlaybackQualityMetricsSnapshot metrics)
        {
            if (backend is IPlaybackQualityMetricsProvider provider &&
                provider.TryGetQualityMetrics(out var sample) && sample != null)
            {
                metrics = sample;
                return true;
            }
            metrics = new PlaybackQualityMetricsSnapshot();
            return false;
        }

        internal void AddQualityRunStartupStage(
            string name,
            DateTimeOffset startedAtUtc,
            DateTimeOffset completedAtUtc)
        {
            _startup.Stages.Add(new PlaybackQualityStartupStage
            {
                Name = name,
                StartedAt = startedAtUtc.ToString("O"),
                CompletedAt = completedAtUtc.ToString("O"),
                DurationMs = Math.Max(0, (completedAtUtc - startedAtUtc).TotalMilliseconds)
            });
        }

        internal void CompleteQualityRunStartup(DateTimeOffset playbackStartedAtUtc)
        {
            _startup.PlaybackStartedAt = playbackStartedAtUtc.ToString("O");
            _startup.StartupDurationMs = Math.Max(0,
                (playbackStartedAtUtc - _request.QualityCommandReceivedAtUtc).TotalMilliseconds);
        }

        internal void ScheduleQualityRunCapture(string lastPlaybackFailureMessage)
        {
            var descriptor = _orchestrator.CurrentDescriptor;
            if (descriptor == null)
            {
                var message = string.IsNullOrWhiteSpace(lastPlaybackFailureMessage)
                    ? "Quality-run playback did not create a playback descriptor; state=" + _orchestrator.State + "."
                    : lastPlaybackFailureMessage;
                _ = WriteQualityRunErrorReportAsync(new InvalidOperationException(message));
                return;
            }

            _ = CaptureQualityRunAsync(_request, descriptor, _startup);
        }

        private async Task CaptureQualityRunAsync(
            DebugQualityLaunchRequest request,
            PlaybackDescriptor descriptor,
            PlaybackQualityStartup startup)
        {
            try
            {
                await _output.LogAsync(
                    "QualityRun capture scheduled runId=" + request.QualityRunId +
                    " durationSeconds=" + request.QualityRunDurationSeconds +
                    " startupStages=" + startup.Stages.Count);

                var referenceCase = PlaybackQualityCaptureReferenceCaseFactory.Create(
                    request.QualityRunId,
                    descriptor,
                    request.QualityExpected,
                    request.QualityScenario,
                    seekTargetPositionTicks: request.QualitySeekTargetPositionTicks,
                    uri: request.QualitySourceLocator);
                var lifecycle = CreateQualityRunLifecycle(
                    request.StartPositionTicks,
                    _currentPosition(),
                    _orchestrator.State.ToString());
                var position = CreateQualityRunPosition(
                    request.StartPositionTicks,
                    request.QualitySeekTargetPositionTicks);
                var sampleObservationClock = Stopwatch.StartNew();
                var interaction = await RunQualityRunScenarioAsync(
                    request,
                    descriptor,
                    lifecycle,
                    position,
                    sampleObservationClock);
                var capturedDescriptor = _orchestrator.CurrentDescriptor ?? descriptor;
                var evidence = CaptureQualityRunEvidence(_backend, capturedDescriptor);
                EnrichQualityRunTimelineEvidence(position, evidence.MetricsProvider);
                await StopQualityRunPlaybackAsync(lifecycle);

                var environment = new PlaybackQualityEnvironment
                {
                    CollectorVersion = "app-hosted-quality-run-v0.1",
                    PlayerCoreVersion = "NoiraPlayer.Core",
                    SourceRevision = request.QualitySourceRevision,
                    BuildConfiguration = "Debug"
                };
                var execution = CreateAppHostedExecutionEvidence(
                    referenceCase,
                    request.QualityCommandReceivedAtUtc,
                    PlaybackQualityExecutionStatus.Completed,
                    sourceOpened: true,
                    request.QualityRunDurationSeconds * 1000.0,
                    sampleObservationClock.Elapsed.TotalMilliseconds,
                    evidence.MetricsProvider);

                var result = PlaybackQualityRuntimeEvidenceCollector.ComposeRunResult(
                    referenceCase,
                    capturedDescriptor,
                    evidence.Diagnostics,
                    evidence.MetricsProvider,
                    startup,
                    environment,
                    lifecycle,
                    position,
                    execution,
                    interaction);
                if (result.Report.Execution.SourceOpened)
                {
                    result.Report.Execution.OpenedSourceHash =
                        PlaybackQualitySourceFingerprint.ComputeOpenedMediaSignature(result.Report);
                    result.Report.Execution.OpenedSourceHashKind =
                        PlaybackQualitySourceFingerprint.OpenedMediaSignatureKind;
                }
                var relativePath = await _output.WriteQualityRunReportAsync(request.QualityRunId, result);
                await _output.WriteQualityRunCommandResultAsync("captured", relativePath);
                await _output.LogAsync(
                    "QualityRun capture wrote " + relativePath);
            }
            catch (Exception ex)
            {
                await _output.LogAsync(
                    "QualityRun capture exception " + ex.GetType().FullName + " " + ex.Message);
                await _output.WriteQualityRunCommandResultAsync(
                    "capture-exception",
                    ex.GetType().FullName + " " + ex.Message);
            }
        }

        private static PlaybackQualityLifecycle CreateQualityRunLifecycle(
            long startPositionTicks,
            long capturedPositionTicks,
            string state)
        {
            var lifecycle = new PlaybackQualityLifecycle();
            lifecycle.Events.Add(new PlaybackQualityLifecycleEvent
            {
                Operation = "load",
                Status = "success",
                State = state,
                PositionTicks = startPositionTicks,
                Message = "app-hosted quality-run opened playback"
            });
            lifecycle.Events.Add(new PlaybackQualityLifecycleEvent
            {
                Operation = "play",
                Status = "success",
                State = state,
                PositionTicks = capturedPositionTicks,
                Message = "app-hosted quality-run captured playback sample"
            });

            return lifecycle;
        }

        private static PlaybackQualityPosition CreateQualityRunPosition(
            long requestedStartPositionTicks,
            long? seekTargetPositionTicks)
        {
            return new PlaybackQualityPosition
            {
                RequestedStartPositionTicks = Math.Max(0, requestedStartPositionTicks),
                SeekTargetPositionTicks = seekTargetPositionTicks
            };
        }

        private async Task<PlaybackQualityInteractionEvidence?> RunQualityRunScenarioAsync(
            DebugQualityLaunchRequest request,
            PlaybackDescriptor descriptor,
            PlaybackQualityLifecycle lifecycle,
            PlaybackQualityPosition position,
            Stopwatch sampleObservationClock)
        {
            var duration = TimeSpan.FromSeconds(request.QualityRunDurationSeconds);
            var firstDelay = GetQualityRunProbeDelay(duration, 0.20);
            var shortDelay = GetQualityRunProbeDelay(duration, 0.05);
            PlaybackQualityInteractionEvidence? interaction = null;

            switch (request.QualityScenario)
            {
                case PlaybackQualityExecutionScenario.PauseResume:
                    await Task.Delay(firstDelay);
                    sampleObservationClock.Stop();
                    await _orchestrator.PauseAsync();
                    var positionBeforePauseTicks = _currentPosition();
                    var hasPauseBeforeMetrics = TryReadQualityRunMetrics(
                        out var pauseBeforeMetrics);
                    pauseBeforeMetrics.VideoPositionTicks = positionBeforePauseTicks;
                    var pauseDuration = request.QualityPauseSeconds > 0
                        ? TimeSpan.FromSeconds(request.QualityPauseSeconds)
                        : shortDelay;
                    var actualPauseClock = Stopwatch.StartNew();
                    await Task.Delay(pauseDuration);
                    actualPauseClock.Stop();
                    var positionDuringPauseTicks = _currentPosition();
                    var positionBeforeResumeTicks = positionDuringPauseTicks;
                    var resumeRecoveryClock = Stopwatch.StartNew();
                    await _orchestrator.ResumeAsync();
                    sampleObservationClock.Start();
                    var pauseResumeTimeoutAt = DateTimeOffset.UtcNow.AddSeconds(5);
                    var positionAfterResumeTicks = _currentPosition();
                    var pauseAfterMetrics = pauseBeforeMetrics;
                    var hasPauseAfterMetrics = false;
                    var pauseResumeRecovered = false;
                    while (DateTimeOffset.UtcNow < pauseResumeTimeoutAt)
                    {
                        await Task.Delay(TimeSpan.FromMilliseconds(100));
                        positionAfterResumeTicks = _currentPosition();
                        hasPauseAfterMetrics = TryReadQualityRunMetrics(
                            out pauseAfterMetrics);
                        pauseAfterMetrics.VideoPositionTicks = positionAfterResumeTicks;
                        pauseResumeRecovered = hasPauseBeforeMetrics &&
                            hasPauseAfterMetrics &&
                            PlaybackQualityInteractionEvidencePolicy.IsPauseResumeRecovered(
                                positionBeforePauseTicks,
                                positionDuringPauseTicks,
                                positionBeforeResumeTicks,
                                positionAfterResumeTicks,
                                pauseBeforeMetrics.RenderedVideoFrames,
                                pauseAfterMetrics.RenderedVideoFrames);
                        if (pauseResumeRecovered)
                        {
                            break;
                        }
                    }
                    resumeRecoveryClock.Stop();
                    if (hasPauseBeforeMetrics && hasPauseAfterMetrics)
                    {
                        interaction = PlaybackQualityInteractionCapture.CreatePauseResume(
                            requestedPauseDurationMs: pauseDuration.TotalMilliseconds,
                            actualPauseDurationMs: actualPauseClock.Elapsed.TotalMilliseconds,
                            recoveryDurationMs: resumeRecoveryClock.Elapsed.TotalMilliseconds,
                            positionBeforeTicks: positionBeforePauseTicks,
                            positionAfterTicks: positionAfterResumeTicks,
                            decodedVideoFramesBefore: pauseBeforeMetrics.DecodedVideoFrames,
                            decodedVideoFramesAfter: pauseAfterMetrics.DecodedVideoFrames,
                            renderedVideoFramesBefore: pauseBeforeMetrics.RenderedVideoFrames,
                            renderedVideoFramesAfter: pauseAfterMetrics.RenderedVideoFrames,
                            playbackFailed: !pauseResumeRecovered);
                    }
                    AddQualityRunLifecycleEvent(
                        lifecycle,
                        "pause",
                        pauseResumeRecovered ? "success" : "failed",
                        "app-hosted pause-resume paused position=" +
                        positionBeforePauseTicks + "->" + positionDuringPauseTicks +
                        " requestedPauseSeconds=" + request.QualityPauseSeconds);
                    AddQualityRunLifecycleEvent(
                        lifecycle,
                        "resume",
                        pauseResumeRecovered ? "success" : "failed",
                        "app-hosted pause-resume resumed position=" +
                        positionBeforeResumeTicks + "->" + positionAfterResumeTicks +
                        " renderedVideoFrames=" + pauseBeforeMetrics.RenderedVideoFrames +
                        "->" + pauseAfterMetrics.RenderedVideoFrames);
                    break;

                case PlaybackQualityExecutionScenario.Timeline:
                    await Task.Delay(firstDelay);
                    await RunQualityRunSeekProbeAsync(request, position, lifecycle);
                    break;

                case PlaybackQualityExecutionScenario.AudioSwitch:
                    await Task.Delay(firstDelay);
                    interaction = await RunQualityRunAudioSwitchScenarioAsync(descriptor, lifecycle);
                    break;

                case PlaybackQualityExecutionScenario.SubtitleSwitch:
                    await Task.Delay(firstDelay);
                    interaction = await RunQualityRunSubtitleSwitchScenarioAsync(
                        descriptor,
                        lifecycle,
                        sampleObservationClock);
                    break;

                case PlaybackQualityExecutionScenario.Playback:
                    break;

                default:
                    throw new InvalidOperationException(
                        "Unknown playback quality scenario: " + request.QualityScenario);
            }

            if (sampleObservationClock.Elapsed < duration)
            {
                await Task.Delay(duration - sampleObservationClock.Elapsed);
            }
            sampleObservationClock.Stop();

            return interaction;
        }

        private async Task<PlaybackQualityInteractionEvidence?> RunQualityRunAudioSwitchScenarioAsync(
            PlaybackDescriptor descriptor,
            PlaybackQualityLifecycle lifecycle)
        {
            var positionBeforeTicks = _currentPosition();
            var hasBeforeMetrics = TryReadQualityRunMetrics(out var beforeMetrics);
            beforeMetrics.VideoPositionTicks = positionBeforeTicks;
            var selectedBefore = beforeMetrics.SelectedAudioStreamIndex >= 0
                ? beforeMetrics.SelectedAudioStreamIndex
                : descriptor.AudioStreamIndex.GetValueOrDefault(-1);
            var target = descriptor.MediaSource.AudioStreams.FirstOrDefault(
                stream => stream.Index != selectedBefore);
            if (target == null)
            {
                AddQualityRunLifecycleEvent(
                    lifecycle,
                    "audio-switch",
                    "failed",
                    "app-hosted audio-switch scenario has no alternative audio stream");
                return null;
            }

            var submittedAudioFramesBefore = beforeMetrics.SubmittedAudioFrames;
            var stopwatch = Stopwatch.StartNew();
            await _orchestrator.SwitchAudioStreamAsync(target.Index);
            var operationDurationMs = stopwatch.Elapsed.TotalMilliseconds;
            var timeoutAt = DateTimeOffset.UtcNow.AddSeconds(8);
            var selected = _orchestrator.CurrentDescriptor?.AudioStreamIndex ?? -1;
            var positionAfterTicks = _currentPosition();
            var submittedAudioFramesAfter = submittedAudioFramesBefore;
            var recovered = false;
            var hasAfterMetrics = false;
            var afterMetrics = new PlaybackQualityMetricsSnapshot();
            while (DateTimeOffset.UtcNow < timeoutAt)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(100));
                selected = _orchestrator.CurrentDescriptor?.AudioStreamIndex ?? -1;
                positionAfterTicks = _currentPosition();
                hasAfterMetrics = TryReadQualityRunMetrics(out afterMetrics);
                submittedAudioFramesAfter = afterMetrics.SubmittedAudioFrames;
                recovered = PlaybackQualityInteractionEvidencePolicy.IsAudioSwitchRecovered(
                    target.Index,
                    selected,
                    positionBeforeTicks,
                    positionAfterTicks,
                    submittedAudioFramesBefore,
                    submittedAudioFramesAfter);
                if (recovered)
                {
                    break;
                }
            }
            var recoveryDurationMs = stopwatch.Elapsed.TotalMilliseconds;
            afterMetrics.VideoPositionTicks = positionAfterTicks;
            AddQualityRunLifecycleEvent(
                lifecycle,
                "audio-switch",
                recovered ? "success" : "failed",
                "app-hosted audio-switch target=" + target.Index +
                " selected=" + selected +
                " position=" + positionBeforeTicks + "->" + positionAfterTicks +
                " submittedAudioFrames=" + submittedAudioFramesBefore +
                "->" + submittedAudioFramesAfter);

            return hasBeforeMetrics && hasAfterMetrics
                ? CreateQualityRunInteractionEvidence(
                    "audio-switch",
                    operationDurationMs,
                    recoveryDurationMs,
                    null,
                    beforeMetrics,
                    afterMetrics,
                    lifecycle)
                : null;
        }

        private async Task<PlaybackQualityInteractionEvidence?> RunQualityRunSubtitleSwitchScenarioAsync(
            PlaybackDescriptor descriptor,
            PlaybackQualityLifecycle lifecycle,
            Stopwatch sampleObservationClock)
        {
            var target = descriptor.MediaSource.SubtitleStreams.FirstOrDefault(
                stream => stream.Index != descriptor.SubtitleStreamIndex);
            if (target == null)
            {
                AddQualityRunLifecycleEvent(
                    lifecycle,
                    "subtitle-switch",
                    "failed",
                    "app-hosted subtitle-switch scenario has no selectable subtitle stream");
                return null;
            }

            var hasBaseline = TryReadQualityRunMetrics(out var baseline);
            var baselineCueCount = baseline.SubtitleCueRenderCount;
            var baselineDecodedCueCount = baseline.SubtitleDecodedCueCount;
            sampleObservationClock.Stop();
            await _orchestrator.PauseAsync();
            AddQualityRunLifecycleEvent(
                lifecycle,
                "pause",
                "success",
                "app-hosted subtitle-switch scenario paused playback");
            var positionBeforeTicks = _currentPosition();
            var hasBeforeMetrics = TryReadQualityRunMetrics(out var beforeMetrics);
            beforeMetrics.VideoPositionTicks = positionBeforeTicks;
            var stopwatch = Stopwatch.StartNew();
            await _orchestrator.SwitchSubtitleStreamAsync(target.Index);
            var operationDurationMs = stopwatch.Elapsed.TotalMilliseconds;
            await _orchestrator.ResumeAsync();
            sampleObservationClock.Start();
            AddQualityRunLifecycleEvent(
                lifecycle,
                "resume",
                "success",
                "app-hosted subtitle-switch scenario resumed playback");

            var timeoutAt = DateTimeOffset.UtcNow.AddSeconds(8);
            var selectedIndex = -1;
            var decodedCueCount = baselineDecodedCueCount;
            var cueCount = baselineCueCount;
            var positionAfterTicks = positionBeforeTicks;
            var renderedVideoFramesAfter = beforeMetrics.RenderedVideoFrames;
            var playbackRecovered = false;
            double? recoveryDurationMs = null;
            double? cueRenderDurationMs = null;
            var hasAfterMetrics = false;
            var afterMetrics = new PlaybackQualityMetricsSnapshot();
            while (DateTimeOffset.UtcNow < timeoutAt)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(100));
                hasAfterMetrics = TryReadQualityRunMetrics(out afterMetrics);
                if (!hasAfterMetrics) continue;
                selectedIndex = afterMetrics.SelectedSubtitleStreamIndex;
                decodedCueCount = afterMetrics.SubtitleDecodedCueCount;
                cueCount = afterMetrics.SubtitleCueRenderCount;
                positionAfterTicks = _currentPosition();
                renderedVideoFramesAfter = afterMetrics.RenderedVideoFrames;
                if (!playbackRecovered &&
                    selectedIndex == target.Index &&
                    positionAfterTicks > positionBeforeTicks &&
                    renderedVideoFramesAfter > beforeMetrics.RenderedVideoFrames)
                {
                    playbackRecovered = true;
                    recoveryDurationMs = stopwatch.Elapsed.TotalMilliseconds;
                }
                if (!cueRenderDurationMs.HasValue &&
                    hasBaseline &&
                    selectedIndex == target.Index &&
                    cueCount > baselineCueCount)
                {
                    cueRenderDurationMs = stopwatch.Elapsed.TotalMilliseconds;
                }
                if (playbackRecovered && cueRenderDurationMs.HasValue)
                {
                    break;
                }
            }

            var succeeded = playbackRecovered && cueRenderDurationMs.HasValue;
            afterMetrics.VideoPositionTicks = positionAfterTicks;
            AddQualityRunLifecycleEvent(
                lifecycle,
                "subtitle-switch",
                succeeded ? "success" : "failed",
                "app-hosted subtitle-switch target=" + target.Index +
                " selected=" + selectedIndex +
                " position=" + positionBeforeTicks + "->" + positionAfterTicks +
                " renderedVideoFrames=" + beforeMetrics.RenderedVideoFrames + "->" + renderedVideoFramesAfter +
                " decodedCueCount=" + baselineDecodedCueCount + "->" + decodedCueCount +
                " cueRenderCount=" + baselineCueCount + "->" + cueCount);

            return hasBeforeMetrics && hasAfterMetrics
                ? CreateQualityRunInteractionEvidence(
                    "subtitle-switch",
                    operationDurationMs,
                    recoveryDurationMs ?? stopwatch.Elapsed.TotalMilliseconds,
                    cueRenderDurationMs,
                    beforeMetrics,
                    afterMetrics,
                    lifecycle)
                : null;
        }

        private static PlaybackQualityInteractionEvidence? CreateQualityRunInteractionEvidence(
            string scenario,
            double operationDurationMs,
            double recoveryDurationMs,
            double? cueRenderDurationMs,
            PlaybackQualityMetricsSnapshot before,
            PlaybackQualityMetricsSnapshot after,
            PlaybackQualityLifecycle lifecycle)
        {
            try
            {
                return PlaybackQualityInteractionCapture.Create(
                    scenario,
                    operationDurationMs,
                    recoveryDurationMs,
                    cueRenderDurationMs,
                    before,
                    after);
            }
            catch (InvalidOperationException ex)
            {
                lifecycle.Events.Add(new PlaybackQualityLifecycleEvent
                {
                    Operation = scenario,
                    Status = "failed",
                    Message = "app-hosted interaction evidence rejected: " + ex.Message
                });
                return null;
            }
        }

        private async Task RunQualityRunSeekProbeAsync(
            DebugQualityLaunchRequest request,
            PlaybackQualityPosition position,
            PlaybackQualityLifecycle lifecycle)
        {
            var shortDelay = GetQualityRunProbeDelay(TimeSpan.FromSeconds(1), 0.10);
            if (_isSeekable())
            {
                var seekTargetTicks = request.QualitySeekTargetPositionTicks ??
                    throw new InvalidOperationException(
                        "Timeline quality-run requires an explicit seek target.");
                position.SeekTargetPositionTicks = seekTargetTicks;
                // PlaybackGraph.Seek resets all frame counters together. Take the
                // previous window in one read before timing the seek itself.
                if (_backend is NativeDirectXPlaybackBackend)
                {
                    position.SeekResetRuntimeMetrics = true;
                    if (TryReadQualityRunMetrics(out var beforeSeek))
                    {
                        position.PreSeekRenderedVideoFrames = beforeSeek.RenderedVideoFrames;
                        position.PreSeekDroppedVideoFrames = beforeSeek.DroppedVideoFrames;
                        position.PreSeekPrerollDroppedFrames = beforeSeek.SeekPrerollDroppedFrames;
                    }
                }
                var seekStartedAt = Stopwatch.StartNew();
                await _orchestrator.SeekAsync(seekTargetTicks);
                position.SeekOperationDurationMs = seekStartedAt.Elapsed.TotalMilliseconds;
                if (await WaitForQualityRunSeekPresentationAsync(_backend, seekTargetTicks, shortDelay))
                {
                    position.SeekRecoveryDurationMs = seekStartedAt.Elapsed.TotalMilliseconds;
                }
                var actualPositionTicks = _currentPosition();
                position.ActualPositionTicks = actualPositionTicks;
                position.SeekPositionErrorMs =
                    Math.Abs(actualPositionTicks - seekTargetTicks) / 10000.0;
                AddQualityRunLifecycleEvent(
                    lifecycle,
                    "seek",
                    "success",
                    "app-hosted quality-run seek completed after runtime evidence capture");
            }
            else
            {
                position.ActualPositionTicks = _currentPosition();
                AddQualityRunLifecycleEvent(
                    lifecycle,
                    "seek",
                    "skipped",
                    "app-hosted quality-run skipped seek because playback was not seekable");
            }
        }

        internal static async Task<bool> WaitForQualityRunSeekPresentationAsync(
            IPlaybackBackend backend,
            long seekTargetTicks,
            TimeSpan timeout)
        {
            var deadline = DateTimeOffset.UtcNow + timeout;
            do
            {
                if (TryReadMetrics(backend, out var metrics) &&
                    metrics.FirstPresentedPositionTicks is long firstPresentedPositionTicks &&
                    Math.Abs(firstPresentedPositionTicks - seekTargetTicks) <= TimeSpan.FromSeconds(2).Ticks)
                {
                    return true;
                }

                await Task.Delay(TimeSpan.FromMilliseconds(25));
            }
            while (DateTimeOffset.UtcNow < deadline);

            return false;
        }

        private async Task StopQualityRunPlaybackAsync(PlaybackQualityLifecycle lifecycle)
        {
            await _orchestrator.StopAsync();
            AddQualityRunLifecycleEvent(
                lifecycle,
                "stop",
                "success",
                "app-hosted quality-run stopped playback");
        }

        private static void EnrichQualityRunTimelineEvidence(
            PlaybackQualityPosition position,
            IPlaybackQualityMetricsProvider? metricsProvider)
        {
            if (!position.SeekTargetPositionTicks.HasValue ||
                metricsProvider == null ||
                !metricsProvider.TryGetQualityMetrics(out var metrics) ||
                metrics == null)
            {
                return;
            }

            position.SeekDemuxTargetTicks = metrics.SeekDemuxTargetTicks;
            position.FirstPresentedPositionTicks = metrics.FirstPresentedPositionTicks;
            if (metrics.SeekRecoveryDurationMs.HasValue)
            {
                position.SeekRecoveryDurationMs = metrics.SeekRecoveryDurationMs;
            }
            position.SeekLockWaitDurationMs = metrics.SeekLockWaitDurationMs;
            position.SeekExecutionDurationMs = metrics.SeekExecutionDurationMs;
            position.SeekQuiesceDurationMs = metrics.SeekQuiesceDurationMs;
            position.SeekReplayPreparationDurationMs = metrics.SeekReplayPreparationDurationMs;
            position.SeekStateResetDurationMs = metrics.SeekStateResetDurationMs;
            position.SeekMediaRepositionDurationMs = metrics.SeekMediaRepositionDurationMs;
            position.SeekDependentDecoderFlushDurationMs = metrics.SeekDependentDecoderFlushDurationMs;
            position.SeekPrerollRenderDurationMs = metrics.SeekPrerollRenderDurationMs;
            position.SeekWorkerRestartDurationMs = metrics.SeekWorkerRestartDurationMs;
            position.SeekPacketCacheEnabled = metrics.SeekPacketCacheEnabled;
            position.SeekPacketCacheHit = metrics.SeekPacketCacheHit;
            position.SeekPacketCachePacketCount = metrics.SeekPacketCachePacketCount;
            position.SeekPacketCacheBytes = metrics.SeekPacketCacheBytes;
            position.SeekPacketCacheWindowDurationTicks = metrics.SeekPacketCacheWindowDurationTicks;
            position.SeekFallbackReason = string.IsNullOrWhiteSpace(metrics.SeekFallbackReason)
                ? "none"
                : metrics.SeekFallbackReason;
            if (metrics.FirstPresentedPositionTicks.HasValue)
            {
                position.ActualPositionTicks = metrics.FirstPresentedPositionTicks;
                position.SeekPositionErrorMs = Math.Abs(
                    metrics.FirstPresentedPositionTicks.Value - position.SeekTargetPositionTicks.Value) / 10000.0;
            }

            position.PostSeekPositionTicks = metrics.VideoPositionTicks;
            position.PostSeekAdvanced =
                metrics.FirstPresentedPositionTicks.HasValue &&
                metrics.VideoPositionTicks > metrics.FirstPresentedPositionTicks.Value;
        }

        private static TimeSpan GetQualityRunProbeDelay(TimeSpan duration, double ratio)
        {
            var milliseconds = Math.Max(250, Math.Min(1500, duration.TotalMilliseconds * ratio));
            return TimeSpan.FromMilliseconds(milliseconds);
        }

        private void AddQualityRunLifecycleEvent(
            PlaybackQualityLifecycle lifecycle,
            string operation,
            string status,
            string message)
        {
            lifecycle.Events.Add(new PlaybackQualityLifecycleEvent
            {
                Operation = operation,
                Status = status,
                State = _orchestrator.State.ToString(),
                PositionTicks = _currentPosition(),
                Message = message
            });
        }

        private static QualityRunEvidence CaptureQualityRunEvidence(
            IPlaybackBackend backend,
            PlaybackDescriptor descriptor)
        {
            var diagnostics = backend as IPlaybackBackendDiagnostics;
            var capturedDiagnostics = diagnostics == null
                ? null
                : new CapturedPlaybackBackendDiagnostics(
                    diagnostics.Capabilities,
                    CreateQualityRunDisplayStatus(diagnostics.DisplayStatus, descriptor));
            var metricsProvider = backend as IPlaybackQualityMetricsProvider;
            var capturedMetricsProvider = metricsProvider == null
                ? null
                : CapturedPlaybackQualityMetricsProvider.Capture(metricsProvider);

            return new QualityRunEvidence(capturedDiagnostics, capturedMetricsProvider);
        }

        private static PlaybackDisplayStatus CreateQualityRunDisplayStatus(
            PlaybackDisplayStatus status,
            PlaybackDescriptor descriptor)
        {
            var refreshRateHz = status.RefreshRateHz;
            if (refreshRateHz <= 0.0)
            {
                refreshRateHz = PlaybackRefreshRatePolicy.SelectSoftwareOnlyRefreshRateSnapshot(
                    descriptor.MediaSource.VideoFrameRate);
            }

            if (refreshRateHz <= 0.0)
            {
                return status;
            }

            var message = status.Message ?? "";
            if (status.RefreshRateHz <= 0.0)
            {
                message = string.IsNullOrWhiteSpace(message)
                    ? "Display refresh rate uses software-only cadence estimate."
                    : message + " Display refresh rate uses software-only cadence estimate.";
            }

            return new PlaybackDisplayStatus(
                status.HdrStatus,
                status.IsHdrDisplayAvailable,
                status.IsHdrOutputActive,
                message,
                status.SwapChainFormat,
                status.SwapChainColorSpace,
                status.IsTenBitSwapChain,
                status.IsVideoProcessorColorSpaceValidated,
                status.VideoProcessorInputColorSpace,
                status.VideoProcessorOutputColorSpace,
                status.VideoProcessorConversionStatus,
                refreshRateHz);
        }

        private sealed class QualityRunEvidence
        {
            public QualityRunEvidence(
                IPlaybackBackendDiagnostics? diagnostics,
                IPlaybackQualityMetricsProvider? metricsProvider)
            {
                Diagnostics = diagnostics;
                MetricsProvider = metricsProvider;
            }

            public IPlaybackBackendDiagnostics? Diagnostics { get; }

            public IPlaybackQualityMetricsProvider? MetricsProvider { get; }
        }

        private sealed class CapturedPlaybackBackendDiagnostics : IPlaybackBackendDiagnostics
        {
            public CapturedPlaybackBackendDiagnostics(
                PlaybackBackendCapabilities capabilities,
                PlaybackDisplayStatus displayStatus)
            {
                Capabilities = capabilities;
                DisplayStatus = displayStatus;
            }

            public PlaybackBackendCapabilities Capabilities { get; }

            public PlaybackDisplayStatus DisplayStatus { get; }
        }

        private sealed class CapturedPlaybackQualityMetricsProvider :
            IPlaybackQualityMetricsProvider,
            IPlaybackQualityMetricsProviderIdentity
        {
            private readonly bool _hasMetrics;
            private readonly PlaybackQualityMetricsSnapshot _metrics;

            private CapturedPlaybackQualityMetricsProvider(
                string providerId,
                bool hasMetrics,
                PlaybackQualityMetricsSnapshot metrics)
            {
                PlaybackQualityMetricsProviderId = providerId;
                _hasMetrics = hasMetrics;
                _metrics = metrics;
            }

            public string PlaybackQualityMetricsProviderId { get; }

            public static CapturedPlaybackQualityMetricsProvider Capture(
                IPlaybackQualityMetricsProvider provider)
            {
                var providerId = "captured";
                if (provider is IPlaybackQualityMetricsProviderIdentity identity &&
                    !string.IsNullOrWhiteSpace(identity.PlaybackQualityMetricsProviderId))
                {
                    providerId = identity.PlaybackQualityMetricsProviderId;
                }

                if (provider.TryGetQualityMetrics(out var metrics) && metrics != null)
                    return new CapturedPlaybackQualityMetricsProvider(providerId, true, metrics.Copy());
                return new CapturedPlaybackQualityMetricsProvider(providerId, false, new PlaybackQualityMetricsSnapshot());
            }

            public bool TryGetQualityMetrics(out PlaybackQualityMetricsSnapshot metrics)
            {
                metrics = _metrics.Copy();
                return _hasMetrics;
            }
        }

        internal async Task WriteQualityRunErrorReportAsync(Exception exception)
        {
            var request = _request;
            try
            {
                var referenceCase = PlaybackQualityCaptureReferenceCaseFactory.Create(
                    request.QualityRunId,
                    request.ItemId,
                    request.MediaSourceId,
                    request.StartPositionTicks,
                    request.ForceSdrOutput,
                    request.QualityExpected,
                    request.QualityScenario,
                    seekTargetPositionTicks: request.QualitySeekTargetPositionTicks,
                    uri: request.QualitySourceLocator);
                var result = PlaybackQualityRuntimeEvidenceCollector.ComposeErrorRunResult(
                    referenceCase,
                    new PlaybackQualityError
                    {
                        Code = "app-hosted-quality-run.playback-command-failed",
                        Message = exception.Message ?? "",
                        Operation = "quality-run-open",
                        ExceptionType = exception.GetType().FullName ?? exception.GetType().Name,
                        FailureClass = "needs human confirmation",
                        FailureArea = "error-handling",
                        IsTerminal = true,
                        IsRetriable = false
                    },
                    new PlaybackQualityEnvironment
                    {
                        CollectorVersion = "app-hosted-quality-run-v0.1",
                        PlayerCoreVersion = "NoiraPlayer.Core",
                        SourceRevision = request.QualitySourceRevision,
                        BuildConfiguration = "Debug"
                    },
                    CreateAppHostedExecutionEvidence(
                        referenceCase,
                        request.QualityCommandReceivedAtUtc,
                        PlaybackQualityExecutionStatus.Failed,
                        _orchestrator.CurrentDescriptor != null,
                        request.QualityRunDurationSeconds * 1000.0,
                        observedSampleWallClockDurationMs: 0,
                        metricsProvider: null));
                var relativePath = await _output.WriteQualityRunReportAsync(request.QualityRunId, result);
                await _output.WriteQualityRunCommandResultAsync("capture-error", relativePath);
            }
            catch (Exception writeException)
            {
                await _output.LogAsync(
                    "QualityRun error report exception " +
                    writeException.GetType().FullName +
                    " " +
                    writeException.Message);
            }
        }

        private static PlaybackQualityExecutionEvidence CreateAppHostedExecutionEvidence(
            PlaybackQualityReferenceCase referenceCase,
            DateTimeOffset startedAt,
            string status,
            bool sourceOpened,
            double requestedSampleDurationMs,
            double observedSampleWallClockDurationMs,
            IPlaybackQualityMetricsProvider? metricsProvider)
        {
            var decodedVideoFrames = 0UL;
            var renderedVideoFrames = 0UL;
            if (metricsProvider != null &&
                metricsProvider.TryGetQualityMetrics(out var metrics) &&
                metrics != null)
            {
                decodedVideoFrames = metrics.DecodedVideoFrames;
                renderedVideoFrames = metrics.RenderedVideoFrames;
            }

            var decoderOpened = decodedVideoFrames > 0;
            var playbackSampleObserved = decoderOpened && renderedVideoFrames > 0;
            var locatorHash = PlaybackQualitySourceFingerprint.Compute(referenceCase.Uri);
            var sourceOpenAttempted =
                status == PlaybackQualityExecutionStatus.Completed || sourceOpened;

            return new PlaybackQualityExecutionEvidence
            {
                AttemptId = Guid.NewGuid().ToString("N"),
                Runner = "app-hosted",
                Scenario = referenceCase.ExecutionRequirement.Scenario,
                EvidenceLevel = PlaybackQualityEvidenceLevel.AppHosted,
                Status = status,
                SourceLocatorHash = locatorHash,
                OpenedSourceHash = "",
                StartedAtUtc = startedAt.ToString("O"),
                DurationMs = Math.Max(0, (DateTimeOffset.UtcNow - startedAt).TotalMilliseconds),
                RequestedSampleDurationMs = requestedSampleDurationMs,
                ObservedSampleWallClockDurationMs = observedSampleWallClockDurationMs,
                SourceOpenAttempted = sourceOpenAttempted,
                SourceOpened = sourceOpened,
                NativeGraphOpened = sourceOpened,
                DemuxStarted = sourceOpened,
                DecoderOpened = decoderOpened,
                PlaybackSampleObserved = playbackSampleObserved
            };
        }
    }
}
#endif
