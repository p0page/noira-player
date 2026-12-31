#pragma once

#include "AudioDecoder.h"
#include "AudioRenderer.h"
#include "DxDeviceResources.h"
#include "FfmpegMediaSource.h"
#include "FramePacing.h"
#include "FilmRefreshPacing.h"
#include "VideoPresentationOffset.h"
#include "PlaybackQualityMetrics.h"
#include "RenderLoopWaiter.h"
#include "SeekPresentationTracker.h"
#include "SubtitleDecoder.h"
#include "SubtitleRenderer.h"
#include "VideoDecoder.h"
#include "VideoDecodeWorker.h"
#include "VideoPreroll.h"
#include "VideoRenderer.h"

#include <chrono>
#include <atomic>
#include <condition_variable>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <thread>

namespace winrt::NoiraPlayer::Native::implementation
{
    enum class PlaybackGraphState
    {
        Stopped,
        Failed
    };

    enum class RenderLoopWaitReason
    {
        Default,
        AudioAhead,
        VideoClock
    };

    using PlaybackGraphStateChangedHandler = std::function<void(PlaybackGraphState state, winrt::hstring const& message)>;
    using PlaybackGraphHdrOutputChangedHandler = std::function<bool(bool desiredHdrOutput, double preferredRefreshRate)>;

    struct PlaybackGraphOpenRequest
    {
        winrt::hstring DirectStreamUrl;
        int64_t StartPositionTicks{0};
        int32_t AudioStreamIndex{0};
        bool HasAudioStreamIndex{false};
        int32_t SubtitleStreamIndex{0};
        bool HasSubtitleStreamIndex{false};
        double VideoFrameRate{0.0};
        bool EnableSwitchPacketCache{true};
        bool EnableSeekPacketCache{true};
        FfmpegSeekReplayCacheLimits SeekCacheLimits{};
        winrt::hstring ExternalSubtitleText;
        std::shared_ptr<std::atomic_bool> OpenCancelled;
    };

    struct HdrOutputDecision
    {
        bool ShouldRequestDisplayChange{false};
        bool DesiredHdrOutput{false};
    };

    struct PlaybackGraphSwitchTiming
    {
        double LockWaitDurationMs{0.0};
        double ExecutionDurationMs{0.0};
        double QuiesceDurationMs{0.0};
        double SeekDurationMs{0.0};
        double DecoderOpenDurationMs{0.0};
        double RendererOpenDurationMs{0.0};
        bool PacketCacheHit{false};
        bool PacketCacheEnabled{false};
        uint64_t PacketCachePacketCount{0};
        uint64_t PacketCacheBytes{0};
        int64_t PacketCacheWindowDurationTicks{0};
    };

    struct PlaybackGraphSeekTiming
    {
        double LockWaitDurationMs{0.0};
        double ExecutionDurationMs{0.0};
        double QuiesceDurationMs{0.0};
        double ReplayPreparationDurationMs{0.0};
        double StateResetDurationMs{0.0};
        double MediaRepositionDurationMs{0.0};
        double DependentDecoderFlushDurationMs{0.0};
        double PrerollRenderDurationMs{0.0};
        double WorkerRestartDurationMs{0.0};
    };

    inline HdrOutputDecision ResolveHdrOutputDecisionForFrame(
        bool hasSeenVideoFrameColor,
        bool previousDesiredHdrOutput,
        VideoHdrKind hdrKind,
        bool isTenBitSwapChain) noexcept
    {
        auto desiredHdrOutput = ShouldOutputHdr10ForFrame(hdrKind, isTenBitSwapChain);
        return HdrOutputDecision{
            !hasSeenVideoFrameColor || desiredHdrOutput != previousDesiredHdrOutput,
            desiredHdrOutput};
    }

    class PlaybackGraph
    {
    public:
        explicit PlaybackGraph(
            DxDeviceResources& deviceResources,
            PlaybackGraphStateChangedHandler stateChanged = nullptr,
            PlaybackGraphHdrOutputChangedHandler hdrOutputChanged = nullptr);
        ~PlaybackGraph();

        void Open(PlaybackGraphOpenRequest const& request);
        void Pause();
        void Resume();
        void Seek(int64_t positionTicks);
        void Stop() noexcept;
        bool Interrupted() const noexcept { return m_mediaSource.Interrupted(); }
        void SetAudioDelay(int32_t sdrMs, int32_t hdrMs) noexcept { m_presentationOffset.Set(sdrMs, hdrMs); }
        PlaybackGraphSwitchTiming SwitchAudioStream(int32_t audioStreamIndex);
        PlaybackGraphSwitchTiming SwitchSubtitleStream(std::optional<int32_t> subtitleStreamIndex,
            winrt::hstring const& externalText = {});
        int64_t CurrentPositionTicks() const noexcept;
        int64_t DurationTicks() const noexcept;
        uint64_t SubtitleCueRenderCount() const noexcept;
        uint64_t SubtitleDecodedCueCount() const noexcept;
        std::optional<int32_t> SelectedAudioStreamIndex() const noexcept;
        std::optional<int32_t> SelectedSubtitleStreamIndex() const noexcept;
        SeekPresentationSnapshot SeekPresentationSnapshot() const noexcept;
        PlaybackQualityMetricsSnapshot QualityMetricsSnapshot() const noexcept;
#ifdef NOIRA_HEADLESS_MEDIA_TEST
        int64_t FirstFrameTicksForTest() const noexcept
        {
            std::lock_guard lock(m_graphMutex);
            return m_firstFrameTicksForTest;
        }
#endif
        std::optional<FfmpegVideoStreamSnapshot> VideoSourceSnapshot() const;
        std::vector<FfmpegStreamSnapshot> SourceTrackSnapshots() const;
        FfmpegTimelineSnapshot TimelineSnapshot() const;
        FfmpegSeekReplayAttemptSnapshot LastSeekReplaySnapshot() const;
        PlaybackGraphSeekTiming LastSeekTimingSnapshot() const;

    private:
        int64_t AudioSwitchAnchor() noexcept;
        void CloseMedia(bool keepOutput) noexcept;
        void MarkClosed() noexcept;
        void StartRenderLoop();
        void StopRenderLoop() noexcept;
        void StartVideoDecodeWorker(bool waitUntilReady);
        void StartVideoDecodeWorkerOrFallback() noexcept;
        bool StopVideoDecodeWorkerForMutation() noexcept;
        void RestartVideoDecodeWorkerAfterMutation(bool restart) noexcept;
        void RenderLoop() noexcept;
        bool RenderNextFrame(VideoPass pass = VideoPass::Playback);
        uint32_t DecodeNextAudioFrame();
        void UpdateSubtitleCue();
        void RedrawPausedFrame();
        void ResetRuntimeStats(bool preserveOpenTiming = false) noexcept;
        void ResetPresentationTiming() noexcept;
        void ResetVideoClock() noexcept;
        void ResetAudioAheadWait() noexcept;
        void RecordAudioAheadWaitIfNeeded(int64_t finalDeltaTicks) noexcept;
        void ApplyFramePacingPolicyMetrics() noexcept;
        void SetVideoPrerollTarget(int64_t targetTicks) noexcept;
        bool ShouldWaitForVideoClock(DecodedVideoFrame const& frame);
        void EnsureHdrOutputForFrame(DecodedVideoFrame const& frame);
        void LogRuntimeStatsIfDue();
        void NotifyStateChanged(PlaybackGraphState state, winrt::hstring const& message) const noexcept;
        FfmpegVideoStreamSnapshot EnrichVideoSourceSnapshot(FfmpegVideoStreamSnapshot snapshot) const noexcept;

        DxDeviceResources& m_deviceResources;
        PlaybackGraphStateChangedHandler m_graphStateChanged;
        PlaybackGraphHdrOutputChangedHandler m_hdrOutputChanged;
        FfmpegMediaSource m_mediaSource;
        std::optional<FfmpegVideoStreamSnapshot> m_lastVideoSourceSnapshot;
        VideoDecoder m_videoDecoder;
        std::unique_ptr<VideoDecodeWorker> m_videoDecodeWorker;
        AudioDecoder m_audioDecoder;
        VideoRenderer m_videoRenderer;
        AudioRenderer m_audioRenderer;
        winrt::hstring m_externalSubtitleText;
        SubtitleDecoder m_subtitleDecoder;
        SubtitleRenderer m_subtitleRenderer;
        std::optional<DecodedVideoFrame> m_pendingVideoFrame;
        std::optional<DecodedVideoFrame> m_lastPresentedFrame;
        winrt::hstring m_url;
        int64_t m_positionTicks{0};
        std::optional<int64_t> m_audioRestartTicks;
        std::atomic<int64_t> m_positionSnapshotTicks{0};
        std::atomic<int64_t> m_durationSnapshotTicks{0};
        double m_preferredVideoFrameRate{0.0};
        bool m_hasSeenVideoFrameColor{false};
        bool m_requestedHdrOutput{false};
        bool m_hdrOutputActive{false};
        bool m_open{false};
        bool m_switchPacketCacheEnabled{false};
        FfmpegSeekReplayAttemptSnapshot m_lastSeekReplaySnapshot;
        PlaybackGraphSeekTiming m_lastSeekTimingSnapshot;
        bool m_paused{false};
        std::atomic<bool> m_pauseWaiting{false};
        bool m_stopRenderLoop{false};
        uint64_t m_renderPassCount{0};
        uint64_t m_renderedVideoFrameCount{0};
#ifdef NOIRA_HEADLESS_MEDIA_TEST
        int64_t m_firstFrameTicksForTest{-1};
#endif
        uint64_t m_decodedVideoFrameCount{0};
        uint64_t m_submittedAudioFrameCount{0};
        uint64_t m_subtitleCueRenderCount{0};
        uint64_t m_lastLoggedSubtitleDecodedCueCount{0};
        uint64_t m_droppedVideoFrameCount{0};
        uint64_t m_catchUpFrameCount{0};
        uint64_t m_seekPrerollDroppedVideoFrameCount{0};
        uint64_t m_videoAheadWaitCount{0};
        uint64_t m_audioAheadWaitCount{0};
        uint64_t m_videoClockWaitCount{0};
        uint64_t m_videoStarvedPassCount{0};
        uint64_t m_audioStarvedPassCount{0};
        PlaybackQualityMetrics m_qualityMetrics;
        FfmpegReadTimingSnapshot m_playbackReadTimingBaseline;
        FfmpegTransportCallSnapshot m_playbackTransportCallBaseline;
        bool m_hasPlaybackReadBaseline{false};
        SeekPresentationTracker m_seekPresentationTracker;
        std::optional<int64_t> m_videoPrerollTargetTicks;
        std::chrono::steady_clock::time_point m_lastRuntimeStatsLog{};
        PlaybackPresentationIntervalTracker m_renderIntervalTracker;
        SustainedVideoLateness m_videoLateness;
        VideoPresentationOffset m_presentationOffset;
        PresentationTiming m_presentationTiming;
        FilmRefreshPacing m_filmPacing;
        bool m_filmRate{};
        double m_engineLatencyMs{};
        uint32_t m_latencyAge{};
        std::optional<std::chrono::steady_clock::time_point> m_audioAheadWaitStartedAt;
        std::optional<double> m_audioAheadWaitTargetMs;
        double m_audioAheadWaitOversleepMs{0.0};
        uint64_t m_audioAheadWaitPassCount{0};
        uint64_t m_audioAheadWaitGeneration{0};
        struct PendingRenderWait
        {
            std::chrono::steady_clock::duration Duration{PlaybackFramePacing::RenderLoopWait()};
            RenderLoopWaitReason Reason{RenderLoopWaitReason::Default};
        };
        PendingRenderWait m_nextRenderLoopWait;
        RenderLoopWaitReason m_lastCompletedRenderLoopWaitReason{RenderLoopWaitReason::Default};
        std::optional<std::chrono::steady_clock::time_point> m_lastAudioAheadWaitEndedAt;
        RenderLoopWaiter m_renderLoopWaiter;
        std::chrono::steady_clock::time_point m_videoClockStartedAt{};
        int64_t m_videoClockStartPositionTicks{0};
        std::thread m_renderThread;
        mutable std::mutex m_graphMutex;
        std::condition_variable m_stateChanged;
    };
}
