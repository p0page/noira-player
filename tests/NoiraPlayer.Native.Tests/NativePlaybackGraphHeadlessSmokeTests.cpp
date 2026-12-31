#include <cassert>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cwchar>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#include <winrt/base.h>

#include "DxDeviceResources.h"
#include "HdrDisplayRefreshRatePolicy.h"
#include "Media/PlaybackGraph.h"
#include "PresentationWindow.h"
#include <psapi.h>

using namespace std::chrono_literals;
using winrt::NoiraPlayer::Native::implementation::DxDeviceResources;
using winrt::NoiraPlayer::Native::implementation::HdrDisplayRefreshRatePolicy;
using winrt::NoiraPlayer::Native::implementation::FfmpegSeekReplayCacheLimits;
using winrt::NoiraPlayer::Native::implementation::PlaybackGraph;
using winrt::NoiraPlayer::Native::implementation::PlaybackGraphOpenRequest;
using winrt::NoiraPlayer::Native::implementation::PlaybackGraphSeekTiming;

namespace
{
    constexpr auto InteractionEvidenceTimeout = 5s;
    constexpr auto InteractionEvidencePollInterval = 50ms;
    constexpr wchar_t const* DefaultStreamUrl =
        L"https://repo.jellyfin.org/test-videos/SDR/HEVC%2010bit/Test%20Jellyfin%201080p%20HEVC%2010bit%203M.mp4";

    void WritePauseMarkerIfRequested()
    {
        wchar_t* rawPath = nullptr;
        size_t length = 0;
        if (_wdupenv_s(&rawPath, &length, L"NOIRAPLAYER_NATIVE_PAUSE_MARKER_PATH") != 0 ||
            rawPath == nullptr)
        {
            return;
        }

        auto const markerPath = std::filesystem::path{rawPath};
        std::free(rawPath);
        if (markerPath.empty())
        {
            return;
        }

        auto temporaryPath = markerPath;
        temporaryPath += L".tmp";
        {
            std::ofstream marker{temporaryPath, std::ios::binary | std::ios::trunc};
            if (!marker)
            {
                throw std::runtime_error("Could not create native pause marker.");
            }
            marker << "paused\n";
        }

        std::error_code error;
        std::filesystem::remove(markerPath, error);
        error.clear();
        std::filesystem::rename(temporaryPath, markerPath, error);
        if (error)
        {
            throw std::runtime_error("Could not publish native pause marker.");
        }
    }

    bool IsReadRecoveryEvidenceRequired() noexcept
    {
        wchar_t* rawValue = nullptr;
        size_t length = 0;
        if (_wdupenv_s(&rawValue, &length, L"NOIRAPLAYER_NATIVE_REQUIRE_DEMUX_READ_RECOVERY") != 0)
        {
            return false;
        }

        auto const required = rawValue != nullptr && std::wstring_view(rawValue) == L"1";
        std::free(rawValue);
        return required;
    }

    struct Options
    {
        std::wstring StreamUrl{DefaultStreamUrl};
        int DurationSeconds{3};
        std::optional<int32_t> AudioDelayMs;
        int PauseSeconds{0};
        int64_t StartPositionTicks{0};
        std::optional<int64_t> SeekTargetPositionTicks;
        std::wstring Scenario{L"playback"};
        std::wstring PresentationWindowMode;
        bool MeasureQueue{};
        bool EnableSwitchPacketCache{true};
        std::optional<bool> EnableSeekPacketCache;
        FfmpegSeekReplayCacheLimits SeekCacheLimits{};
        bool HasCacheBudget{};
        bool InvalidCacheOptions{};
    };

    struct AudioSwitchOutcome
    {
        bool Attempted{false};
        std::string Status{"not-attempted"};
        int32_t StreamIndex{-1};
        int64_t PositionBeforeTicks{0};
        int64_t PositionAfterTicks{0};
        uint64_t SubmittedFramesBefore{0};
        uint64_t SubmittedFramesAfter{0};
        double OperationDurationMs{0.0};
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
        double RecoveryDurationMs{0.0};
    };

    struct SubtitleSwitchOutcome
    {
        bool Attempted{false};
        std::string Status{"not-attempted"};
        int32_t StreamIndex{-1};
        uint64_t CueCountBefore{0};
        uint64_t CueCountAfter{0};
        bool PausedSwitch{false};
        int32_t SelectedStreamIndex{-1};
        int64_t PausedPositionBeforeTicks{0};
        int64_t PausedPositionAfterTicks{0};
        int64_t PositionBeforeResumeTicks{0};
        int64_t PositionAfterResumeTicks{0};
        uint64_t RenderedFramesBefore{0};
        uint64_t RenderedFramesAfter{0};
        double OperationDurationMs{0.0};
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
        double RecoveryDurationMs{0.0};
        double CueRenderDurationMs{0.0};
    };

    struct SubtitleOffOutcome
    {
        bool Attempted{false};
        std::string Status{"not-attempted"};
        int32_t SelectedStreamIndex{-1};
    };

    struct SeekOutcome
    {
        bool Attempted{false};
        std::string Status{"not-attempted"};
        int64_t TargetPositionTicks{0};
        std::optional<int64_t> ActualPositionTicks;
        int64_t PostSeekPlaybackPositionTicks{0};
        bool ResetRuntimeMetrics{false};
        uint64_t PreSeekRenderedVideoFrames{0};
        uint64_t PreSeekDroppedVideoFrames{0};
        uint64_t PreSeekPrerollDroppedFrames{0};
        double OperationDurationMs{0.0};
        double RecoveryDurationMs{0.0};
        int64_t PreviousPositionTicks{};
        FfmpegSeekReplayCacheLimits CacheLimits{};
        PlaybackGraphSeekTiming Timing;
        bool PacketCacheEnabled{false};
        bool PacketCacheHit{false};
        uint64_t PacketCachePacketCount{0};
        uint64_t PacketCacheBytes{0};
        int64_t PacketCacheWindowDurationTicks{0};
        std::string FallbackReason;
    };

    Options ParseOptions(int argc, wchar_t** argv)
    {
        Options options;
        for (auto index = 1; index < argc; ++index)
        {
            if (std::wcscmp(argv[index], L"--stream-url") == 0 && index + 1 < argc)
            {
                options.StreamUrl = argv[++index];
            }
            else if (std::wcscmp(argv[index], L"--duration-seconds") == 0 && index + 1 < argc)
            {
                auto parsed = std::wcstol(argv[++index], nullptr, 10);
                if (parsed > 0 && parsed <= 3600)
                {
                    options.DurationSeconds = static_cast<int>(parsed);
                }
            }
            else if (std::wcscmp(argv[index], L"--audio-delay-ms") == 0 && index + 1 < argc)
            {
                auto const value = argv[++index];
                wchar_t* end{};
                auto const parsed = std::wcstol(value, &end, 10);
                if (end != value && *end == 0 && parsed >= -250 && parsed <= 250 && parsed % 5 == 0)
                    options.AudioDelayMs = static_cast<int32_t>(parsed);
            }
            else if (std::wcscmp(argv[index], L"--pause-seconds") == 0 && index + 1 < argc)
            {
                auto parsed = std::wcstol(argv[++index], nullptr, 10);
                if (parsed >= 0 && parsed <= 900)
                {
                    options.PauseSeconds = static_cast<int>(parsed);
                }
            }
            else if (std::wcscmp(argv[index], L"--start-position-ticks") == 0 && index + 1 < argc)
            {
                auto parsed = std::wcstoll(argv[++index], nullptr, 10);
                if (parsed >= 0)
                {
                    options.StartPositionTicks = parsed;
                }
            }
            else if (std::wcscmp(argv[index], L"--seek-target-position-ticks") == 0 && index + 1 < argc)
            {
                auto parsed = std::wcstoll(argv[++index], nullptr, 10);
                if (parsed >= 0)
                {
                    options.SeekTargetPositionTicks = parsed;
                }
            }
            else if (std::wcscmp(argv[index], L"--scenario") == 0 && index + 1 < argc)
            {
                auto scenario = std::wstring{argv[++index]};
                if (scenario == L"stall-seek" || scenario == L"stall-stop" || scenario == L"playback" ||
                    scenario == L"timeline" || scenario == L"cancel-open" || scenario == L"retry-hdr" ||
                    scenario == L"audio-switch" || scenario == L"paused-audio-switch" ||
                    scenario == L"subtitle-switch" || scenario == L"subtitle-reload" ||
                    scenario == L"pause-resume" || scenario == L"paused-gap-seek" ||
                    scenario == L"open-preroll" || scenario == L"end-of-stream")
                {
                    options.Scenario = std::move(scenario);
                }
            }
            else if (std::wcscmp(argv[index], L"--presentation-sweep") == 0)
            {
                options.MeasureQueue = true;
            }
            else if (std::wcscmp(argv[index], L"--presentation-window") == 0)
            {
                options.PresentationWindowMode = index + 1 < argc ? argv[++index] : L"invalid";
            }
            else if (std::wcscmp(argv[index], L"--disable-switch-packet-cache") == 0)
            {
                options.EnableSwitchPacketCache = false;
            }
            else if (std::wcscmp(argv[index], L"--enable-seek-packet-cache") == 0 ||
                std::wcscmp(argv[index], L"--disable-seek-packet-cache") == 0)
            {
                bool const enabled = std::wcscmp(argv[index], L"--enable-seek-packet-cache") == 0;
                if (options.EnableSeekPacketCache && *options.EnableSeekPacketCache != enabled)
                    options.InvalidCacheOptions = true;
                options.EnableSeekPacketCache = enabled;
            }
            else if (std::wcscmp(argv[index], L"--seek-cache-mib") == 0 ||
                std::wcscmp(argv[index], L"--seek-cache-seconds") == 0)
            {
                bool const bytes = std::wcscmp(argv[index], L"--seek-cache-mib") == 0;
                options.HasCacheBudget = true;
                if (++index == argc)
                {
                    options.InvalidCacheOptions = true;
                    break;
                }
                wchar_t* end{};
                auto const value = std::wcstol(argv[index], &end, 10);
                constexpr FfmpegSeekReplayCacheLimits defaults{};
                if (*end != 0 || value <= 0 ||
                    (bytes ? static_cast<uint64_t>(value) > defaults.MaxBytes / (1024 * 1024)
                           : value > defaults.MaxDurationTicks / 10'000'000))
                    options.InvalidCacheOptions = true;
                else if (bytes)
                    options.SeekCacheLimits.MaxBytes = static_cast<uint64_t>(value) * 1024 * 1024;
                else
                    options.SeekCacheLimits.MaxDurationTicks = value * 10'000'000LL;
            }
        }

        return options;
    }

    void ReportStage(char const* stage)
    {
        std::cerr << "helperStage=" << stage << std::endl;
    }

    char const* FormatDxgiColorSpace(DXGI_COLOR_SPACE_TYPE colorSpace)
    {
        switch (colorSpace)
        {
        case DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709:
            return "RGB_FULL_G22_NONE_P709";
        case DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020:
            return "RGB_FULL_G2084_NONE_P2020";
        case DXGI_COLOR_SPACE_RGB_STUDIO_G2084_NONE_P2020:
            return "RGB_STUDIO_G2084_NONE_P2020";
        case DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P2020:
            return "RGB_FULL_G22_NONE_P2020";
        case DXGI_COLOR_SPACE_RGB_STUDIO_G22_NONE_P2020:
            return "RGB_STUDIO_G22_NONE_P2020";
        case DXGI_COLOR_SPACE_RGB_STUDIO_G22_NONE_P709:
            return "RGB_STUDIO_G22_NONE_P709";
        case DXGI_COLOR_SPACE_YCBCR_STUDIO_G2084_LEFT_P2020:
            return "YCBCR_STUDIO_G2084_LEFT_P2020";
        case DXGI_COLOR_SPACE_YCBCR_STUDIO_G2084_TOPLEFT_P2020:
            return "YCBCR_STUDIO_G2084_TOPLEFT_P2020";
        case DXGI_COLOR_SPACE_YCBCR_STUDIO_GHLG_TOPLEFT_P2020:
            return "YCBCR_STUDIO_GHLG_TOPLEFT_P2020";
        case DXGI_COLOR_SPACE_YCBCR_FULL_GHLG_TOPLEFT_P2020:
            return "YCBCR_FULL_GHLG_TOPLEFT_P2020";
        case DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P2020:
            return "YCBCR_STUDIO_G22_LEFT_P2020";
        case DXGI_COLOR_SPACE_YCBCR_FULL_G22_LEFT_P2020:
            return "YCBCR_FULL_G22_LEFT_P2020";
        case DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_TOPLEFT_P2020:
            return "YCBCR_STUDIO_G22_TOPLEFT_P2020";
        case DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P601:
            return "YCBCR_STUDIO_G22_LEFT_P601";
        case DXGI_COLOR_SPACE_YCBCR_FULL_G22_LEFT_P601:
            return "YCBCR_FULL_G22_LEFT_P601";
        case DXGI_COLOR_SPACE_YCBCR_FULL_G22_NONE_P709_X601:
            return "YCBCR_FULL_G22_NONE_P709_X601";
        case DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709:
            return "YCBCR_STUDIO_G22_LEFT_P709";
        case DXGI_COLOR_SPACE_YCBCR_FULL_G22_LEFT_P709:
            return "YCBCR_FULL_G22_LEFT_P709";
        case DXGI_COLOR_SPACE_CUSTOM:
            return "CUSTOM";
        default:
            return "UNKNOWN";
        }
    }
}

int wmain(int argc, wchar_t** argv)
{
    auto options = ParseOptions(argc, argv);
    if (options.InvalidCacheOptions ||
        (options.HasCacheBudget && !options.EnableSeekPacketCache.value_or(true)))
    {
        std::wcerr << L"Invalid seek cache options. Use positive budgets within the native defaults." << std::endl;
        return 2;
    }
    if ((options.Scenario == L"timeline") != options.SeekTargetPositionTicks.has_value())
    {
        std::wcerr << L"timeline scenario requires an explicit seek target" << std::endl;
        return 2;
    }
    if (options.SeekTargetPositionTicks &&
        *options.SeekTargetPositionTicks == options.StartPositionTicks)
    {
        std::wcerr << L"timeline seek target must differ from the start position" << std::endl;
        return 2;
    }
    ReportStage("started");
    winrt::init_apartment(winrt::apartment_type::multi_threaded);

    DxDeviceResources resources;
    PresentationWindow window;
    winrt::NoiraPlayer::Native::implementation::PlaybackGraphHdrOutputChangedHandler hdrOutput;
    auto const windowed = !options.PresentationWindowMode.empty();
    auto const retryHdr = options.Scenario == L"retry-hdr";
    std::atomic<unsigned> hdrRequests{};
    std::atomic<bool> retainedPq{};
    auto const pq = options.PresentationWindowMode == L"pq";
    if (options.MeasureQueue && !windowed) return 2;
    if (windowed)
    {
        if (!pq && options.PresentationWindowMode != L"sdr") return 2;
        try
        {
            resources.CreateSwapChain(640, 360, true);
            if (!resources.IsTenBitSwapChain()) return 3;
            window.Attach(resources.Device(), resources.TestSwapChain());
            hdrOutput = [&](bool desired, double)
            {
                if (desired && pq) return resources.SetHdr10ColorSpace();
                resources.SetSdrColorSpace();
                return false;
            };
        }
        catch (winrt::hresult_error const& error)
        {
            std::cerr << "No presentation window: " << error.code().value << std::endl;
            return 3;
        }
    }
    else if (retryHdr)
    {
        // Off-screen swap chain only. Check the color space *before* the new
        // source's first frame can hide an intermediate switch back to SDR.
        resources.CreateSwapChain(640, 360, true);
        hdrOutput = [&](bool desired, double)
        {
            if (!desired)
            {
                resources.SetSdrColorSpace();
                return false;
            }
            if (++hdrRequests == 2)
                retainedPq = resources.SwapChainColorSpace() == DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020;
            return resources.SetHdr10ColorSpace();
        };
    }
    else
    {
        resources.CreateSwapChain(1280, 720, false);
    }
    assert(resources.HasRenderTarget());

    std::atomic<bool> playbackFailed{false};
    std::atomic<bool> playbackEnded{false};
    PlaybackGraph graph(
        resources,
        [&playbackFailed, &playbackEnded](auto state, winrt::hstring const& message)
        {
            if (state == winrt::NoiraPlayer::Native::implementation::PlaybackGraphState::Failed)
            {
                playbackFailed.store(true, std::memory_order_relaxed);
                std::wcerr << L"native playback graph failed: " << message.c_str() << std::endl;
            }
            else if (state == winrt::NoiraPlayer::Native::implementation::PlaybackGraphState::Stopped &&
                message == L"Playback ended.")
            {
                playbackEnded.store(true, std::memory_order_relaxed);
            }
        },
        std::move(hdrOutput));
    if (options.AudioDelayMs)
        graph.SetAudioDelay(*options.AudioDelayMs, *options.AudioDelayMs);
    PlaybackGraphOpenRequest request{};
        request.DirectStreamUrl = options.StreamUrl;
        request.StartPositionTicks = options.StartPositionTicks;
        request.EnableSwitchPacketCache = options.EnableSwitchPacketCache;
        request.EnableSeekPacketCache = options.EnableSeekPacketCache.value_or(request.EnableSeekPacketCache);
        request.SeekCacheLimits = options.SeekCacheLimits;

    try
    {
        if (retryHdr)
        {
            auto const isPq = [&]{ return resources.SwapChainColorSpace() == DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020; };
            auto const isSdr = [&]{ return resources.SwapChainColorSpace() == DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709; };
            graph.Open(request);
            auto const failedBy = std::chrono::steady_clock::now() + 25s;
            while (!playbackFailed && !playbackEnded && std::chrono::steady_clock::now() < failedBy)
                std::this_thread::sleep_for(20ms);
            auto const anchor = graph.CurrentPositionTicks();
            if (!playbackFailed || playbackEnded || anchor <= 0 || hdrRequests != 1 ||
                !isPq() || graph.DurationTicks() != 0) return 2;
            // Same graph, fresh request at the last known position, no explicit Stop.
            playbackFailed = false;
            request.StartPositionTicks = anchor;
            request.DirectStreamUrl = options.StreamUrl + L"/missing/windows-media.mp4";
            bool rejected = false;
            try { graph.Open(request); }
            catch (winrt::hresult_error const&) { rejected = true; }
            if (!rejected || !isPq() || graph.DurationTicks() != 0) return 2;
            request.DirectStreamUrl = options.StreamUrl;
            graph.Open(request);
            auto const deadline = std::chrono::steady_clock::now() + 5s;
            while (graph.CurrentPositionTicks() < anchor + 5'000'000 && !playbackFailed &&
                   std::chrono::steady_clock::now() < deadline)
                std::this_thread::sleep_for(20ms);
            auto const resumed = graph.CurrentPositionTicks();
            std::cout << "retryAnchor=" << anchor << " retryResumed=" << resumed
                      << " hdrRequests=" << hdrRequests.load() << " retainedPq=" << retainedPq.load()
                      << " resumedPq=" << isPq() << std::endl;
            if (playbackFailed || playbackEnded || resumed < anchor + 5'000'000 ||
                hdrRequests != 2 || !retainedPq || !isPq() || graph.DurationTicks() <= resumed) return 2;
            request.StartPositionTicks = 0;
            request.DirectStreamUrl = options.StreamUrl + L"/sdr/windows-media.mp4";
            graph.Open(request);
            if (!isSdr() || playbackFailed) return 2;
            request.DirectStreamUrl = options.StreamUrl;
            graph.Open(request);
            if (!isPq() || playbackFailed || hdrRequests != 3) return 2;
            graph.Stop();
            return isSdr() && !playbackFailed && graph.DurationTicks() == 0 ? 0 : 2;
        }
        if (options.Scenario == L"subtitle-reload")
        {
            request.HasSubtitleStreamIndex = true;
            request.SubtitleStreamIndex = 90;
            request.ExternalSubtitleText = L"1\n00:00:00,000 --> 00:00:12,000\nOriginal\n\n";
        }
        if (options.Scenario == L"cancel-open")
        {
            // The loopback server signals only after a request is in progress.
            auto cancelled = std::make_shared<std::atomic_bool>(false);
            request.OpenCancelled = cancelled;
            std::chrono::steady_clock::time_point requestedAt{};
            std::jthread signal([&] {
                std::string line;
                if (std::getline(std::cin, line) && line == "cancel")
                {
                    requestedAt = std::chrono::steady_clock::now();
                    cancelled->store(true);
                }
            });
            bool rejected = false;
            try { graph.Open(request); }
            catch (...) { rejected = true; }
            auto const returnedAt = std::chrono::steady_clock::now();
            signal.join();
            auto const elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
                returnedAt - requestedAt).count();
            if (!rejected || !cancelled->load() || elapsed < 0 || elapsed >= 1500) return 2;
            request.OpenCancelled = std::make_shared<std::atomic_bool>(false);
            request.DirectStreamUrl = options.StreamUrl +
                (options.StreamUrl.ends_with(L"/windows-media.mp4") ? L"/next/windows-media.mp4" : L".next.mp4");
            graph.Open(request);
            auto const until = std::chrono::steady_clock::now() + 4s;
            while (graph.CurrentPositionTicks() < 3'000'000 &&
                   std::chrono::steady_clock::now() < until && !playbackFailed)
                std::this_thread::sleep_for(25ms);
            auto const resumed = graph.CurrentPositionTicks();
            auto const provider = graph.QualityMetricsSnapshot().StartupTransportProvider;
            graph.Stop();
            std::cout << "cancelMs=" << elapsed << " resumedTicks=" << resumed
                << " provider=" << provider << std::endl;
            return resumed >= 3'000'000 && !playbackFailed ? 0 : 2;
        }
        ReportStage("graph-open-started");
        graph.Open(request);
        ReportStage("graph-open-completed");
        if (options.Scenario == L"open-preroll")
        {
            // Match the presentation order with the independently probed PTS,
            // including cases where Open returns before the first presentation.
            auto const until = std::chrono::steady_clock::now() + 650ms;
            uint64_t previous{};
            do
            {
                auto const sample = graph.QualityMetricsSnapshot();
                if (sample.RenderedVideoFrames > previous)
                {
                    previous = sample.RenderedVideoFrames;
                    std::cerr << "openingFrame " << previous << " " << sample.VideoPositionTicks
                        << " " << sample.AudioClockTicks << " " << sample.DroppedVideoFrames
                        << " " << sample.SeekPrerollDroppedFrames << " " << sample.HardwareDecodedVideoFrames
                        << " " << sample.SoftwareDecodedVideoFrames << "\n";
                }
                std::this_thread::sleep_for(5ms);
            } while (!playbackFailed && std::chrono::steady_clock::now() < until);
            std::cout << "openingFirst=" << graph.FirstFrameTicksForTest() << "\n";
            graph.Stop();
            return !playbackFailed && previous > 0 ? 0 : 2;
        }
        if (options.Scenario == L"subtitle-reload")
        {
            std::this_thread::sleep_for(300ms);
            graph.Pause();
            auto const position = graph.CurrentPositionTicks();
            auto const before = graph.SubtitleCueRenderCount();
            auto const timing = graph.SwitchSubtitleStream(90,
                L"1\n00:00:00,000 --> 00:00:12,000\n\u4e2d\u6587\n\n2\n00:00:13,000 --> 00:00:14,000\nEnd\n");
            bool ok = timing.SeekDurationMs == 0 && graph.CurrentPositionTicks() == position &&
                graph.SubtitleCueRenderCount() > before && graph.SubtitleDecodedCueCount() == 2;
            bool rejected = false;
            try { graph.SwitchSubtitleStream(90, L"bad data"); }
            catch (winrt::hresult_error const&) { rejected = true; }
            ok = ok && rejected && graph.SelectedSubtitleStreamIndex() == 90 &&
                graph.SubtitleDecodedCueCount() == 2 && graph.CurrentPositionTicks() == position;
            graph.Resume();
            graph.SwitchSubtitleStream(90, request.ExternalSubtitleText);
            std::this_thread::sleep_for(400ms);
            ok = ok && graph.SubtitleDecodedCueCount() == 1 && graph.CurrentPositionTicks() > position;
            graph.Stop();
            std::cout << "subtitleReload=" << (ok && !playbackFailed ? "passed" : "failed") << std::endl;
            return ok && !playbackFailed ? 0 : 2;
        }
        if (options.Scenario == L"paused-gap-seek")
        {
            std::this_thread::sleep_for(150ms);
            graph.Pause();
            graph.Seek(20'000'000);
            auto const gap = graph.QualityMetricsSnapshot();
            graph.Seek(0);
            graph.Resume();
            std::this_thread::sleep_for(220ms);
            auto const resumed = graph.QualityMetricsSnapshot();
            auto const start = std::chrono::steady_clock::now();
            graph.Stop();
            auto const elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::steady_clock::now() - start).count();
            std::cout << "gapWaits=" << gap.AudioAheadWaitCount
                << " gapFrames=" << gap.RenderedVideoFrames << " resumed=" << resumed.RenderedVideoFrames
                << " commandMs=" << elapsed << " unexpectedEof=" << (playbackEnded ? 1 : 0) << std::endl;
            return gap.AudioAheadWaitCount > 0 && gap.RenderedVideoFrames == 0 &&
                elapsed < 1500 && resumed.RenderedVideoFrames >= 3 &&
                !playbackFailed && !playbackEnded && graph.DurationTicks() == 0 ? 0 : 2;
        }
        if (options.Scenario == L"stall-seek" || options.Scenario == L"stall-stop")
        {
            // The UI checks the duration on the same thread that receives
            // Seek and Stop. It must be able to read it during a blocked read.
            auto const openedDuration = graph.DurationTicks();
            std::this_thread::sleep_for(2800ms);
            auto const queryStart = std::chrono::steady_clock::now();
            auto const stalledDuration = graph.DurationTicks();
            auto const durationReadMs = std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::steady_clock::now() - queryStart).count();
            std::cout << "durationReadMs=" << durationReadMs << " ";
            if (openedDuration <= 0 || stalledDuration != openedDuration || durationReadMs >= 250) return 2;
            auto start = std::chrono::steady_clock::now();
            bool seek = options.Scenario == L"stall-seek";
            if (seek) graph.Seek(40'000'000);
            else graph.Stop();
            auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::steady_clock::now() - start).count();
            std::cout << "commandMs=" << elapsed;
            if (seek)
            {
                std::this_thread::sleep_for(900ms);
                auto position = graph.CurrentPositionTicks();
                std::cout << " positionTicks=" << position;
                graph.Stop();
                if (position <= 40'000'000) return 2;
            }
            std::cout << " unexpectedEof=" << (playbackEnded ? 1 : 0);
            return elapsed < 1500 && !playbackFailed && !playbackEnded && graph.DurationTicks() == 0 ? 0 : 2;
        }
        auto const sampleStartedAt = std::chrono::steady_clock::now();
        auto excludedSampleDuration = std::chrono::steady_clock::duration::zero();
        auto sampleWindow = std::chrono::milliseconds(options.DurationSeconds * 1000);
        auto halfWindow = sampleWindow / 2;
        if (halfWindow < 500ms)
        {
            halfWindow = 500ms;
        }
        if ((options.Scenario == L"audio-switch" || options.Scenario == L"subtitle-switch") &&
            halfWindow > 1500ms)
        {
            halfWindow = 1500ms;
        }
        // At 30 fps a live 250 ms correction takes 75 presents. The
        // switch must happen after the ramp, not halfway through it.
        const bool checkSwitchOffset = options.AudioDelayMs.has_value() && sampleWindow >= 4000ms &&
            (options.Scenario == L"audio-switch" || options.Scenario == L"subtitle-switch" ||
                options.Scenario == L"paused-audio-switch");
        if (checkSwitchOffset) halfWindow = 3000ms;

        auto const endOfStreamAttempted = options.Scenario == L"end-of-stream";
        auto endOfStreamObserved = false;
        auto endOfStreamStatus = std::string{"not-attempted"};
        auto endOfStreamPositionTicks = int64_t{-1};
        if (endOfStreamAttempted)
        {
            auto const deadline = std::chrono::steady_clock::now() + sampleWindow;
            while (!playbackEnded.load(std::memory_order_relaxed) &&
                !playbackFailed.load(std::memory_order_relaxed) &&
                std::chrono::steady_clock::now() < deadline)
            {
                std::this_thread::sleep_for(InteractionEvidencePollInterval);
            }
            endOfStreamObserved = playbackEnded.load(std::memory_order_relaxed);
            endOfStreamStatus = endOfStreamObserved ? "completed" : "failed";
            if (endOfStreamObserved)
            {
                endOfStreamPositionTicks = graph.CurrentPositionTicks();
            }
            ReportStage(endOfStreamObserved ? "end-of-stream-observed" : "end-of-stream-failed");
        }
        else if (options.Scenario == L"playback" && std::getenv("NOIRA_LAB_SAMPLES"))
        {
            // Opt-in diagnostics only. Keep stdout and the normal smoke cadence unchanged.
            auto const deadline = sampleStartedAt + sampleWindow;
            while (std::chrono::steady_clock::now() < deadline && !playbackFailed.load())
            {
                auto const before = std::chrono::steady_clock::now();
                auto const metrics = graph.QualityMetricsSnapshot();
                auto const now = std::chrono::steady_clock::now();
                // The graph lock can be held across a read. Keep that blind interval
                // explicit, and emit one line atomically alongside read-ahead traces.
                auto ms = [](auto elapsed) { return std::chrono::duration_cast<std::chrono::milliseconds>(elapsed).count(); };
                // Keep the existing raw columns and append preroll from this same snapshot.
                std::fprintf(stderr, "labSample %lld %llu %llu %lld %lld %u %llu %llu %llu %llu %g %lld %llu %.3f %llu\n",
                    ms(now - sampleStartedAt), metrics.RenderedVideoFrames, metrics.DroppedVideoFrames,
                    metrics.VideoPositionTicks, metrics.AudioClockTicks, static_cast<unsigned>(metrics.QueuedAudioBuffers),
                    metrics.VideoStarvedPasses, metrics.AudioStarvedPasses, metrics.ReadRetryCount,
                    metrics.ReadRecoveryCount, metrics.MaxFrameGapMs, ms(now - before),
                    metrics.PlaybackDemuxBytes, metrics.PlaybackTransportCalls.ReadWaitMs, metrics.SeekPrerollDroppedFrames);
                if (options.AudioDelayMs)
                    std::fprintf(stderr, "labDelay %lld %lld\n", ms(now - sampleStartedAt), metrics.AppliedAudioDelayTicks);
                auto const& p = metrics.Presentation;
                std::fprintf(stderr, "labPresentation %lld %u %u %llu %llu %llu %u %u %.3f %.3f %.3f %.3f %.3f\n",
                    ms(now - sampleStartedAt), p.Generation, p.QueueLimit, p.Submitted, p.Matched, p.Estimated,
                    p.WindowMatched, p.WindowEstimated, p.RefreshHz, p.ReturnToDisplayMs,
                    p.DecisionToDisplayMs, p.EngineMs, p.OutputLeadMs);
                if (windowed)
                {
                    auto const& c = p.Cadence;
                    std::fprintf(stderr, "labCadence %lld %u %llu %llu %llu %llu %llu %llu %llu "
                        "%llu %llu %llu %llu %llu %llu\n",
                        ms(now - sampleStartedAt), p.Generation, p.Submitted, c.Possible, c.Settled,
                        c.Checked, c.Irregular, c.Conflicts, c.Breaks, c.PairsSettled, c.PairConflicts,
                        c.SingleRefresh, c.TwoRefresh, c.ThreeRefresh, c.OverThree);
                }
                PROCESS_MEMORY_COUNTERS_EX memory{};
                if (::K32GetProcessMemoryInfo(::GetCurrentProcess(),
                    reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&memory), sizeof(memory)))
                {
                    std::fprintf(stderr, "labMemory %lld %zu %zu\n",
                        ms(now - sampleStartedAt), memory.PrivateUsage, memory.WorkingSetSize);
                }
                std::this_thread::sleep_until((std::min)(deadline, now + 250ms));
            }
        }
        else
        {
            std::this_thread::sleep_for(halfWindow);
        }
        auto playbackSnapshot = graph.QualityMetricsSnapshot();
        if (checkSwitchOffset)
            std::fprintf(stderr, "switchOffset %lld %lld %lld\n", playbackSnapshot.AppliedAudioDelayTicks,
                playbackSnapshot.AudioClockTicks, playbackSnapshot.VideoPositionTicks);
        auto source = graph.VideoSourceSnapshot();
        auto tracks = graph.SourceTrackSnapshots();
        ReportStage("initial-sample-captured");

        std::vector<int32_t> audioStreamIndexes;
        std::vector<int32_t> subtitleStreamIndexes;
        std::optional<int32_t> subtitleSwitchStreamIndex;
        auto selectedAudioStreamIndex = graph.SelectedAudioStreamIndex();
        for (auto const& track : tracks)
        {
            if (track.Kind == "Audio")
            {
                audioStreamIndexes.push_back(track.StreamIndex);
            }
            else if (track.Kind == "Subtitle")
            {
                subtitleStreamIndexes.push_back(track.StreamIndex);
                if (!track.IsForced && !subtitleSwitchStreamIndex.has_value())
                {
                    subtitleSwitchStreamIndex = track.StreamIndex;
                }
            }
        }
        if (!subtitleSwitchStreamIndex.has_value() && !subtitleStreamIndexes.empty())
        {
            subtitleSwitchStreamIndex = subtitleStreamIndexes[0];
        }

        AudioSwitchOutcome audioSwitch;
        SubtitleSwitchOutcome subtitleSwitch1;
        SubtitleSwitchOutcome subtitleSwitch2;
        SubtitleOffOutcome subtitleOff;
        SeekOutcome seek;
        seek.TargetPositionTicks = options.SeekTargetPositionTicks.value_or(0);

        auto positionBeforePauseTicks = graph.CurrentPositionTicks();
        auto decodedVideoFramesBeforePause = playbackSnapshot.DecodedVideoFrames;
        auto renderedVideoFramesBeforePause = playbackSnapshot.RenderedVideoFrames;
        auto positionAfterResumeTicks = positionBeforePauseTicks;
        auto postResumeDecodedVideoFrames = decodedVideoFramesBeforePause;
        auto postResumeRenderedVideoFrames = renderedVideoFramesBeforePause;
        auto actualPauseDurationMs = 0.0;
        auto resumeRecoveryDurationMs = 0.0;
        auto pauseResumeStatus = std::string{"not-attempted"};
        auto pauseResumeRecovered = true;
        if (options.Scenario == L"pause-resume")
        {
            auto const requireReadRecoveryEvidence = IsReadRecoveryEvidenceRequired();
            auto const pauseStartedAt = std::chrono::steady_clock::now();
            graph.Pause();
            ReportStage("pause-started");
            WritePauseMarkerIfRequested();
            std::this_thread::sleep_for(std::chrono::milliseconds(options.PauseSeconds * 1000));
            excludedSampleDuration += std::chrono::steady_clock::now() - pauseStartedAt;
            actualPauseDurationMs = std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - pauseStartedAt).count();
            graph.Resume();
            ReportStage("resume-completed");
            auto const resumeStartedAt = std::chrono::steady_clock::now();
            auto const resumeDeadline = resumeStartedAt +
                (requireReadRecoveryEvidence ? 15s : InteractionEvidenceTimeout);
            do
            {
                playbackSnapshot = graph.QualityMetricsSnapshot();
                positionAfterResumeTicks = graph.CurrentPositionTicks();
                postResumeDecodedVideoFrames = playbackSnapshot.DecodedVideoFrames;
                postResumeRenderedVideoFrames = playbackSnapshot.RenderedVideoFrames;
                pauseResumeRecovered =
                    !playbackFailed.load(std::memory_order_relaxed) &&
                    positionAfterResumeTicks > positionBeforePauseTicks &&
                    postResumeDecodedVideoFrames > decodedVideoFramesBeforePause &&
                    postResumeRenderedVideoFrames > renderedVideoFramesBeforePause &&
                    (!requireReadRecoveryEvidence || playbackSnapshot.ReadRecoveryCount > 0);
                if (pauseResumeRecovered || playbackFailed.load(std::memory_order_relaxed))
                {
                    break;
                }
                std::this_thread::sleep_for(InteractionEvidencePollInterval);
            } while (std::chrono::steady_clock::now() < resumeDeadline);
            resumeRecoveryDurationMs = std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - resumeStartedAt).count();
            if (pauseResumeRecovered)
            {
                std::this_thread::sleep_for(sampleWindow);
                playbackSnapshot = graph.QualityMetricsSnapshot();
                positionAfterResumeTicks = graph.CurrentPositionTicks();
                postResumeDecodedVideoFrames = playbackSnapshot.DecodedVideoFrames;
                postResumeRenderedVideoFrames = playbackSnapshot.RenderedVideoFrames;
                pauseResumeRecovered =
                    !playbackFailed.load(std::memory_order_relaxed) &&
                    positionAfterResumeTicks > positionBeforePauseTicks &&
                    postResumeDecodedVideoFrames > decodedVideoFramesBeforePause &&
                    postResumeRenderedVideoFrames > renderedVideoFramesBeforePause &&
                    (!requireReadRecoveryEvidence || playbackSnapshot.ReadRecoveryCount > 0);
            }
            pauseResumeStatus = pauseResumeRecovered ? "completed" : "failed";
        }

        auto waitForEvidence = [&playbackFailed](auto&& predicate)
        {
            auto const deadline = std::chrono::steady_clock::now() + InteractionEvidenceTimeout;
            do
            {
                if (predicate())
                {
                    return true;
                }
                if (playbackFailed.load(std::memory_order_relaxed))
                {
                    return false;
                }
                std::this_thread::sleep_for(InteractionEvidencePollInterval);
            } while (std::chrono::steady_clock::now() < deadline);

            return predicate();
        };

        if (options.Scenario == L"paused-audio-switch")
        {
            if (audioStreamIndexes.size() < 2 || selectedAudioStreamIndex != audioStreamIndexes[0])
                return 2;
            graph.Pause();
            auto const before = graph.QualityMetricsSnapshot();
            auto const timing = graph.SwitchAudioStream(audioStreamIndexes[1]);
            if (checkSwitchOffset)
            {
                // The first replacement voice is still empty. A second
                // selection must resume at the very same audio position.
                graph.SwitchAudioStream(audioStreamIndexes[0]);
                graph.SwitchAudioStream(audioStreamIndexes[1]);
            }
            auto const switched = graph.QualityMetricsSnapshot();
            std::this_thread::sleep_for(150ms);
            auto const held = graph.QualityMetricsSnapshot();
            bool const stayedPaused = before.VideoPositionTicks > 0 && before.AudioClockTicks > 0 &&
                held.VideoPositionTicks == before.VideoPositionTicks &&
                held.RenderedVideoFrames == before.RenderedVideoFrames &&
                held.AudioClockTicks == switched.AudioClockTicks;
            graph.Resume();

            // A stopped XAudio2 voice still accepts buffers. Require actual playback
            // on the new track, including progress after its first sample.
            auto const advancing = waitForEvidence([&] {
                return graph.QualityMetricsSnapshot().SubmittedAudioFrames > held.SubmittedAudioFrames;
            });
            auto const first = graph.QualityMetricsSnapshot();
            auto const resumed = advancing && waitForEvidence([&] {
                auto const next = graph.QualityMetricsSnapshot();
                return next.AudioClockTicks - first.AudioClockTicks >= 2'000'000 &&
                    next.VideoPositionTicks - first.VideoPositionTicks >= 2'000'000 &&
                    next.RenderedVideoFrames > first.RenderedVideoFrames;
            });
            bool const changed = graph.SelectedAudioStreamIndex() == audioStreamIndexes[1];
            if (checkSwitchOffset)
            {
                auto const tail = graph.QualityMetricsSnapshot();
                std::fprintf(stderr, "switchTail %lld %lld %lld\n", tail.AppliedAudioDelayTicks,
                    tail.AudioClockTicks, tail.VideoPositionTicks);
                if (tail.SeekPrerollDroppedFrames > tail.DroppedVideoFrames)
                {
                    graph.Stop();
                    std::cerr << "Invalid switch drop counters" << std::endl;
                    return 2;
                }
                std::cout << "firstAudioDeltaTicks=" << first.AudioClockTicks - before.AudioClockTicks
                    << " dropped=" << tail.DroppedVideoFrames - tail.SeekPrerollDroppedFrames << " ";
            }
            graph.Stop();
            std::cout << "stayedPaused=" << stayedPaused << " changed=" << changed
                << " resumed=" << resumed << " cacheHit=" << timing.PacketCacheHit << std::endl;
            return stayedPaused && changed && resumed && !playbackFailed ? 0 : 2;
        }

        if (options.Scenario == L"audio-switch")
        {
            if (audioStreamIndexes.size() >= 2)
            {
                audioSwitch.Attempted = true;
                audioSwitch.StreamIndex = audioStreamIndexes[1];
                audioSwitch.PositionBeforeTicks = graph.CurrentPositionTicks();
                audioSwitch.SubmittedFramesBefore = graph.QualityMetricsSnapshot().SubmittedAudioFrames;
                auto const interactionStartedAt = std::chrono::steady_clock::now();
                try
                {
                    auto const switchTiming = graph.SwitchAudioStream(audioSwitch.StreamIndex);
                    audioSwitch.LockWaitDurationMs = switchTiming.LockWaitDurationMs;
                    audioSwitch.ExecutionDurationMs = switchTiming.ExecutionDurationMs;
                    audioSwitch.QuiesceDurationMs = switchTiming.QuiesceDurationMs;
                    audioSwitch.SeekDurationMs = switchTiming.SeekDurationMs;
                    audioSwitch.DecoderOpenDurationMs = switchTiming.DecoderOpenDurationMs;
                    audioSwitch.RendererOpenDurationMs = switchTiming.RendererOpenDurationMs;
                    audioSwitch.PacketCacheHit = switchTiming.PacketCacheHit;
                    audioSwitch.PacketCacheEnabled = switchTiming.PacketCacheEnabled;
                    audioSwitch.PacketCachePacketCount = switchTiming.PacketCachePacketCount;
                    audioSwitch.PacketCacheBytes = switchTiming.PacketCacheBytes;
                    audioSwitch.PacketCacheWindowDurationTicks = switchTiming.PacketCacheWindowDurationTicks;
                    audioSwitch.OperationDurationMs =
                        std::chrono::duration<double, std::milli>(
                            std::chrono::steady_clock::now() - interactionStartedAt).count();
                    auto const recovered = waitForEvidence([&]()
                    {
                        selectedAudioStreamIndex = graph.SelectedAudioStreamIndex();
                        audioSwitch.PositionAfterTicks = graph.CurrentPositionTicks();
                        audioSwitch.SubmittedFramesAfter = graph.QualityMetricsSnapshot().SubmittedAudioFrames;
                        return selectedAudioStreamIndex.has_value() &&
                            selectedAudioStreamIndex.value() == audioSwitch.StreamIndex &&
                            audioSwitch.PositionAfterTicks > audioSwitch.PositionBeforeTicks &&
                            audioSwitch.SubmittedFramesAfter > audioSwitch.SubmittedFramesBefore;
                    });
                    audioSwitch.RecoveryDurationMs =
                        std::chrono::duration<double, std::milli>(
                            std::chrono::steady_clock::now() - interactionStartedAt).count();
                    audioSwitch.Status = recovered ? "completed" : "failed";
                }
                catch (...)
                {
                    audioSwitch.RecoveryDurationMs =
                        std::chrono::duration<double, std::milli>(
                            std::chrono::steady_clock::now() - interactionStartedAt).count();
                    selectedAudioStreamIndex = graph.SelectedAudioStreamIndex();
                    audioSwitch.PositionAfterTicks = graph.CurrentPositionTicks();
                    audioSwitch.SubmittedFramesAfter = graph.QualityMetricsSnapshot().SubmittedAudioFrames;
                    audioSwitch.Status = "failed";
                }
                excludedSampleDuration += std::chrono::steady_clock::now() - interactionStartedAt;
            }
        }

        auto runSubtitleSwitch = [&graph, &waitForEvidence, &excludedSampleDuration, checkSwitchOffset](int32_t streamIndex, bool pauseBeforeSwitch)
        {
            SubtitleSwitchOutcome outcome;
            outcome.Attempted = true;
            outcome.StreamIndex = streamIndex;
            outcome.PausedSwitch = pauseBeforeSwitch;
            outcome.CueCountBefore = graph.SubtitleCueRenderCount();
            outcome.RenderedFramesBefore = graph.QualityMetricsSnapshot().RenderedVideoFrames;
            auto const interactionStartedAt = std::chrono::steady_clock::now();
            auto resumeAfterFailure = false;
            try
            {
                if (pauseBeforeSwitch)
                {
                    graph.Pause();
                    resumeAfterFailure = true;
                    if (checkSwitchOffset)
                        std::fprintf(stderr, "switchPaused %lld\n", graph.QualityMetricsSnapshot().AudioClockTicks);
                }

                auto const switchTiming = graph.SwitchSubtitleStream(streamIndex);
                outcome.LockWaitDurationMs = switchTiming.LockWaitDurationMs;
                outcome.ExecutionDurationMs = switchTiming.ExecutionDurationMs;
                outcome.QuiesceDurationMs = switchTiming.QuiesceDurationMs;
                outcome.SeekDurationMs = switchTiming.SeekDurationMs;
                outcome.DecoderOpenDurationMs = switchTiming.DecoderOpenDurationMs;
                outcome.RendererOpenDurationMs = switchTiming.RendererOpenDurationMs;
                outcome.PacketCacheHit = switchTiming.PacketCacheHit;
                outcome.PacketCacheEnabled = switchTiming.PacketCacheEnabled;
                outcome.PacketCachePacketCount = switchTiming.PacketCachePacketCount;
                outcome.PacketCacheBytes = switchTiming.PacketCacheBytes;
                outcome.PacketCacheWindowDurationTicks = switchTiming.PacketCacheWindowDurationTicks;
                outcome.OperationDurationMs =
                    std::chrono::duration<double, std::milli>(
                        std::chrono::steady_clock::now() - interactionStartedAt).count();
                outcome.SelectedStreamIndex = graph.SelectedSubtitleStreamIndex().value_or(-1);
                if (pauseBeforeSwitch)
                {
                    outcome.PausedPositionBeforeTicks = graph.CurrentPositionTicks();
                    if (checkSwitchOffset)
                        std::fprintf(stderr, "switchDrawn %lld\n", graph.QualityMetricsSnapshot().AudioClockTicks);
                    std::this_thread::sleep_for(100ms);
                    outcome.PausedPositionAfterTicks = graph.CurrentPositionTicks();
                    outcome.PositionBeforeResumeTicks = outcome.PausedPositionAfterTicks;
                    graph.Resume();
                    resumeAfterFailure = false;
                }
                else
                {
                    outcome.PositionBeforeResumeTicks = graph.CurrentPositionTicks();
                }

                auto const playbackRecovered = waitForEvidence([&]()
                {
                    outcome.SelectedStreamIndex = graph.SelectedSubtitleStreamIndex().value_or(-1);
                    outcome.PositionAfterResumeTicks = graph.CurrentPositionTicks();
                    outcome.RenderedFramesAfter = graph.QualityMetricsSnapshot().RenderedVideoFrames;
                    auto const pauseAndResumeObserved = !pauseBeforeSwitch ||
                        (outcome.PausedPositionAfterTicks == outcome.PausedPositionBeforeTicks &&
                            outcome.PositionAfterResumeTicks > outcome.PositionBeforeResumeTicks);
                    return outcome.SelectedStreamIndex == outcome.StreamIndex &&
                        outcome.RenderedFramesAfter > outcome.RenderedFramesBefore &&
                        pauseAndResumeObserved;
                });
                outcome.RecoveryDurationMs =
                    std::chrono::duration<double, std::milli>(
                        std::chrono::steady_clock::now() - interactionStartedAt).count();
                auto const cueRendered = playbackRecovered && waitForEvidence([&]()
                {
                    outcome.CueCountAfter = graph.SubtitleCueRenderCount();
                    return outcome.CueCountAfter > outcome.CueCountBefore;
                });
                outcome.CueRenderDurationMs =
                    std::chrono::duration<double, std::milli>(
                        std::chrono::steady_clock::now() - interactionStartedAt).count();
                outcome.Status = playbackRecovered && cueRendered ? "completed" : "failed";
            }
            catch (...)
            {
                outcome.RecoveryDurationMs =
                    std::chrono::duration<double, std::milli>(
                        std::chrono::steady_clock::now() - interactionStartedAt).count();
                outcome.CueRenderDurationMs = outcome.RecoveryDurationMs;
                outcome.SelectedStreamIndex = graph.SelectedSubtitleStreamIndex().value_or(-1);
                outcome.CueCountAfter = graph.SubtitleCueRenderCount();
                outcome.RenderedFramesAfter = graph.QualityMetricsSnapshot().RenderedVideoFrames;
                outcome.Status = "failed";
                if (resumeAfterFailure)
                {
                    graph.Resume();
                }
            }

            excludedSampleDuration += std::chrono::steady_clock::now() - interactionStartedAt;

            return outcome;
        };

        if (options.Scenario == L"subtitle-switch" && subtitleSwitchStreamIndex.has_value())
        {
            subtitleSwitch1 = runSubtitleSwitch(subtitleSwitchStreamIndex.value(), true);
        }

        if (options.Scenario == L"audio-switch" || options.Scenario == L"subtitle-switch")
        {
            playbackSnapshot = graph.QualityMetricsSnapshot();
            ReportStage("interaction-sample-captured");
        }

        auto seekCallCompleted = false;
        auto seekPresentationBefore = graph.SeekPresentationSnapshot();
        auto seekGeneration = seekPresentationBefore.Generation;
        if (options.Scenario == L"timeline")
        {
            ReportStage("seek-started");
            seek.Attempted = true;
            seek.ResetRuntimeMetrics = true;
            seek.PreSeekRenderedVideoFrames = playbackSnapshot.RenderedVideoFrames;
            seek.PreSeekDroppedVideoFrames = playbackSnapshot.DroppedVideoFrames;
            seek.PreSeekPrerollDroppedFrames = playbackSnapshot.SeekPrerollDroppedFrames;
            auto const seekStartedAt = std::chrono::steady_clock::now();
            try
            {
                graph.Seek(seek.TargetPositionTicks);
                auto const seekCompletedAt = std::chrono::steady_clock::now();
                seek.OperationDurationMs =
                    std::chrono::duration<double, std::milli>(
                        seekCompletedAt - seekStartedAt).count();
                auto seekPresentation = graph.SeekPresentationSnapshot();
                seek.ActualPositionTicks = seekPresentation.ActualPositionTicks;
                seekGeneration = seekPresentation.Generation;
                seekCallCompleted = seekPresentation.Generation > seekPresentationBefore.Generation;
                if (seekCallCompleted)
                {
                    auto const firstFramePresented = waitForEvidence([&]()
                    {
                        auto currentPresentation = graph.SeekPresentationSnapshot();
                        if (currentPresentation.Generation != seekGeneration)
                        {
                            return false;
                        }

                        seek.ActualPositionTicks = currentPresentation.ActualPositionTicks;
                        return seek.ActualPositionTicks.has_value();
                    });
                    if (firstFramePresented)
                    {
                        seek.RecoveryDurationMs =
                            std::chrono::duration<double, std::milli>(
                                std::chrono::steady_clock::now() - seekStartedAt).count();
                    }
                }
            }
            catch (...)
            {
                seek.OperationDurationMs =
                    std::chrono::duration<double, std::milli>(
                        std::chrono::steady_clock::now() - seekStartedAt).count();
            }

            auto seekReplay = graph.LastSeekReplaySnapshot();
            seek.Timing = graph.LastSeekTimingSnapshot();
            seek.PreviousPositionTicks = seekReplay.PreviousPositionTicks;
            seek.CacheLimits = seekReplay.Limits;
            seek.PacketCacheEnabled = seekReplay.Enabled;
            seek.PacketCacheHit = seekReplay.Hit;
            seek.PacketCachePacketCount = seekReplay.PacketCount;
            seek.PacketCacheBytes = seekReplay.Bytes;
            seek.PacketCacheWindowDurationTicks = seekReplay.WindowDurationTicks;
            seek.FallbackReason = seekReplay.FallbackReason;

            std::this_thread::sleep_for(sampleWindow - halfWindow);

            auto finalSeekPresentation = graph.SeekPresentationSnapshot();
            if (seekCallCompleted && finalSeekPresentation.Generation == seekGeneration)
            {
                seek.ActualPositionTicks = finalSeekPresentation.ActualPositionTicks;
            }

            auto postSeekPlaybackSnapshot = graph.QualityMetricsSnapshot();
            seek.PostSeekPlaybackPositionTicks = postSeekPlaybackSnapshot.VideoPositionTicks;
            seek.Status = seekCallCompleted && seek.ActualPositionTicks.has_value() &&
                seek.PostSeekPlaybackPositionTicks > seek.ActualPositionTicks.value()
                    ? "completed"
                    : "failed";
            ReportStage("seek-completed");
        }

        if (!endOfStreamAttempted)
        {
            auto const elapsed =
                std::chrono::steady_clock::now() - sampleStartedAt - excludedSampleDuration;
            if (elapsed < sampleWindow)
            {
                std::this_thread::sleep_for(sampleWindow - elapsed);
            }
        }
        auto const observedSampleWallClockDurationMs =
            std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - sampleStartedAt -
                excludedSampleDuration).count();
        auto displayRefreshRateHz = source
            ? HdrDisplayRefreshRatePolicy::SelectSoftwareOnlyRefreshRateSnapshot(source->FrameRate)
            : 0.0;
        auto subtitleCueRenderCount = graph.SubtitleCueRenderCount();
        auto selectedSubtitleStreamIndex = graph.SelectedSubtitleStreamIndex();
        auto timeline = graph.TimelineSnapshot();
        playbackSnapshot = graph.QualityMetricsSnapshot();
        if (checkSwitchOffset)
            std::fprintf(stderr, "switchTail %lld %lld %lld\n", playbackSnapshot.AppliedAudioDelayTicks,
                playbackSnapshot.AudioClockTicks, playbackSnapshot.VideoPositionTicks);
        auto const pqActive = resources.SwapChainColorSpace() == DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020;
        ReportStage("graph-stop-started");
        graph.Stop();
        ReportStage("graph-stop-completed");
        if (options.MeasureQueue) PresentationWindow::MeasureQueue(resources);

        std::cout << "decodedVideoFrames=" << playbackSnapshot.DecodedVideoFrames
            << " hardwareDecodedVideoFrames=" << playbackSnapshot.HardwareDecodedVideoFrames
            << " softwareDecodedVideoFrames=" << playbackSnapshot.SoftwareDecodedVideoFrames
            << " renderedVideoFrames=" << playbackSnapshot.RenderedVideoFrames
            << " renderPasses=" << playbackSnapshot.RenderPasses
            << " submittedAudioFrames=" << playbackSnapshot.SubmittedAudioFrames
            << " queuedAudioBuffers=" << playbackSnapshot.QueuedAudioBuffers
            << " droppedVideoFrames=" << playbackSnapshot.DroppedVideoFrames
            << " seekPrerollDroppedFrames=" << playbackSnapshot.SeekPrerollDroppedFrames
            << " videoAheadWaitCount=" << playbackSnapshot.VideoAheadWaitCount
            << " audioAheadWaitCount=" << playbackSnapshot.AudioAheadWaitCount
            << " videoClockWaitCount=" << playbackSnapshot.VideoClockWaitCount
            << " videoStarvedPasses=" << playbackSnapshot.VideoStarvedPasses
            << " audioStarvedPasses=" << playbackSnapshot.AudioStarvedPasses
            << " audioClockTicks=" << playbackSnapshot.AudioClockTicks
            << " videoPositionTicks=" << playbackSnapshot.VideoPositionTicks
            << " readErrorCount=" << playbackSnapshot.ReadErrorCount
            << " readRetryCount=" << playbackSnapshot.ReadRetryCount
            << " readRecoveryCount=" << playbackSnapshot.ReadRecoveryCount
            << " maxConsecutiveReadErrors=" << playbackSnapshot.MaxConsecutiveReadErrors
            << " lastReadErrorCode=" << playbackSnapshot.LastReadErrorCode
            << " fatalReadErrorCode=" << playbackSnapshot.FatalReadErrorCode
            << " lastReadRecoveryDurationMs=" << playbackSnapshot.LastReadRecoveryDurationMs
            << " audioSwitchAttempted=" << (audioSwitch.Attempted ? 1 : 0)
            << " audioSwitchStatus=" << audioSwitch.Status
            << " audioSwitchStreamIndex=" << audioSwitch.StreamIndex
            << " audioSwitchPositionBeforeTicks=" << audioSwitch.PositionBeforeTicks
            << " audioSwitchPositionAfterTicks=" << audioSwitch.PositionAfterTicks
            << " audioSwitchSubmittedFramesBefore=" << audioSwitch.SubmittedFramesBefore
            << " audioSwitchSubmittedFramesAfter=" << audioSwitch.SubmittedFramesAfter
            << " audioSwitchOperationDurationMs=" << audioSwitch.OperationDurationMs
            << " audioSwitchLockWaitDurationMs=" << audioSwitch.LockWaitDurationMs
            << " audioSwitchExecutionDurationMs=" << audioSwitch.ExecutionDurationMs
            << " audioSwitchQuiesceDurationMs=" << audioSwitch.QuiesceDurationMs
            << " audioSwitchSeekDurationMs=" << audioSwitch.SeekDurationMs
            << " audioSwitchDecoderOpenDurationMs=" << audioSwitch.DecoderOpenDurationMs
            << " audioSwitchRendererOpenDurationMs=" << audioSwitch.RendererOpenDurationMs
            << " audioSwitchPacketCacheHit=" << (audioSwitch.PacketCacheHit ? 1 : 0)
            << " audioSwitchPacketCacheEnabled=" << (audioSwitch.PacketCacheEnabled ? 1 : 0)
            << " audioSwitchPacketCachePacketCount=" << audioSwitch.PacketCachePacketCount
            << " audioSwitchPacketCacheBytes=" << audioSwitch.PacketCacheBytes
            << " audioSwitchPacketCacheWindowDurationTicks=" << audioSwitch.PacketCacheWindowDurationTicks
            << " audioSwitchRecoveryDurationMs=" << audioSwitch.RecoveryDurationMs
            << " subtitleSwitch1Attempted=" << (subtitleSwitch1.Attempted ? 1 : 0)
            << " subtitleSwitch1Status=" << subtitleSwitch1.Status
            << " subtitleSwitch1StreamIndex=" << subtitleSwitch1.StreamIndex
            << " subtitleSwitch1CueCountBefore=" << subtitleSwitch1.CueCountBefore
            << " subtitleSwitch1CueCountAfter=" << subtitleSwitch1.CueCountAfter
            << " subtitleSwitch1PausedSwitch=" << (subtitleSwitch1.PausedSwitch ? 1 : 0)
            << " subtitleSwitch1SelectedStreamIndex=" << subtitleSwitch1.SelectedStreamIndex
            << " subtitleSwitch1PausedPositionBeforeTicks=" << subtitleSwitch1.PausedPositionBeforeTicks
            << " subtitleSwitch1PausedPositionAfterTicks=" << subtitleSwitch1.PausedPositionAfterTicks
            << " subtitleSwitch1PositionBeforeResumeTicks=" << subtitleSwitch1.PositionBeforeResumeTicks
            << " subtitleSwitch1PositionAfterResumeTicks=" << subtitleSwitch1.PositionAfterResumeTicks
            << " subtitleSwitch1OperationDurationMs=" << subtitleSwitch1.OperationDurationMs
            << " subtitleSwitch1LockWaitDurationMs=" << subtitleSwitch1.LockWaitDurationMs
            << " subtitleSwitch1ExecutionDurationMs=" << subtitleSwitch1.ExecutionDurationMs
            << " subtitleSwitch1QuiesceDurationMs=" << subtitleSwitch1.QuiesceDurationMs
            << " subtitleSwitch1SeekDurationMs=" << subtitleSwitch1.SeekDurationMs
            << " subtitleSwitch1DecoderOpenDurationMs=" << subtitleSwitch1.DecoderOpenDurationMs
            << " subtitleSwitch1RendererOpenDurationMs=" << subtitleSwitch1.RendererOpenDurationMs
            << " subtitleSwitch1PacketCacheHit=" << (subtitleSwitch1.PacketCacheHit ? 1 : 0)
            << " subtitleSwitch1PacketCacheEnabled=" << (subtitleSwitch1.PacketCacheEnabled ? 1 : 0)
            << " subtitleSwitch1PacketCachePacketCount=" << subtitleSwitch1.PacketCachePacketCount
            << " subtitleSwitch1PacketCacheBytes=" << subtitleSwitch1.PacketCacheBytes
            << " subtitleSwitch1PacketCacheWindowDurationTicks=" << subtitleSwitch1.PacketCacheWindowDurationTicks
            << " subtitleSwitch1RecoveryDurationMs=" << subtitleSwitch1.RecoveryDurationMs
            << " subtitleSwitch1CueRenderDurationMs=" << subtitleSwitch1.CueRenderDurationMs
            << " subtitleSwitch1RenderedFramesBefore=" << subtitleSwitch1.RenderedFramesBefore
            << " subtitleSwitch1RenderedFramesAfter=" << subtitleSwitch1.RenderedFramesAfter
            << " subtitleSwitch2Attempted=" << (subtitleSwitch2.Attempted ? 1 : 0)
            << " subtitleSwitch2Status=" << subtitleSwitch2.Status
            << " subtitleSwitch2StreamIndex=" << subtitleSwitch2.StreamIndex
            << " subtitleSwitch2CueCountBefore=" << subtitleSwitch2.CueCountBefore
            << " subtitleSwitch2CueCountAfter=" << subtitleSwitch2.CueCountAfter
            << " subtitleSwitch2PausedSwitch=" << (subtitleSwitch2.PausedSwitch ? 1 : 0)
            << " subtitleSwitch2SelectedStreamIndex=" << subtitleSwitch2.SelectedStreamIndex
            << " subtitleSwitch2PausedPositionBeforeTicks=" << subtitleSwitch2.PausedPositionBeforeTicks
            << " subtitleSwitch2PausedPositionAfterTicks=" << subtitleSwitch2.PausedPositionAfterTicks
            << " subtitleSwitch2PositionBeforeResumeTicks=" << subtitleSwitch2.PositionBeforeResumeTicks
            << " subtitleSwitch2PositionAfterResumeTicks=" << subtitleSwitch2.PositionAfterResumeTicks
            << " subtitleSwitch2OperationDurationMs=" << subtitleSwitch2.OperationDurationMs
            << " subtitleSwitch2LockWaitDurationMs=" << subtitleSwitch2.LockWaitDurationMs
            << " subtitleSwitch2ExecutionDurationMs=" << subtitleSwitch2.ExecutionDurationMs
            << " subtitleSwitch2QuiesceDurationMs=" << subtitleSwitch2.QuiesceDurationMs
            << " subtitleSwitch2SeekDurationMs=" << subtitleSwitch2.SeekDurationMs
            << " subtitleSwitch2DecoderOpenDurationMs=" << subtitleSwitch2.DecoderOpenDurationMs
            << " subtitleSwitch2RendererOpenDurationMs=" << subtitleSwitch2.RendererOpenDurationMs
            << " subtitleSwitch2PacketCacheHit=" << (subtitleSwitch2.PacketCacheHit ? 1 : 0)
            << " subtitleSwitch2PacketCacheEnabled=" << (subtitleSwitch2.PacketCacheEnabled ? 1 : 0)
            << " subtitleSwitch2PacketCachePacketCount=" << subtitleSwitch2.PacketCachePacketCount
            << " subtitleSwitch2PacketCacheBytes=" << subtitleSwitch2.PacketCacheBytes
            << " subtitleSwitch2PacketCacheWindowDurationTicks=" << subtitleSwitch2.PacketCacheWindowDurationTicks
            << " subtitleSwitch2RecoveryDurationMs=" << subtitleSwitch2.RecoveryDurationMs
            << " subtitleSwitch2CueRenderDurationMs=" << subtitleSwitch2.CueRenderDurationMs
            << " subtitleSwitch2RenderedFramesBefore=" << subtitleSwitch2.RenderedFramesBefore
            << " subtitleSwitch2RenderedFramesAfter=" << subtitleSwitch2.RenderedFramesAfter
            << " subtitleOffAttempted=" << (subtitleOff.Attempted ? 1 : 0)
            << " subtitleOffStatus=" << subtitleOff.Status
            << " subtitleOffSelectedStreamIndex=" << subtitleOff.SelectedStreamIndex
            << " seekAttempted=" << (seek.Attempted ? 1 : 0)
            << " seekStatus=" << seek.Status
            << " seekTargetPositionTicks=" << seek.TargetPositionTicks
            << " seekDemuxTargetTicks=" <<
                (seek.PacketCacheHit ? -1 : timeline.LastSeekDemuxTargetTicks)
            << " seekActualPositionTicks=" << seek.ActualPositionTicks.value_or(-1)
            << " seekOperationDurationMs=" << seek.OperationDurationMs
            << " seekRecoveryDurationMs=" << seek.RecoveryDurationMs
            << " seekLockWaitDurationMs=" << seek.Timing.LockWaitDurationMs
            << " seekExecutionDurationMs=" << seek.Timing.ExecutionDurationMs
            << " seekQuiesceDurationMs=" << seek.Timing.QuiesceDurationMs
            << " seekReplayPreparationDurationMs=" << seek.Timing.ReplayPreparationDurationMs
            << " seekStateResetDurationMs=" << seek.Timing.StateResetDurationMs
            << " seekMediaRepositionDurationMs=" << seek.Timing.MediaRepositionDurationMs
            << " seekDependentDecoderFlushDurationMs=" << seek.Timing.DependentDecoderFlushDurationMs
            << " seekPrerollRenderDurationMs=" << seek.Timing.PrerollRenderDurationMs
            << " seekWorkerRestartDurationMs=" << seek.Timing.WorkerRestartDurationMs
            << " preSeekPositionTicks=" << seek.PreviousPositionTicks
            << " seekPacketCacheMaxBytes=" << seek.CacheLimits.MaxBytes
            << " seekPacketCacheMaxPackets=" << seek.CacheLimits.MaxPackets
            << " seekPacketCacheMaxDurationTicks=" << seek.CacheLimits.MaxDurationTicks
            << " seekPacketCacheEnabled=" << (seek.PacketCacheEnabled ? 1 : 0)
            << " seekPacketCacheHit=" << (seek.PacketCacheHit ? 1 : 0)
            << " seekPacketCachePacketCount=" << seek.PacketCachePacketCount
            << " seekPacketCacheBytes=" << seek.PacketCacheBytes
            << " seekPacketCacheWindowDurationTicks=" << seek.PacketCacheWindowDurationTicks
            << " seekFallbackReason=" << (seek.FallbackReason.empty() ? "none" : seek.FallbackReason)
            << " postSeekPlaybackPositionTicks=" << seek.PostSeekPlaybackPositionTicks
            << " postSeekAdvanced=" << (seek.ActualPositionTicks.has_value() &&
                seek.PostSeekPlaybackPositionTicks > seek.ActualPositionTicks.value() ? 1 : 0)
            << " seekResetRuntimeMetrics=" << (seek.ResetRuntimeMetrics ? 1 : 0)
            << " preSeekRenderedVideoFrames=" << seek.PreSeekRenderedVideoFrames
            << " preSeekDroppedVideoFrames=" << seek.PreSeekDroppedVideoFrames
            << " preSeekPrerollDroppedFrames=" << seek.PreSeekPrerollDroppedFrames
            << " nativeGraphOpenDurationMs=" << playbackSnapshot.NativeGraphOpenDurationMs
            << " ffmpegOpenInputDurationMs=" << playbackSnapshot.FfmpegOpenInputDurationMs
            << " ffmpegStreamInfoDurationMs=" << playbackSnapshot.FfmpegStreamInfoDurationMs
            << " nativeStartupSeekDurationMs=" << playbackSnapshot.NativeStartupSeekDurationMs
            << " ffmpegOpenInputBytesRead=" << playbackSnapshot.FfmpegOpenInputBytesRead
            << " ffmpegStreamInfoBytesRead=" << playbackSnapshot.FfmpegStreamInfoBytesRead
            << " nativeStartupSeekBytesRead=" << playbackSnapshot.NativeStartupSeekBytesRead
            << " nativeFirstFrameTransportBytesRead=" << playbackSnapshot.NativeFirstFrameTransportBytesRead
            << " startupTransportProvider=" << playbackSnapshot.StartupTransportProvider
            << " startupTransportCallEvidenceAvailable=" << (playbackSnapshot.StartupTransportCallEvidenceAvailable ? 1 : 0)
            << " ffmpegOpenInputTransportProvider=" << playbackSnapshot.FfmpegOpenInputTransportCalls.Provider
            << " ffmpegOpenInputTransportCallEvidenceAvailable=" << (playbackSnapshot.FfmpegOpenInputTransportCalls.EvidenceAvailable ? 1 : 0)
            << " ffmpegOpenInputTransportReadCalls=" << playbackSnapshot.FfmpegOpenInputTransportCalls.ReadCalls
            << " ffmpegOpenInputTransportSeekCalls=" << playbackSnapshot.FfmpegOpenInputTransportCalls.SeekCalls
            << " ffmpegOpenInputTransportReadWaitMs=" << playbackSnapshot.FfmpegOpenInputTransportCalls.ReadWaitMs
            << " ffmpegOpenInputTransportSeekWaitMs=" << playbackSnapshot.FfmpegOpenInputTransportCalls.SeekWaitMs
            << " ffmpegOpenInputTransportSeekDistanceBytes=" << playbackSnapshot.FfmpegOpenInputTransportCalls.SeekDistanceBytes
            << " ffmpegOpenInputTransportSizeQueryCalls=" << playbackSnapshot.FfmpegOpenInputTransportCalls.SizeQueryCalls
            << " ffmpegOpenInputTransportDataSeekCalls=" << playbackSnapshot.FfmpegOpenInputTransportCalls.DataSeekCalls
            << " ffmpegOpenInputTransportForwardDataSeekCalls=" << playbackSnapshot.FfmpegOpenInputTransportCalls.ForwardDataSeekCalls
            << " ffmpegOpenInputTransportBackwardDataSeekCalls=" << playbackSnapshot.FfmpegOpenInputTransportCalls.BackwardDataSeekCalls
            << " ffmpegOpenInputTransportNoOpDataSeekCalls=" << playbackSnapshot.FfmpegOpenInputTransportCalls.NoOpDataSeekCalls
            << " ffmpegOpenInputTransportSizeQueryWaitMs=" << playbackSnapshot.FfmpegOpenInputTransportCalls.SizeQueryWaitMs
            << " ffmpegOpenInputTransportDataSeekWaitMs=" << playbackSnapshot.FfmpegOpenInputTransportCalls.DataSeekWaitMs
            << " ffmpegOpenInputTransportForwardDataSeekWaitMs=" << playbackSnapshot.FfmpegOpenInputTransportCalls.ForwardDataSeekWaitMs
            << " ffmpegOpenInputTransportBackwardDataSeekWaitMs=" << playbackSnapshot.FfmpegOpenInputTransportCalls.BackwardDataSeekWaitMs
            << " ffmpegOpenInputTransportNoOpDataSeekWaitMs=" << playbackSnapshot.FfmpegOpenInputTransportCalls.NoOpDataSeekWaitMs
            << " ffmpegOpenInputTransportDataSeekDistanceBytes=" << playbackSnapshot.FfmpegOpenInputTransportCalls.DataSeekDistanceBytes
            << " ffmpegOpenInputTransportForwardDataSeekDistanceBytes=" << playbackSnapshot.FfmpegOpenInputTransportCalls.ForwardDataSeekDistanceBytes
            << " ffmpegOpenInputTransportBackwardDataSeekDistanceBytes=" << playbackSnapshot.FfmpegOpenInputTransportCalls.BackwardDataSeekDistanceBytes
            << " ffmpegStreamInfoTransportProvider=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.Provider
            << " ffmpegStreamInfoTransportCallEvidenceAvailable=" << (playbackSnapshot.FfmpegStreamInfoTransportCalls.EvidenceAvailable ? 1 : 0)
            << " ffmpegStreamInfoTransportReadCalls=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.ReadCalls
            << " ffmpegStreamInfoTransportSeekCalls=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.SeekCalls
            << " ffmpegStreamInfoTransportReadWaitMs=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.ReadWaitMs
            << " ffmpegStreamInfoTransportSeekWaitMs=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.SeekWaitMs
            << " ffmpegStreamInfoTransportSeekDistanceBytes=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.SeekDistanceBytes
            << " ffmpegStreamInfoTransportSizeQueryCalls=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.SizeQueryCalls
            << " ffmpegStreamInfoTransportDataSeekCalls=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.DataSeekCalls
            << " ffmpegStreamInfoTransportForwardDataSeekCalls=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.ForwardDataSeekCalls
            << " ffmpegStreamInfoTransportBackwardDataSeekCalls=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.BackwardDataSeekCalls
            << " ffmpegStreamInfoTransportNoOpDataSeekCalls=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.NoOpDataSeekCalls
            << " ffmpegStreamInfoTransportSizeQueryWaitMs=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.SizeQueryWaitMs
            << " ffmpegStreamInfoTransportDataSeekWaitMs=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.DataSeekWaitMs
            << " ffmpegStreamInfoTransportForwardDataSeekWaitMs=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.ForwardDataSeekWaitMs
            << " ffmpegStreamInfoTransportBackwardDataSeekWaitMs=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.BackwardDataSeekWaitMs
            << " ffmpegStreamInfoTransportNoOpDataSeekWaitMs=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.NoOpDataSeekWaitMs
            << " ffmpegStreamInfoTransportDataSeekDistanceBytes=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.DataSeekDistanceBytes
            << " ffmpegStreamInfoTransportForwardDataSeekDistanceBytes=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.ForwardDataSeekDistanceBytes
            << " ffmpegStreamInfoTransportBackwardDataSeekDistanceBytes=" << playbackSnapshot.FfmpegStreamInfoTransportCalls.BackwardDataSeekDistanceBytes
            << " nativeStartupSeekTransportProvider=" << playbackSnapshot.NativeStartupSeekTransportCalls.Provider
            << " nativeStartupSeekTransportCallEvidenceAvailable=" << (playbackSnapshot.NativeStartupSeekTransportCalls.EvidenceAvailable ? 1 : 0)
            << " nativeStartupSeekTransportReadCalls=" << playbackSnapshot.NativeStartupSeekTransportCalls.ReadCalls
            << " nativeStartupSeekTransportSeekCalls=" << playbackSnapshot.NativeStartupSeekTransportCalls.SeekCalls
            << " nativeStartupSeekTransportReadWaitMs=" << playbackSnapshot.NativeStartupSeekTransportCalls.ReadWaitMs
            << " nativeStartupSeekTransportSeekWaitMs=" << playbackSnapshot.NativeStartupSeekTransportCalls.SeekWaitMs
            << " nativeStartupSeekTransportSeekDistanceBytes=" << playbackSnapshot.NativeStartupSeekTransportCalls.SeekDistanceBytes
            << " nativeFirstFrameTransportProvider=" << playbackSnapshot.NativeFirstFrameTransportCalls.Provider
            << " nativeFirstFrameTransportCallEvidenceAvailable=" << (playbackSnapshot.NativeFirstFrameTransportCalls.EvidenceAvailable ? 1 : 0)
            << " nativeFirstFrameTransportReadCalls=" << playbackSnapshot.NativeFirstFrameTransportCalls.ReadCalls
            << " nativeFirstFrameTransportSeekCalls=" << playbackSnapshot.NativeFirstFrameTransportCalls.SeekCalls
            << " nativeFirstFrameTransportReadWaitMs=" << playbackSnapshot.NativeFirstFrameTransportCalls.ReadWaitMs
            << " nativeFirstFrameTransportSeekWaitMs=" << playbackSnapshot.NativeFirstFrameTransportCalls.SeekWaitMs
            << " nativeFirstFrameTransportSeekDistanceBytes=" << playbackSnapshot.NativeFirstFrameTransportCalls.SeekDistanceBytes
            << " nativeFirstFrameDurationMs=" << playbackSnapshot.NativeFirstFrameDurationMs
            << " nativeFirstFrameDemuxReadDurationMs=" << playbackSnapshot.NativeFirstFrameDemuxReadDurationMs
            << " nativeFirstFramePresentDurationMs=" << playbackSnapshot.NativeFirstFramePresentDurationMs
            << " nativeFirstFrameDemuxPacketCount=" << playbackSnapshot.NativeFirstFrameDemuxPacketCount
            << " nativeFirstFrameDemuxBytes=" << playbackSnapshot.NativeFirstFrameDemuxBytes
            << " playbackDemuxReadDurationMs=" << playbackSnapshot.PlaybackDemuxReadDurationMs
            << " playbackDemuxPacketCount=" << playbackSnapshot.PlaybackDemuxPacketCount
            << " playbackDemuxBytes=" << playbackSnapshot.PlaybackDemuxBytes
            << " playbackTransportProvider=" << playbackSnapshot.PlaybackTransportCalls.Provider
            << " playbackTransportCallEvidenceAvailable=" << (playbackSnapshot.PlaybackTransportCalls.EvidenceAvailable ? 1 : 0)
            << " playbackTransportReadCalls=" << playbackSnapshot.PlaybackTransportCalls.ReadCalls
            << " playbackTransportSeekCalls=" << playbackSnapshot.PlaybackTransportCalls.SeekCalls
            << " playbackTransportReadWaitMs=" << playbackSnapshot.PlaybackTransportCalls.ReadWaitMs
            << " playbackTransportSeekWaitMs=" << playbackSnapshot.PlaybackTransportCalls.SeekWaitMs
            << " playbackTransportSeekDistanceBytes=" << playbackSnapshot.PlaybackTransportCalls.SeekDistanceBytes
            << " renderIntervalMsP05=" << playbackSnapshot.RenderIntervalMsP05
            << " renderIntervalMsP50=" << playbackSnapshot.RenderIntervalMsP50
            << " renderIntervalMsP95=" << playbackSnapshot.RenderIntervalMsP95
            << " renderIntervalMsP99=" << playbackSnapshot.RenderIntervalMsP99
            << " minFrameGapMs=" << playbackSnapshot.MinFrameGapMs
            << " maxFrameGapMs=" << playbackSnapshot.MaxFrameGapMs
            << " renderIntervalSampleCount=" << playbackSnapshot.RenderIntervalSampleCount
            << " renderIntervalOverExpected2MsCount=" << playbackSnapshot.RenderIntervalOverExpected2MsCount
            << " renderIntervalOverExpected4MsCount=" << playbackSnapshot.RenderIntervalOverExpected4MsCount
            << " renderIntervalUnderExpected2MsCount=" << playbackSnapshot.RenderIntervalUnderExpected2MsCount
            << " renderIntervalUnderExpected4MsCount=" << playbackSnapshot.RenderIntervalUnderExpected4MsCount
            << " renderIntervalAfterAudioAheadWaitSampleCount=" << playbackSnapshot.RenderIntervalAfterAudioAheadWaitSampleCount
            << " renderIntervalAfterAudioAheadWaitMsP95=" << playbackSnapshot.RenderIntervalAfterAudioAheadWaitMsP95
            << " renderIntervalAfterAudioAheadWaitMsP99=" << playbackSnapshot.RenderIntervalAfterAudioAheadWaitMsP99
            << " renderIntervalAfterAudioAheadWaitMsMax=" << playbackSnapshot.RenderIntervalAfterAudioAheadWaitMsMax
            << " audioAheadWaitEndToPresentSampleCount=" << playbackSnapshot.AudioAheadWaitEndToPresentSampleCount
            << " audioAheadWaitEndToPresentMsP50=" << playbackSnapshot.AudioAheadWaitEndToPresentMsP50
            << " audioAheadWaitEndToPresentMsP95=" << playbackSnapshot.AudioAheadWaitEndToPresentMsP95
            << " audioAheadWaitEndToPresentMsP99=" << playbackSnapshot.AudioAheadWaitEndToPresentMsP99
            << " audioAheadWaitEndToPresentMsMax=" << playbackSnapshot.AudioAheadWaitEndToPresentMsMax
            << " renderIntervalAfterNonAudioWaitSampleCount=" << playbackSnapshot.RenderIntervalAfterNonAudioWaitSampleCount
            << " renderIntervalAfterNonAudioWaitMsP95=" << playbackSnapshot.RenderIntervalAfterNonAudioWaitMsP95
            << " renderIntervalAfterNonAudioWaitMsP99=" << playbackSnapshot.RenderIntervalAfterNonAudioWaitMsP99
            << " renderIntervalAfterNonAudioWaitMsMax=" << playbackSnapshot.RenderIntervalAfterNonAudioWaitMsMax
            << " presentDurationMsP50=" << playbackSnapshot.PresentDurationMsP50
            << " presentDurationMsP95=" << playbackSnapshot.PresentDurationMsP95
            << " presentDurationMsP99=" << playbackSnapshot.PresentDurationMsP99
            << " presentDurationMsMax=" << playbackSnapshot.PresentDurationMsMax
            << " videoDecodeDurationMsP50=" << playbackSnapshot.VideoDecodeDurationMsP50
            << " videoDecodeDurationMsP95=" << playbackSnapshot.VideoDecodeDurationMsP95
            << " videoDecodeDurationMsP99=" << playbackSnapshot.VideoDecodeDurationMsP99
            << " videoDecodeDurationMsMax=" << playbackSnapshot.VideoDecodeDurationMsMax
            << " videoDecodeDeviceMode=" << playbackSnapshot.VideoDecodeDeviceMode
            << " videoDecodeSynchronizationMode=" << playbackSnapshot.VideoDecodeSynchronizationMode
            << " videoDecodeWorkerActive=" << (playbackSnapshot.VideoDecodeWorkerActive ? 1 : 0)
            << " videoDecodeQueueCapacity=" << playbackSnapshot.VideoDecodeQueueCapacity
            << " videoDecodeQueueMaxDepth=" << playbackSnapshot.VideoDecodeQueueMaxDepth
            << " videoDecodeQueueProducerWaitCount=" << playbackSnapshot.VideoDecodeQueueProducerWaitCount
            << " videoDecoderSendPacketEagainCount=" << playbackSnapshot.VideoDecoderSendPacketEagainCount
            << " videoDecoderDoubleEagainRetryCount=" << playbackSnapshot.VideoDecoderDoubleEagainRetryCount
            << " videoDecoderDoubleEagainRecoveryCount=" << playbackSnapshot.VideoDecoderDoubleEagainRecoveryCount
            << " videoDecoderDoubleEagainExhaustedCount=" << playbackSnapshot.VideoDecoderDoubleEagainExhaustedCount
            << " videoDecodePacketReadDurationMsP50=" << playbackSnapshot.VideoDecodePacketReadDurationMsP50
            << " videoDecodePacketReadDurationMsP95=" << playbackSnapshot.VideoDecodePacketReadDurationMsP95
            << " videoDecodeSendPacketDurationMsP50=" << playbackSnapshot.VideoDecodeSendPacketDurationMsP50
            << " videoDecodeSendPacketDurationMsP95=" << playbackSnapshot.VideoDecodeSendPacketDurationMsP95
            << " videoDecodeReceiveFrameDurationMsP50=" << playbackSnapshot.VideoDecodeReceiveFrameDurationMsP50
            << " videoDecodeReceiveFrameDurationMsP95=" << playbackSnapshot.VideoDecodeReceiveFrameDurationMsP95
            << " videoDecodeFrameMaterializeDurationMsP50=" << playbackSnapshot.VideoDecodeFrameMaterializeDurationMsP50
            << " videoDecodeFrameMaterializeDurationMsP95=" << playbackSnapshot.VideoDecodeFrameMaterializeDurationMsP95
            << " videoRenderDurationMsP50=" << playbackSnapshot.VideoRenderDurationMsP50
            << " videoRenderDurationMsP95=" << playbackSnapshot.VideoRenderDurationMsP95
            << " videoRenderDurationMsP99=" << playbackSnapshot.VideoRenderDurationMsP99
            << " videoRenderDurationMsMax=" << playbackSnapshot.VideoRenderDurationMsMax
            << " videoRenderDirectCopyFrameCount=" << playbackSnapshot.VideoRenderDirectCopyFrameCount
            << " videoRenderVideoProcessorFrameCount=" << playbackSnapshot.VideoRenderVideoProcessorFrameCount
            << " videoRenderBgraFrameCount=" << playbackSnapshot.VideoRenderBgraFrameCount
            << " videoRenderRgbShaderFrameCount=" << playbackSnapshot.VideoRenderRgbShaderFrameCount
            << " videoRenderPostProcessFrameCount=" << playbackSnapshot.VideoRenderPostProcessFrameCount
            << " videoProcessorSetupCpuSampleCount=" << playbackSnapshot.VideoProcessorSetupCpuSampleCount
            << " videoProcessorSetupCpuDurationMsP50=" << playbackSnapshot.VideoProcessorSetupCpuDurationMsP50
            << " videoProcessorSetupCpuDurationMsP95=" << playbackSnapshot.VideoProcessorSetupCpuDurationMsP95
            << " videoProcessorSetupCpuDurationMsP99=" << playbackSnapshot.VideoProcessorSetupCpuDurationMsP99
            << " videoProcessorSetupCpuDurationMsMax=" << playbackSnapshot.VideoProcessorSetupCpuDurationMsMax
            << " videoProcessorViewTargetCpuSampleCount=" << playbackSnapshot.VideoProcessorViewTargetCpuSampleCount
            << " videoProcessorViewTargetCpuDurationMsP50=" << playbackSnapshot.VideoProcessorViewTargetCpuDurationMsP50
            << " videoProcessorViewTargetCpuDurationMsP95=" << playbackSnapshot.VideoProcessorViewTargetCpuDurationMsP95
            << " videoProcessorViewTargetCpuDurationMsP99=" << playbackSnapshot.VideoProcessorViewTargetCpuDurationMsP99
            << " videoProcessorViewTargetCpuDurationMsMax=" << playbackSnapshot.VideoProcessorViewTargetCpuDurationMsMax
            << " videoProcessorClearCpuSampleCount=" << playbackSnapshot.VideoProcessorClearCpuSampleCount
            << " videoProcessorClearCpuDurationMsP50=" << playbackSnapshot.VideoProcessorClearCpuDurationMsP50
            << " videoProcessorClearCpuDurationMsP95=" << playbackSnapshot.VideoProcessorClearCpuDurationMsP95
            << " videoProcessorClearCpuDurationMsP99=" << playbackSnapshot.VideoProcessorClearCpuDurationMsP99
            << " videoProcessorClearCpuDurationMsMax=" << playbackSnapshot.VideoProcessorClearCpuDurationMsMax
            << " videoProcessorBltCpuSampleCount=" << playbackSnapshot.VideoProcessorBltCpuSampleCount
            << " videoProcessorBltCpuDurationMsP50=" << playbackSnapshot.VideoProcessorBltCpuDurationMsP50
            << " videoProcessorBltCpuDurationMsP95=" << playbackSnapshot.VideoProcessorBltCpuDurationMsP95
            << " videoProcessorBltCpuDurationMsP99=" << playbackSnapshot.VideoProcessorBltCpuDurationMsP99
            << " videoProcessorBltCpuDurationMsMax=" << playbackSnapshot.VideoProcessorBltCpuDurationMsMax
            << " videoProcessorPostProcessCpuSampleCount=" << playbackSnapshot.VideoProcessorPostProcessCpuSampleCount
            << " videoProcessorPostProcessCpuDurationMsP50=" << playbackSnapshot.VideoProcessorPostProcessCpuDurationMsP50
            << " videoProcessorPostProcessCpuDurationMsP95=" << playbackSnapshot.VideoProcessorPostProcessCpuDurationMsP95
            << " videoProcessorPostProcessCpuDurationMsP99=" << playbackSnapshot.VideoProcessorPostProcessCpuDurationMsP99
            << " videoProcessorPostProcessCpuDurationMsMax=" << playbackSnapshot.VideoProcessorPostProcessCpuDurationMsMax
            << " audioAheadWaitDurationMsP50=" << playbackSnapshot.AudioAheadWaitDurationMsP50
            << " audioAheadWaitDurationMsP95=" << playbackSnapshot.AudioAheadWaitDurationMsP95
            << " audioAheadWaitDurationMsP99=" << playbackSnapshot.AudioAheadWaitDurationMsP99
            << " audioAheadWaitDurationMsMax=" << playbackSnapshot.AudioAheadWaitDurationMsMax
            << " audioAheadWaitTargetMsP50=" << playbackSnapshot.AudioAheadWaitTargetMsP50
            << " audioAheadWaitTargetMsP95=" << playbackSnapshot.AudioAheadWaitTargetMsP95
            << " audioAheadWaitTargetMsP99=" << playbackSnapshot.AudioAheadWaitTargetMsP99
            << " audioAheadWaitTargetMsMax=" << playbackSnapshot.AudioAheadWaitTargetMsMax
            << " audioAheadWaitOversleepMsP50=" << playbackSnapshot.AudioAheadWaitOversleepMsP50
            << " audioAheadWaitOversleepMsP95=" << playbackSnapshot.AudioAheadWaitOversleepMsP95
            << " audioAheadWaitOversleepMsP99=" << playbackSnapshot.AudioAheadWaitOversleepMsP99
            << " audioAheadWaitOversleepMsMax=" << playbackSnapshot.AudioAheadWaitOversleepMsMax
            << " audioAheadWaitFinalDeltaAbsMsP50=" << playbackSnapshot.AudioAheadWaitFinalDeltaAbsMsP50
            << " audioAheadWaitFinalDeltaAbsMsP95=" << playbackSnapshot.AudioAheadWaitFinalDeltaAbsMsP95
            << " audioAheadWaitFinalDeltaAbsMsP99=" << playbackSnapshot.AudioAheadWaitFinalDeltaAbsMsP99
            << " audioAheadWaitFinalDeltaAbsMsMax=" << playbackSnapshot.AudioAheadWaitFinalDeltaAbsMsMax
            << " audioAheadWaitEpisodeCount=" << playbackSnapshot.AudioAheadWaitEpisodeCount
            << " audioAheadWaitPassesPerEpisodeP50=" << playbackSnapshot.AudioAheadWaitPassesPerEpisodeP50
            << " audioAheadWaitPassesPerEpisodeP95=" << playbackSnapshot.AudioAheadWaitPassesPerEpisodeP95
            << " audioAheadWaitPassesPerEpisodeP99=" << playbackSnapshot.AudioAheadWaitPassesPerEpisodeP99
            << " audioAheadWaitPassesPerEpisodeMax=" << playbackSnapshot.AudioAheadWaitPassesPerEpisodeMax
            << " audioAheadWaitPassDurationMsP50=" << playbackSnapshot.AudioAheadWaitPassDurationMsP50
            << " audioAheadWaitPassDurationMsP95=" << playbackSnapshot.AudioAheadWaitPassDurationMsP95
            << " audioAheadWaitPassDurationMsP99=" << playbackSnapshot.AudioAheadWaitPassDurationMsP99
            << " audioAheadWaitPassDurationMsMax=" << playbackSnapshot.AudioAheadWaitPassDurationMsMax
            << " audioAheadWaitPassTargetMsP50=" << playbackSnapshot.AudioAheadWaitPassTargetMsP50
            << " audioAheadWaitPassTargetMsP95=" << playbackSnapshot.AudioAheadWaitPassTargetMsP95
            << " audioAheadWaitPassTargetMsP99=" << playbackSnapshot.AudioAheadWaitPassTargetMsP99
            << " audioAheadWaitPassTargetMsMax=" << playbackSnapshot.AudioAheadWaitPassTargetMsMax
            << " audioAheadWaitPassOversleepMsP50=" << playbackSnapshot.AudioAheadWaitPassOversleepMsP50
            << " audioAheadWaitPassOversleepMsP95=" << playbackSnapshot.AudioAheadWaitPassOversleepMsP95
            << " audioAheadWaitPassOversleepMsP99=" << playbackSnapshot.AudioAheadWaitPassOversleepMsP99
            << " audioAheadWaitPassOversleepMsMax=" << playbackSnapshot.AudioAheadWaitPassOversleepMsMax
            << " framePacingSourceFrameRate=" << playbackSnapshot.FramePacingSourceFrameRate
            << " lateFrameDropToleranceMs=" << playbackSnapshot.LateFrameDropToleranceMs
            << " audioVideoDriftMsP50=" << playbackSnapshot.AudioVideoDriftMsP50
            << " audioVideoDriftMsP95=" << playbackSnapshot.AudioVideoDriftMsP95
            << " audioVideoDriftMsP99=" << playbackSnapshot.AudioVideoDriftMsP99
            << " audioVideoDriftMsMax=" << playbackSnapshot.AudioVideoDriftMsMax
            << " sourceCodec=" << (source ? source->Codec : "")
            << " sourceWidth=" << (source ? source->Width : 0)
            << " sourceHeight=" << (source ? source->Height : 0)
            << " sourceFrameRate=" << (source ? source->FrameRate : 0.0)
            << " sourceHdrKind=" << (source ? source->HdrKind : "")
            << " sourceVideoRange=" << (source ? source->VideoRange : "")
            << " sourceColorPrimaries=" << (source ? source->ColorPrimaries : "")
            << " sourceColorTransfer=" << (source ? source->ColorTransfer : "")
            << " sourceColorSpace=" << (source ? source->ColorSpace : "")
            << " sourceIsDolbyVision=" << (source && source->IsDolbyVision ? 1 : 0)
            << " sourceDolbyVisionProfile=" << (source ? source->DolbyVisionProfile : 0)
            << " sourceDolbyVisionCompatibilityId=" << (source ? source->DolbyVisionCompatibilityId : 0)
            << " sourceHasHdr10BaseLayer=" << (source && source->HasHdr10BaseLayer ? 1 : 0)
            << " sourceHasHlgBaseLayer=" << (source && source->HasHlgBaseLayer ? 1 : 0)
            << " containerStartTimeTicks=" << timeline.ContainerStartTimeTicks
            << " videoStreamStartTimeTicks=" << timeline.StreamStartTimeTicks
            << " logicalDurationTicks=" << timeline.LogicalDurationTicks
            << " dxgiInput=" << FormatDxgiColorSpace(resources.LastVideoProcessorInputColorSpace())
            << " dxgiOutput=" << FormatDxgiColorSpace(resources.LastVideoProcessorOutputColorSpace())
            << " conversionStatus=" << winrt::to_string(winrt::hstring(resources.LastVideoProcessorConversionStatus()))
            << " isVideoProcessorColorSpaceValidated=" << (resources.LastVideoProcessorConversionWasValidated() ? 1 : 0)
            << " displayRefreshRateHz=" << displayRefreshRateHz
            << " displayRefreshPolicy=software-only-cadence-policy"
            << " displayGeneration=" << playbackSnapshot.Presentation.Generation
            << " displayQueueLimit=" << playbackSnapshot.Presentation.QueueLimit
            << " appliedAudioDelayTicks=" << playbackSnapshot.AppliedAudioDelayTicks
            << " presentationSurface=" << (windowed ? "desktop-composition" : "offscreen")
            << " presentationModeHz=" << window.StableModeHz()
            << " presentationPq=" << (pqActive ? 1 : 0)
            << " displaySubmissions=" << playbackSnapshot.Presentation.Submitted
            << " displayMatches=" << playbackSnapshot.Presentation.Matched
            << " displayEstimates=" << playbackSnapshot.Presentation.Estimated
            << " displayWindowMatches=" << playbackSnapshot.Presentation.WindowMatched
            << " displayWindowEstimates=" << playbackSnapshot.Presentation.WindowEstimated
            << " observedRefreshHz=" << playbackSnapshot.Presentation.RefreshHz
            << " returnToDisplayMs=" << playbackSnapshot.Presentation.ReturnToDisplayMs
            << " decisionToDisplayMs=" << playbackSnapshot.Presentation.DecisionToDisplayMs
            << " audioEngineMs=" << playbackSnapshot.Presentation.EngineMs
            << " outputLeadMs=" << playbackSnapshot.Presentation.OutputLeadMs
            << " sourceTrackCount=" << tracks.size()
            << " playbackFailed=" << (playbackFailed.load(std::memory_order_relaxed) ? 1 : 0)
            << " endOfStreamAttempted=" << (endOfStreamAttempted ? 1 : 0)
            << " endOfStreamObserved=" << (endOfStreamObserved ? 1 : 0)
            << " endOfStreamStatus=" << endOfStreamStatus
            << " endOfStreamPositionTicks=" << endOfStreamPositionTicks
            << " pauseDurationSeconds=" << options.PauseSeconds
            << " observedSampleWallClockDurationMs=" << observedSampleWallClockDurationMs
            << " positionBeforePauseTicks=" << positionBeforePauseTicks
            << " positionAfterResumeTicks=" << positionAfterResumeTicks
            << " decodedVideoFramesBeforePause=" << decodedVideoFramesBeforePause
            << " renderedVideoFramesBeforePause=" << renderedVideoFramesBeforePause
            << " postResumeDecodedVideoFrames=" << postResumeDecodedVideoFrames
            << " postResumeRenderedVideoFrames=" << postResumeRenderedVideoFrames
            << " actualPauseDurationMs=" << actualPauseDurationMs
            << " resumeRecoveryDurationMs=" << resumeRecoveryDurationMs
            << " pauseResumeStatus=" << pauseResumeStatus
            << " subtitleCueRenderCount=" << subtitleCueRenderCount
            << " selectedAudioStreamIndex=" << selectedAudioStreamIndex.value_or(-1)
            << " selectedSubtitleStreamIndex=" << selectedSubtitleStreamIndex.value_or(-1);

        for (auto index = size_t{0}; index < tracks.size(); ++index)
        {
            auto const& track = tracks[index];
            std::cout << " track" << index << "Index=" << track.StreamIndex
                << " track" << index << "Kind=" << track.Kind
                << " track" << index << "Codec=" << track.Codec
                << " track" << index << "Language=" << track.Language
                << " track" << index << "ChannelLayout=" << track.ChannelLayout
                << " track" << index << "Channels=" << track.Channels
                << " track" << index << "IsDefault=" << (track.IsDefault ? 1 : 0)
                << " track" << index << "IsForced=" << (track.IsForced ? 1 : 0)
                << " track" << index << "RealFrameRate=" << track.RealFrameRate
                << " track" << index << "AverageFrameRate=" << track.AverageFrameRate;
        }

        std::cout << std::endl;
        // A rejected Range can legitimately leave the post-seek counters at
        // zero. Preserve the failed evidence and exit before success asserts.
        if (seek.Attempted && seek.Status != "completed")
        {
            ReportStage("seek-failed");
            return 2;
        }
        ReportStage("completed");

        assert(endOfStreamAttempted || playbackSnapshot.DecodedVideoFrames > 1);
        assert(endOfStreamAttempted || playbackSnapshot.RenderedVideoFrames > 1);
        assert(playbackSnapshot.VideoDecodeDurationMsP50 > 0.0);
        assert(playbackSnapshot.VideoRenderDurationMsP50 > 0.0);
        assert(
            playbackSnapshot.VideoRenderDirectCopyFrameCount +
            playbackSnapshot.VideoRenderVideoProcessorFrameCount +
            playbackSnapshot.VideoRenderBgraFrameCount +
            playbackSnapshot.VideoRenderRgbShaderFrameCount >=
            playbackSnapshot.RenderedVideoFrames);
        assert(
            playbackSnapshot.VideoProcessorSetupCpuSampleCount ==
            playbackSnapshot.VideoRenderVideoProcessorFrameCount);
        assert(
            playbackSnapshot.VideoProcessorViewTargetCpuSampleCount ==
            playbackSnapshot.VideoRenderVideoProcessorFrameCount);
        assert(
            playbackSnapshot.VideoProcessorClearCpuSampleCount ==
            playbackSnapshot.VideoRenderVideoProcessorFrameCount);
        assert(
            playbackSnapshot.VideoProcessorBltCpuSampleCount ==
            playbackSnapshot.VideoRenderVideoProcessorFrameCount);
        assert(
            playbackSnapshot.VideoProcessorPostProcessCpuSampleCount +
            playbackSnapshot.VideoRenderRgbShaderFrameCount ==
            playbackSnapshot.VideoRenderPostProcessFrameCount);
        return playbackFailed.load(std::memory_order_relaxed) ||
            !pauseResumeRecovered ||
            (endOfStreamAttempted && !endOfStreamObserved) ? 2 : 0;
    }
    catch (winrt::hresult_error const& error)
    {
        auto source = graph.VideoSourceSnapshot();
        auto const unsupportedProfile5 = source &&
            source->HdrKind == "DolbyVisionUnsupported" &&
            source->IsDolbyVision &&
            source->DolbyVisionProfile == 5 &&
            source->DolbyVisionCompatibilityId == 0 &&
            !source->HasHdr10BaseLayer &&
            !source->HasHlgBaseLayer;
        if (unsupportedProfile5)
        {
            std::cout
                << "unsupportedCode=dolby-vision-profile5-no-fallback"
                << " sourceCodec=" << source->Codec
                << " sourceWidth=" << source->Width
                << " sourceHeight=" << source->Height
                << " sourceFrameRate=" << source->FrameRate
                << " sourceHdrKind=" << source->HdrKind
                << " sourceVideoRange=" << source->VideoRange
                << " sourceColorPrimaries=" << source->ColorPrimaries
                << " sourceColorTransfer=" << source->ColorTransfer
                << " sourceColorSpace=" << source->ColorSpace
                << " sourceIsDolbyVision=1"
                << " sourceDolbyVisionProfile=" << source->DolbyVisionProfile
                << " sourceDolbyVisionCompatibilityId=" << source->DolbyVisionCompatibilityId
                << " sourceHasHdr10BaseLayer=0"
                << " sourceHasHlgBaseLayer=0"
                << " containerStartTimeTicks=0"
                << " videoStreamStartTimeTicks=0"
                << " logicalDurationTicks=0"
                << std::endl;
        }
        std::wcerr << L"native playback graph smoke failed: " << error.message().c_str() << std::endl;
        graph.Stop();
        return unsupportedProfile5 ? 3 : 2;
    }
    catch (std::exception const& error)
    {
        std::cerr << "native playback graph smoke failed: " << error.what() << std::endl;
        graph.Stop();
        return 2;
    }
}
