#include "pch.h"
#include "PlaybackGraph.h"
#include "SubtitleSwitchTransaction.h"
#include "../NativePlaybackDiagnostics.h"

#include <algorithm>
#include <chrono>
#include <string>
#include <utility>

namespace winrt::NoiraPlayer::Native::implementation
{
    using namespace std::chrono_literals;
    constexpr size_t MinimumQueuedAudioBuffers = 12;
    constexpr int64_t SeekPrerollToleranceTicks = VideoPreroll::ToleranceTicks;
    constexpr uint32_t MaxDroppedVideoFramesPerPass = 4;
    constexpr uint32_t MaxSeekPrerollDroppedVideoFramesPerPass = 300;
    constexpr uint32_t MaxVideoFramesBeforeAudioPrime = 90;
    static_assert(MaxVideoFramesBeforeAudioPrime < MaxSeekPrerollDroppedVideoFramesPerPass);

    static int64_t PresentationQpc() noexcept
    {
        LARGE_INTEGER value{};
        QueryPerformanceCounter(&value);
        return value.QuadPart;
    }

    static int64_t PresentationFrequency() noexcept
    {
        LARGE_INTEGER frequency{};
        QueryPerformanceFrequency(&frequency);
        return frequency.QuadPart;
    }

    class ScopeExit final
    {
    public:
        explicit ScopeExit(std::function<void()> action) : m_action(std::move(action)) {}
        ~ScopeExit() noexcept
        {
            if (m_action)
            {
                m_action();
            }
        }

        ScopeExit(ScopeExit const&) = delete;
        ScopeExit& operator=(ScopeExit const&) = delete;

    private:
        std::function<void()> m_action;
    };

    PlaybackTransportCallMetrics ToPlaybackTransportCallMetrics(
        FfmpegTransportCallSnapshot const& snapshot) noexcept
    {
        return PlaybackTransportCallMetrics{
            snapshot.ReadCalls,
            snapshot.SeekCalls,
            snapshot.ReadWaitMs,
            snapshot.SeekWaitMs,
            snapshot.SeekDistanceBytes,
            snapshot.SizeQueryCalls,
            snapshot.DataSeekCalls,
            snapshot.ForwardDataSeekCalls,
            snapshot.BackwardDataSeekCalls,
            snapshot.NoOpDataSeekCalls,
            snapshot.SizeQueryWaitMs,
            snapshot.DataSeekWaitMs,
            snapshot.ForwardDataSeekWaitMs,
            snapshot.BackwardDataSeekWaitMs,
            snapshot.NoOpDataSeekWaitMs,
            snapshot.DataSeekDistanceBytes,
            snapshot.ForwardDataSeekDistanceBytes,
            snapshot.BackwardDataSeekDistanceBytes,
            snapshot.Provider,
            snapshot.EvidenceAvailable};
    }

    PlaybackGraph::PlaybackGraph(
        DxDeviceResources& deviceResources,
        PlaybackGraphStateChangedHandler stateChanged,
        PlaybackGraphHdrOutputChangedHandler hdrOutputChanged)
        : m_deviceResources(deviceResources),
          m_graphStateChanged(std::move(stateChanged)),
          m_hdrOutputChanged(std::move(hdrOutputChanged)),
          m_videoRenderer(deviceResources),
          m_subtitleRenderer(deviceResources),
          m_presentationTiming(PresentationFrequency()),
          m_filmPacing(PresentationFrequency())
    {
    }

    PlaybackGraph::~PlaybackGraph()
    {
        Stop();
    }

    void PlaybackGraph::Open(PlaybackGraphOpenRequest const& request)
    {
        auto graphOpenStartedAt = std::chrono::steady_clock::now();
        AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open enter");
        if (request.DirectStreamUrl.empty())
        {
            throw winrt::hresult_invalid_argument(L"Playback direct stream URL is required.");
        }

        CloseMedia(/*keepOutput*/ true);

        try
        {
            std::lock_guard lock(m_graphMutex);
            m_lastVideoSourceSnapshot.reset();
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open lock acquired");
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open CreateDevice begin");
            m_deviceResources.CreateDevice();
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open CreateDevice end");
            AppendNativePlaybackDiagnostic(
                L"PlaybackGraph.Open MediaSource.Open begin urlLength=" +
                std::to_wstring(request.DirectStreamUrl.size()));
            m_mediaSource.Open(request.DirectStreamUrl, request.OpenCancelled);
            m_lastVideoSourceSnapshot = m_mediaSource.BestVideoStreamSnapshot();
            auto sourceTracks = m_mediaSource.StreamSnapshots();
            std::vector<int32_t> switchCacheStreams;
            for (auto const& track : sourceTracks)
            {
                if (track.Kind == "Audio" || track.Kind == "Subtitle")
                {
                    switchCacheStreams.push_back(track.StreamIndex);
                }
            }
            if (request.EnableSwitchPacketCache)
            {
                m_mediaSource.ConfigureSwitchPacketCache(switchCacheStreams);
            }
            m_switchPacketCacheEnabled = request.EnableSwitchPacketCache;
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open MediaSource.Open end");
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open VideoDecoder.Open begin");
            m_videoDecoder.Open(
                m_mediaSource,
                0,
                m_deviceResources.Device(),
                m_deviceResources.Context());
            if (m_lastVideoSourceSnapshot)
            {
                m_lastVideoSourceSnapshot = EnrichVideoSourceSnapshot(*m_lastVideoSourceSnapshot);
            }
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open VideoDecoder.Open end");
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open AudioDecoder.Open begin");
            m_audioDecoder.Open(
                m_mediaSource,
                request.AudioStreamIndex,
                request.HasAudioStreamIndex);
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open AudioDecoder.Open end");
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open AudioRenderer.Open begin");
            auto selectedAudioStreamIndex = m_audioDecoder.SelectedStreamIndex();
            m_audioDecoder.ConfigureOutput(m_audioRenderer.Open(
                selectedAudioStreamIndex.value_or(0),
                selectedAudioStreamIndex.has_value(), m_audioDecoder.InputChannelMask()));
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open AudioRenderer.Open end");
            auto subtitleStreamIndex = request.HasSubtitleStreamIndex
                ? std::optional<int32_t>{request.SubtitleStreamIndex}
                : std::nullopt;
            if (subtitleStreamIndex)
            {
                AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open SubtitleDecoder.Open begin");
                try
                {
                    if (request.ExternalSubtitleText.empty())
                        m_subtitleDecoder.Open(m_mediaSource, *subtitleStreamIndex);
                    else
                    {
                        m_subtitleDecoder.OpenExternal(*subtitleStreamIndex, request.ExternalSubtitleText);
                        m_externalSubtitleText = request.ExternalSubtitleText;
                    }
                }
                catch (winrt::hresult_error const&)
                {
                    m_subtitleDecoder.Close();
                    AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open subtitle unavailable");
                }
                AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open SubtitleDecoder.Open end");
            }

            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open SubtitleRenderer.Open begin");
            m_subtitleRenderer.Open(m_subtitleDecoder.SelectedStreamIndex());
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open SubtitleRenderer.Open end");
            m_mediaSource.ConfigureSeekReplayCache(
                request.EnableSeekPacketCache,
                request.SeekCacheLimits,
                m_lastVideoSourceSnapshot
                    ? m_lastVideoSourceSnapshot->StreamIndex
                    : -1);
            m_lastSeekReplaySnapshot = {};
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open ClearToBlack begin");
            m_videoRenderer.ClearToBlack(/*keepOutput*/ true);
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open ClearToBlack end");
            auto startPositionTicks = (std::max<int64_t>)(0, request.StartPositionTicks);
            auto startupSeekDurationMs = 0.0;
            auto startupSeekBytesRead = uint64_t{0};
            auto const transportCallsBeforeStartupSeek = m_mediaSource.TransportCallSnapshot();
            if (startPositionTicks > 0)
            {
                AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open Seek startup begin");
                auto const startupSeekStartedAt = std::chrono::steady_clock::now();
                auto const transportBytesBeforeStartupSeek = m_mediaSource.TransportBytesRead();
                m_videoDecoder.Seek(startPositionTicks);
                auto const transportBytesAfterStartupSeek = m_mediaSource.TransportBytesRead();
                if (transportBytesAfterStartupSeek >= transportBytesBeforeStartupSeek)
                {
                    startupSeekBytesRead = transportBytesAfterStartupSeek - transportBytesBeforeStartupSeek;
                }
                else
                {
                    AppendNativePlaybackDiagnostic(
                        L"PlaybackGraph.Open startup seek transport byte counter regressed before=" +
                        std::to_wstring(transportBytesBeforeStartupSeek) +
                        L" after=" + std::to_wstring(transportBytesAfterStartupSeek));
                }
                m_audioDecoder.Flush(startPositionTicks);
                m_subtitleDecoder.Flush();
                SetVideoPrerollTarget(startPositionTicks);
                startupSeekDurationMs = std::chrono::duration<double, std::milli>(
                    std::chrono::steady_clock::now() - startupSeekStartedAt).count();
                AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open Seek startup end");
            }
            auto const startupSeekTransportCalls = SubtractTransportCallSnapshots(
                transportCallsBeforeStartupSeek,
                m_mediaSource.TransportCallSnapshot());

            m_url = request.DirectStreamUrl;
            m_positionTicks = startPositionTicks;
            auto sourceVideo = m_mediaSource.BestVideoStreamSnapshot();
            m_preferredVideoFrameRate = request.VideoFrameRate > 0.0
                ? request.VideoFrameRate
                : (sourceVideo ? sourceVideo->FrameRate : 0.0);
            m_filmRate = sourceVideo && FilmRefreshPacing::Supports(
                sourceVideo->FrameRate, m_preferredVideoFrameRate);
            m_hasSeenVideoFrameColor = false;
            m_requestedHdrOutput = false;
            m_hdrOutputActive = false;
            m_open = true;
            m_paused = false;
            ResetRuntimeStats();
            auto ffmpegOpenTiming = m_mediaSource.OpenTimingSnapshot();
            m_qualityMetrics.FfmpegOpenInputDurationMs = ffmpegOpenTiming.OpenInputDurationMs;
            m_qualityMetrics.FfmpegStreamInfoDurationMs = ffmpegOpenTiming.StreamInfoDurationMs;
            m_qualityMetrics.NativeStartupSeekDurationMs = startupSeekDurationMs;
            m_qualityMetrics.FfmpegOpenInputBytesRead = ffmpegOpenTiming.OpenInputBytesRead;
            m_qualityMetrics.FfmpegStreamInfoBytesRead = ffmpegOpenTiming.StreamInfoBytesRead;
            m_qualityMetrics.NativeStartupSeekBytesRead = startupSeekBytesRead;
            m_qualityMetrics.StartupTransportProvider = ffmpegOpenTiming.OpenInputTransportCalls.Provider;
            m_qualityMetrics.StartupTransportCallEvidenceAvailable =
                ffmpegOpenTiming.OpenInputTransportCalls.EvidenceAvailable;
            m_qualityMetrics.FfmpegOpenInputTransportCalls =
                ToPlaybackTransportCallMetrics(ffmpegOpenTiming.OpenInputTransportCalls);
            m_qualityMetrics.FfmpegStreamInfoTransportCalls =
                ToPlaybackTransportCallMetrics(ffmpegOpenTiming.StreamInfoTransportCalls);
            m_qualityMetrics.NativeStartupSeekTransportCalls =
                ToPlaybackTransportCallMetrics(startupSeekTransportCalls);
            auto timeline = m_mediaSource.TimelineSnapshot(sourceVideo ? sourceVideo->StreamIndex : -1);
            m_qualityMetrics.ContainerStartTimeTicks = timeline.ContainerStartTimeTicks;
            m_qualityMetrics.VideoStreamStartTimeTicks = timeline.StreamStartTimeTicks;
            m_qualityMetrics.SeekDemuxTargetTicks = timeline.LastSeekDemuxTargetTicks;
            ApplyFramePacingPolicyMetrics();
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open RenderNextFrame begin");
            auto const readTimingBeforeFirstFrame = m_mediaSource.ReadTimingSnapshot();
            auto const transportBytesBeforeFirstFrame = m_mediaSource.TransportBytesRead();
            auto const transportCallsBeforeFirstFrame = m_mediaSource.TransportCallSnapshot();
            auto const firstFrameStartedAt = std::chrono::steady_clock::now();
            if (!RenderNextFrame(VideoPass::Open) ||
                (!m_renderedVideoFrameCount && !m_pendingVideoFrame && !m_videoPrerollTargetTicks))
                throw winrt::hresult_error(E_FAIL, L"Playback ended before the first video frame.");
            m_qualityMetrics.NativeFirstFrameDurationMs =
                std::chrono::duration<double, std::milli>(
                    std::chrono::steady_clock::now() - firstFrameStartedAt).count();
            auto const readTimingAfterFirstFrame = m_mediaSource.ReadTimingSnapshot();
            auto const transportBytesAfterFirstFrame = m_mediaSource.TransportBytesRead();
            auto const transportCallsAfterFirstFrame = m_mediaSource.TransportCallSnapshot();
            m_qualityMetrics.NativeFirstFrameTransportCalls = ToPlaybackTransportCallMetrics(
                SubtractTransportCallSnapshots(
                    transportCallsBeforeFirstFrame,
                    transportCallsAfterFirstFrame));
            if (transportBytesAfterFirstFrame >= transportBytesBeforeFirstFrame)
            {
                m_qualityMetrics.NativeFirstFrameTransportBytesRead =
                    transportBytesAfterFirstFrame - transportBytesBeforeFirstFrame;
            }
            else
            {
                AppendNativePlaybackDiagnostic(
                    L"PlaybackGraph.Open first frame transport byte counter regressed before=" +
                    std::to_wstring(transportBytesBeforeFirstFrame) +
                    L" after=" + std::to_wstring(transportBytesAfterFirstFrame));
            }
            m_qualityMetrics.NativeFirstFrameDemuxReadDurationMs = (std::max)(
                0.0,
                readTimingAfterFirstFrame.ReadFrameDurationMs -
                    readTimingBeforeFirstFrame.ReadFrameDurationMs);
            m_qualityMetrics.NativeFirstFrameDemuxPacketCount =
                readTimingAfterFirstFrame.PacketCount - readTimingBeforeFirstFrame.PacketCount;
            m_qualityMetrics.NativeFirstFrameDemuxBytes =
                readTimingAfterFirstFrame.Bytes - readTimingBeforeFirstFrame.Bytes;
            m_playbackReadTimingBaseline = readTimingAfterFirstFrame;
            m_playbackTransportCallBaseline = transportCallsAfterFirstFrame;
            m_hasPlaybackReadBaseline = true;
            m_qualityMetrics.NativeFirstFramePresentDurationMs =
                m_qualityMetrics.Snapshot().PresentDurationMsMax;
            AppendNativePlaybackDiagnostic(m_renderedVideoFrameCount > 0
                ? L"PlaybackGraph.Open RenderNextFrame end true"
                : L"PlaybackGraph.Open first presentation pending");
            StartVideoDecodeWorkerOrFallback();
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open StartRenderLoop begin");
            if (request.OpenCancelled && request.OpenCancelled->load()) throw winrt::hresult_canceled();
            StartRenderLoop();
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open StartRenderLoop end");
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open AudioRenderer.Start begin");
            m_audioRenderer.Start();
            // The logical duration is fixed at open. Publish it only after
            // startup succeeds, before the render thread can acquire the lock.
            m_durationSnapshotTicks.store((std::max<int64_t>)(0, timeline.LogicalDurationTicks), std::memory_order_relaxed);
            AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open AudioRenderer.Start end");
            m_qualityMetrics.NativeGraphOpenDurationMs =
                std::chrono::duration<double, std::milli>(
                    std::chrono::steady_clock::now() - graphOpenStartedAt).count();
        }
        catch (...)
        {
            {
                std::lock_guard lock(m_graphMutex);
                auto source = m_mediaSource.BestVideoStreamSnapshot();
                if (source)
                {
                    m_lastVideoSourceSnapshot = EnrichVideoSourceSnapshot(*source);
                }
            }
            CloseMedia(/*keepOutput*/ true);
            throw;
        }

        AppendNativePlaybackDiagnostic(L"PlaybackGraph.Open success end");
    }

    void PlaybackGraph::Pause()
    {
        m_pauseWaiting = true;
        std::lock_guard lock(m_graphMutex);
        m_pauseWaiting = false;
        if (m_open)
        {
            m_paused = true;
            m_mediaSource.SetReadPaused(true);
            ResetPresentationTiming();
            m_videoLateness.Reset();
            m_renderIntervalTracker.BreakContinuity();
            ResetAudioAheadWait();
            m_audioRenderer.Pause();
            m_stateChanged.notify_all();
        }
    }

    void PlaybackGraph::Resume()
    {
        std::lock_guard lock(m_graphMutex);
        if (m_open && m_paused)
        {
            // Switching tracks while paused replaces the voice. Start handles
            // both a previously stopped voice and one that has never run.
            m_audioRenderer.Start();
            m_paused = false;
            m_mediaSource.SetReadPaused(false);
            m_renderIntervalTracker.BreakContinuity();
            ResetVideoClock();
            m_stateChanged.notify_all();
        }
    }

    void PlaybackGraph::Seek(int64_t positionTicks)
    {
        if (positionTicks < 0)
        {
            throw winrt::hresult_invalid_argument(L"Seek position cannot be negative.");
        }

        // A blocked network read can own the graph lock. Interrupt it before
        // waiting for that lock, independently of the permanent stop signal.
        m_mediaSource.RequestSeek();
        PlaybackGraphSeekTiming timing;
        auto const lockStartedAt = std::chrono::steady_clock::now();
        std::unique_lock lock(m_graphMutex);
        timing.LockWaitDurationMs = std::chrono::duration<double, std::milli>(
            std::chrono::steady_clock::now() - lockStartedAt).count();
        auto const executionStartedAt = std::chrono::steady_clock::now();

        auto const quiesceStartedAt = std::chrono::steady_clock::now();
        auto restartVideoDecodeWorker = StopVideoDecodeWorkerForMutation();
        m_mediaSource.BeginSeek();
        timing.QuiesceDurationMs = std::chrono::duration<double, std::milli>(
            std::chrono::steady_clock::now() - quiesceStartedAt).count();
        ScopeExit restartVideoDecodeWorkerOnExit([this, restartVideoDecodeWorker, executionStartedAt, &timing]()
        {
            auto const restartStartedAt = std::chrono::steady_clock::now();
            RestartVideoDecodeWorkerAfterMutation(restartVideoDecodeWorker);
            timing.WorkerRestartDurationMs = std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - restartStartedAt).count();
            timing.ExecutionDurationMs = std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - executionStartedAt).count();
            m_lastSeekTimingSnapshot = timing;
        });
        auto const previousPositionTicks = m_positionTicks;
        auto const replayPreparationStartedAt = std::chrono::steady_clock::now();
        m_lastSeekReplaySnapshot = m_mediaSource.TryPrepareSeekReplay(
            positionTicks,
            previousPositionTicks);
        timing.ReplayPreparationDurationMs = std::chrono::duration<double, std::milli>(
            std::chrono::steady_clock::now() - replayPreparationStartedAt).count();

        auto const stateResetStartedAt = std::chrono::steady_clock::now();
        // Do not publish a requested position before decode succeeds. The audio clock
        // or a presented frame below publishes the actual landing, including while paused.
        m_pendingVideoFrame.reset();
        m_lastPresentedFrame.reset();
        ResetRuntimeStats(true);
        m_seekPresentationTracker.BeginSeek(m_renderedVideoFrameCount, lockStartedAt);
        ApplyFramePacingPolicyMetrics();
        // The worker is stopped. Hold the audio clock until video catches up to
        // the target keyframe, otherwise long GOPs discard real presentation frames.
        auto const resumeAfterPreroll = !m_paused;
        if (resumeAfterPreroll) m_audioRenderer.Pause();
        ScopeExit resumeAudio([this, resumeAfterPreroll]()
        {
            if (resumeAfterPreroll) m_audioRenderer.Resume();
        });
        m_audioRenderer.Flush();
        timing.StateResetDurationMs = std::chrono::duration<double, std::milli>(
            std::chrono::steady_clock::now() - stateResetStartedAt).count();

        auto const mediaRepositionStartedAt = std::chrono::steady_clock::now();
        if (m_lastSeekReplaySnapshot.Hit)
        {
            m_videoDecoder.Flush(positionTicks);
        }
        else
        {
            m_videoDecoder.Seek(positionTicks);
        }
        timing.MediaRepositionDurationMs = std::chrono::duration<double, std::milli>(
            std::chrono::steady_clock::now() - mediaRepositionStartedAt).count();
        auto sourceVideo = m_mediaSource.BestVideoStreamSnapshot();
        auto timeline = m_mediaSource.TimelineSnapshot(sourceVideo ? sourceVideo->StreamIndex : -1);
        m_qualityMetrics.SeekDemuxTargetTicks =
            m_lastSeekReplaySnapshot.Hit ? -1 : timeline.LastSeekDemuxTargetTicks;

        auto const dependentDecoderFlushStartedAt = std::chrono::steady_clock::now();
        m_audioDecoder.Flush(positionTicks);
        m_subtitleDecoder.Flush();
        m_subtitleRenderer.ClearCue();
        timing.DependentDecoderFlushDurationMs = std::chrono::duration<double, std::milli>(
            std::chrono::steady_clock::now() - dependentDecoderFlushStartedAt).count();

        auto const prerollRenderStartedAt = std::chrono::steady_clock::now();
        SetVideoPrerollTarget(positionTicks);
        RenderNextFrame(VideoPass::Seek);
        timing.PrerollRenderDurationMs = std::chrono::duration<double, std::milli>(
            std::chrono::steady_clock::now() - prerollRenderStartedAt).count();
        m_stateChanged.notify_all();
    }

    void PlaybackGraph::Stop() noexcept
    {
        CloseMedia(/*keepOutput*/ false);
    }

    void PlaybackGraph::MarkClosed() noexcept
    {
        m_open = false;
        m_durationSnapshotTicks.store(0, std::memory_order_relaxed);
    }

    void PlaybackGraph::CloseMedia(bool keepOutput) noexcept
    {
        StopRenderLoop();

        std::lock_guard lock(m_graphMutex);
        if (m_videoDecodeWorker)
        {
            m_videoDecodeWorker->Stop();
            m_videoDecodeWorker.reset();
        }
        m_audioRenderer.Stop();
        m_subtitleRenderer.Disable();
        m_subtitleDecoder.Close();
        m_externalSubtitleText.clear();
        m_audioDecoder.Close();
        m_lastPresentedFrame.reset();
        m_videoDecoder.Close();
        m_videoRenderer.ClearToBlack(keepOutput);
        m_mediaSource.Close();
        m_pendingVideoFrame.reset();
        m_url.clear();
        m_positionTicks = 0;
        m_positionSnapshotTicks.store(0, std::memory_order_relaxed);
        MarkClosed();
        m_switchPacketCacheEnabled = false;
        m_lastSeekReplaySnapshot = {};
        m_paused = false;
        m_stopRenderLoop = false;
        m_videoPrerollTargetTicks.reset();
        m_seekPresentationTracker.Reset();
        ResetRuntimeStats();
    }

    PlaybackGraphSwitchTiming PlaybackGraph::SwitchAudioStream(int32_t audioStreamIndex)
    {
        auto const requestedAt = std::chrono::steady_clock::now();
        std::unique_lock lock(m_graphMutex);
        auto const acquiredAt = std::chrono::steady_clock::now();
        PlaybackGraphSwitchTiming timing;
        timing.PacketCacheEnabled = m_switchPacketCacheEnabled;
        timing.LockWaitDurationMs =
            std::chrono::duration<double, std::milli>(acquiredAt - requestedAt).count();
        if (!m_open)
        {
            throw winrt::hresult_error(E_FAIL, L"Playback is not open.");
        }

        auto restartVideoDecodeWorker = StopVideoDecodeWorkerForMutation();
        ScopeExit restartVideoDecodeWorkerOnExit([this, restartVideoDecodeWorker]()
        {
            RestartVideoDecodeWorkerAfterMutation(restartVideoDecodeWorker);
        });

        auto shouldResumeAudio = !m_paused;
        auto const audioAnchor = AudioSwitchAnchor();
        m_videoLateness.Reset();
        ResetPresentationTiming();
        m_audioRenderer.Stop();
        m_audioDecoder.Close();
        m_pendingVideoFrame.reset();
        ResetAudioAheadWait();
        auto const quiescedAt = std::chrono::steady_clock::now();
        timing.QuiesceDurationMs =
            std::chrono::duration<double, std::milli>(quiescedAt - acquiredAt).count();
        auto const packetCache = m_mediaSource.SwitchPacketCacheSnapshot(
            audioStreamIndex,
            audioAnchor,
            true);
        auto const useSwitchPacketCache = packetCache.HasCoverage;
        timing.PacketCacheHit = packetCache.HasCoverage;
        timing.PacketCachePacketCount = packetCache.PacketCount;
        timing.PacketCacheBytes = packetCache.Bytes;
        timing.PacketCacheWindowDurationTicks = packetCache.WindowDurationTicks;
        if (!useSwitchPacketCache)
        {
            auto const seekStartedAt = std::chrono::steady_clock::now();
            m_videoDecoder.Seek((std::min)(m_positionTicks, audioAnchor));
            m_subtitleDecoder.Flush();
            m_subtitleRenderer.ClearCue();
            SetVideoPrerollTarget(m_positionTicks);
            timing.SeekDurationMs =
                std::chrono::duration<double, std::milli>(
                    std::chrono::steady_clock::now() - seekStartedAt).count();
        }
        auto const decoderStartedAt = std::chrono::steady_clock::now();
        m_audioDecoder.Open(m_mediaSource, audioStreamIndex, true);
        auto selectedAudioStreamIndex = m_audioDecoder.SelectedStreamIndex();
        if (!selectedAudioStreamIndex.has_value() ||
            selectedAudioStreamIndex.value() != audioStreamIndex)
        {
            m_audioDecoder.Close();
            throw winrt::hresult_error(E_FAIL, L"Requested audio stream was not selected.");
        }

        m_audioDecoder.Flush(audioAnchor);
        auto const decoderOpenedAt = std::chrono::steady_clock::now();
        timing.DecoderOpenDurationMs =
            std::chrono::duration<double, std::milli>(decoderOpenedAt - decoderStartedAt).count();
        m_audioDecoder.ConfigureOutput(m_audioRenderer.Open(
            selectedAudioStreamIndex.value(), true, m_audioDecoder.InputChannelMask()));
        if (shouldResumeAudio)
        {
            m_audioRenderer.Start();
        }

        m_stateChanged.notify_all();
        auto const completedAt = std::chrono::steady_clock::now();
        timing.RendererOpenDurationMs =
            std::chrono::duration<double, std::milli>(completedAt - decoderOpenedAt).count();
        timing.ExecutionDurationMs =
            std::chrono::duration<double, std::milli>(completedAt - acquiredAt).count();
        return timing;
    }

    PlaybackGraphSwitchTiming PlaybackGraph::SwitchSubtitleStream(std::optional<int32_t> subtitleStreamIndex,
        winrt::hstring const& externalText)
    {
        auto const requestedAt = std::chrono::steady_clock::now();
        std::unique_lock lock(m_graphMutex);
        auto const acquiredAt = std::chrono::steady_clock::now();
        PlaybackGraphSwitchTiming timing;
        timing.PacketCacheEnabled = m_switchPacketCacheEnabled;
        timing.LockWaitDurationMs =
            std::chrono::duration<double, std::milli>(acquiredAt - requestedAt).count();
        if (!m_open)
        {
            throw winrt::hresult_error(E_FAIL, L"Playback is not open.");
        }

        auto const previousSelection = m_subtitleRenderer.SelectedStreamIndex();
        if (previousSelection == subtitleStreamIndex)
        {
            if (subtitleStreamIndex && !externalText.empty() && !m_externalSubtitleText.empty() && externalText != m_externalSubtitleText)
            {
                // Re-decode the sidecar only. The demuxer, decoder worker and
                // audio clock keep running at the current position.
                m_subtitleDecoder.OpenExternal(*subtitleStreamIndex, externalText);
                m_externalSubtitleText = externalText;
                m_subtitleRenderer.ClearCue();
                if (m_paused) RedrawPausedFrame();
                timing.ExecutionDurationMs = std::chrono::duration<double, std::milli>(
                    std::chrono::steady_clock::now() - acquiredAt).count();
            }
            return timing;
        }
        auto restartVideoDecodeWorker = StopVideoDecodeWorkerForMutation();
        ScopeExit restartVideoDecodeWorkerOnExit([this, restartVideoDecodeWorker]()
        {
            RestartVideoDecodeWorkerAfterMutation(restartVideoDecodeWorker);
        });

        auto const previousText = m_externalSubtitleText;
        auto const resumePositionTicks = m_positionTicks;
        auto const audioAnchor = AudioSwitchAnchor();
        auto useSwitchPacketCache = false;
        SubtitleSwitchOperations operations;
        operations.DisableSelection = [this, &timing]
        {
            auto const startedAt = std::chrono::steady_clock::now();
            m_subtitleDecoder.Close();
            m_externalSubtitleText.clear();
            m_subtitleRenderer.Disable();
            timing.QuiesceDurationMs += std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - startedAt).count();
        };
        operations.OpenDecoder = [this, resumePositionTicks, &timing, &useSwitchPacketCache,
            subtitleStreamIndex, &externalText, &previousText](int32_t streamIndex)
        {
            auto const& text = streamIndex == subtitleStreamIndex ? externalText : previousText;
            if (!text.empty())
            {
                m_subtitleDecoder.OpenExternal(streamIndex, text);
                m_externalSubtitleText = text;
                useSwitchPacketCache = true; // Sidecars are already indexed and never require a video seek.
                return;
            }
            auto const startedAt = std::chrono::steady_clock::now();
            auto const packetCache = m_mediaSource.SwitchPacketCacheSnapshot(
                streamIndex,
                resumePositionTicks,
                false);
            useSwitchPacketCache = packetCache.HasCoverage;
            timing.PacketCacheHit = packetCache.HasCoverage;
            timing.PacketCachePacketCount = packetCache.PacketCount;
            timing.PacketCacheBytes = packetCache.Bytes;
            timing.PacketCacheWindowDurationTicks = packetCache.WindowDurationTicks;
            m_subtitleDecoder.Open(m_mediaSource, streamIndex);
            timing.DecoderOpenDurationMs += std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - startedAt).count();
        };
        operations.SelectedDecoderStream = [this]
        {
            return m_subtitleDecoder.SelectedStreamIndex();
        };
        operations.ShouldRebasePlayback = [&useSwitchPacketCache]
        {
            return !useSwitchPacketCache;
        };
        operations.SeekVideo = [this, resumePositionTicks, audioAnchor, &timing, &useSwitchPacketCache]
        {
            if (useSwitchPacketCache)
            {
                return;
            }
            auto const startedAt = std::chrono::steady_clock::now();
            m_pendingVideoFrame.reset();
            m_videoLateness.Reset();
            ResetPresentationTiming();
            ResetAudioAheadWait();
            ResetVideoClock();
            m_audioRenderer.Flush();
            m_videoDecoder.Seek((std::min)(resumePositionTicks, audioAnchor));
            SetVideoPrerollTarget(resumePositionTicks);
            timing.SeekDurationMs += std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - startedAt).count();
        };
        operations.FlushAudioDecoder = [this, audioAnchor, &timing, &useSwitchPacketCache]
        {
            if (useSwitchPacketCache)
            {
                return;
            }
            auto const startedAt = std::chrono::steady_clock::now();
            m_audioDecoder.Flush(audioAnchor);
            timing.QuiesceDurationMs += std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - startedAt).count();
        };
        operations.FlushSubtitleDecoder = [this, &timing]
        {
            auto const startedAt = std::chrono::steady_clock::now();
            m_subtitleDecoder.Flush();
            timing.QuiesceDurationMs += std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - startedAt).count();
        };
        operations.SelectRenderer = [this, &timing](int32_t streamIndex)
        {
            auto const startedAt = std::chrono::steady_clock::now();
            m_subtitleRenderer.SwitchStream(streamIndex);
            timing.RendererOpenDurationMs += std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - startedAt).count();
        };

        auto result = RunSubtitleSwitchTransaction(
            previousSelection,
            subtitleStreamIndex,
            operations);
        m_stateChanged.notify_all();
        if (m_paused)
        {
            if (m_subtitleDecoder.IsOpen() && !useSwitchPacketCache)
            {
                RenderNextFrame(VideoPass::Seek);
            }
            else
            {
                RedrawPausedFrame();
            }
        }
        if (result.Disposition == SubtitleSwitchDisposition::Completed)
        {
            auto const completedAt = std::chrono::steady_clock::now();
            timing.ExecutionDurationMs =
                std::chrono::duration<double, std::milli>(completedAt - acquiredAt).count();
            return timing;
        }

        if (result.Disposition == SubtitleSwitchDisposition::RestoredPrevious)
        {
            std::rethrow_exception(result.SwitchFailure);
        }

        if (result.Disposition == SubtitleSwitchDisposition::Disabled)
        {
            throw winrt::hresult_error(
                E_FAIL,
                L"Subtitle switch failed and previous selection could not be restored; subtitles are disabled.");
        }

        throw winrt::hresult_error(E_UNEXPECTED, L"Subtitle switch returned an unknown result.");
    }

    // With a presentation offset, video PTS is deliberately ahead of or
    // behind audio. Rebuild each stream at its own position, reading from
    // the earlier one if we must seek the demuxer. Preserve zero-delay
    // switch behavior and the current ramp on both cache paths.
    int64_t PlaybackGraph::AudioSwitchAnchor() noexcept
    {
        if (!m_presentationOffset.AppliedTicks()) return m_positionTicks;
        // Another selection can arrive while paused, before the replacement
        // voice has any samples. Keep the last live anchor until it does.
        if (auto ticks = m_audioRenderer.CurrentPositionTicks())
            m_audioRestartTicks = ticks;
        return m_audioRestartTicks.value_or(CurrentPositionTicks());
    }

    int64_t PlaybackGraph::CurrentPositionTicks() const noexcept
    {
        return m_positionSnapshotTicks.load(std::memory_order_relaxed);
    }

    int64_t PlaybackGraph::DurationTicks() const noexcept
    {
        // The UI reads this synchronously even while network I/O is stalled.
        return m_durationSnapshotTicks.load(std::memory_order_relaxed);
    }

    uint64_t PlaybackGraph::SubtitleCueRenderCount() const noexcept
    {
        std::lock_guard lock(m_graphMutex);
        return m_subtitleCueRenderCount;
    }

    uint64_t PlaybackGraph::SubtitleDecodedCueCount() const noexcept
    {
        std::lock_guard lock(m_graphMutex);
        return m_subtitleDecoder.DecodedCueCount();
    }

    std::optional<int32_t> PlaybackGraph::SelectedAudioStreamIndex() const noexcept
    {
        std::lock_guard lock(m_graphMutex);
        return m_audioRenderer.SelectedStreamIndex();
    }

    std::optional<int32_t> PlaybackGraph::SelectedSubtitleStreamIndex() const noexcept
    {
        std::lock_guard lock(m_graphMutex);
        return m_subtitleRenderer.SelectedStreamIndex();
    }

    SeekPresentationSnapshot PlaybackGraph::SeekPresentationSnapshot() const noexcept
    {
        std::lock_guard lock(m_graphMutex);
        return m_seekPresentationTracker.Snapshot();
    }

    PlaybackQualityMetricsSnapshot PlaybackGraph::QualityMetricsSnapshot() const noexcept
    {
        std::lock_guard lock(m_graphMutex);
        auto snapshot = m_qualityMetrics.Snapshot();
        if (auto audioPosition = m_audioRenderer.CurrentPositionTicks())
        {
            snapshot.AudioClockTicks = *audioPosition;
        }

        snapshot.VideoPositionTicks = m_positionTicks;
        snapshot.AppliedAudioDelayTicks = m_presentationOffset.AppliedTicks();
        snapshot.Presentation = m_presentationTiming.Snapshot(PresentationQpc(), m_deviceResources.FrameLatencyLimit());
        snapshot.QueuedAudioBuffers = m_audioRenderer.QueuedBufferCount();
        snapshot.VideoDecodeDeviceMode = m_videoDecoder.UsesIndependentDecodeDevice()
            ? "independent-d3d11"
            : (m_videoDecoder.UsesHardwareDecode() ? "render-device-d3d11" : "software");
        snapshot.VideoDecodeSynchronizationMode = m_videoDecoder.UsesIndependentDecodeDevice()
            ? "shared-fence"
            : "none";
        snapshot.VideoDecoderSendPacketEagainCount = m_videoDecoder.SendPacketEagainCount();
        snapshot.VideoDecoderDoubleEagainRetryCount = m_videoDecoder.DoubleEagainRetryCount();
        snapshot.VideoDecoderDoubleEagainRecoveryCount = m_videoDecoder.DoubleEagainRecoveryCount();
        snapshot.VideoDecoderDoubleEagainExhaustedCount = m_videoDecoder.DoubleEagainExhaustedCount();
        if (m_videoDecodeWorker)
        {
            auto const queue = m_videoDecodeWorker->Snapshot();
            snapshot.VideoDecodeWorkerActive = !queue.Stopped;
            snapshot.VideoDecodeQueueCapacity = queue.Capacity;
            snapshot.VideoDecodeQueueMaxDepth = queue.MaxDepth;
            snapshot.VideoDecodeQueueProducerWaitCount = queue.ProducerWaitCount;
        }
        auto const readTiming = m_mediaSource.ReadTimingSnapshot();
        if (m_hasPlaybackReadBaseline)
        {
            auto const playbackReadTiming = SubtractReadTimingSnapshots(
                m_playbackReadTimingBaseline,
                readTiming);
            snapshot.PlaybackDemuxReadDurationMs = playbackReadTiming.ReadFrameDurationMs;
            snapshot.PlaybackDemuxPacketCount = playbackReadTiming.PacketCount;
            snapshot.PlaybackDemuxBytes = playbackReadTiming.Bytes;
            snapshot.PlaybackTransportCalls = ToPlaybackTransportCallMetrics(
                SubtractTransportCallSnapshots(
                    m_playbackTransportCallBaseline,
                    m_mediaSource.TransportCallSnapshot()));
        }
        snapshot.ReadErrorCount = readTiming.Recovery.ReadErrorCount;
        snapshot.ReadRetryCount = readTiming.Recovery.ReadRetryCount;
        snapshot.ReadRecoveryCount = readTiming.Recovery.ReadRecoveryCount;
        snapshot.MaxConsecutiveReadErrors = readTiming.Recovery.MaxConsecutiveReadErrors;
        snapshot.LastReadErrorCode = readTiming.Recovery.LastReadErrorCode;
        snapshot.FatalReadErrorCode = readTiming.Recovery.FatalReadErrorCode;
        snapshot.LastReadRecoveryDurationMs = readTiming.Recovery.LastReadRecoveryDurationMs;
        return snapshot;
    }

    std::optional<FfmpegVideoStreamSnapshot> PlaybackGraph::VideoSourceSnapshot() const
    {
        std::lock_guard lock(m_graphMutex);
        auto source = m_mediaSource.BestVideoStreamSnapshot();
        if (source)
        {
            return EnrichVideoSourceSnapshot(*source);
        }

        return m_lastVideoSourceSnapshot;
    }

    FfmpegVideoStreamSnapshot PlaybackGraph::EnrichVideoSourceSnapshot(
        FfmpegVideoStreamSnapshot snapshot) const noexcept
    {
        auto configuration = m_videoDecoder.DolbyVisionConfigurationSnapshot();
        if (!configuration || !configuration->IsPresent)
        {
            return snapshot;
        }

        snapshot.IsDolbyVision = true;
        snapshot.DolbyVisionProfile = configuration->Profile;
        snapshot.DolbyVisionCompatibilityId = configuration->BaseLayerSignalCompatibilityId;
        snapshot.HasHdr10BaseLayer = configuration->BaseLayerSignalCompatibilityId == 1;
        snapshot.HasHlgBaseLayer = configuration->BaseLayerSignalCompatibilityId == 4;

        if (snapshot.HasHdr10BaseLayer)
        {
            snapshot.HdrKind = "DolbyVisionWithHdr10Fallback";
            snapshot.VideoRange = "HDR10_Dolby_Vision";
        }
        else if (snapshot.HasHlgBaseLayer)
        {
            snapshot.HdrKind = "DolbyVisionWithHlgFallback";
            snapshot.VideoRange = "HLG_Dolby_Vision";
        }
        else
        {
#ifdef NOIRA_ENABLE_DV5
            snapshot.HdrKind = m_videoRenderer.HasDolbyVisionPipeline()
                ? "DolbyVisionProfile5" : "DolbyVisionUnsupported";
#else
            snapshot.HdrKind = "DolbyVisionUnsupported";
#endif
            snapshot.VideoRange = "Dolby_Vision";
        }

        return snapshot;
    }

    std::vector<FfmpegStreamSnapshot> PlaybackGraph::SourceTrackSnapshots() const
    {
        std::lock_guard lock(m_graphMutex);
        return m_mediaSource.StreamSnapshots();
    }

    FfmpegTimelineSnapshot PlaybackGraph::TimelineSnapshot() const
    {
        std::lock_guard lock(m_graphMutex);
        auto video = m_mediaSource.BestVideoStreamSnapshot();
        return m_mediaSource.TimelineSnapshot(video ? video->StreamIndex : -1);
    }

    FfmpegSeekReplayAttemptSnapshot PlaybackGraph::LastSeekReplaySnapshot() const
    {
        std::lock_guard lock(m_graphMutex);
        return m_lastSeekReplaySnapshot;
    }

    PlaybackGraphSeekTiming PlaybackGraph::LastSeekTimingSnapshot() const
    {
        std::lock_guard lock(m_graphMutex);
        return m_lastSeekTimingSnapshot;
    }

    void PlaybackGraph::StartVideoDecodeWorker(bool waitUntilReady)
    {
        if (!m_videoDecoder.UsesIndependentDecodeDevice())
        {
            return;
        }

        if (!m_videoDecodeWorker)
        {
            m_videoDecodeWorker = std::make_unique<VideoDecodeWorker>([this]()
            {
                return m_videoDecoder.TryReadFrame();
            });
        }

        m_videoDecodeWorker->Start();
        if (!waitUntilReady)
        {
            return;
        }

        auto const readyDeadline = std::chrono::steady_clock::now() + 5s;
        while (std::chrono::steady_clock::now() < readyDeadline)
        {
            auto snapshot = m_videoDecodeWorker->Snapshot();
            if (snapshot.Depth > 0 || snapshot.EndOfStream || snapshot.Failed)
            {
                return;
            }

            std::this_thread::sleep_for(1ms);
        }

        AppendNativePlaybackDiagnostic(
            L"PlaybackGraph independent video decode worker did not become ready within 5 seconds");
    }

    void PlaybackGraph::StartVideoDecodeWorkerOrFallback() noexcept
    {
        try
        {
            StartVideoDecodeWorker(true);
        }
        catch (...)
        {
            AppendNativePlaybackDiagnostic(
                L"PlaybackGraph could not start the independent video decode worker; falling back to synchronous decode");
            if (m_videoDecodeWorker)
            {
                m_videoDecodeWorker->Stop();
                m_videoDecodeWorker.reset();
            }
        }
    }

    bool PlaybackGraph::StopVideoDecodeWorkerForMutation() noexcept
    {
        if (!m_videoDecodeWorker)
        {
            return false;
        }

        m_videoDecodeWorker->Stop();
        return true;
    }

    void PlaybackGraph::RestartVideoDecodeWorkerAfterMutation(bool restart) noexcept
    {
        if (!restart)
        {
            return;
        }

        try
        {
            StartVideoDecodeWorker(false);
        }
        catch (...)
        {
            AppendNativePlaybackDiagnostic(
                L"PlaybackGraph could not restart the independent video decode worker; falling back to synchronous decode");
            m_videoDecodeWorker.reset();
        }
    }

    void PlaybackGraph::StartRenderLoop()
    {
        m_stopRenderLoop = false;
        m_renderThread = std::thread([this]()
        {
            RenderLoop();
        });
        m_stateChanged.notify_all();
    }

    void PlaybackGraph::StopRenderLoop() noexcept
    {
        m_mediaSource.Interrupt();
        {
            std::lock_guard lock(m_graphMutex);
            m_stopRenderLoop = true;
        }

        m_stateChanged.notify_all();

        if (m_renderThread.joinable())
        {
            m_renderThread.join();
        }
    }

    void PlaybackGraph::RenderLoop() noexcept
    {
        auto completedRenderLoopWaitReason = RenderLoopWaitReason::Default;
        auto completedRenderLoopWaitDurationMs = 0.0;
        auto completedRenderLoopWaitTargetMs = 0.0;
        auto completedAudioAheadWaitGeneration = uint64_t{0};
        std::optional<std::chrono::steady_clock::time_point> completedAudioAheadWaitEndedAt;

        while (true)
        {
            {
                std::unique_lock lock(m_graphMutex);
                m_stateChanged.wait(lock, [this]()
                {
                    return m_stopRenderLoop || (m_open && !m_paused);
                });

                auto completedAudioAheadWaitIsCurrent =
                    completedRenderLoopWaitReason == RenderLoopWaitReason::AudioAhead &&
                    PlaybackFramePacing::ShouldRecordAudioAheadWaitPass(
                        completedAudioAheadWaitGeneration,
                        m_audioAheadWaitGeneration,
                        m_audioAheadWaitStartedAt.has_value());
                m_lastCompletedRenderLoopWaitReason = completedRenderLoopWaitReason;
                if (completedRenderLoopWaitReason == RenderLoopWaitReason::AudioAhead && !completedAudioAheadWaitIsCurrent)
                {
                    m_lastCompletedRenderLoopWaitReason = RenderLoopWaitReason::Default;
                }
                m_lastAudioAheadWaitEndedAt = completedAudioAheadWaitIsCurrent
                    ? completedAudioAheadWaitEndedAt
                    : std::nullopt;
                if (completedAudioAheadWaitIsCurrent)
                {
                    auto passOversleepMs =
                        m_qualityMetrics.RecordAudioAheadWaitPassMs(completedRenderLoopWaitDurationMs, completedRenderLoopWaitTargetMs);
                    m_audioAheadWaitOversleepMs += passOversleepMs;
                }

                completedRenderLoopWaitReason = RenderLoopWaitReason::Default;
                completedRenderLoopWaitDurationMs = 0.0;
                completedRenderLoopWaitTargetMs = 0.0;
                completedAudioAheadWaitGeneration = 0;
                completedAudioAheadWaitEndedAt.reset();

                if (m_stopRenderLoop)
                {
                    return;
                }
            }

            PendingRenderWait pending;
            auto audioAheadWaitGeneration = uint64_t{0};

            try
            {
                bool reachedEnd = false;
                {
                    std::unique_lock lock(m_graphMutex);
                    if (m_stopRenderLoop)
                    {
                        return;
                    }

                    if (!m_open || m_paused)
                    {
                        continue;
                    }

                    // Keep the real frame interval in telemetry. This is a
                    // network stall, not an explicit user pause or a new seek.
                    // Cadence corrections are real drops in telemetry, but
                    // they are not evidence that a network refill is needed.
                    if (m_mediaSource.NeedsRefill() &&
                        m_droppedVideoFrameCount >= m_seekPrerollDroppedVideoFrameCount + m_catchUpFrameCount + 3)
                    {
                        m_videoLateness.Reset();
                        ResetPresentationTiming();
                        auto const generation = m_seekPresentationTracker.CurrentGeneration();
                        auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(350);
                        m_audioRenderer.Pause();
                        while (!m_stopRenderLoop && m_open && !m_paused && m_mediaSource.NeedsRefill() &&
                            std::chrono::steady_clock::now() < until)
                            m_stateChanged.wait_for(lock, std::chrono::milliseconds(15));
                        // Seek owns the new audio clock and response if it
                        // acquired the lock while the render thread was waiting.
                        if (generation != m_seekPresentationTracker.CurrentGeneration()) continue;
                        m_mediaSource.EndRefill();
                        if (m_stopRenderLoop || !m_open || m_paused) continue;
                        m_audioRenderer.Resume();
                        ResetVideoClock();
                    }

                    if (!RenderNextFrame() && !m_mediaSource.SeekWaiting())
                    {
                        MarkClosed();
                        m_stopRenderLoop = true;
                        reachedEnd = true;
                    }

                    pending = m_nextRenderLoopWait;
                    m_nextRenderLoopWait = {};
                    if (pending.Reason == RenderLoopWaitReason::AudioAhead)
                    {
                        audioAheadWaitGeneration = m_audioAheadWaitGeneration;
                    }
                }

                if (reachedEnd)
                {
                    NotifyStateChanged(PlaybackGraphState::Stopped, L"Playback ended.");
                    return;
                }
            }
            catch (winrt::hresult_error const& error)
            {
                {
                    std::lock_guard lock(m_graphMutex);
                    MarkClosed();
                    m_stopRenderLoop = true;
                }

                NotifyStateChanged(PlaybackGraphState::Failed, error.message());
                return;
            }
            catch (std::exception const& error)
            {
                {
                    std::lock_guard lock(m_graphMutex);
                    MarkClosed();
                    m_stopRenderLoop = true;
                }

                NotifyStateChanged(PlaybackGraphState::Failed, winrt::to_hstring(error.what()));
                return;
            }
            catch (...)
            {
                {
                    std::lock_guard lock(m_graphMutex);
                    MarkClosed();
                    m_stopRenderLoop = true;
                }

                NotifyStateChanged(PlaybackGraphState::Failed, L"Native render loop failed.");
                return;
            }

            auto waitStartedAt = std::chrono::steady_clock::now();
            auto const renderLoopWait = pending.Duration;
            auto const renderLoopWaitReason = pending.Reason;
            // During a video PTS gap each pass rechecks the clock and refills
            // audio. Stop, Pause or Seek can interrupt even the current pass.
            if (renderLoopWaitReason == RenderLoopWaitReason::AudioAhead &&
                renderLoopWait >= PlaybackFramePacing::MaxAudioAheadWait())
            {
                std::unique_lock lock(m_graphMutex);
                if (m_stateChanged.wait_until(lock, waitStartedAt + renderLoopWait, [&]
                    {
                        return m_stopRenderLoop || !m_open || m_paused ||
                            m_audioAheadWaitGeneration != audioAheadWaitGeneration;
                    }))
                    continue;
            }
            else if (PlaybackFramePacing::ShouldUseRenderLoopTimer(renderLoopWait))
            {
                m_renderLoopWaiter.WaitFor(renderLoopWait);
            }
            else
            {
                std::this_thread::sleep_for(renderLoopWait);
            }

            completedRenderLoopWaitReason = renderLoopWaitReason;
            completedRenderLoopWaitDurationMs = 0.0;
            completedRenderLoopWaitTargetMs = 0.0;
            if (renderLoopWaitReason == RenderLoopWaitReason::AudioAhead)
            {
                auto waitEndedAt = std::chrono::steady_clock::now();
                completedRenderLoopWaitDurationMs = std::chrono::duration<double, std::milli>(
                    waitEndedAt - waitStartedAt).count();
                completedRenderLoopWaitTargetMs = std::chrono::duration<double, std::milli>(renderLoopWait).count();
                completedAudioAheadWaitGeneration = audioAheadWaitGeneration;
                completedAudioAheadWaitEndedAt = waitEndedAt;
            }
        }
    }

    bool PlaybackGraph::RenderNextFrame(VideoPass pass)
    {
        auto const synchronousPreroll = pass == VideoPass::Seek;
        ++m_renderPassCount;
        ++m_qualityMetrics.RenderPasses;
        auto primeAudio = [&]
        {
            DecodeNextAudioFrame();
        };
        // Seek resets the pass counter and holds the audio clock. Feed the HEVC
        // device while the same demuxer queues audio. Prime in full before the
        // landing frame, on EOF, or after bounded video work for a very long GOP.
        // A nonzero open can reduce HEVC work before the same landing PTS,
        // but still primes audio immediately and never performs a seek refill.
        auto preroll = m_renderPassCount == 1 && m_videoPrerollTargetTicks
            ? VideoPreroll::ForFirstPass(pass, *m_videoPrerollTargetTicks,
                m_videoDecoder.UsesHardwareHevc(), m_lastSeekReplaySnapshot.Hit)
            : VideoPreroll{};
        auto pendingAudio = preroll.Pass == VideoPass::Seek;
        if (!pendingAudio) primeAudio();

        auto droppedFrames = uint32_t{0};
        auto maxDroppedFramesThisPass = m_videoPrerollTargetTicks
            ? MaxSeekPrerollDroppedVideoFramesPerPass
            : MaxDroppedVideoFramesPerPass;
        while (droppedFrames <= maxDroppedFramesThisPass)
        {
            if (!m_pendingVideoFrame)
            {
                std::optional<DecodedVideoFrame> frame;
                auto decodeDurationMs = 0.0;
                auto workerWaitingForFrame = false;
                if (m_videoDecodeWorker && !synchronousPreroll)
                {
                    auto queuedFrame = m_videoDecodeWorker->TryPop();
                    switch (queuedFrame.Status)
                    {
                    case VideoFrameQueuePopStatus::Item:
                        frame = std::move(queuedFrame.Value->Frame);
                        decodeDurationMs = queuedFrame.Value->DecodeDurationMs;
                        break;
                    case VideoFrameQueuePopStatus::Failed:
                        std::rethrow_exception(queuedFrame.Error);
                    case VideoFrameQueuePopStatus::Empty:
                    case VideoFrameQueuePopStatus::Stopped:
                    case VideoFrameQueuePopStatus::StaleGeneration:
                        workerWaitingForFrame = true;
                        break;
                    case VideoFrameQueuePopStatus::EndOfStream:
                        break;
                    }
                }
                else
                {
                    auto decodeStartedAt = std::chrono::steady_clock::now();
                    frame = m_videoDecoder.TryReadFrame(preroll);
                    decodeDurationMs = std::chrono::duration<double, std::milli>(
                        std::chrono::steady_clock::now() - decodeStartedAt).count();
                }

                if (!frame)
                {
                    m_videoLateness.Reset();
                    if (pendingAudio) primeAudio();
                    auto hasQueuedAudio = m_audioRenderer.QueuedBufferCount() > 0;
                    if (hasQueuedAudio)
                    {
                        ++m_videoStarvedPassCount;
                        ++m_qualityMetrics.VideoStarvedPasses;
                    }
                    else if (m_audioDecoder.IsOpen())
                    {
                        m_filmPacing.Reset();
                        ++m_audioStarvedPassCount;
                        ++m_qualityMetrics.AudioStarvedPasses;
                    }

                    LogRuntimeStatsIfDue();
                    return workerWaitingForFrame || hasQueuedAudio;
                }

                m_qualityMetrics.RecordVideoDecodeDurationMs(decodeDurationMs);
                m_qualityMetrics.RecordVideoDecodePacketReadDurationMs(frame->DecodePacketReadDurationMs);
                m_qualityMetrics.RecordVideoDecodeSendPacketDurationMs(frame->DecodeSendPacketDurationMs);
                m_qualityMetrics.RecordVideoDecodeReceiveFrameDurationMs(frame->DecodeReceiveFrameDurationMs);
                m_qualityMetrics.RecordVideoDecodeFrameMaterializeDurationMs(frame->DecodeFrameMaterializeDurationMs);

                m_pendingVideoFrame = std::move(*frame);
                ++m_decodedVideoFrameCount;
                ++m_qualityMetrics.DecodedVideoFrames;
                if (m_pendingVideoFrame->Texture.Get() != nullptr)
                {
                    ++m_qualityMetrics.HardwareDecodedVideoFrames;
                }
                else
                {
                    ++m_qualityMetrics.SoftwareDecodedVideoFrames;
                }
            }

            auto const& frame = *m_pendingVideoFrame;
            auto const beforeTarget = m_videoPrerollTargetTicks &&
                frame.PositionTicks + SeekPrerollToleranceTicks < *m_videoPrerollTargetTicks;
            if (pendingAudio && (!beforeTarget || droppedFrames >= MaxVideoFramesBeforeAudioPrime))
            {
                primeAudio();
                pendingAudio = false;
            }
            if (beforeTarget)
            {
                m_filmPacing.Reset();
                m_pendingVideoFrame.reset();
                ++droppedFrames;
                ++m_droppedVideoFrameCount;
                ++m_seekPrerollDroppedVideoFrameCount;
                ++m_qualityMetrics.DroppedVideoFrames;
                ++m_qualityMetrics.SeekPrerollDroppedFrames;
                continue;
            }

            if (m_videoPrerollTargetTicks)
            {
                if (synchronousPreroll && !m_paused && !m_lastSeekReplaySnapshot.Hit)
                    m_mediaSource.PrimeForSeek(m_pauseWaiting);
                AppendNativePlaybackDiagnostic(
                    L"PlaybackGraph.SeekPreroll reached target=" + std::to_wstring(*m_videoPrerollTargetTicks) +
                    L" frame=" + std::to_wstring(frame.PositionTicks) +
                    L" dropped=" + std::to_wstring(m_seekPrerollDroppedVideoFrameCount));
                m_videoPrerollTargetTicks.reset();
                if (pass == VideoPass::Open) preroll = {};
            }

#ifdef NOIRA_ENABLE_DV5
            // Negotiate the extension before waiting for the first video PTS on the audio clock.
            if (!m_hasSeenVideoFrameColor && !frame.DolbyRpu.empty())
            {
                EnsureHdrOutputForFrame(frame);
                if (!m_videoDecoder.WaitForFrame(frame))
                    throw winrt::hresult_error(E_FAIL, L"Could not synchronize the first DV5 texture.");
                m_videoRenderer.PrimeDolbyVision(frame, m_hdrOutputActive);
                if (!m_videoDecoder.FinishReadingFrame(frame))
                    throw winrt::hresult_error(E_FAIL, L"Could not release the first DV5 texture.");
            }
#endif
            auto audioPosition = m_audioRenderer.CurrentPositionTicks();
            auto const decisionQpc = PresentationQpc();
            bool observeAudio = false;
            bool alignRefresh = false;
            // A paused, uncached subtitle switch redraws the same video
            // position after flushing audio. It must not restart the ramp.
            // A real seek or open has already reset the applied delay.
            int64_t delayTicks = synchronousPreroll && m_paused
                ? m_presentationOffset.AppliedTicks() : 0;
            if (audioPosition)
            {
                m_positionSnapshotTicks.store(*audioPosition, std::memory_order_relaxed);
                m_audioRestartTicks.reset();
                ResetVideoClock();
                auto const queuedAudio = m_audioRenderer.QueuedBufferCount();
                bool const hasQueuedAudio = queuedAudio > 0;
                // The landing frame and video-only clock retain their original
                // PTS. Only final presentation decisions use the shifted target.
                if (hasQueuedAudio && !synchronousPreroll && m_renderedVideoFrameCount != 0)
                {
                    observeAudio = !m_paused;
                    delayTicks = m_presentationOffset.ForFrame(m_hdrOutputActive, m_preferredVideoFrameRate);
                }
                auto const presentationTarget = *audioPosition + delayTicks;
                // The first buffer can be nearly empty. Keep at least three
                // more (normally 20 ms each) for the long half of a 3:2 pair.
                // At low water preserve the original refill opportunity.
                alignRefresh = m_filmRate && observeAudio && queuedAudio >= 4 &&
                    m_deviceResources.FrameLatencyLimit() == 1 &&
                    delayTicks == m_presentationOffset.AppliedTicks();
                if (!alignRefresh) m_filmPacing.Reset();
                auto const aligned = alignRefresh
                    ? m_filmPacing.Wait(frame.PositionTicks, presentationTarget, decisionQpc, delayTicks)
                    : std::nullopt;
                if (aligned ? aligned->count() > 0 : PlaybackFramePacing::ShouldWaitForAudio(
                    frame.PositionTicks, presentationTarget, hasQueuedAudio))
                {
                    m_videoLateness.Reset();
                    auto const audioAheadWaitDuration = aligned ? *aligned :
                        PlaybackFramePacing::AudioAheadWaitDuration(
                            frame.PositionTicks, presentationTarget, hasQueuedAudio);
                    if (!m_audioAheadWaitStartedAt)
                    {
                        m_audioAheadWaitStartedAt = std::chrono::steady_clock::now();
                        m_audioAheadWaitTargetMs = 0.0;
                        m_audioAheadWaitOversleepMs = 0.0;
                    }

                    m_audioAheadWaitTargetMs = PlaybackFramePacing::AccumulateAudioAheadWaitTargetMs(
                        m_audioAheadWaitTargetMs.value_or(0.0),
                        audioAheadWaitDuration);
                    m_nextRenderLoopWait = {audioAheadWaitDuration, RenderLoopWaitReason::AudioAhead};
                    ++m_audioAheadWaitPassCount;

                    ++m_videoAheadWaitCount;
                    ++m_audioAheadWaitCount;
                    ++m_qualityMetrics.VideoAheadWaitCount;
                    ++m_qualityMetrics.AudioAheadWaitCount;
                    LogRuntimeStatsIfDue();
                    return true;
                }

                RecordAudioAheadWaitIfNeeded(frame.PositionTicks - presentationTarget);
                auto const tooLate = PlaybackFramePacing::ShouldDropLateFrame(
                    frame.PositionTicks,
                    presentationTarget,
                    hasQueuedAudio,
                    m_preferredVideoFrameRate);
                auto const catchUp = !tooLate && m_videoLateness.ShouldCatchUp(
                    frame.PositionTicks, presentationTarget, hasQueuedAudio && !synchronousPreroll,
                    m_preferredVideoFrameRate) && (!m_videoDecodeWorker || m_videoDecodeWorker->Snapshot().Depth > 0);
                if (tooLate || catchUp)
                {
                    m_filmPacing.Reset();
                    m_videoLateness.Reset();
                    if (catchUp) ++m_catchUpFrameCount;
                    m_pendingVideoFrame.reset();
                    ++droppedFrames;
                    ++m_droppedVideoFrameCount;
                    ++m_qualityMetrics.DroppedVideoFrames;
                    continue;
                }

                m_qualityMetrics.AudioClockTicks = *audioPosition;
                m_qualityMetrics.VideoPositionTicks = frame.PositionTicks;
                m_qualityMetrics.RecordAudioVideoDriftTicks(frame.PositionTicks - *audioPosition);
            }
            else
            {
                m_filmPacing.Reset();
                m_videoLateness.Reset();
                ResetAudioAheadWait();
                if (ShouldWaitForVideoClock(frame))
                {
                    ++m_videoAheadWaitCount;
                    ++m_videoClockWaitCount;
                    ++m_qualityMetrics.VideoAheadWaitCount;
                    ++m_qualityMetrics.VideoClockWaitCount;
                    LogRuntimeStatsIfDue();
                    return true;
                }
            }

            if (!m_videoDecoder.WaitForFrame(frame))
            {
                throw winrt::hresult_error(
                    E_FAIL,
                    L"Synchronization of an independent D3D11VA frame failed.");
            }

            EnsureHdrOutputForFrame(frame);
            auto renderStartedAt = std::chrono::steady_clock::now();
            auto const renderSample = m_videoRenderer.Render(frame, m_hdrOutputActive);
            if (!m_videoDecoder.FinishReadingFrame(frame))
                throw winrt::hresult_error(E_FAIL, L"Could not synchronize D3D11VA frame reuse.");
            auto const rendered = renderSample.Path != VideoRenderPath::None;
            auto renderEndedAt = std::chrono::steady_clock::now();
            m_qualityMetrics.RecordVideoRenderDurationMs(
                std::chrono::duration<double, std::milli>(renderEndedAt - renderStartedAt).count());
            if (rendered)
            {
                m_qualityMetrics.RecordVideoRenderPhaseSample(renderSample);
            }
            m_positionTicks = frame.PositionTicks;
            UpdateSubtitleCue();
            auto presentStartedAt = std::chrono::steady_clock::now();
            auto const submitQpc = PresentationQpc();
            auto presented = m_deviceResources.Present();
            auto const returnQpc = PresentationQpc();
            auto renderedAt = std::chrono::steady_clock::now();
            if (presented)
            {
                auto presentDuration = std::chrono::duration<double, std::milli>(
                    renderedAt - presentStartedAt).count();
                m_qualityMetrics.RecordPresentDurationMs(presentDuration);
            }

            if (rendered && presented)
            {
                m_presentationOffset.Presented(delayTicks);
                auto const feedback = m_deviceResources.ReadPresentationFeedback();
                auto const observedAt = PresentationQpc();
                if (observeAudio && (m_latencyAge++ % 8 == 0))
                    m_engineLatencyMs = m_audioRenderer.EngineLatencyMs();
                FrameSubmission const submission{decisionQpc, submitQpc, returnQpc,
                    observeAudio ? *audioPosition : -1, frame.PositionTicks, delayTicks,
                    observeAudio ? m_engineLatencyMs : 0.0};
                if (alignRefresh) m_filmPacing.Observe(submission, feedback, observedAt);
                m_presentationTiming.Observe(submission, feedback, observedAt);
                if (!audioPosition)
                    m_positionSnapshotTicks.store(frame.PositionTicks, std::memory_order_relaxed);
                if (auto elapsed = m_renderIntervalTracker.Observe(renderedAt))
                {
                    m_qualityMetrics.RecordRenderIntervalMs(*elapsed);
                    if (m_lastCompletedRenderLoopWaitReason == RenderLoopWaitReason::AudioAhead)
                    {
                        m_qualityMetrics.RecordRenderIntervalAfterAudioAheadWaitMs(*elapsed);
                    }
                    else
                    {
                        m_qualityMetrics.RecordRenderIntervalAfterNonAudioWaitMs(*elapsed);
                    }
                }

                if (m_lastAudioAheadWaitEndedAt)
                {
                    auto endToPresentMs = std::chrono::duration<double, std::milli>(
                        renderedAt - *m_lastAudioAheadWaitEndedAt).count();
                    m_qualityMetrics.RecordAudioAheadWaitEndToPresentMs(endToPresentMs);
                    m_lastAudioAheadWaitEndedAt.reset();
                }

                if (!m_renderedVideoFrameCount)
                {
#ifdef NOIRA_HEADLESS_MEDIA_TEST
                    m_firstFrameTicksForTest = frame.PositionTicks;
#endif
                    m_mediaSource.MarkPresented();
                }
                ++m_renderedVideoFrameCount;
                ++m_qualityMetrics.RenderedVideoFrames;
                m_seekPresentationTracker.RecordPresentedFrame(
                    m_seekPresentationTracker.CurrentGeneration(),
                    m_renderedVideoFrameCount,
                    frame.PositionTicks,
                    renderedAt);
                auto seekPresentation = m_seekPresentationTracker.Snapshot();
                m_qualityMetrics.FirstPresentedPositionTicks =
                    seekPresentation.ActualPositionTicks.value_or(-1);
                m_qualityMetrics.SeekRecoveryDurationMs =
                    seekPresentation.RecoveryDurationMs.value_or(-1.0);
                // Keep the clean decoder frame, not the swap-chain image with subtitles baked in.
                m_lastPresentedFrame = std::move(m_pendingVideoFrame);
            }
            else
            {
                m_filmPacing.Reset();
                m_videoLateness.Reset();
            }

            m_pendingVideoFrame.reset();
            m_qualityMetrics.QueuedAudioBuffers = m_audioRenderer.QueuedBufferCount();
            LogRuntimeStatsIfDue();
            return true;
        }

        LogRuntimeStatsIfDue();
        return true;
    }

    void PlaybackGraph::EnsureHdrOutputForFrame(DecodedVideoFrame const& frame)
    {
        auto decision = ResolveHdrOutputDecisionForFrame(
            m_hasSeenVideoFrameColor,
            m_requestedHdrOutput,
            frame.HdrKind,
            m_deviceResources.IsTenBitSwapChain());
        m_hasSeenVideoFrameColor = true;

        if (!decision.ShouldRequestDisplayChange)
        {
            return;
        }

        ResetPresentationTiming();
        m_requestedHdrOutput = decision.DesiredHdrOutput;
        if (m_hdrOutputChanged)
        {
            AppendNativePlaybackDiagnostic(decision.DesiredHdrOutput
                ? L"PlaybackGraph.EnsureHdrOutputForFrame request HDR begin"
                : L"PlaybackGraph.EnsureHdrOutputForFrame request SDR begin");
            m_hdrOutputActive = m_hdrOutputChanged(
                decision.DesiredHdrOutput,
                m_preferredVideoFrameRate);
            AppendNativePlaybackDiagnostic(m_hdrOutputActive
                ? L"PlaybackGraph.EnsureHdrOutputForFrame request end active"
                : L"PlaybackGraph.EnsureHdrOutputForFrame request end inactive");
        }
        else
        {
            m_hdrOutputActive = false;
        }
    }

    uint32_t PlaybackGraph::DecodeNextAudioFrame()
    {
        auto submittedFrames = uint32_t{0};
        auto const refillStarted = std::chrono::steady_clock::now();
        while (m_audioDecoder.IsOpen())
        {
            auto const queued = m_audioRenderer.QueuedBufferCount();
            if (queued >= MinimumQueuedAudioBuffers) break;
            // A successful refill can hide a short underrun from the later
            // presentation decision. Never carry phase across that gap.
            if (!queued) m_filmPacing.Reset();
            auto frame = m_audioDecoder.TryReadFrame();
            if (!frame)
            {
                m_audioRenderer.DrainPendingFrame();
                break;
            }

            if (!m_audioRenderer.SubmitFrame(*frame))
            {
                break;
            }

            ++submittedFrames;
            // Never chase a moving audio high-water mark at the expense of video.
            // Keep startup and synchronous preroll fully primed.
            if (m_renderPassCount > 1 && !m_videoPrerollTargetTicks)
            {
                auto const elapsed = std::chrono::steady_clock::now() - refillStarted;
                // Below real-time throughput three buffers might never coexist.
                // Yield to video once the current audio read returns.
                if (elapsed >= 16ms || (elapsed >= 4ms && m_audioRenderer.QueuedBufferCount() >= 3)) break;
            }
        }

        m_submittedAudioFrameCount += submittedFrames;
        m_qualityMetrics.SubmittedAudioFrames += submittedFrames;
        return submittedFrames;
    }

    void PlaybackGraph::RedrawPausedFrame()
    {
        if (!m_lastPresentedFrame) return;
        auto const& frame = *m_lastPresentedFrame;
        if (!m_videoDecoder.WaitForFrame(frame)) return;
        auto const sample = m_videoRenderer.Render(frame, m_hdrOutputActive);
        if (!m_videoDecoder.FinishReadingFrame(frame) || sample.Path == VideoRenderPath::None) return;
        UpdateSubtitleCue();
        m_deviceResources.Present();
    }

    void PlaybackGraph::UpdateSubtitleCue()
    {
        m_subtitleDecoder.PumpQueuedPackets();
        auto decodedCueCount = m_subtitleDecoder.DecodedCueCount();
        if (decodedCueCount > m_lastLoggedSubtitleDecodedCueCount)
        {
            AppendNativePlaybackDiagnostic(
                L"PlaybackGraph.Subtitle decodedCueCount=" +
                std::to_wstring(decodedCueCount) +
                L" positionTicks=" +
                std::to_wstring(m_positionTicks));
            m_lastLoggedSubtitleDecodedCueCount = decodedCueCount;
        }
        if (auto cue = m_subtitleDecoder.TryGetCueAt(m_positionTicks))
        {
            m_subtitleRenderer.SetCue(std::move(*cue));
        }
        else
        {
            m_subtitleRenderer.ClearCue();
        }

        if (m_subtitleRenderer.RenderAt(m_positionTicks))
        {
            ++m_subtitleCueRenderCount;
        }
    }

    void PlaybackGraph::ResetPresentationTiming() noexcept
    {
        m_filmPacing.Reset();
        m_presentationTiming.Reset();
        m_engineLatencyMs = 0;
        m_latencyAge = 0;
    }

    void PlaybackGraph::ResetRuntimeStats(bool preserveOpenTiming) noexcept
    {
        ResetPresentationTiming();
        m_presentationOffset.Presented(0);
        m_audioRestartTicks.reset();
        m_renderPassCount = 0;
        m_renderedVideoFrameCount = 0;
#ifdef NOIRA_HEADLESS_MEDIA_TEST
        m_firstFrameTicksForTest = -1;
#endif
        m_decodedVideoFrameCount = 0;
        m_submittedAudioFrameCount = 0;
        m_subtitleCueRenderCount = 0;
        m_lastLoggedSubtitleDecodedCueCount = 0;
        m_droppedVideoFrameCount = 0;
        m_catchUpFrameCount = 0;
        m_videoLateness.Reset();
        m_videoAheadWaitCount = 0;
        m_audioAheadWaitCount = 0;
        m_videoClockWaitCount = 0;
        m_videoStarvedPassCount = 0;
        m_audioStarvedPassCount = 0;
        m_seekPrerollDroppedVideoFrameCount = 0;
        if (preserveOpenTiming)
        {
            m_qualityMetrics.ResetRuntimeSamplesPreservingOpenTiming();
        }
        else
        {
            m_qualityMetrics.Reset();
            m_playbackReadTimingBaseline = {};
            m_playbackTransportCallBaseline = {};
            m_hasPlaybackReadBaseline = false;
        }
        m_lastRuntimeStatsLog = {};
        m_renderIntervalTracker.BreakContinuity();
        m_lastCompletedRenderLoopWaitReason = RenderLoopWaitReason::Default;
        m_lastAudioAheadWaitEndedAt.reset();
        ResetAudioAheadWait();
        ResetVideoClock();
    }

    void PlaybackGraph::ResetVideoClock() noexcept
    {
        m_videoClockStartedAt = {};
        m_videoClockStartPositionTicks = 0;
    }

    void PlaybackGraph::ResetAudioAheadWait() noexcept
    {
        // A synchronous seek can leave a wait queued while playback is
        // paused. Discard its duration and reason together on discontinuity.
        m_nextRenderLoopWait = {};
        ++m_audioAheadWaitGeneration;
        m_audioAheadWaitStartedAt.reset();
        m_audioAheadWaitTargetMs.reset();
        m_audioAheadWaitOversleepMs = 0.0;
        m_audioAheadWaitPassCount = 0;
    }

    void PlaybackGraph::RecordAudioAheadWaitIfNeeded(int64_t finalDeltaTicks) noexcept
    {
        if (!m_audioAheadWaitStartedAt)
        {
            return;
        }

        auto now = std::chrono::steady_clock::now();
        auto durationMs = std::chrono::duration<double, std::milli>(
            now - *m_audioAheadWaitStartedAt).count();
        auto finalDeltaMs = static_cast<double>(finalDeltaTicks) / 10000.0;
        m_qualityMetrics.RecordAudioAheadWaitMs(
            durationMs,
            m_audioAheadWaitTargetMs.value_or(0.0),
            m_audioAheadWaitOversleepMs,
            finalDeltaMs,
            m_audioAheadWaitPassCount);
        ResetAudioAheadWait();
    }

    bool PlaybackGraph::ShouldWaitForVideoClock(DecodedVideoFrame const& frame)
    {
        auto now = std::chrono::steady_clock::now();
        if (m_videoClockStartedAt.time_since_epoch().count() == 0 ||
            frame.PositionTicks <= m_videoClockStartPositionTicks)
        {
            m_videoClockStartedAt = now;
            m_videoClockStartPositionTicks = frame.PositionTicks;
            return false;
        }

        auto elapsedTicks = static_cast<int64_t>(
            std::chrono::duration<double>(now - m_videoClockStartedAt).count() * 10000000.0);
        auto shouldWait = PlaybackFramePacing::ShouldWaitForVideoClock(
            frame.PositionTicks,
            m_videoClockStartPositionTicks,
            elapsedTicks);
        if (shouldWait)
        {
            m_nextRenderLoopWait = {PlaybackFramePacing::VideoClockWaitDuration(
                frame.PositionTicks,
                m_videoClockStartPositionTicks,
                elapsedTicks), RenderLoopWaitReason::VideoClock};
        }

        return shouldWait;
    }

    void PlaybackGraph::ApplyFramePacingPolicyMetrics() noexcept
    {
        m_qualityMetrics.FramePacingSourceFrameRate = m_preferredVideoFrameRate;
        m_qualityMetrics.LateFrameDropToleranceMs =
            static_cast<double>(PlaybackFramePacing::LateFrameDropToleranceTicks(m_preferredVideoFrameRate)) / 10000.0;
    }

    void PlaybackGraph::SetVideoPrerollTarget(int64_t targetTicks) noexcept
    {
#ifdef NOIRA_ENABLE_DV5
        m_videoRenderer.ResetDolbyVisionAfterSeek();
#endif
        if (targetTicks > 0)
        {
            m_videoPrerollTargetTicks = targetTicks;
        }
        else
        {
            m_videoPrerollTargetTicks.reset();
        }
    }

    void PlaybackGraph::LogRuntimeStatsIfDue()
    {
        auto now = std::chrono::steady_clock::now();
        if (m_lastRuntimeStatsLog.time_since_epoch().count() != 0 &&
            now - m_lastRuntimeStatsLog < 1s)
        {
            return;
        }

        m_lastRuntimeStatsLog = now;
        auto audioPosition = m_audioRenderer.CurrentPositionTicks();
        auto queuedAudio = m_audioRenderer.QueuedBufferCount();
        AppendNativePlaybackDiagnostic(
            L"PlaybackGraph.Stats position=" + std::to_wstring(m_positionTicks) +
            L" audioPosition=" + (audioPosition ? std::to_wstring(*audioPosition) : std::wstring(L"none")) +
            L" queuedAudio=" + std::to_wstring(queuedAudio) +
            L" pendingVideo=" + std::to_wstring(m_pendingVideoFrame ? 1 : 0) +
            L" passes=" + std::to_wstring(m_renderPassCount) +
            L" decodedVideo=" + std::to_wstring(m_decodedVideoFrameCount) +
            L" renderedVideo=" + std::to_wstring(m_renderedVideoFrameCount) +
            L" submittedAudio=" + std::to_wstring(m_submittedAudioFrameCount) +
            L" droppedVideo=" + std::to_wstring(m_droppedVideoFrameCount) +
            L" catchUp=" + std::to_wstring(m_catchUpFrameCount) +
            L" seekPrerollDropped=" + std::to_wstring(m_seekPrerollDroppedVideoFrameCount) +
            L" seekPrerollTarget=" + (m_videoPrerollTargetTicks ? std::to_wstring(*m_videoPrerollTargetTicks) : std::wstring(L"none")) +
            L" videoAheadWait=" + std::to_wstring(m_videoAheadWaitCount) +
            L" audioAheadWait=" + std::to_wstring(m_audioAheadWaitCount) +
            L" videoClockWait=" + std::to_wstring(m_videoClockWaitCount) +
            L" videoStarved=" + std::to_wstring(m_videoStarvedPassCount) +
            L" audioStarved=" + std::to_wstring(m_audioStarvedPassCount));
    }

    void PlaybackGraph::NotifyStateChanged(
        PlaybackGraphState state,
        winrt::hstring const& message) const noexcept
    {
        // StopRenderLoop interrupts a blocked read before joining its worker.
        // A replacement open owns HDMI and state from that point on. The
        // abandoned worker must not report an EOF or a failure for the new item.
        if (!m_graphStateChanged || m_mediaSource.Interrupted())
        {
            return;
        }

        try
        {
            m_graphStateChanged(state, message);
        }
        catch (...)
        {
        }
    }
}
