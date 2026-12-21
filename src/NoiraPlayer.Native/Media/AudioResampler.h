#pragma once

#include "AudioOutput.h"
#include <string>
#include <vector>
#pragma warning(push)
#pragma warning(disable : 4244 4819)
extern "C"
{
#include <libavcodec/avcodec.h>
#include <libavutil/channel_layout.h>
#include <libswresample/swresample.h>
}
#pragma warning(pop)

namespace winrt::NoiraPlayer::Native::implementation::audio
{
    constexpr int OutputSampleRate = AudioOutput::SampleRate;
    constexpr AVSampleFormat OutputSampleFormat = AV_SAMPLE_FMT_FLT;

    inline std::string GetFfmpegErrorMessage(int errorCode)
    {
        char buffer[AV_ERROR_MAX_STRING_SIZE]{};
        if (av_strerror(errorCode, buffer, sizeof(buffer)) < 0)
        {
            return "Unknown FFmpeg error " + std::to_string(errorCode);
        }

        return buffer;
    }

    inline winrt::hresult_error CreateFfmpegError(char const* operation, int errorCode)
    {
        auto message = std::string(operation) + " failed: " + GetFfmpegErrorMessage(errorCode);
        return winrt::hresult_error(E_FAIL, winrt::to_hstring(message));
    }

    inline SwrContext* CreateResampler(AVCodecContext const* codecContext, AudioOutput output)
    {
        if (codecContext == nullptr ||
            codecContext->sample_rate <= 0 ||
            codecContext->sample_fmt == AV_SAMPLE_FMT_NONE)
        {
            throw winrt::hresult_error(E_FAIL, L"FFmpeg audio stream does not have a usable sample format.");
        }

        AVChannelLayout inputLayout{};
        AVChannelLayout outputLayout{};
        SwrContext* resampler = nullptr;

        try
        {
            if (codecContext->ch_layout.nb_channels > 0)
            {
                auto result = av_channel_layout_copy(&inputLayout, &codecContext->ch_layout);
                if (result < 0)
                {
                    throw CreateFfmpegError("av_channel_layout_copy", result);
                }
            }
            else
            {
                av_channel_layout_default(&inputLayout, 2);
            }

            if (av_channel_layout_from_mask(&outputLayout, output.Mask) < 0 ||
                outputLayout.nb_channels != output.Channels)
                throw winrt::hresult_invalid_argument(L"Invalid PCM channel layout.");

            auto result = swr_alloc_set_opts2(
                &resampler,
                &outputLayout,
                OutputSampleFormat,
                OutputSampleRate,
                &inputLayout,
                codecContext->sample_fmt,
                codecContext->sample_rate,
                0,
                nullptr);
            if (result < 0)
            {
                throw CreateFfmpegError("swr_alloc_set_opts2", result);
            }

            result = swr_init(resampler);
            if (result < 0)
            {
                throw CreateFfmpegError("swr_init", result);
            }

            av_channel_layout_uninit(&inputLayout);
            av_channel_layout_uninit(&outputLayout);
            return resampler;
        }
        catch (...)
        {
            av_channel_layout_uninit(&inputLayout);
            av_channel_layout_uninit(&outputLayout);
            if (resampler != nullptr)
            {
                swr_free(&resampler);
            }

            throw;
        }
    }

    inline std::vector<uint8_t> ConvertFrameToPcm(AVFrame const* frame, SwrContext* resampler, uint32_t channels)
    {
        if (frame == nullptr || resampler == nullptr || frame->nb_samples <= 0)
        {
            return {};
        }

        auto inputSampleRate = frame->sample_rate > 0 ? frame->sample_rate : OutputSampleRate;
        auto delayedSamples = swr_get_delay(resampler, inputSampleRate);
        auto outputSampleCount = av_rescale_rnd(
            delayedSamples + frame->nb_samples,
            OutputSampleRate,
            inputSampleRate,
            AV_ROUND_UP);
        if (outputSampleCount <= 0)
        {
            return {};
        }

        auto bytesPerSample = av_get_bytes_per_sample(OutputSampleFormat);
        auto outputBytes = outputSampleCount * channels * bytesPerSample;
        std::vector<uint8_t> pcmData(static_cast<size_t>(outputBytes));
        uint8_t* outputPlanes[] = { pcmData.data() };
        auto inputPlanes = const_cast<uint8_t const**>(frame->extended_data);

        auto convertedSamples = swr_convert(
            resampler,
            outputPlanes,
            static_cast<int>(outputSampleCount),
            inputPlanes,
            frame->nb_samples);
        if (convertedSamples < 0)
        {
            throw CreateFfmpegError("swr_convert", convertedSamples);
        }

        pcmData.resize(static_cast<size_t>(convertedSamples) * channels * bytesPerSample);
        return pcmData;
    }
}
