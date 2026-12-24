#include "pch.h"
#include "SubtitleDecoder.h"

#include <algorithm>
#include <limits>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

#pragma warning(push)
#pragma warning(disable : 4244 4819)
extern "C"
{
#include <libavcodec/avcodec.h>
#include <libavcodec/codec.h>
#include <libavformat/avformat.h>
#include <libavutil/avutil.h>
#include <libavutil/error.h>
#include <libavutil/mathematics.h>
}
#pragma warning(pop)

namespace
{
    constexpr AVRational HundredNanosecondTimeBase{1, 10000000};
    constexpr AVRational AvTimeBase{1, AV_TIME_BASE};
    constexpr int64_t TicksPerMillisecond = 10000;
    constexpr int64_t DefaultSubtitleDurationTicks = 50000000;
    constexpr uint32_t MaxSubtitlePacketsPerPass = 8;

    struct AvPacketDeleter
    {
        void operator()(AVPacket* packet) const noexcept
        {
            av_packet_free(&packet);
        }
    };

    std::string GetFfmpegErrorMessage(int errorCode)
    {
        char buffer[AV_ERROR_MAX_STRING_SIZE]{};
        if (av_strerror(errorCode, buffer, sizeof(buffer)) < 0)
        {
            return "Unknown FFmpeg error " + std::to_string(errorCode);
        }

        return buffer;
    }

    winrt::hresult_error CreateFfmpegError(char const* operation, int errorCode)
    {
        auto message = std::string(operation) + " failed: " + GetFfmpegErrorMessage(errorCode);
        return winrt::hresult_error(E_FAIL, winrt::to_hstring(message));
    }

    std::wstring ToWideString(char const* text)
    {
        if (text == nullptr || text[0] == '\0')
        {
            return {};
        }

        auto value = winrt::to_hstring(std::string(text));
        return std::wstring(value.c_str(), value.size());
    }

    std::string StripAssFields(std::string text)
    {
        auto dialoguePrefix = std::string("Dialogue:");
        // A full ASS Dialogue line includes timestamps. FFmpeg's event packets
        // use ReadOrder and Layer instead, with eight commas before the text.
        auto const fullDialogue = text.rfind(dialoguePrefix, 0) == 0;
        if (fullDialogue)
        {
            text.erase(0, dialoguePrefix.size());
            if (!text.empty() && text.front() == ' ')
            {
                text.erase(0, 1);
            }
        }

        auto commaCount = 0;
        for (size_t index = 0; index < text.size(); ++index)
        {
            if (text[index] == ',')
            {
                ++commaCount;
                if (commaCount == (fullDialogue ? 9 : 8))
                {
                    return text.substr(index + 1);
                }
            }
        }

        return text;
    }

    std::string NormalizeAssText(std::string text)
    {
        text = StripAssFields(std::move(text));

        std::string normalized;
        normalized.reserve(text.size());
        auto inOverrideTag = false;
        for (size_t index = 0; index < text.size(); ++index)
        {
            auto character = text[index];
            if (character == '{')
            {
                inOverrideTag = true;
                continue;
            }

            if (character == '}')
            {
                inOverrideTag = false;
                continue;
            }

            if (inOverrideTag)
            {
                continue;
            }

            if (character == '\\' && index + 1 < text.size())
            {
                auto next = text[index + 1];
                if (next == 'N' || next == 'n')
                {
                    normalized.push_back('\n');
                    ++index;
                    continue;
                }

                if (next == 'h')
                {
                    normalized.push_back(' ');
                    ++index;
                    continue;
                }
            }

            normalized.push_back(character);
        }

        return normalized;
    }

    std::optional<std::wstring> TryCreateSubtitleText(AVSubtitle const& subtitle)
    {
        std::wstring text;
        for (auto index = 0u; index < subtitle.num_rects; ++index)
        {
            auto rect = subtitle.rects[index];
            if (rect == nullptr)
            {
                continue;
            }

            std::wstring rectText;
            if (rect->type == SUBTITLE_TEXT)
            {
                rectText = ToWideString(rect->text);
            }
            else if (rect->type == SUBTITLE_ASS && rect->ass != nullptr)
            {
                rectText = ToWideString(NormalizeAssText(rect->ass).c_str());
            }

            if (rectText.empty())
            {
                continue;
            }

            if (!text.empty())
            {
                text.push_back(L'\n');
            }

            text.append(rectText);
        }

        if (text.empty())
        {
            return std::nullopt;
        }

        return text;
    }

    int64_t GetPacketBaseTicks(AVPacket const* packet, AVSubtitle const& subtitle, AVStream const* stream)
    {
        if (subtitle.pts != AV_NOPTS_VALUE)
        {
            return av_rescale_q(subtitle.pts, AvTimeBase, HundredNanosecondTimeBase);
        }

        auto timestamp = packet->pts;
        if (timestamp == AV_NOPTS_VALUE)
        {
            timestamp = packet->dts;
        }

        if (timestamp == AV_NOPTS_VALUE)
        {
            return 0;
        }

        return av_rescale_q(timestamp, stream->time_base, HundredNanosecondTimeBase);
    }

    winrt::NoiraPlayer::Native::implementation::DecodedSubtitleCue CreateSubtitleCue(
        AVPacket const* packet,
        AVSubtitle const& subtitle,
        AVStream const* stream,
        AVCodecContext const* codecContext,
        int64_t originTicks)
    {
        using namespace winrt::NoiraPlayer::Native::implementation;
        // Subtract the origin before clamping so a cue straddling zero keeps its actual end.
        auto baseTicks = GetPacketBaseTicks(packet, subtitle, stream) - originTicks;
        auto startTicks = baseTicks + static_cast<int64_t>(subtitle.start_display_time) * TicksPerMillisecond;
        auto endTicks = baseTicks + static_cast<int64_t>(subtitle.end_display_time) * TicksPerMillisecond;
        auto const openEnded = subtitle.end_display_time == UINT32_MAX;
        if (openEnded && codecContext->codec_id == AV_CODEC_ID_HDMV_PGS_SUBTITLE)
        {
            // PGS display sets stay visible until the next composition (including an empty one).
            endTicks = (std::numeric_limits<int64_t>::max)();
        }
        else if (openEnded || endTicks <= startTicks)
        {
            endTicks = startTicks;
            if (packet->duration > 0)
            {
                endTicks = baseTicks + av_rescale_q(packet->duration, stream->time_base, HundredNanosecondTimeBase);
            }

            if (endTicks <= startTicks)
            {
                endTicks = startTicks + DefaultSubtitleDurationTicks;
            }
        }

        DecodedSubtitleCue cue;
        cue.StartTicks = (std::max)(int64_t{0}, startTicks);
        cue.EndTicks = endTicks;
        if (auto text = TryCreateSubtitleText(subtitle))
        {
            cue.Text = std::move(*text);
        }

        auto canvasWidth = codecContext != nullptr && codecContext->width > 0
            ? static_cast<uint32_t>(codecContext->width)
            : stream->codecpar->width > 0
                ? static_cast<uint32_t>(stream->codecpar->width)
                : 0;
        auto canvasHeight = codecContext != nullptr && codecContext->height > 0
            ? static_cast<uint32_t>(codecContext->height)
            : stream->codecpar->height > 0
                ? static_cast<uint32_t>(stream->codecpar->height)
                : 0;

        for (auto index = 0u; index < subtitle.num_rects; ++index)
        {
            auto rect = subtitle.rects[index];
            if (rect == nullptr || rect->w <= 0 || rect->h <= 0)
            {
                continue;
            }

            auto requiredCanvasWidth = rect->x >= 0
                ? static_cast<uint32_t>(rect->x) + static_cast<uint32_t>(rect->w)
                : static_cast<uint32_t>(rect->w);
            auto requiredCanvasHeight = rect->y >= 0
                ? static_cast<uint32_t>(rect->y) + static_cast<uint32_t>(rect->h)
                : static_cast<uint32_t>(rect->h);
            canvasWidth = (std::max)(canvasWidth, requiredCanvasWidth);
            canvasHeight = (std::max)(canvasHeight, requiredCanvasHeight);
        }

        for (auto index = 0u; index < subtitle.num_rects; ++index)
        {
            auto rect = subtitle.rects[index];
            if (rect == nullptr ||
                rect->type != SUBTITLE_BITMAP ||
                rect->data[0] == nullptr ||
                rect->data[1] == nullptr ||
                rect->w <= 0 ||
                rect->h <= 0 ||
                rect->linesize[0] < rect->w ||
                rect->nb_colors <= 0)
            {
                continue;
            }

            auto bitmap = TryConvertIndexedSubtitleBitmap(
                rect->data[0],
                static_cast<uint32_t>(rect->linesize[0]),
                reinterpret_cast<uint32_t const*>(rect->data[1]),
                static_cast<uint32_t>(rect->nb_colors),
                rect->x,
                rect->y,
                static_cast<uint32_t>(rect->w),
                static_cast<uint32_t>(rect->h),
                canvasWidth,
                canvasHeight);
            if (bitmap)
            {
                cue.BitmapRegions.push_back(std::move(*bitmap));
            }
        }

        return cue;
    }
}

namespace winrt::NoiraPlayer::Native::implementation
{
    void SubtitleDecoder::Open(FfmpegMediaSource& mediaSource, int32_t selectedSubtitleStreamIndex)
    {
        if (selectedSubtitleStreamIndex < 0)
        {
            throw winrt::hresult_invalid_argument(L"Subtitle stream index cannot be negative.");
        }

        Close();

        auto subtitleStreamIndex = mediaSource.TryFindStream(
            AVMEDIA_TYPE_SUBTITLE,
            selectedSubtitleStreamIndex);
        if (subtitleStreamIndex != selectedSubtitleStreamIndex)
        {
            return;
        }

        AVCodecContext* codecContext = nullptr;
        try
        {
            auto subtitleStream = mediaSource.Stream(subtitleStreamIndex.value());
            auto decoder = avcodec_find_decoder(subtitleStream->codecpar->codec_id);
            if (decoder == nullptr)
            {
                return;
            }

            codecContext = avcodec_alloc_context3(decoder);
            if (codecContext == nullptr)
            {
                throw winrt::hresult_error(E_OUTOFMEMORY, L"Could not allocate FFmpeg subtitle decoder context.");
            }

            auto result = avcodec_parameters_to_context(codecContext, subtitleStream->codecpar);
            if (result < 0)
            {
                throw CreateFfmpegError("avcodec_parameters_to_context", result);
            }

            codecContext->pkt_timebase = subtitleStream->time_base;
            result = avcodec_open2(codecContext, decoder, nullptr);
            if (result < 0)
            {
                throw CreateFfmpegError("avcodec_open2", result);
            }

            mediaSource.RegisterStream(subtitleStreamIndex.value());
            m_mediaSource = &mediaSource;
            m_codecContext = codecContext;
            m_subtitleStreamIndex = subtitleStreamIndex.value();
            codecContext = nullptr;
        }
        catch (...)
        {
            if (codecContext != nullptr)
            {
                avcodec_free_context(&codecContext);
            }

            Close();
            throw;
        }

        m_cues.clear();
        m_decodedCueCount = 0;
        m_open = true;
    }

    void SubtitleDecoder::OpenExternal(int32_t index, winrt::hstring const& text)
    {
        // Validate in isolation so a failed encoding change preserves the current cues.
        std::deque<DecodedSubtitleCue> cues;
        // Emby converts supported sidecars to SRT. Times are relative to the media item.
        auto parseTime = [](std::wstring const& value) -> int64_t
        {
            unsigned h{}, m{}, s{}, ms{};
            if (swscanf_s(value.c_str(), L"%3u:%2u:%2u,%3u", &h, &m, &s, &ms) != 4 ||
                m >= 60 || s >= 60 || ms >= 1000) return -1;
            return ((h * 3600LL + m * 60LL + s) * 1000 + ms) * TicksPerMillisecond;
        };
        std::wistringstream input{std::wstring(text.c_str(), text.size())};
        std::wstring line;
        while (std::getline(input, line))
        {
            auto arrow = line.find(L"-->");
            if (arrow == std::wstring::npos) continue;
            DecodedSubtitleCue cue;
            cue.StartTicks = parseTime(line.substr(0, arrow));
            cue.EndTicks = parseTime(line.substr(arrow + 3));
            if (cue.StartTicks < 0 || cue.EndTicks <= cue.StartTicks) continue;
            while (std::getline(input, line))
            {
                if (!line.empty() && line.back() == L'\r') line.pop_back();
                if (line.empty()) break;
                if (!cue.Text.empty()) cue.Text += L'\n';
                bool tag = false;
                for (auto ch : line)
                {
                    if (ch == L'<') tag = true;
                    if (!tag) cue.Text += ch;
                    if (ch == L'>') tag = false;
                }
            }
            if (!cue.Text.empty()) cues.push_back(std::move(cue));
        }
        if (cues.empty()) throw winrt::hresult_invalid_argument(L"Empty subtitle track.");
        std::stable_sort(cues.begin(), cues.end(), [](auto const& a, auto const& b)
        {
            return a.StartTicks < b.StartTicks;
        });
        Close();
        m_cues.swap(cues);
        m_subtitleStreamIndex = index;
        m_decodedCueCount = m_cues.size();
        m_open = true;
    }

    void SubtitleDecoder::PumpQueuedPackets()
    {
        if (!m_open || m_mediaSource == nullptr || m_codecContext == nullptr || m_subtitleStreamIndex < 0)
        {
            return;
        }

        std::unique_ptr<AVPacket, AvPacketDeleter> packet(av_packet_alloc());
        if (!packet)
        {
            throw winrt::hresult_error(E_OUTOFMEMORY, L"Could not allocate FFmpeg subtitle packet.");
        }

        auto subtitleStream = m_mediaSource->Stream(m_subtitleStreamIndex);
        auto packetsDecoded = uint32_t{0};
        while (packetsDecoded < MaxSubtitlePacketsPerPass &&
            m_mediaSource->TryReadQueuedPacket(m_subtitleStreamIndex, packet.get()))
        {
            AVSubtitle subtitle{};
            auto gotSubtitle = 0;
            auto result = avcodec_decode_subtitle2(
                m_codecContext,
                &subtitle,
                &gotSubtitle,
                packet.get());
            if (result < 0)
            {
                avsubtitle_free(&subtitle);
                av_packet_unref(packet.get());
                if (result != AVERROR(ENOMEM))
                {
                    ++packetsDecoded;
                    continue;
                }
                throw CreateFfmpegError("avcodec_decode_subtitle2", result);
            }

            if (gotSubtitle)
            {
                try
                {
                    auto cue = CreateSubtitleCue(packet.get(), subtitle, subtitleStream,
                        m_codecContext, m_mediaSource->TimelineSnapshot(m_subtitleStreamIndex).ContainerStartTimeTicks);
                    if (m_codecContext->codec_id == AV_CODEC_ID_HDMV_PGS_SUBTITLE && !m_cues.empty())
                    {
                        // Packets can be decoded ahead of the video. Close the previous set
                        // at this packet's timestamp, never at the time we read the packet.
                        auto& previous = m_cues.back();
                        previous.EndTicks = (std::min)(previous.EndTicks, cue.StartTicks);
                    }
                    if (cue.EndTicks > cue.StartTicks && (!cue.Text.empty() || !cue.BitmapRegions.empty()))
                    {
                        m_cues.push_back(std::move(cue));
                        ++m_decodedCueCount;
                    }
                }
                catch (...)
                {
                    avsubtitle_free(&subtitle);
                    av_packet_unref(packet.get());
                    throw;
                }

                avsubtitle_free(&subtitle);
            }

            av_packet_unref(packet.get());
            ++packetsDecoded;
        }
    }

    std::optional<DecodedSubtitleCue> SubtitleDecoder::TryGetCueAt(int64_t positionTicks)
    {
        if (positionTicks < 0)
        {
            throw winrt::hresult_invalid_argument(L"Subtitle position cannot be negative.");
        }

        if (!m_open) return std::nullopt;
        if (!m_mediaSource)
        {
            while (m_externalCursor < m_cues.size() && m_cues[m_externalCursor].EndTicks <= positionTicks)
                ++m_externalCursor;
        }
        else
        {
            while (!m_cues.empty() && m_cues.front().EndTicks <= positionTicks)
                m_cues.pop_front();
        }

        std::optional<DecodedSubtitleCue> active;
        for (auto i = m_externalCursor; i < m_cues.size(); ++i)
        {
            auto const& cue = m_cues[i];
            if (!m_mediaSource && cue.StartTicks > positionTicks) break;
            if (cue.StartTicks > positionTicks || positionTicks >= cue.EndTicks)
            {
                continue;
            }
            if (!active)
            {
                active = cue;
                continue;
            }
            // ASS and SRT can carry separate, overlapping signs and dialogue.
            if (!active->Text.empty() && !cue.Text.empty()) active->Text += L'\n';
            active->Text += cue.Text;
            active->BitmapRegions.insert(active->BitmapRegions.end(), cue.BitmapRegions.begin(), cue.BitmapRegions.end());
            active->StartTicks = (std::max)(active->StartTicks, cue.StartTicks);
            active->EndTicks = (std::min)(active->EndTicks, cue.EndTicks);
        }
        return active;
    }

    void SubtitleDecoder::Flush()
    {
        m_externalCursor = 0;
        if (m_mediaSource) m_cues.clear();
        if (m_codecContext != nullptr)
        {
            avcodec_flush_buffers(m_codecContext);
        }
    }

    void SubtitleDecoder::Close() noexcept
    {
        if (m_mediaSource != nullptr && m_subtitleStreamIndex >= 0)
        {
            m_mediaSource->UnregisterStream(m_subtitleStreamIndex);
        }

        if (m_codecContext != nullptr)
        {
            avcodec_free_context(&m_codecContext);
        }

        m_cues.clear();
        m_externalCursor = 0;
        m_mediaSource = nullptr;
        m_subtitleStreamIndex = -1;
        m_open = false;
    }

    bool SubtitleDecoder::IsOpen() const noexcept
    {
        return m_open;
    }

    uint64_t SubtitleDecoder::DecodedCueCount() const noexcept
    {
        return m_decodedCueCount;
    }

    std::optional<int32_t> SubtitleDecoder::SelectedStreamIndex() const noexcept
    {
        return m_open && m_subtitleStreamIndex >= 0
            ? std::optional<int32_t>{m_subtitleStreamIndex}
            : std::nullopt;
    }
}
