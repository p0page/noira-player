#pragma once

#include <cstdint>
#include <xaudio2.h>

namespace winrt::NoiraPlayer::Native::implementation
{
    // FFmpeg native speaker bits and WAVEFORMATEXTENSIBLE agree for these layouts.
    struct AudioOutput
    {
        static constexpr uint32_t SampleRate = 48000;
        static constexpr uint32_t Stereo = 0x3;
        static constexpr uint32_t SurroundBack = 0x3f;
        static constexpr uint32_t SurroundSide = 0x60f;
        static constexpr uint32_t Surround71 = 0x63f;
        uint32_t Mask{Stereo};
        uint16_t Channels{2};

        static AudioOutput Select(uint64_t input, uint32_t speakers, uint32_t channels) noexcept
        {
            if (input != SurroundBack && input != SurroundSide && input != Surround71) return {};
            if (channels == 6 && (speakers == SurroundBack || speakers == SurroundSide))
                return { speakers, 6 };
            if (channels == 8 && speakers == Surround71)
                return input == Surround71 ? AudioOutput{ speakers, 8 } : AudioOutput{ SurroundSide, 6 };
            return {};
        }

        WAVEFORMATEXTENSIBLE Format() const noexcept
        {
            WAVEFORMATEXTENSIBLE wave{};
            auto& format = wave.Format;
            format.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
            format.nChannels = Channels;
            format.nSamplesPerSec = SampleRate;
            format.wBitsPerSample = 32;
            format.nBlockAlign = Channels * sizeof(float);
            format.nAvgBytesPerSec = SampleRate * format.nBlockAlign;
            if (Channels > 2)
            {
                format.wFormatTag = WAVE_FORMAT_EXTENSIBLE;
                format.cbSize = sizeof(wave) - sizeof(format);
                wave.Samples.wValidBitsPerSample = format.wBitsPerSample;
                wave.dwChannelMask = Mask;
                wave.SubFormat = { WAVE_FORMAT_IEEE_FLOAT, 0, 0x10, {0x80,0,0,0xaa,0,0x38,0x9b,0x71} };
            }
            return wave;
        }
    };
}
