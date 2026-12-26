#pragma once

#include "AudioOutput.h"
#include "AudioFramePreroll.h"
#include "AudioFrameTimeline.h"
#include "FfmpegMediaSource.h"

#include <cstdint>
#include <optional>
#include <vector>

struct AVCodecContext;
struct SwrContext;

namespace winrt::NoiraPlayer::Native::implementation
{
    enum class AudioSampleFormat
    {
        Unknown,
        UInt8,
        Int16,
        Int32,
        Float,
        Double
    };

    struct DecodedAudioFrame
    {
        uint32_t SampleRate{0};
        uint32_t ChannelCount{0};
        uint32_t SampleCount{0};
        AudioSampleFormat Format{AudioSampleFormat::Unknown};
        AudioFramePosition Position{};
        std::vector<uint8_t> PcmData;
    };

    class AudioDecoder
    {
    public:
        void Open(
            FfmpegMediaSource& mediaSource,
            int32_t selectedAudioStreamIndex,
            bool hasSelection);
        uint64_t InputChannelMask() const noexcept;
        void ConfigureOutput(AudioOutput output);
        std::optional<DecodedAudioFrame> TryReadFrame();
        void Flush(int64_t positionTicks);
        void Close() noexcept;
        bool IsOpen() const noexcept;
        std::optional<int32_t> SelectedStreamIndex() const noexcept;

    private:
        FfmpegMediaSource* m_mediaSource{nullptr};
        AVCodecContext* m_codecContext{nullptr};
        SwrContext* m_resampler{nullptr};
        AudioOutput m_output{};
        int32_t m_audioStreamIndex{-1};
        int64_t m_positionTicks{0};
        AudioFramePreroll m_preroll;
        AudioFrameTimeline m_timeline;
        bool m_decoderDraining{false};
        bool m_open{false};
    };
}
