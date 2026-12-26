#pragma once

#include "AudioFrameTimeline.h"
#include "AudioOutput.h"

#include <cstdint>
#include <limits>
#include <optional>

namespace winrt::NoiraPlayer::Native::implementation
{
    // XAudio2 counts PCM samples, not missing spans of the media timeline.
    // Anchor to completed buffers only. Submitted audio can be far ahead of
    // playback, especially while paused or refilling after a network stall.
    class AudioPlaybackClock
    {
    public:
        bool Started() const noexcept { return m_baseTicks.has_value(); }

        void Start(int64_t positionTicks, uint64_t samplesPlayed) noexcept
        {
            m_baseTicks = positionTicks;
            m_baseSamples = samplesPlayed;
            m_completedSamples = samplesPlayed;
            m_confirmations = 0;
        }

        std::optional<int64_t> Position(uint64_t samplesPlayed) const noexcept
        {
            if (!Started()) return std::nullopt;
            auto const elapsed = samplesPlayed > m_baseSamples ? samplesPlayed - m_baseSamples : 0;
            auto const ticks = static_cast<int64_t>(elapsed * 10'000'000 / AudioOutput::SampleRate);
            constexpr auto maximum = (std::numeric_limits<int64_t>::max)();
            return ticks > maximum - *m_baseTicks ? maximum : *m_baseTicks + ticks;
        }

        void Complete(AudioFramePosition position, uint32_t sampleCount) noexcept
        {
            if (!Started()) return;
            if (position.HasTimestamp) Observe(position.Ticks);
            m_completedSamples += sampleCount;
        }

    private:
        void Observe(int64_t positionTicks) noexcept
        {
            // Compare each buffer start with the cumulative sample clock.
            // Ignore rounding, preroll trims and backwards timestamps. A
            // single bad PTS must never cause video to skip to that point.
            auto const gap = positionTicks - *Position(m_completedSamples);
            if (gap < MinimumGapTicks)
            {
                m_confirmations = 0;
            }
            else if (!m_confirmations || gap - m_candidateGap > AgreementTicks ||
                m_candidateGap - gap > AgreementTicks)
            {
                m_candidateGap = gap;
                m_confirmations = 1;
            }
            else if (++m_confirmations == 3)
            {
                Start(positionTicks, m_completedSamples);
            }
        }

        static constexpr int64_t MinimumGapTicks = 800'000; // 80 ms
        static constexpr int64_t AgreementTicks = 50'000; // 5 ms
        std::optional<int64_t> m_baseTicks;
        uint64_t m_baseSamples{};
        uint64_t m_completedSamples{};
        int64_t m_candidateGap{};
        uint32_t m_confirmations{};
    };
}
