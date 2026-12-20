#include "pch.h"
#include "Media/PlaybackGraph.h"
#include <iostream>
extern "C"
{
#include <libavcodec/avcodec.h>
}

using namespace winrt::NoiraPlayer::Native::implementation;

constexpr int64_t Millisecond = 10000;

void Check(bool ok, const char* message)
{
    if (!ok) throw std::runtime_error(message);
}

void TestDecoder(wchar_t const* url, int file)
{
    FfmpegMediaSource source;
    source.Open(url);
    auto video = source.TryFindStream(AVMEDIA_TYPE_VIDEO, -1).value();
    auto track = source.TryFindStream(AVMEDIA_TYPE_SUBTITLE, -1).value();
    SubtitleDecoder decoder;
    decoder.Open(source, track);
    source.RegisterStream(video);
    auto packet = av_packet_alloc();
    auto drain = [&]
    {
        while (source.TryReadPacket(video, packet))
        {
            av_packet_unref(packet);
            decoder.PumpQueuedPackets();
        }
        decoder.PumpQueuedPackets();
    };
    auto at = [&](int ms) { return decoder.TryGetCueAt(ms * Millisecond); };
    drain();
    Check(!at(999), "early subtitle");
    if (file == 1)
    {
        Check(at(1000).value().BitmapRegions.at(0).X == 20, "first PGS set");
        Check(!at(2000), "PGS clear ignored");
        Check(at(3000).value().BitmapRegions.at(0).X == 80, "stuck PGS");
        Check(!at(4000) && !at(10000), "last PGS not cleared");
        for (int ms : {3500, 1500})
        {
            source.Seek(video, ms * Millisecond);
            decoder.Flush();
            drain();
            Check(at(ms).value().BitmapRegions.at(0).X == (ms == 3500 ? 80 : 20), "PGS after seek");
            Check(!at(ms + 500), "PGS clear after seek");
        }
    }
    else if (file == 2)
    {
        Check(source.TimelineSnapshot(video).ContainerStartTimeTicks == 5000 * Millisecond, "fixture offset");
        Check(at(1000).value().Text == L"First" && !at(2000), "shifted first SRT");
        Check(at(3000).value().Text == L"Second" && !at(4000), "shifted second SRT");
    }
    else
    {
        Check(at(1000).value().Text == L"Sign", "first line");
        Check(at(2000).value().Text == L"Sign\nDialogue", "overlapping dialogue lost");
        Check(at(4000).value().Text == L"Sign" && !at(5000), "overlap expiry");
    }
    decoder.Close();
    decoder.Open(source, 99);
    Check(!decoder.SelectedStreamIndex(), "silently selected wrong track");
    decoder.Close();
    source.Close();
    av_packet_free(&packet);
}

void TestPausedGraph(wchar_t const* url)
{
    DxDeviceResources resources;
    resources.CreateSwapChain(640, 360, false);
    PlaybackGraph graph(resources);
    PlaybackGraphOpenRequest request{};
    request.DirectStreamUrl = url;
    request.HasSubtitleStreamIndex = true;
    request.SubtitleStreamIndex = 1;
    graph.Open(request);
    graph.Pause();
    graph.Seek(1600 * Millisecond);
    Check(graph.SubtitleCueRenderCount() > 0, "no PGS on paused seek");
    graph.SwitchSubtitleStream(std::nullopt);
    Check(!graph.SelectedSubtitleStreamIndex(), "off failed");
    // The active PGS packet was consumed. Re-enabling it must preroll on a cache miss.
    auto timing = graph.SwitchSubtitleStream(1);
    Check(timing.PacketCacheEnabled && !timing.PacketCacheHit, "expected switch cache miss");
    Check(graph.CurrentPositionTicks() >= 1500 * Millisecond, "switch jumped back to keyframe");
    auto count = graph.SubtitleCueRenderCount();
    graph.SwitchSubtitleStream(9, L"1\r\n00:00:01,000 --> 00:00:02,000\r\nHello\r\n");
    Check(graph.SubtitleCueRenderCount() > count, "no external redraw while paused");
    // Seek starts a new metrics window.
    graph.Seek(3600 * Millisecond);
    Check(graph.SubtitleCueRenderCount() == 0, "stale sidecar");
    graph.Seek(1600 * Millisecond);
    Check(graph.SubtitleCueRenderCount() > 0, "external subtitle lost after rewind");
    count = graph.SubtitleCueRenderCount();
    graph.SwitchSubtitleStream(1);
    Check(graph.SubtitleCueRenderCount() > count, "PGS failed to redraw after switch");
    Check(graph.SelectedSubtitleStreamIndex() == 1, "PGS restore");
    Check(graph.CurrentPositionTicks() >= 1500 * Millisecond, "switch jumped back to keyframe");
    bool rejected = false;
    try { graph.SwitchSubtitleStream(99); }
    catch (winrt::hresult_error const&) { rejected = true; }
    catch (std::runtime_error const&) { rejected = true; }
    Check(rejected && graph.SelectedSubtitleStreamIndex() == 1, "failed switch lost previous PGS");
    graph.Stop();
}

int wmain(int argc, wchar_t** argv)
{
    winrt::init_apartment();
    try
    {
        Check(argc == 5, "expected PGS, offset SRT, overlap SRT and ASS");
        for (int i = 1; i < argc; ++i) TestDecoder(argv[i], i);
        std::cout << "PGS, offset SRT, overlapping SRT/ASS and missing tracks passed" << std::endl;
        TestPausedGraph(argv[1]);
        std::cout << "Paused DirectX subtitle changes and seek passed" << std::endl;
        return 0;
    }
    catch (winrt::hresult_error const& e) { std::cerr << winrt::to_string(e.message()) << std::endl; }
    catch (std::exception const& e) { std::cerr << e.what() << std::endl; }
    return 1;
}
