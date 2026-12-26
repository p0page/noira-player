#pragma once

#include "AudioFrameTimeline.h"

#include <cstdint>
#include <optional>
#include <utility>
#include <vector>

namespace winrt::NoiraPlayer::Native::implementation
{
    struct AccumulatedAudioBuffer
    {
        std::vector<uint8_t> PcmData;
        uint32_t SampleCount{0};
        AudioFramePosition Position{};
    };

    class AudioBufferAccumulator
    {
    public:
        static constexpr uint32_t TargetSampleCount = 960;

        std::optional<AccumulatedAudioBuffer> Append(
            std::vector<uint8_t> const& pcmData,
            uint32_t sampleCount,
            AudioFramePosition position)
        {
            if (pcmData.empty() || sampleCount == 0)
            {
                return std::nullopt;
            }

            if (m_pcmData.empty())
            {
                m_position = position;
            }

            m_pcmData.insert(m_pcmData.end(), pcmData.begin(), pcmData.end());
            m_sampleCount += sampleCount;
            if (m_sampleCount < TargetSampleCount)
            {
                return std::nullopt;
            }

            return Drain();
        }

        std::optional<AccumulatedAudioBuffer> Drain()
        {
            if (m_pcmData.empty() || m_sampleCount == 0)
            {
                return std::nullopt;
            }

            AccumulatedAudioBuffer buffer;
            buffer.PcmData = std::move(m_pcmData);
            buffer.SampleCount = m_sampleCount;
            buffer.Position = m_position;
            m_pcmData.clear();
            m_sampleCount = 0;
            m_position = {};
            return buffer;
        }

        void Reset() noexcept
        {
            m_pcmData.clear();
            m_sampleCount = 0;
            m_position = {};
        }

    private:
        std::vector<uint8_t> m_pcmData;
        uint32_t m_sampleCount{0};
        AudioFramePosition m_position{};
    };
}
