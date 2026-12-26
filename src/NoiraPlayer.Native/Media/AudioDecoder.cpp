#include "pch.h"
#include "AudioDecoder.h"
#include "AudioResampler.h"
#include "DecoderEagainRecovery.h"
#include "../NativePlaybackDiagnostics.h"

#include <memory>
#include <string>

#pragma warning(push)
#pragma warning(disable : 4244 4819)
extern "C"
{
#include <libavcodec/avcodec.h>
#include <libavcodec/codec.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/error.h>
#include <libavutil/frame.h>
#include <libavutil/mathematics.h>
#include <libavutil/samplefmt.h>
#include <libswresample/swresample.h>
}
#pragma warning(pop)

namespace
{
    constexpr AVRational HundredNanosecondTimeBase{1, 10000000};
    using namespace winrt::NoiraPlayer::Native::implementation::audio;

    struct AvFrameDeleter
    {
        void operator()(AVFrame* frame) const noexcept
        {
            av_frame_free(&frame);
        }
    };

    struct AvPacketDeleter
    {
        void operator()(AVPacket* packet) const noexcept
        {
            av_packet_free(&packet);
        }
    };

    winrt::NoiraPlayer::Native::implementation::AudioSampleFormat MapSampleFormat(AVSampleFormat sampleFormat)
    {
        switch (av_get_packed_sample_fmt(sampleFormat))
        {
        case AV_SAMPLE_FMT_U8:
            return winrt::NoiraPlayer::Native::implementation::AudioSampleFormat::UInt8;
        case AV_SAMPLE_FMT_S16:
            return winrt::NoiraPlayer::Native::implementation::AudioSampleFormat::Int16;
        case AV_SAMPLE_FMT_S32:
            return winrt::NoiraPlayer::Native::implementation::AudioSampleFormat::Int32;
        case AV_SAMPLE_FMT_FLT:
            return winrt::NoiraPlayer::Native::implementation::AudioSampleFormat::Float;
        case AV_SAMPLE_FMT_DBL:
            return winrt::NoiraPlayer::Native::implementation::AudioSampleFormat::Double;
        default:
            return winrt::NoiraPlayer::Native::implementation::AudioSampleFormat::Unknown;
        }
    }

    std::optional<int64_t> GetFramePositionTicks(AVFrame const* frame, AVStream const* stream)
    {
        auto timestamp = frame->best_effort_timestamp;
        if (timestamp == AV_NOPTS_VALUE)
        {
            timestamp = frame->pts;
        }

        if (timestamp == AV_NOPTS_VALUE)
        {
            return std::nullopt;
        }

        return av_rescale_q(timestamp, stream->time_base, HundredNanosecondTimeBase);
    }

    winrt::NoiraPlayer::Native::implementation::DecodedAudioFrame CreateDecodedAudioFrame(
        AVFrame const* frame,
        AVStream const* stream,
        SwrContext* resampler,
        uint32_t channels,
        winrt::NoiraPlayer::Native::implementation::FfmpegMediaSource const& mediaSource,
        winrt::NoiraPlayer::Native::implementation::AudioFrameTimeline& timeline)
    {
        winrt::NoiraPlayer::Native::implementation::DecodedAudioFrame decodedFrame;
        decodedFrame.PcmData = ConvertFrameToPcm(frame, resampler, channels);
        decodedFrame.SampleRate = OutputSampleRate;
        decodedFrame.ChannelCount = channels;
        decodedFrame.SampleCount = decodedFrame.PcmData.empty()
            ? 0
            : static_cast<uint32_t>(
                decodedFrame.PcmData.size() /
                (channels * av_get_bytes_per_sample(OutputSampleFormat)));
        decodedFrame.Format = MapSampleFormat(OutputSampleFormat);
        auto framePositionTicks = GetFramePositionTicks(frame, stream);
        if (framePositionTicks)
        {
            framePositionTicks = mediaSource.NormalizeTimestampTicks(*framePositionTicks);
        }
        decodedFrame.Position = timeline.Resolve(
            framePositionTicks,
            decodedFrame.SampleCount,
            decodedFrame.SampleRate);
        return decodedFrame;
    }

    std::optional<winrt::NoiraPlayer::Native::implementation::DecodedAudioFrame> TryReceiveFrame(
        AVCodecContext* codecContext,
        AVFrame* frame,
        AVStream const* stream,
        SwrContext* resampler,
        uint32_t channels,
        winrt::NoiraPlayer::Native::implementation::FfmpegMediaSource const& mediaSource,
        winrt::NoiraPlayer::Native::implementation::AudioFrameTimeline& timeline,
        int* receiveResultOut = nullptr)
    {
        auto receiveResult = avcodec_receive_frame(codecContext, frame);
        if (receiveResultOut != nullptr)
        {
            *receiveResultOut = receiveResult;
        }
        if (receiveResult == 0)
        {
            auto decodedFrame = CreateDecodedAudioFrame(
                frame,
                stream,
                resampler,
                channels,
                mediaSource,
                timeline);
            av_frame_unref(frame);
            return decodedFrame;
        }

        if (receiveResult == AVERROR(EAGAIN) || receiveResult == AVERROR_EOF)
        {
            return std::nullopt;
        }

        throw CreateFfmpegError("avcodec_receive_frame", receiveResult);
    }

    std::wstring CreateAudioPacketDiagnostic(
        wchar_t const* prefix,
        AVPacket const* packet,
        int32_t expectedStreamIndex,
        int receiveResult,
        uint32_t retryCount)
    {
        return std::wstring(prefix) +
            L" stream=" + std::to_wstring(packet == nullptr ? -1 : packet->stream_index) +
            L" expected=" + std::to_wstring(expectedStreamIndex) +
            L" size=" + std::to_wstring(packet == nullptr ? 0 : packet->size) +
            L" pts=" + std::to_wstring(packet == nullptr ? AV_NOPTS_VALUE : packet->pts) +
            L" receiveResult=" + std::to_wstring(receiveResult) +
            L" retry=" + std::to_wstring(retryCount) +
            L" maxRetries=" + std::to_wstring(
                winrt::NoiraPlayer::Native::implementation::DecoderEagainRecovery::MaxConsecutiveRetries);
    }
}

namespace winrt::NoiraPlayer::Native::implementation
{
    void AudioDecoder::Open(
        FfmpegMediaSource& mediaSource,
        int32_t selectedAudioStreamIndex,
        bool hasSelection)
    {
        if (hasSelection && selectedAudioStreamIndex < 0)
        {
            throw winrt::hresult_invalid_argument(L"Audio stream index cannot be negative.");
        }

        Close();

        auto audioStreamIndex = mediaSource.TryFindStream(
            AVMEDIA_TYPE_AUDIO,
            hasSelection ? selectedAudioStreamIndex : -1);
        if (!audioStreamIndex)
        {
            return;
        }

        AVCodecContext* codecContext = nullptr;
        SwrContext* resampler = nullptr;
        try
        {
            auto audioStream = mediaSource.Stream(audioStreamIndex.value());
            auto decoder = avcodec_find_decoder(audioStream->codecpar->codec_id);
            if (decoder == nullptr)
            {
                throw winrt::hresult_error(E_FAIL, L"FFmpeg audio decoder is not available for the selected stream.");
            }

            codecContext = avcodec_alloc_context3(decoder);
            if (codecContext == nullptr)
            {
                throw winrt::hresult_error(E_OUTOFMEMORY, L"Could not allocate FFmpeg audio decoder context.");
            }

            auto result = avcodec_parameters_to_context(codecContext, audioStream->codecpar);
            if (result < 0)
            {
                throw CreateFfmpegError("avcodec_parameters_to_context", result);
            }

            result = avcodec_open2(codecContext, decoder, nullptr);
            if (result < 0)
            {
                throw CreateFfmpegError("avcodec_open2", result);
            }

            m_output = {};
            resampler = CreateResampler(codecContext, m_output);
            mediaSource.RegisterStream(audioStreamIndex.value());
            m_mediaSource = &mediaSource;
            m_codecContext = codecContext;
            m_resampler = resampler;
            m_audioStreamIndex = audioStreamIndex.value();
            codecContext = nullptr;
            resampler = nullptr;
        }
        catch (...)
        {
            if (codecContext != nullptr)
            {
                avcodec_free_context(&codecContext);
            }

            if (resampler != nullptr)
            {
                swr_free(&resampler);
            }

            Close();
            throw;
        }

        m_positionTicks = 0;
        m_preroll.Reset(0);
        m_timeline.Reset(0);
        m_decoderDraining = false;
        m_open = true;
    }

    uint64_t AudioDecoder::InputChannelMask() const noexcept
    {
        return m_codecContext && m_codecContext->ch_layout.order == AV_CHANNEL_ORDER_NATIVE &&
            av_channel_layout_check(&m_codecContext->ch_layout) ? m_codecContext->ch_layout.u.mask : 0;
    }

    void AudioDecoder::ConfigureOutput(AudioOutput output)
    {
        if (!m_codecContext || output.Mask == m_output.Mask) return;
        auto replacement = CreateResampler(m_codecContext, output);
        swr_free(&m_resampler);
        m_resampler = replacement;
        m_output = output;
    }

    std::optional<DecodedAudioFrame> AudioDecoder::TryReadFrame()
    {
        if (!m_open ||
            m_mediaSource == nullptr ||
            m_codecContext == nullptr ||
            m_resampler == nullptr ||
            m_audioStreamIndex < 0)
        {
            return std::nullopt;
        }

        while (true)
        {
        std::unique_ptr<AVPacket, AvPacketDeleter> packet(av_packet_alloc());
        std::unique_ptr<AVFrame, AvFrameDeleter> frame(av_frame_alloc());
        if (!packet || !frame)
        {
            throw winrt::hresult_error(E_OUTOFMEMORY, L"Could not allocate FFmpeg audio packet or frame.");
        }

        auto audioStream = m_mediaSource->Stream(m_audioStreamIndex);
        auto publishFrame = [this](std::optional<DecodedAudioFrame> decodedFrame)
            -> std::pair<bool, std::optional<DecodedAudioFrame>>
        {
            if (!decodedFrame)
            {
                return {false, std::nullopt};
            }

            auto acceptedPosition = m_preroll.Accept(
                decodedFrame->Position.Ticks,
                decodedFrame->SampleCount,
                decodedFrame->SampleRate);
            if (!acceptedPosition)
            {
                return {true, std::nullopt};
            }

            if (*acceptedPosition != decodedFrame->Position.Ticks)
            {
                decodedFrame->Position = { *acceptedPosition, false };
            }
            m_positionTicks = *acceptedPosition;
            return {true, std::move(decodedFrame)};
        };

        if (m_decoderDraining)
        {
            auto publication = publishFrame(TryReceiveFrame(
                m_codecContext,
                frame.get(),
                audioStream,
                m_resampler,
                m_output.Channels,
                *m_mediaSource,
                m_timeline));
            if (publication.first && !publication.second)
            {
                continue;
            }

            return publication.second;
        }

        while (m_mediaSource->TryReadPacket(m_audioStreamIndex, packet.get()))
        {
            std::optional<DecodedAudioFrame> pendingFrame;
            DecoderEagainRecovery doubleEagainRecovery;
            while (true)
            {
                auto sendResult = avcodec_send_packet(m_codecContext, packet.get());
                if (sendResult == 0)
                {
                    doubleEagainRecovery.RecordProgress();
                    av_packet_unref(packet.get());
                    break;
                }

                if (sendResult == AVERROR(EAGAIN))
                {
                    auto receiveResult = 0;
                    auto drainedFrame = TryReceiveFrame(
                        m_codecContext,
                        frame.get(),
                        audioStream,
                        m_resampler,
                        m_output.Channels,
                        *m_mediaSource,
                        m_timeline,
                        &receiveResult);
                    if (!drainedFrame)
                    {
                        if (receiveResult == AVERROR(EAGAIN) && doubleEagainRecovery.TryRecover())
                        {
                            AppendNativePlaybackDiagnostic(CreateAudioPacketDiagnostic(
                                L"AudioDecoder.SendPacket eagain retry",
                                packet.get(),
                                m_audioStreamIndex,
                                receiveResult,
                                doubleEagainRecovery.ConsecutiveRetryCount()));
                            continue;
                        }

                        AppendNativePlaybackDiagnostic(CreateAudioPacketDiagnostic(
                            L"AudioDecoder.SendPacket eagain exhausted",
                            packet.get(),
                            m_audioStreamIndex,
                            receiveResult,
                            doubleEagainRecovery.ConsecutiveRetryCount()));
                        av_packet_unref(packet.get());
                        throw winrt::hresult_error(
                            E_FAIL,
                            L"FFmpeg audio decoder made no progress after bounded packet recovery.");
                    }

                    doubleEagainRecovery.RecordProgress();
                    if (!pendingFrame)
                    {
                        pendingFrame = drainedFrame;
                    }

                    continue;
                }

                av_packet_unref(packet.get());
                throw CreateFfmpegError("avcodec_send_packet", sendResult);
            }

            if (pendingFrame)
            {
                auto publication = publishFrame(std::move(pendingFrame));
                if (publication.first && !publication.second)
                {
                    continue;
                }

                return publication.second;
            }

            auto decodedFrame = TryReceiveFrame(
                m_codecContext,
                frame.get(),
                audioStream,
                m_resampler,
                m_output.Channels,
                *m_mediaSource,
                m_timeline);
            if (decodedFrame)
            {
                auto publication = publishFrame(std::move(decodedFrame));
                if (publication.first && !publication.second)
                {
                    continue;
                }

                return publication.second;
            }
        }

        auto flushResult = avcodec_send_packet(m_codecContext, nullptr);
        if (flushResult < 0 && flushResult != AVERROR_EOF)
        {
            throw CreateFfmpegError("avcodec_send_packet", flushResult);
        }

        m_decoderDraining = true;
        auto publication = publishFrame(TryReceiveFrame(
            m_codecContext,
            frame.get(),
            audioStream,
            m_resampler,
            m_output.Channels,
            *m_mediaSource,
            m_timeline));
        if (publication.first && !publication.second)
        {
            continue;
        }

        return publication.second;
        }
    }

    void AudioDecoder::Flush(int64_t positionTicks)
    {
        if (positionTicks < 0)
        {
            throw winrt::hresult_invalid_argument(L"Audio decoder position cannot be negative.");
        }

        m_positionTicks = positionTicks;
        m_preroll.Reset(positionTicks);
        m_timeline.Reset(positionTicks);
        if (m_codecContext != nullptr)
        {
            avcodec_flush_buffers(m_codecContext);
        }

        if (m_resampler != nullptr)
        {
            swr_close(m_resampler);
            auto result = swr_init(m_resampler);
            if (result < 0)
            {
                throw CreateFfmpegError("swr_init", result);
            }
        }

        m_decoderDraining = false;
    }

    void AudioDecoder::Close() noexcept
    {
        if (m_mediaSource != nullptr && m_audioStreamIndex >= 0)
        {
            m_mediaSource->UnregisterStream(m_audioStreamIndex);
        }

        if (m_codecContext != nullptr)
        {
            avcodec_free_context(&m_codecContext);
        }

        if (m_resampler != nullptr)
        {
            swr_free(&m_resampler);
        }

        m_mediaSource = nullptr;
        m_audioStreamIndex = -1;
        m_positionTicks = 0;
        m_preroll.Reset(0);
        m_timeline.Reset(0);
        m_decoderDraining = false;
        m_open = false;
    }

    bool AudioDecoder::IsOpen() const noexcept
    {
        return m_open;
    }

    std::optional<int32_t> AudioDecoder::SelectedStreamIndex() const noexcept
    {
        return m_open && m_audioStreamIndex >= 0
            ? std::optional<int32_t>{m_audioStreamIndex}
            : std::nullopt;
    }
}
