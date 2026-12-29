#pragma once

#include <chrono>
#include <cstdint>

namespace winrt::NoiraPlayer::Native::implementation
{
    class PlaybackFramePacing
    {
    public:
        static constexpr int64_t VideoAheadToleranceTicks = 100000;
        static constexpr int64_t AudioAheadRenderStartLeadTicks = 30000;
        static constexpr int64_t VideoDropToleranceTicks = 1000000;
        static constexpr int64_t MinimumFrameRateAdaptiveDropToleranceTicks = 400000;
        static constexpr double LateFrameDropFrameTolerance = 2.5;
        static constexpr std::chrono::milliseconds MaxVideoClockWait() noexcept
        {
            return std::chrono::milliseconds(10);
        }

        static constexpr std::chrono::milliseconds RenderLoopWait() noexcept
        {
            return std::chrono::milliseconds(5);
        }

        static constexpr bool ShouldUseRenderLoopTimer(std::chrono::steady_clock::duration delay) noexcept
        {
            return delay > std::chrono::steady_clock::duration::zero();
        }

        static constexpr bool ShouldWaitForAudio(
            int64_t framePositionTicks,
            int64_t audioPositionTicks,
            bool hasQueuedAudio) noexcept
        {
            return hasQueuedAudio &&
                framePositionTicks > audioPositionTicks + VideoAheadToleranceTicks + AudioAheadRenderStartLeadTicks;
        }

        // The render thread also feeds the audio renderer. Bound one pass,
        // even if the next video timestamp is several seconds in the future.
        static constexpr std::chrono::microseconds MaxAudioAheadWait() noexcept
        {
            return std::chrono::milliseconds(100);
        }

        static constexpr std::chrono::microseconds AudioAheadWaitDuration(
            int64_t framePositionTicks,
            int64_t audioPositionTicks,
            bool hasQueuedAudio) noexcept
        {
            if (!ShouldWaitForAudio(framePositionTicks, audioPositionTicks, hasQueuedAudio))
            {
                return std::chrono::microseconds(0);
            }

            auto const delay = std::chrono::microseconds(
                (framePositionTicks - audioPositionTicks - VideoAheadToleranceTicks - AudioAheadRenderStartLeadTicks) / 10);
            return delay < MaxAudioAheadWait() ? delay : MaxAudioAheadWait();
        }

        static constexpr double AccumulateAudioAheadWaitTargetMs(
            double accumulatedTargetMs,
            std::chrono::microseconds waitDuration) noexcept
        {
            auto clampedAccumulatedTargetMs = accumulatedTargetMs > 0.0
                ? accumulatedTargetMs
                : 0.0;
            auto waitTargetMs = waitDuration.count() > 0
                ? static_cast<double>(waitDuration.count()) / 1000.0
                : 0.0;
            return clampedAccumulatedTargetMs + waitTargetMs;
        }

        static constexpr bool ShouldRecordAudioAheadWaitPass(
            uint64_t completedEpisodeGeneration,
            uint64_t currentEpisodeGeneration,
            bool episodeActive) noexcept
        {
            return episodeActive && completedEpisodeGeneration == currentEpisodeGeneration;
        }

        static constexpr bool ShouldDropLateFrame(
            int64_t framePositionTicks,
            int64_t audioPositionTicks,
            bool hasQueuedAudio) noexcept
        {
            return hasQueuedAudio &&
                audioPositionTicks > framePositionTicks + VideoDropToleranceTicks;
        }

        static constexpr int64_t LateFrameDropToleranceTicks(double videoFrameRate) noexcept
        {
            if (videoFrameRate <= 0.0)
            {
                return VideoDropToleranceTicks;
            }

            auto adaptiveTolerance = static_cast<int64_t>(
                10000000.0 * LateFrameDropFrameTolerance / videoFrameRate);
            return adaptiveTolerance > MinimumFrameRateAdaptiveDropToleranceTicks
                ? adaptiveTolerance
                : MinimumFrameRateAdaptiveDropToleranceTicks;
        }

        static constexpr bool ShouldDropLateFrame(
            int64_t framePositionTicks,
            int64_t audioPositionTicks,
            bool hasQueuedAudio,
            double videoFrameRate) noexcept
        {
            return hasQueuedAudio &&
                audioPositionTicks > framePositionTicks + LateFrameDropToleranceTicks(videoFrameRate);
        }

        static constexpr bool ShouldWaitForVideoClock(
            int64_t framePositionTicks,
            int64_t clockStartPositionTicks,
            int64_t clockElapsedTicks) noexcept
        {
            return framePositionTicks > clockStartPositionTicks &&
                framePositionTicks - clockStartPositionTicks > clockElapsedTicks + VideoAheadToleranceTicks;
        }

        static constexpr std::chrono::microseconds VideoClockWaitDuration(
            int64_t framePositionTicks,
            int64_t clockStartPositionTicks,
            int64_t clockElapsedTicks) noexcept
        {
            if (!ShouldWaitForVideoClock(framePositionTicks, clockStartPositionTicks, clockElapsedTicks))
            {
                return std::chrono::microseconds(0);
            }

            auto delay = std::chrono::microseconds(
                (framePositionTicks - clockStartPositionTicks - clockElapsedTicks - VideoAheadToleranceTicks) / 10);
            auto maxDelay = std::chrono::duration_cast<std::chrono::microseconds>(MaxVideoClockWait());
            return delay < maxDelay ? delay : maxDelay;
        }
    };

    // A blocking Present at the source cadence can keep every frame equally
    // late, below the single-frame drop threshold. Count distinct, advancing
    // frames, never render-loop iterations or time spent stalled.
    class SustainedVideoLateness
    {
    public:
        void Reset() noexcept { m_count = 0; }

        bool ShouldCatchUp(int64_t frameTicks, int64_t audioTicks, bool queued, double frameRate) noexcept
        {
            if (!queued || !(frameRate > 0.0) || frameTicks < 0 || audioTicks <= frameTicks ||
                audioTicks - frameTicks <= PlaybackFramePacing::VideoAheadToleranceTicks)
            {
                Reset();
                return false;
            }

            auto const period = 10'000'000.0 / frameRate;
            if (m_count && (audioTicks <= m_lastAudio || frameTicks - m_lastFrame < period * 0.5 ||
                frameTicks - m_lastFrame > period * 1.5))
            {
                Reset();
            }

            if (!m_count) m_firstFrame = frameTicks;
            m_lastFrame = frameTicks;
            m_lastAudio = audioTicks;
            // Require eight late presentations spanning at least 250 ms. Skip
            // one frame only when the following PTS should be closer to audio.
            if (++m_count <= 8 || frameTicks - m_firstFrame < 2'500'000 ||
                audioTicks - frameTicks <= period * 0.5)
            {
                return false;
            }

            Reset();
            return true;
        }

    private:
        int64_t m_firstFrame{};
        int64_t m_lastFrame{};
        int64_t m_lastAudio{};
        uint32_t m_count{};
    };
}
