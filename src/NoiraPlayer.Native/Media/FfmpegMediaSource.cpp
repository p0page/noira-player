#include "pch.h"
#include "FfmpegMediaSource.h"
#include "HttpMediaInput.h"
#include "../NativePlaybackDiagnostics.h"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdlib>
#include <string>
#include <string_view>

#pragma warning(push)
#pragma warning(disable : 4244 4819)
extern "C"
{
#include <libavcodec/codec_id.h>
#include <libavcodec/packet.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/dict.h>
#include <libavutil/avutil.h>
#include <libavutil/error.h>
}
#pragma warning(pop)

namespace
{
    using SteadyClock = std::chrono::steady_clock;
    constexpr int64_t OpenTimeoutMilliseconds = 30'000;
    constexpr int64_t ReadTimeoutMilliseconds = 20'000;
    constexpr int64_t SeekTimeoutMilliseconds = 8'000;
    constexpr int64_t LandingTimeoutMilliseconds = 12'000;
    constexpr int64_t PacketRecoveryBudgetNs = 24'000'000'000;
    constexpr uint64_t MaxSwitchPacketCacheBytesPerStream = 8ULL * 1024ULL * 1024ULL;
    constexpr size_t MaxSwitchPacketCachePacketsPerStream = 4096;
    constexpr int64_t MaxSwitchPacketCacheDurationTicks = 30LL * 10'000'000LL;
    constexpr int64_t SwitchPacketCoverageToleranceTicks = 250LL * 10'000LL;
    constexpr AVRational HundredNanosecondTimeBase{1, 10'000'000};

    int64_t SteadyClockNanoseconds() noexcept
    {
        return std::chrono::duration_cast<std::chrono::nanoseconds>(
            SteadyClock::now().time_since_epoch()).count();
    }

    int64_t ElapsedMilliseconds(SteadyClock::time_point startedAt) noexcept
    {
        return std::chrono::duration_cast<std::chrono::milliseconds>(
            SteadyClock::now() - startedAt).count();
    }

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

    bool IsValidRational(AVRational value)
    {
        return value.num > 0 && value.den > 0;
    }

    double ToFrameRate(AVRational value)
    {
        return IsValidRational(value)
            ? static_cast<double>(value.num) / static_cast<double>(value.den)
            : 0.0;
    }

    double SelectFrameRate(AVStream const* stream)
    {
        if (stream == nullptr)
        {
            return 0.0;
        }

        auto average = ToFrameRate(stream->avg_frame_rate);
        if (average > 0.0)
        {
            return average;
        }

        return ToFrameRate(stream->r_frame_rate);
    }

    uint64_t ReadAvioTransportBytes(AVFormatContext const* formatContext) noexcept
    {
        if (formatContext == nullptr || formatContext->pb == nullptr || formatContext->pb->bytes_read <= 0)
        {
            return 0;
        }

        return static_cast<uint64_t>(formatContext->pb->bytes_read);
    }

    uint64_t TransportByteDelta(
        uint64_t before,
        uint64_t after,
        wchar_t const* phase) noexcept
    {
        if (after >= before)
        {
            return after - before;
        }

        winrt::NoiraPlayer::Native::implementation::AppendNativePlaybackDiagnostic(
            std::wstring(L"FfmpegMediaSource transport byte counter regressed phase=") +
            phase +
            L" before=" + std::to_wstring(before) +
            L" after=" + std::to_wstring(after));
        return 0;
    }

    int64_t RescaleToTicks(int64_t value, AVRational timeBase) noexcept
    {
        return value == AV_NOPTS_VALUE || !IsValidRational(timeBase)
            ? 0
            : av_rescale_q(value, timeBase, HundredNanosecondTimeBase);
    }

    int64_t SelectLogicalDurationTicks(AVFormatContext const* formatContext) noexcept
    {
        if (formatContext == nullptr)
        {
            return 0;
        }

        int64_t durationTicks = 0;
        for (auto streamIndex = uint32_t{0}; streamIndex < formatContext->nb_streams; ++streamIndex)
        {
            auto stream = formatContext->streams[streamIndex];
            auto codecParameters = stream == nullptr ? nullptr : stream->codecpar;
            if (stream == nullptr || codecParameters == nullptr || stream->duration <= 0 ||
                (codecParameters->codec_type != AVMEDIA_TYPE_AUDIO &&
                    codecParameters->codec_type != AVMEDIA_TYPE_VIDEO))
            {
                continue;
            }

            durationTicks = (std::max)(
                durationTicks,
                RescaleToTicks(stream->duration, stream->time_base));
        }

        if (durationTicks == 0 && formatContext->duration > 0)
        {
            durationTicks = RescaleToTicks(formatContext->duration, AV_TIME_BASE_Q);
        }

        return durationTicks;
    }

    std::string MapHdrKind(AVColorTransferCharacteristic transfer)
    {
        switch (transfer)
        {
        case AVCOL_TRC_SMPTE2084:
            return "Hdr10";
        case AVCOL_TRC_ARIB_STD_B67:
            return "Hlg";
        default:
            return "Sdr";
        }
    }

    std::string MapVideoRange(
        AVColorTransferCharacteristic transfer,
        AVColorRange range)
    {
        switch (transfer)
        {
        case AVCOL_TRC_SMPTE2084:
            return "HDR10";
        case AVCOL_TRC_ARIB_STD_B67:
            return "HLG";
        default:
            return range == AVCOL_RANGE_JPEG ? "PC" : "SDR";
        }
    }

    std::string MapColorPrimaries(AVColorPrimaries primaries)
    {
        switch (primaries)
        {
        case AVCOL_PRI_BT709:
            return "bt709";
        case AVCOL_PRI_BT2020:
            return "bt2020";
        case AVCOL_PRI_SMPTE170M:
            return "smpte170m";
        case AVCOL_PRI_SMPTE240M:
            return "smpte240m";
        default:
            return "";
        }
    }

    std::string MapColorTransfer(AVColorTransferCharacteristic transfer)
    {
        switch (transfer)
        {
        case AVCOL_TRC_BT709:
            return "bt709";
        case AVCOL_TRC_SMPTE2084:
            return "smpte2084";
        case AVCOL_TRC_ARIB_STD_B67:
            return "arib-std-b67";
        case AVCOL_TRC_SMPTE170M:
            return "smpte170m";
        case AVCOL_TRC_IEC61966_2_1:
            return "iec61966-2-1";
        default:
            return "";
        }
    }

    std::string MapColorSpace(AVColorSpace colorSpace)
    {
        switch (colorSpace)
        {
        case AVCOL_SPC_BT709:
            return "bt709";
        case AVCOL_SPC_BT2020_NCL:
            return "bt2020nc";
        case AVCOL_SPC_BT2020_CL:
            return "bt2020c";
        case AVCOL_SPC_SMPTE170M:
            return "smpte170m";
        case AVCOL_SPC_SMPTE240M:
            return "smpte240m";
        default:
            return "";
        }
    }

    std::string GetCodecName(AVCodecID codecId)
    {
        return codecId == AV_CODEC_ID_NONE ? "" : avcodec_get_name(codecId);
    }

    std::string MapStreamKind(AVMediaType mediaType)
    {
        switch (mediaType)
        {
        case AVMEDIA_TYPE_VIDEO:
            return "Video";
        case AVMEDIA_TYPE_AUDIO:
            return "Audio";
        case AVMEDIA_TYPE_SUBTITLE:
            return "Subtitle";
        default:
            return "";
        }
    }

    std::string GetMetadataValue(AVDictionary* metadata, char const* key)
    {
        auto entry = av_dict_get(metadata, key, nullptr, 0);
        return entry != nullptr && entry->value != nullptr
            ? entry->value
            : "";
    }

    int32_t GetAudioChannelCount(AVCodecParameters const* codecpar)
    {
        if (codecpar == nullptr || codecpar->codec_type != AVMEDIA_TYPE_AUDIO)
        {
            return 0;
        }

        return codecpar->ch_layout.nb_channels > 0
            ? codecpar->ch_layout.nb_channels
            : 0;
    }

    std::string GetAudioChannelLayout(AVCodecParameters const* codecpar)
    {
        if (codecpar == nullptr ||
            codecpar->codec_type != AVMEDIA_TYPE_AUDIO ||
            codecpar->ch_layout.nb_channels <= 0)
        {
            return "";
        }

        char buffer[128]{};
        return av_channel_layout_describe(&codecpar->ch_layout, buffer, sizeof(buffer)) >= 0
            ? buffer
            : "";
    }

    int HexValue(char value)
    {
        if (value >= '0' && value <= '9')
        {
            return value - '0';
        }

        if (value >= 'a' && value <= 'f')
        {
            return value - 'a' + 10;
        }

        if (value >= 'A' && value <= 'F')
        {
            return value - 'A' + 10;
        }

        return -1;
    }

    std::string ConvertFileUriToLocalPath(std::string const& source)
    {
        auto path = source;
        if (path.rfind("file:///", 0) == 0)
        {
            path = path.substr(8);
        }
        else if (path.rfind("file://", 0) == 0)
        {
            path = path.substr(7);
        }
        else
        {
            return source;
        }

        std::string decoded;
        decoded.reserve(path.size());
        for (auto index = size_t{0}; index < path.size(); ++index)
        {
            if (path[index] == '%' && index + 2 < path.size())
            {
                auto high = HexValue(path[index + 1]);
                auto low = HexValue(path[index + 2]);
                if (high >= 0 && low >= 0)
                {
                    decoded.push_back(static_cast<char>((high << 4) + low));
                    index += 2;
                    continue;
                }
            }

            decoded.push_back(path[index] == '/' ? '\\' : path[index]);
        }

        return decoded;
    }

    bool IsHttpSource(std::string const& source)
    {
        if (source.size() < 7)
        {
            return false;
        }

        auto hasPrefix = [&source](char const* prefix)
        {
            auto prefixLength = std::char_traits<char>::length(prefix);
            return source.size() >= prefixLength &&
                std::equal(
                    prefix,
                    prefix + prefixLength,
                    source.begin(),
                    [](char expected, char actual)
                    {
                        return std::tolower(static_cast<unsigned char>(expected)) ==
                            std::tolower(static_cast<unsigned char>(actual));
                    });
        };

        return hasPrefix("http://") || hasPrefix("https://");
    }

    bool IsInstrumentedAvioEnabled() noexcept
    {
#ifdef NOIRA_HEADLESS_MEDIA_TEST
        char* value = nullptr;
        size_t valueLength = 0;
        if (_dupenv_s(&value, &valueLength, "NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO") != 0)
        {
            return false;
        }

        auto enabled = value == nullptr || std::string_view(value) != "0";
        std::free(value);
        return enabled;
#else
        return true;
#endif
    }

    bool IsDemuxReadRecoveryEnabled() noexcept
    {
#ifdef NOIRA_HEADLESS_MEDIA_TEST
        char* value = nullptr;
        size_t valueLength = 0;
        if (_dupenv_s(&value, &valueLength, "NOIRAPLAYER_QA_DISABLE_DEMUX_READ_RECOVERY") != 0)
        {
            return true;
        }

        auto disabled = value != nullptr && std::string_view(value) == "1";
        std::free(value);
        return !disabled;
#else
        return true;
#endif
    }

    void SetFfmpegOption(AVDictionary** options, char const* name, char const* value)
    {
        auto result = av_dict_set(options, name, value, 0);
        if (result < 0)
        {
            throw CreateFfmpegError("av_dict_set", result);
        }
    }

}

namespace winrt::NoiraPlayer::Native::implementation
{
    FfmpegTransportCallSnapshot SubtractTransportCallSnapshots(
        FfmpegTransportCallSnapshot const& before,
        FfmpegTransportCallSnapshot const& after) noexcept
    {
        FfmpegTransportCallSnapshot result;
        result.Provider = after.Provider;
        result.EvidenceAvailable = before.EvidenceAvailable && after.EvidenceAvailable &&
            before.Provider == after.Provider;
        if (!result.EvidenceAvailable)
        {
            return result;
        }

        result.ReadCalls = after.ReadCalls >= before.ReadCalls ? after.ReadCalls - before.ReadCalls : 0;
        result.SeekCalls = after.SeekCalls >= before.SeekCalls ? after.SeekCalls - before.SeekCalls : 0;
        result.ReadWaitMs = after.ReadWaitMs >= before.ReadWaitMs ? after.ReadWaitMs - before.ReadWaitMs : 0.0;
        result.SeekWaitMs = after.SeekWaitMs >= before.SeekWaitMs ? after.SeekWaitMs - before.SeekWaitMs : 0.0;
        result.SeekDistanceBytes = after.SeekDistanceBytes >= before.SeekDistanceBytes
            ? after.SeekDistanceBytes - before.SeekDistanceBytes
            : 0;
        result.SizeQueryCalls = after.SizeQueryCalls >= before.SizeQueryCalls
            ? after.SizeQueryCalls - before.SizeQueryCalls
            : 0;
        result.DataSeekCalls = after.DataSeekCalls >= before.DataSeekCalls
            ? after.DataSeekCalls - before.DataSeekCalls
            : 0;
        result.ForwardDataSeekCalls = after.ForwardDataSeekCalls >= before.ForwardDataSeekCalls
            ? after.ForwardDataSeekCalls - before.ForwardDataSeekCalls
            : 0;
        result.BackwardDataSeekCalls = after.BackwardDataSeekCalls >= before.BackwardDataSeekCalls
            ? after.BackwardDataSeekCalls - before.BackwardDataSeekCalls
            : 0;
        result.NoOpDataSeekCalls = after.NoOpDataSeekCalls >= before.NoOpDataSeekCalls
            ? after.NoOpDataSeekCalls - before.NoOpDataSeekCalls
            : 0;
        result.SizeQueryWaitMs = after.SizeQueryWaitMs >= before.SizeQueryWaitMs
            ? after.SizeQueryWaitMs - before.SizeQueryWaitMs
            : 0.0;
        result.DataSeekWaitMs = after.DataSeekWaitMs >= before.DataSeekWaitMs
            ? after.DataSeekWaitMs - before.DataSeekWaitMs
            : 0.0;
        result.ForwardDataSeekWaitMs = after.ForwardDataSeekWaitMs >= before.ForwardDataSeekWaitMs
            ? after.ForwardDataSeekWaitMs - before.ForwardDataSeekWaitMs
            : 0.0;
        result.BackwardDataSeekWaitMs = after.BackwardDataSeekWaitMs >= before.BackwardDataSeekWaitMs
            ? after.BackwardDataSeekWaitMs - before.BackwardDataSeekWaitMs
            : 0.0;
        result.NoOpDataSeekWaitMs = after.NoOpDataSeekWaitMs >= before.NoOpDataSeekWaitMs
            ? after.NoOpDataSeekWaitMs - before.NoOpDataSeekWaitMs
            : 0.0;
        result.DataSeekDistanceBytes = after.DataSeekDistanceBytes >= before.DataSeekDistanceBytes
            ? after.DataSeekDistanceBytes - before.DataSeekDistanceBytes
            : 0;
        result.ForwardDataSeekDistanceBytes = after.ForwardDataSeekDistanceBytes >= before.ForwardDataSeekDistanceBytes
            ? after.ForwardDataSeekDistanceBytes - before.ForwardDataSeekDistanceBytes
            : 0;
        result.BackwardDataSeekDistanceBytes = after.BackwardDataSeekDistanceBytes >= before.BackwardDataSeekDistanceBytes
            ? after.BackwardDataSeekDistanceBytes - before.BackwardDataSeekDistanceBytes
            : 0;
        return result;
    }

    FfmpegReadTimingSnapshot SubtractReadTimingSnapshots(
        FfmpegReadTimingSnapshot const& before,
        FfmpegReadTimingSnapshot const& after) noexcept
    {
        FfmpegReadTimingSnapshot result;
        result.ReadFrameDurationMs = after.ReadFrameDurationMs >= before.ReadFrameDurationMs
            ? after.ReadFrameDurationMs - before.ReadFrameDurationMs
            : 0.0;
        result.PacketCount = after.PacketCount >= before.PacketCount
            ? after.PacketCount - before.PacketCount
            : 0;
        result.Bytes = after.Bytes >= before.Bytes
            ? after.Bytes - before.Bytes
            : 0;
        return result;
    }

    void FfmpegMediaSource::Open(winrt::hstring const& url, std::shared_ptr<std::atomic_bool> cancelled)
    {
        HttpMediaInput::ValidateUrl(url);

        Close();
        m_openTiming = {};
        m_readTiming = {};
        m_readRecovery = {};
        m_readRecoveryStartedNanoseconds = 0;
        m_isHttpSource = false;
        m_readRecoveryEnabled = IsDemuxReadRecoveryEnabled();
        m_openCancelled = std::move(cancelled);
        if (m_openCancelled && m_openCancelled->load()) throw winrt::hresult_canceled();
        m_interruptRequested.store(false, std::memory_order_release);
        m_seekWaiting.store(false);
        m_seekInterruptedRead = false;

        auto networkResult = avformat_network_init();
        if (networkResult < 0)
        {
            throw CreateFfmpegError("avformat_network_init", networkResult);
        }

        AVFormatContext* formatContext = avformat_alloc_context();
        if (formatContext == nullptr)
        {
            throw winrt::hresult_error(E_OUTOFMEMORY, L"Could not allocate FFmpeg format context.");
        }

        formatContext->interrupt_callback.callback = &FfmpegMediaSource::InterruptCallback;
        formatContext->interrupt_callback.opaque = this;
        AVDictionary* openOptions = nullptr;
        try
        {
            auto source = ConvertFileUriToLocalPath(winrt::to_string(url));
            m_isHttpSource = IsHttpSource(source);
            if (m_isHttpSource)
            {
                // Nearby forward jumps can reuse the already open HTTP response.
                // Bound discarded data; large jumps and all backwards seeks still
                // use FFmpeg's normal range/seek handling.
                SetFfmpegOption(&openOptions, "short_seek_size", "4194304");
                SetFfmpegOption(&openOptions, "reconnect", "1");
                SetFfmpegOption(&openOptions, "reconnect_on_network_error", "1");
                SetFfmpegOption(&openOptions, "reconnect_max_retries", "3");
                SetFfmpegOption(&openOptions, "reconnect_delay_max", "2");
                SetFfmpegOption(&openOptions, "reconnect_delay_total_max", "6");
                AppendNativePlaybackDiagnostic(
                    L"FfmpegMediaSource.Open HTTP reconnect policy retries=3 delayMaxSeconds=2 delayTotalMaxSeconds=6");
            }

            auto openInputStartedAt = SteadyClock::now();
            AppendNativePlaybackDiagnostic(
                L"FfmpegMediaSource.Open avformat_open_input begin sourceLength=" +
                std::to_wstring(source.size()));
            BeginBlockingIo(OpenTimeoutMilliseconds);
            auto result = 0;
            if (m_isHttpSource && (IsInstrumentedAvioEnabled() || _strnicmp(source.c_str(), "https://", 8) == 0))
            {
                m_httpMediaInput = std::make_unique<HttpMediaInput>();
                m_bufferSignals = std::make_shared<ReadAheadSignals>();
                m_httpMediaInput->Open(source, &openOptions, formatContext->interrupt_callback, m_bufferSignals);
                m_httpMediaInput->Attach(formatContext);
                // A direct stream must not cause the demuxer to open nested network URLs.
                formatContext->io_open = [](AVFormatContext*, AVIOContext**, char const*, int, AVDictionary**) -> int
                { return AVERROR(EACCES); };
                result = avformat_open_input(&formatContext, source.c_str(), nullptr, &openOptions);
            }
            else
            {
                result = avformat_open_input(&formatContext, source.c_str(), nullptr, &openOptions);
            }
            av_dict_free(&openOptions);
            if (result < 0)
            {
                AppendNativePlaybackDiagnostic(
                    L"FfmpegMediaSource.Open avformat_open_input failed result=" +
                    std::to_wstring(result) +
                    L" durationMs=" +
                    std::to_wstring(ElapsedMilliseconds(openInputStartedAt)));
                throw CreateFfmpegError("avformat_open_input", result);
            }

            m_openTiming.OpenInputDurationMs = static_cast<double>(ElapsedMilliseconds(openInputStartedAt));
            m_openTiming.OpenInputBytesRead = ReadAvioTransportBytes(formatContext);
            m_openTiming.OpenInputTransportCalls = TransportCallSnapshot();
            AppendNativePlaybackDiagnostic(
                L"FfmpegMediaSource.Open avformat_open_input end result=0 durationMs=" +
                std::to_wstring(m_openTiming.OpenInputDurationMs));

            auto const transportBytesBeforeStreamInfo = ReadAvioTransportBytes(formatContext);
            auto const transportCallsBeforeStreamInfo = TransportCallSnapshot();
            auto streamInfoStartedAt = SteadyClock::now();
            AppendNativePlaybackDiagnostic(
                L"FfmpegMediaSource.Open avformat_find_stream_info begin streamCountBefore=" +
                std::to_wstring(formatContext == nullptr ? 0 : formatContext->nb_streams));
            BeginBlockingIo(OpenTimeoutMilliseconds);
            result = avformat_find_stream_info(formatContext, nullptr);
            if (result < 0)
            {
                AppendNativePlaybackDiagnostic(
                    L"FfmpegMediaSource.Open avformat_find_stream_info failed result=" +
                    std::to_wstring(result) +
                    L" durationMs=" +
                    std::to_wstring(ElapsedMilliseconds(streamInfoStartedAt)) +
                    L" streamCountAfter=" +
                    std::to_wstring(formatContext == nullptr ? 0 : formatContext->nb_streams));
                throw CreateFfmpegError("avformat_find_stream_info", result);
            }

            if (m_bufferSignals && formatContext)
            {
                // Container-wide rate includes every interleaved track. Do not
                // use the network receive rate as a proxy for media consumption.
                int64_t rate = formatContext->bit_rate;
                if (rate <= 0 && formatContext->duration > 0 && formatContext->pb &&
                    (formatContext->pb->seekable & AVIO_SEEKABLE_NORMAL))
                {
                    auto bytes = avio_size(formatContext->pb);
                    if (bytes > 0) rate = av_rescale(bytes, 8 * AV_TIME_BASE, formatContext->duration);
                }
                if (rate > 0) m_bufferSignals->BitRate = static_cast<uint64_t>(rate);
            }
            m_openTiming.StreamInfoDurationMs = static_cast<double>(ElapsedMilliseconds(streamInfoStartedAt));
            m_openTiming.StreamInfoBytesRead = TransportByteDelta(
                transportBytesBeforeStreamInfo,
                ReadAvioTransportBytes(formatContext),
                L"find-stream-info");
            m_openTiming.StreamInfoTransportCalls = SubtractTransportCallSnapshots(
                transportCallsBeforeStreamInfo,
                TransportCallSnapshot());
            AppendNativePlaybackDiagnostic(
                L"FfmpegMediaSource.Open avformat_find_stream_info end result=0 durationMs=" +
                std::to_wstring(m_openTiming.StreamInfoDurationMs) +
                L" streamCountAfter=" +
                std::to_wstring(formatContext == nullptr ? 0 : formatContext->nb_streams));

            auto formatName = formatContext->iformat != nullptr && formatContext->iformat->name != nullptr
                ? winrt::to_hstring(formatContext->iformat->name)
                : winrt::hstring{};
            AppendNativePlaybackDiagnostic(
                L"FfmpegMediaSource.Open streamCount=" +
                std::to_wstring(formatContext->nb_streams) +
                    L" format=" +
                    std::wstring(formatName));

            auto containerStartTimeTicks = RescaleToTicks(
                formatContext->start_time,
                AV_TIME_BASE_Q);
            auto logicalDurationTicks = SelectLogicalDurationTicks(formatContext);
            m_timeline.Reset(containerStartTimeTicks, logicalDurationTicks);
            m_lastSeekDemuxTargetTicks = -1;
            AppendNativePlaybackDiagnostic(
                L"FfmpegMediaSource.Timeline originTicks=" +
                std::to_wstring(m_timeline.OriginTicks()) +
                L" durationTicks=" +
                std::to_wstring(m_timeline.DurationTicks()));
            for (auto streamIndex = uint32_t{0}; streamIndex < formatContext->nb_streams; ++streamIndex)
            {
                auto stream = formatContext->streams[streamIndex];
                auto codecpar = stream == nullptr ? nullptr : stream->codecpar;
                if (codecpar == nullptr)
                {
                    continue;
                }

                AppendNativePlaybackDiagnostic(
                    L"FfmpegMediaSource.Stream index=" + std::to_wstring(streamIndex) +
                    L" type=" + std::to_wstring(static_cast<int>(codecpar->codec_type)) +
                    L" codec=" + std::to_wstring(static_cast<int>(codecpar->codec_id)) +
                    L" width=" + std::to_wstring(codecpar->width) +
                    L" height=" + std::to_wstring(codecpar->height) +
                    L" format=" + std::to_wstring(codecpar->format) +
                    L" bitrate=" + std::to_wstring(codecpar->bit_rate));
            }

            m_formatContext = formatContext;
            formatContext = nullptr;
        }
        catch (...)
        {
            av_dict_free(&openOptions);
            if (formatContext != nullptr)
            {
                avformat_close_input(&formatContext);
            }

            Close();
            throw;
        }

        m_url = url;
        m_avformatVersion = static_cast<uint32_t>(avformat_version());
        if (m_httpMediaInput)
        {
            // Share the packet recovery budget and counters. Only a complete
            // demux packet (not a successful HTTP response) proves recovery.
            m_httpMediaInput->SetReadRetryPolicy([this](int error)
            {
                if (!m_readRecoveryEnabled || InterruptCallback(this)) return false;
                return ObserveReadError(error, true) == FfmpegReadDisposition::Retry;
            }, [this]
            {
                // Do not count recovery while old packets are still draining.
                // The ordinary callback consumes the budget at actual EIO.
                return m_readRecoveryEnabled && !InterruptCallback(this) &&
                    m_readRecovery.Snapshot().ConsecutiveReadErrors == 0;
            });
        }
        m_open = true;
    }

    FfmpegOpenTimingSnapshot FfmpegMediaSource::OpenTimingSnapshot() const noexcept
    {
        return m_openTiming;
    }

    FfmpegReadTimingSnapshot FfmpegMediaSource::ReadTimingSnapshot() const noexcept
    {
        std::lock_guard lock(m_demuxMutex);
        return m_readTiming;
    }

    uint64_t FfmpegMediaSource::TransportBytesRead() const noexcept
    {
        std::lock_guard lock(m_demuxMutex);
        if (m_formatContext == nullptr || m_formatContext->pb == nullptr || m_formatContext->pb->bytes_read <= 0)
        {
            return 0;
        }

        return static_cast<uint64_t>(m_formatContext->pb->bytes_read);
    }

    FfmpegTransportCallSnapshot FfmpegMediaSource::TransportCallSnapshot() const noexcept
    {
        FfmpegTransportCallSnapshot result;
        if (m_httpMediaInput == nullptr)
        {
            return result;
        }

        auto snapshot = m_httpMediaInput->Snapshot();
        result.Provider = snapshot.Provider;
        result.EvidenceAvailable = snapshot.EvidenceAvailable;
        result.ReadCalls = snapshot.ReadCalls;
        result.SeekCalls = snapshot.SeekCalls;
        result.ReadWaitMs = snapshot.ReadWaitMs;
        result.SeekWaitMs = snapshot.SeekWaitMs;
        result.SeekDistanceBytes = snapshot.SeekDistanceBytes;
        result.SizeQueryCalls = snapshot.SizeQueryCalls;
        result.DataSeekCalls = snapshot.DataSeekCalls;
        result.ForwardDataSeekCalls = snapshot.ForwardDataSeekCalls;
        result.BackwardDataSeekCalls = snapshot.BackwardDataSeekCalls;
        result.NoOpDataSeekCalls = snapshot.NoOpDataSeekCalls;
        result.SizeQueryWaitMs = snapshot.SizeQueryWaitMs;
        result.DataSeekWaitMs = snapshot.DataSeekWaitMs;
        result.ForwardDataSeekWaitMs = snapshot.ForwardDataSeekWaitMs;
        result.BackwardDataSeekWaitMs = snapshot.BackwardDataSeekWaitMs;
        result.NoOpDataSeekWaitMs = snapshot.NoOpDataSeekWaitMs;
        result.DataSeekDistanceBytes = snapshot.DataSeekDistanceBytes;
        result.ForwardDataSeekDistanceBytes = snapshot.ForwardDataSeekDistanceBytes;
        result.BackwardDataSeekDistanceBytes = snapshot.BackwardDataSeekDistanceBytes;
        return result;
    }

    void FfmpegMediaSource::Close() noexcept
    {
        Interrupt();
        ClearPacketQueues();
        m_activeStreams.clear();
        m_switchCacheStreams.clear();
        m_seekReplayCacheEnabled = false;
        m_seekReplayVideoStreamIndex = -1;
        m_seekReplayCache.Clear();

        if (m_formatContext != nullptr)
        {
            avformat_close_input(&m_formatContext);
        }

        if (m_httpMediaInput != nullptr)
        {
            m_httpMediaInput->Close();
            m_httpMediaInput.reset();
        }

        m_url.clear();
        m_avformatVersion = 0;
        m_ioDeadlineNanoseconds.store(0, std::memory_order_release);
        m_pendingLanding.reset();
        m_bufferSignals.reset();
        m_timeline.Reset();
        m_lastSeekDemuxTargetTicks = -1;
        m_readTiming = {};
        m_readRecovery = {};
        m_readRecoveryStartedNanoseconds = 0;
        m_isHttpSource = false;
        m_readRecoveryEnabled = true;
        m_open = false;
    }

    void FfmpegMediaSource::Interrupt() noexcept
    {
        m_interruptRequested.store(true, std::memory_order_release);
    }

    int FfmpegMediaSource::InterruptCallback(void* opaque) noexcept
    {
        auto source = static_cast<FfmpegMediaSource*>(opaque);
        if (source == nullptr)
        {
            return 0;
        }

        if (source->m_interruptRequested.load(std::memory_order_acquire) ||
            (source->m_openCancelled && source->m_openCancelled->load(std::memory_order_relaxed)))
        {
            return 1;
        }

        // Only the demux thread touches the interruption marker. The graph
        // clears the request after joining the worker, before issuing the seek.
        if (source->SeekWaiting() && source->m_isHttpSource && source->m_open)
        {
            source->m_seekInterruptedRead = true;
            return 1;
        }

        auto deadline = source->m_ioDeadlineNanoseconds.load(std::memory_order_acquire);
        return deadline > 0 && SteadyClockNanoseconds() >= deadline ? 1 : 0;
    }

    void FfmpegMediaSource::BeginBlockingIo(int64_t timeoutMilliseconds) noexcept
    {
        auto timeout = std::chrono::duration_cast<std::chrono::nanoseconds>(
            std::chrono::milliseconds((std::max<int64_t>)(1, timeoutMilliseconds))).count();
        m_ioDeadlineNanoseconds.store(
            SteadyClockNanoseconds() + timeout,
            std::memory_order_release);
    }

    bool FfmpegMediaSource::TryReopenHttpTransport(int& errorCode, int64_t deadline)
    {
        errorCode = AVERROR(EIO);
        if (!m_isHttpSource ||
            m_formatContext == nullptr ||
            m_formatContext->pb == nullptr ||
            m_interruptRequested.load(std::memory_order_acquire))
        {
            return false;
        }

        auto const bytePosition = avio_tell(m_formatContext->pb);
        if (bytePosition < 0)
        {
            errorCode = static_cast<int>(bytePosition);
            return false;
        }

        AVDictionary* options = nullptr;
        SetFfmpegOption(&options, "short_seek_size", "4194304");
        SetFfmpegOption(&options, "reconnect", "1");
        SetFfmpegOption(&options, "reconnect_on_network_error", "1");
        SetFfmpegOption(&options, "reconnect_max_retries", "3");
        SetFfmpegOption(&options, "reconnect_delay_max", "2");
        SetFfmpegOption(&options, "reconnect_delay_total_max", "6");
        auto const byteOffset = std::to_string(bytePosition);
        SetFfmpegOption(&options, "offset", byteOffset.c_str());

        if (m_httpMediaInput != nullptr)
        {
            m_ioDeadlineNanoseconds.store(deadline, std::memory_order_release);
            auto const reopened = m_httpMediaInput->ReopenAt(
                bytePosition,
                &options,
                m_formatContext->interrupt_callback,
                errorCode);
            av_dict_free(&options);
            if (!reopened)
            {
                AppendNativePlaybackDiagnostic(
                    L"FfmpegMediaSource.Read instrumented transport reopen failed error=" +
                    std::to_wstring(errorCode) +
                    L" bytePosition=" +
                    std::to_wstring(bytePosition));
                return false;
            }

            avformat_flush(m_formatContext);
            AppendNativePlaybackDiagnostic(
                L"FfmpegMediaSource.Read instrumented transport reopened bytePosition=" +
                std::to_wstring(bytePosition));
            return true;
        }

        auto source = ConvertFileUriToLocalPath(winrt::to_string(m_url));
        auto oldContext = m_formatContext->pb;
        m_formatContext->pb = nullptr;
        avio_closep(&oldContext);

        AVIOContext* replacement = nullptr;
        m_ioDeadlineNanoseconds.store(deadline, std::memory_order_release);
        auto result = avio_open2(
            &replacement,
            source.c_str(),
            AVIO_FLAG_READ,
            &m_formatContext->interrupt_callback,
            &options);
        av_dict_free(&options);
        if (result < 0)
        {
            if (replacement != nullptr)
            {
                avio_closep(&replacement);
            }
            errorCode = result;
            AppendNativePlaybackDiagnostic(
                L"FfmpegMediaSource.Read transport reopen failed error=" +
                std::to_wstring(result) +
                L" bytePosition=" +
                std::to_wstring(bytePosition));
            return false;
        }

        m_formatContext->pb = replacement;
        avformat_flush(m_formatContext);
        errorCode = 0;
        AppendNativePlaybackDiagnostic(
            L"FfmpegMediaSource.Read transport reopened bytePosition=" +
            std::to_wstring(bytePosition));
        return true;
    }

    std::optional<int32_t> FfmpegMediaSource::TryFindStream(
        int mediaType,
        int32_t selectedStreamIndex) const
    {
        if (!m_open || m_formatContext == nullptr)
        {
            return std::nullopt;
        }

        if (selectedStreamIndex >= 0 &&
            static_cast<uint32_t>(selectedStreamIndex) < m_formatContext->nb_streams)
        {
            auto stream = m_formatContext->streams[selectedStreamIndex];
            if (stream != nullptr && stream->codecpar != nullptr &&
                stream->codecpar->codec_type == static_cast<AVMediaType>(mediaType))
            {
                return selectedStreamIndex;
            }
        }

        auto bestStream = av_find_best_stream(
            m_formatContext,
            static_cast<AVMediaType>(mediaType),
            -1,
            -1,
            nullptr,
            0);
        if (bestStream < 0)
        {
            return std::nullopt;
        }

        return bestStream;
    }

    int32_t FfmpegMediaSource::FindRequiredStream(int mediaType, int32_t selectedStreamIndex) const
    {
        auto streamIndex = TryFindStream(mediaType, selectedStreamIndex);
        if (!streamIndex)
        {
            throw winrt::hresult_error(E_FAIL, L"Required FFmpeg media stream is not available.");
        }

        return streamIndex.value();
    }

    AVStream* FfmpegMediaSource::Stream(int32_t streamIndex) const
    {
        if (!m_open || m_formatContext == nullptr ||
            streamIndex < 0 ||
            static_cast<uint32_t>(streamIndex) >= m_formatContext->nb_streams)
        {
            throw winrt::hresult_invalid_argument(L"FFmpeg stream index is not available.");
        }

        auto stream = m_formatContext->streams[streamIndex];
        if (stream == nullptr || stream->codecpar == nullptr)
        {
            throw winrt::hresult_error(E_FAIL, L"FFmpeg stream metadata is not available.");
        }

        return stream;
    }

    std::optional<FfmpegVideoStreamSnapshot> FfmpegMediaSource::BestVideoStreamSnapshot() const
    {
        auto streamIndex = TryFindStream(AVMEDIA_TYPE_VIDEO, -1);
        if (!streamIndex)
        {
            return std::nullopt;
        }

        auto stream = Stream(streamIndex.value());
        auto codecpar = stream->codecpar;
        FfmpegVideoStreamSnapshot snapshot{};
        snapshot.StreamIndex = streamIndex.value();
        snapshot.Codec = GetCodecName(codecpar->codec_id);
        snapshot.Width = codecpar->width > 0 ? static_cast<uint32_t>(codecpar->width) : 0;
        snapshot.Height = codecpar->height > 0 ? static_cast<uint32_t>(codecpar->height) : 0;
        snapshot.FrameRate = SelectFrameRate(stream);
        snapshot.HdrKind = MapHdrKind(codecpar->color_trc);
        snapshot.VideoRange = MapVideoRange(codecpar->color_trc, codecpar->color_range);
        snapshot.ColorPrimaries = MapColorPrimaries(codecpar->color_primaries);
        snapshot.ColorTransfer = MapColorTransfer(codecpar->color_trc);
        snapshot.ColorSpace = MapColorSpace(codecpar->color_space);
        return snapshot;
    }

    std::vector<FfmpegStreamSnapshot> FfmpegMediaSource::StreamSnapshots() const
    {
        std::vector<FfmpegStreamSnapshot> snapshots;
        if (!m_open || m_formatContext == nullptr)
        {
            return snapshots;
        }

        for (auto streamIndex = uint32_t{0}; streamIndex < m_formatContext->nb_streams; ++streamIndex)
        {
            auto stream = m_formatContext->streams[streamIndex];
            auto codecpar = stream == nullptr ? nullptr : stream->codecpar;
            if (stream == nullptr || codecpar == nullptr)
            {
                continue;
            }

            auto kind = MapStreamKind(codecpar->codec_type);
            if (kind.empty())
            {
                continue;
            }

            FfmpegStreamSnapshot snapshot{};
            snapshot.StreamIndex = static_cast<int32_t>(streamIndex);
            snapshot.Kind = kind;
            snapshot.Codec = GetCodecName(codecpar->codec_id);
            snapshot.Language = GetMetadataValue(stream->metadata, "language");
            snapshot.ChannelLayout = GetAudioChannelLayout(codecpar);
            snapshot.Channels = GetAudioChannelCount(codecpar);
            snapshot.IsDefault = (stream->disposition & AV_DISPOSITION_DEFAULT) != 0;
            snapshot.IsForced = (stream->disposition & AV_DISPOSITION_FORCED) != 0;
            if (codecpar->codec_type == AVMEDIA_TYPE_VIDEO)
            {
                snapshot.RealFrameRate = ToFrameRate(stream->r_frame_rate);
                snapshot.AverageFrameRate = ToFrameRate(stream->avg_frame_rate);
            }

            snapshots.push_back(std::move(snapshot));
        }

        return snapshots;
    }

    void FfmpegMediaSource::RegisterStream(int32_t streamIndex)
    {
        if (streamIndex < 0)
        {
            throw winrt::hresult_invalid_argument(L"FFmpeg stream index cannot be negative.");
        }

        m_activeStreams.insert(streamIndex);
        RefreshSeekReplayCacheConfiguration();
    }

    void FfmpegMediaSource::UnregisterStream(int32_t streamIndex) noexcept
    {
        m_activeStreams.erase(streamIndex);
        try
        {
            RefreshSeekReplayCacheConfiguration();
        }
        catch (...)
        {
            m_seekReplayCacheEnabled = false;
            m_seekReplayCache.Clear();
        }

        if (m_switchCacheStreams.find(streamIndex) != m_switchCacheStreams.end())
        {
            return;
        }

        auto packetQueue = m_packetQueues.find(streamIndex);
        if (packetQueue == m_packetQueues.end())
        {
            return;
        }

        for (auto packet : packetQueue->second)
        {
            av_packet_free(&packet);
        }

        m_packetQueues.erase(packetQueue);
        m_packetQueueBytes.erase(streamIndex);
    }

    void FfmpegMediaSource::ConfigureSwitchPacketCache(
        std::vector<int32_t> const& streamIndexes)
    {
        m_switchCacheStreams.clear();
        for (auto streamIndex : streamIndexes)
        {
            if (Stream(streamIndex) != nullptr)
            {
                m_switchCacheStreams.insert(streamIndex);
            }
        }
    }

    void FfmpegMediaSource::ConfigureSeekReplayCache(
        bool enabled, FfmpegSeekReplayCacheLimits limits, int32_t videoStreamIndex)
    {
        m_seekReplayCache = FfmpegSeekReplayCache(limits);
        m_seekReplayCacheEnabled = enabled;
        m_seekReplayVideoStreamIndex = videoStreamIndex;
        RefreshSeekReplayCacheConfiguration();
    }

    FfmpegSeekReplayAttemptSnapshot FfmpegMediaSource::TryPrepareSeekReplay(
        int64_t targetPositionTicks,
        int64_t currentPositionTicks)
    {
        // The previous worker has been joined. A cache hit supersedes any
        // pending network landing just as a new physical seek would.
        m_pendingLanding.reset();
        if (m_seekInterruptedRead)
        {
            // A partial packet cannot be resumed via the replay cache.
            m_seekInterruptedRead = false;
            if (m_formatContext && m_formatContext->pb)
            {
                auto io = m_formatContext->pb;
                io->error = 0;
                io->eof_reached = 0;
            }
            return { m_seekReplayCacheEnabled, false, 0, 0, 0, "read-interrupted",
                currentPositionTicks, m_seekReplayCache.Limits() };
        }
        auto replay = m_seekReplayCache.TryBuildReplay(
            targetPositionTicks,
            currentPositionTicks);
        FfmpegSeekReplayAttemptSnapshot snapshot
        {
            replay.Enabled,
            replay.Hit,
            replay.PacketCount,
            replay.Bytes,
            replay.WindowDurationTicks,
            replay.FallbackReason,
            currentPositionTicks,
            m_seekReplayCache.Limits()
        };
        if (!replay.Hit)
        {
            return snapshot;
        }

        for (auto packet = replay.Packets.rbegin(); packet != replay.Packets.rend(); ++packet)
        {
            auto& queue = m_packetQueues[packet->StreamIndex];
            auto& bytes = m_packetQueueBytes[packet->StreamIndex];
            auto rawPacket = packet->Packet.get();
            queue.push_front(rawPacket);
            packet->Packet.release();
            if (rawPacket != nullptr && rawPacket->size > 0)
            {
                bytes += static_cast<uint64_t>(rawPacket->size);
            }
        }
        return snapshot;
    }

    FfmpegSwitchPacketCacheSnapshot FfmpegMediaSource::SwitchPacketCacheSnapshot(
        int32_t streamIndex,
        int64_t positionTicks,
        bool requirePacketAtOrAfter) const
    {
        FfmpegSwitchPacketCacheSnapshot snapshot;
        auto queue = m_packetQueues.find(streamIndex);
        if (queue == m_packetQueues.end() || queue->second.empty())
        {
            return snapshot;
        }

        snapshot.PacketCount = static_cast<uint64_t>(queue->second.size());
        auto byteCount = m_packetQueueBytes.find(streamIndex);
        snapshot.Bytes = byteCount == m_packetQueueBytes.end() ? 0 : byteCount->second;

        std::optional<int64_t> earliest;
        std::optional<int64_t> latest;
        for (auto packet : queue->second)
        {
            auto packetPosition = PacketPositionTicks(packet);
            if (!packetPosition.has_value())
            {
                continue;
            }

            earliest = !earliest.has_value()
                ? packetPosition
                : std::optional<int64_t>{(std::min)(earliest.value(), packetPosition.value())};
            latest = !latest.has_value()
                ? packetPosition
                : std::optional<int64_t>{(std::max)(latest.value(), packetPosition.value())};
        }

        if (!earliest.has_value() || earliest.value() > positionTicks + SwitchPacketCoverageToleranceTicks)
        {
            return snapshot;
        }

        snapshot.WindowDurationTicks = latest.has_value()
            ? (std::max<int64_t>)(0, latest.value() - earliest.value())
            : 0;
        snapshot.HasCoverage = !requirePacketAtOrAfter ||
            (latest.has_value() && latest.value() + SwitchPacketCoverageToleranceTicks >= positionTicks);
        return snapshot;
    }

    FfmpegReadDisposition FfmpegMediaSource::ObserveReadError(int error, bool allowRetry) noexcept
    {
        if (!m_readRecovery.Snapshot().ConsecutiveReadErrors)
            m_readRecoveryStartedNanoseconds = SteadyClockNanoseconds();
        auto const disposition = m_readRecovery.ObserveError(
            error, error == AVERROR_EOF, error == AVERROR(EAGAIN) || error == AVERROR(EINTR),
            m_isHttpSource, m_interruptRequested.load(std::memory_order_acquire),
            m_readRecoveryEnabled && allowRetry && error != AVERROR(ETIMEDOUT));
        m_readTiming.Recovery = m_readRecovery.Snapshot();
        return disposition;
    }

    bool FfmpegMediaSource::TryReadPacket(int32_t streamIndex, AVPacket* packet)
    {
        std::lock_guard lock(m_demuxMutex);
        if (!m_open || m_formatContext == nullptr || packet == nullptr)
        {
            return false;
        }

        if (TryTakeQueuedPacket(streamIndex, packet))
        {
            return true;
        }

        auto scratchPacket = av_packet_alloc();
        if (scratchPacket == nullptr)
        {
            throw winrt::hresult_error(E_OUTOFMEMORY, L"Could not allocate FFmpeg packet.");
        }

        try
        {
            int readResult = 0;
            // Include the first blocked read, every reopen and all retries in
            // one budget. Pauses between packets do not consume that budget.
            int64_t deadline = 0;
            while (true)
            {
                if (!deadline) deadline = SteadyClockNanoseconds() + PacketRecoveryBudgetNs;
                if (m_pendingLanding)
                {
                    deadline = (std::min)(deadline, m_pendingLanding->DeadlineNs);
                    if (SteadyClockNanoseconds() >= deadline)
                    {
                        readResult = AVERROR(ETIMEDOUT);
                        break;
                    }
                }
                auto const attemptDeadline = SteadyClockNanoseconds() + ReadTimeoutMilliseconds * 1000000;
                m_ioDeadlineNanoseconds.store((std::min)(deadline, attemptDeadline), std::memory_order_release);
                auto const readStartedAt = SteadyClock::now();
                readResult = av_read_frame(m_formatContext, scratchPacket);
                m_readTiming.ReadFrameDurationMs +=
                    std::chrono::duration<double, std::milli>(
                        SteadyClock::now() - readStartedAt).count();
                if (m_seekInterruptedRead)
                {
                    av_packet_free(&scratchPacket);
                    return false;
                }
                if (readResult < 0)
                {
                    auto effectiveReadResult = readResult;
                    if (readResult == AVERROR_EOF && m_httpMediaInput != nullptr)
                    {
                        auto const transportError = m_httpMediaInput->PendingReadError();
                        if (transportError < 0)
                        {
                            effectiveReadResult = transportError;
                        }
                    }
                    else if (m_httpMediaInput && m_httpMediaInput->PendingReadError() == AVERROR(ETIMEDOUT))
                    {
                        // Some containers report a truncated packet as invalid data.
                        effectiveReadResult = AVERROR(ETIMEDOUT);
                    }

                    auto const transientReadError =
                        effectiveReadResult == AVERROR(EAGAIN) || effectiveReadResult == AVERROR(EINTR);
                    auto const handled = m_httpMediaInput && m_httpMediaInput->HandlesReadRetry();
                    auto const disposition = ObserveReadError(effectiveReadResult,
                        (!handled || transientReadError) && SteadyClockNanoseconds() < deadline);
                    if (disposition == FfmpegReadDisposition::Retry)
                    {
                        AppendNativePlaybackDiagnostic(
                            L"FfmpegMediaSource.Read retry error=" +
                            std::to_wstring(effectiveReadResult) +
                            L" consecutive=" +
                            std::to_wstring(m_readTiming.Recovery.ConsecutiveReadErrors) +
                            L" maxRetries=" +
                            std::to_wstring(FfmpegReadRecoveryState::MaxConsecutiveRetries));
                        av_packet_unref(scratchPacket);
                        if (m_isHttpSource && !transientReadError)
                        {
                            auto transportError = 0;
                            if (!TryReopenHttpTransport(transportError, deadline))
                            {
                                if (m_seekInterruptedRead || m_interruptRequested.load(std::memory_order_acquire))
                                {
                                    av_packet_free(&scratchPacket);
                                    return false;
                                }
                                readResult = transportError < 0 ? transportError : effectiveReadResult;
                                m_readRecovery.ObserveError(
                                    readResult,
                                    false,
                                    false,
                                    true,
                                    m_interruptRequested.load(std::memory_order_acquire),
                                    false);
                                m_readTiming.Recovery = m_readRecovery.Snapshot();
                                break;
                            }
                        }
                        continue;
                    }

                    if (disposition == FfmpegReadDisposition::EndOfStream ||
                        disposition == FfmpegReadDisposition::Interrupted)
                    {
                        av_packet_free(&scratchPacket);
                        return false;
                    }

                    readResult = effectiveReadResult;
                    break;
                }

                deadline = 0;
                auto const recoveryBeforePacket = m_readRecovery.Snapshot();
                if (recoveryBeforePacket.ConsecutiveReadErrors > 0)
                {
                    auto const recoveryDurationMs = static_cast<double>((std::max<int64_t>)(
                        0,
                        SteadyClockNanoseconds() - m_readRecoveryStartedNanoseconds)) / 1'000'000.0;
                    m_readRecovery.RecordPacketRecovered(recoveryDurationMs);
                    m_readTiming.Recovery = m_readRecovery.Snapshot();
                    m_readRecoveryStartedNanoseconds = 0;
                    AppendNativePlaybackDiagnostic(
                        L"FfmpegMediaSource.Read recovered durationMs=" +
                        std::to_wstring(recoveryDurationMs) +
                        L" recoveryCount=" +
                        std::to_wstring(m_readTiming.Recovery.ReadRecoveryCount));
                }

                ++m_readTiming.PacketCount;
                if (scratchPacket->size > 0)
                {
                    m_readTiming.Bytes += static_cast<uint64_t>(scratchPacket->size);
                }

                if (auto packetPosition = PacketPositionTicks(scratchPacket))
                {
                    if (m_pendingLanding && scratchPacket->stream_index == m_pendingLanding->VideoStream &&
                        packetPosition.value() >= m_pendingLanding->TargetTicks)
                    {
                        m_pendingLanding.reset();
                    }
                    m_seekReplayCache.ObservePacket(scratchPacket, packetPosition.value());
                }

                if (scratchPacket->stream_index == streamIndex)
                {
                    av_packet_move_ref(packet, scratchPacket);
                    av_packet_free(&scratchPacket);
                    return true;
                }

                if (ShouldQueueStream(scratchPacket->stream_index))
                {
                    QueuePacket(scratchPacket);
                }

                av_packet_unref(scratchPacket);
            }

            av_packet_free(&scratchPacket);

            if (m_isHttpSource && (readResult == AVERROR(ETIMEDOUT) ||
                (deadline && SteadyClockNanoseconds() >= deadline)))
            {
                throw winrt::hresult_error(HRESULT_FROM_WIN32(ERROR_TIMEOUT),
                    L"Network media read timed out. Check your connection and retry playback.");
            }
            throw CreateFfmpegError("av_read_frame", readResult);
        }
        catch (...)
        {
            av_packet_free(&scratchPacket);
            throw;
        }
    }

    bool FfmpegMediaSource::TryReadQueuedPacket(int32_t streamIndex, AVPacket* packet)
    {
        std::lock_guard lock(m_demuxMutex);
        if (!m_open || m_formatContext == nullptr || packet == nullptr)
        {
            return false;
        }

        return TryTakeQueuedPacket(streamIndex, packet);
    }

    FfmpegTimelineSnapshot FfmpegMediaSource::TimelineSnapshot(int32_t streamIndex) const
    {
        auto stream = Stream(streamIndex);
        return FfmpegTimelineSnapshot
        {
            m_timeline.OriginTicks(),
            stream == nullptr ? 0 : RescaleToTicks(stream->start_time, stream->time_base),
            m_timeline.DurationTicks(),
            m_lastSeekDemuxTargetTicks
        };
    }

    int64_t FfmpegMediaSource::NormalizeTimestampTicks(int64_t demuxTicks) const noexcept
    {
        return m_timeline.ToLogicalTicks(demuxTicks);
    }

    void FfmpegMediaSource::Seek(int32_t streamIndex, int64_t positionTicks)
    {
        std::lock_guard lock(m_demuxMutex);
        if (!m_open || m_formatContext == nullptr)
        {
            return;
        }

        auto stream = Stream(streamIndex);
        if (stream == nullptr)
        {
            throw winrt::hresult_invalid_argument(L"Seek stream index is invalid.");
        }

        m_pendingLanding.reset();
        auto const demuxTarget = m_timeline.ToDemuxTicks(positionTicks);
        auto timestamp = av_rescale_q(
            demuxTarget,
            HundredNanosecondTimeBase,
            stream->time_base);
        // Some demuxers accept a seek even when the underlying Range failed.
        // Never commit that position or start preroll against the old response.
        auto const started = SteadyClockNanoseconds();
        BeginBlockingIo(m_isHttpSource ? SeekTimeoutMilliseconds : ReadTimeoutMilliseconds);
        if (m_httpMediaInput) m_httpMediaInput->BeginSeek();
        auto result = av_seek_frame(m_formatContext, streamIndex, timestamp, AVSEEK_FLAG_BACKWARD);
        auto const transportError = m_httpMediaInput ? m_httpMediaInput->EndSeek() : 0;
        if (m_interruptRequested.load(std::memory_order_acquire) || m_seekInterruptedRead)
            throw winrt::hresult_canceled();
        if (m_isHttpSource && (transportError == AVERROR(ETIMEDOUT) ||
            SteadyClockNanoseconds() >= m_ioDeadlineNanoseconds.load(std::memory_order_acquire)))
        {
            throw winrt::hresult_error(HRESULT_FROM_WIN32(ERROR_TIMEOUT), L"Network media seek timed out.");
        }
        if (transportError < 0) throw CreateFfmpegError("media range seek", transportError);
        if (result < 0)
        {
            throw CreateFfmpegError("av_seek_frame", result);
        }

        m_lastSeekDemuxTargetTicks = demuxTarget;
        if (m_isHttpSource && positionTicks > 0)
            m_pendingLanding = PendingLanding{streamIndex, positionTicks, started + LandingTimeoutMilliseconds * 1'000'000};
        ClearPacketQueues();
        m_seekReplayCache.Clear();
    }

    void FfmpegMediaSource::ClearPacketQueues() noexcept
    {
        for (auto& packetQueue : m_packetQueues)
        {
            for (auto packet : packetQueue.second)
            {
                av_packet_free(&packet);
            }
        }

        m_packetQueues.clear();
        m_packetQueueBytes.clear();
    }

    bool FfmpegMediaSource::TryTakeQueuedPacket(int32_t streamIndex, AVPacket* packet)
    {
        auto packetQueue = m_packetQueues.find(streamIndex);
        if (packetQueue == m_packetQueues.end() || packetQueue->second.empty())
        {
            return false;
        }

        auto queuedPacket = packetQueue->second.front();
        packetQueue->second.pop_front();
        auto queuedBytes = queuedPacket->size > 0 ? static_cast<uint64_t>(queuedPacket->size) : 0;
        auto byteCount = m_packetQueueBytes.find(streamIndex);
        if (byteCount != m_packetQueueBytes.end())
        {
            byteCount->second = byteCount->second > queuedBytes
                ? byteCount->second - queuedBytes
                : 0;
        }
        av_packet_move_ref(packet, queuedPacket);
        av_packet_free(&queuedPacket);
        return true;
    }

    bool FfmpegMediaSource::ShouldQueueStream(int32_t streamIndex) const
    {
        return m_activeStreams.find(streamIndex) != m_activeStreams.end() ||
            m_switchCacheStreams.find(streamIndex) != m_switchCacheStreams.end();
    }

    void FfmpegMediaSource::QueuePacket(AVPacket* packet)
    {
        auto queuedPacket = av_packet_alloc();
        if (queuedPacket == nullptr)
        {
            throw winrt::hresult_error(E_OUTOFMEMORY, L"Could not allocate FFmpeg queued packet.");
        }

        av_packet_move_ref(queuedPacket, packet);
        m_packetQueues[queuedPacket->stream_index].push_back(queuedPacket);
        if (queuedPacket->size > 0)
        {
            m_packetQueueBytes[queuedPacket->stream_index] +=
                static_cast<uint64_t>(queuedPacket->size);
        }
        TrimSwitchPacketCache(queuedPacket->stream_index);
    }

    void FfmpegMediaSource::TrimSwitchPacketCache(int32_t streamIndex) noexcept
    {
        if (m_switchCacheStreams.find(streamIndex) == m_switchCacheStreams.end() ||
            m_activeStreams.find(streamIndex) != m_activeStreams.end())
        {
            return;
        }

        auto queue = m_packetQueues.find(streamIndex);
        if (queue == m_packetQueues.end())
        {
            return;
        }

        auto& packets = queue->second;
        auto& bytes = m_packetQueueBytes[streamIndex];
        while (!packets.empty())
        {
            auto frontPosition = PacketPositionTicks(packets.front());
            auto backPosition = PacketPositionTicks(packets.back());
            auto durationExceeded = frontPosition.has_value() && backPosition.has_value() &&
                backPosition.value() - frontPosition.value() > MaxSwitchPacketCacheDurationTicks;
            if (packets.size() <= MaxSwitchPacketCachePacketsPerStream &&
                bytes <= MaxSwitchPacketCacheBytesPerStream &&
                !durationExceeded)
            {
                break;
            }

            auto packet = packets.front();
            packets.pop_front();
            auto packetBytes = packet->size > 0 ? static_cast<uint64_t>(packet->size) : 0;
            bytes = bytes > packetBytes ? bytes - packetBytes : 0;
            av_packet_free(&packet);
        }
    }

    void FfmpegMediaSource::RefreshSeekReplayCacheConfiguration()
    {
        auto activeStreams = std::vector<int32_t>(
            m_activeStreams.begin(),
            m_activeStreams.end());
        m_seekReplayCache.Configure(
            m_seekReplayCacheEnabled,
            activeStreams,
            m_seekReplayVideoStreamIndex);
    }

    std::optional<int64_t> FfmpegMediaSource::PacketPositionTicks(
        AVPacket const* packet) const noexcept
    {
        if (packet == nullptr)
        {
            return std::nullopt;
        }

        auto stream = Stream(packet->stream_index);
        if (stream == nullptr)
        {
            return std::nullopt;
        }

        auto timestamp = packet->pts != AV_NOPTS_VALUE ? packet->pts : packet->dts;
        if (timestamp == AV_NOPTS_VALUE)
        {
            return std::nullopt;
        }

        return NormalizeTimestampTicks(RescaleToTicks(timestamp, stream->time_base));
    }
}
