// Standalone experiment only. No player, swap chain, audio, or policy changes.
#define NOMINMAX
#include <windows.h>
#include <d3d11_4.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include "Media/FfmpegMediaSource.h"
#include "Media/D3D11SharedDecodeBridge.h"
#include "Media/DolbyVisionConfiguration.h"
#include <string_view>
#include <wrl/client.h>
#include <cstdio>
#include <vector>
#include <string>
#include <algorithm>
#include <memory>
#include <chrono>
extern "C"
{
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libavutil/hwcontext_d3d11va.h>
#include <libavutil/dovi_meta.h>
}
using Microsoft::WRL::ComPtr;
template <class T> using Ptr = ComPtr<T>;
#define CHECK(x)                                                                                                  \
    do                                                                                                            \
    {                                                                                                             \
        HRESULT hr_ = (x);                                                                                        \
        if (FAILED(hr_))                                                                                          \
        {                                                                                                         \
            printf("line=%d hr=%08lx %s\n", __LINE__, hr_, #x);                                                   \
            throw 1;                                                                                              \
        }                                                                                                         \
    } while (0)

void require(bool value, const char *stage)
{
    if (!value)
    {
        printf("failure=%s\n", stage);
        throw 1;
    }
}
using winrt::NoiraPlayer::Native::implementation::FfmpegMediaSource;

#include "Media/DolbyVision/InputSurface.h"
namespace dv5 = winrt::NoiraPlayer::Native::implementation::dv5;

enum class Mode
{
    FFmpeg,
    Shared,
    LocalCopy,
    Reference,
    MissingTime,
    MissingRpu,
    RawTime
};

struct Pipeline
{
    Ptr<ID3D11Device> dev;
    Ptr<ID3D11DeviceContext> ctx;
    Ptr<IMFDXGIDeviceManager> manager;
    Ptr<IMFTransform> effect;
    Ptr<ID3D11Texture2D> staging;
    UINT w = 0, h = 0;
    bool hdr = false;
    LONGLONG last = LLONG_MIN;
    int frames = 0;
    bool benchmark = false;
    using Clock = std::chrono::steady_clock;
    double totalInput{}, totalOutput{};
    Clock::time_point blockStart{};
    static double ms(Clock::time_point start) { return std::chrono::duration<double,std::milli>(Clock::now()-start).count(); }
    Pipeline(bool pq) : hdr(pq)
    {
        CHECK(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
                                D3D11_CREATE_DEVICE_VIDEO_SUPPORT | D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0,
                                D3D11_SDK_VERSION, &dev, nullptr, &ctx));
        Ptr<ID3D11Multithread> mt;
        CHECK(ctx.As(&mt));
        mt->SetMultithreadProtected(TRUE);
        UINT token;
        CHECK(MFCreateDXGIDeviceManager(&token, &manager));
        CHECK(manager->ResetDevice(dev.Get(), token));
    }
    void Configure(UINT width, UINT height, UINT num, UINT den)
    {
        w = width;
        h = height;
        effect = dv5::CreateEffect(manager.Get(), w, h, num, den, hdr);
        printf("configured=%ux%u profile=dvhe.05 input=P010 output=%s\n", w, h,
               hdr ? "RGB10-PQ-2020" : "BGRA8-sRGB-709");
    }
    void Frame(IMFSample *input, LONGLONG bias)
    {
        LONGLONG pts = 0;
        CHECK(input->GetSampleTime(&pts));
        auto start = Clock::now();
        if (frames == 0) blockStart = start;
        CHECK(effect->ProcessInput(0, input, 0));
        totalInput += ms(start);
        MFT_OUTPUT_DATA_BUFFER ob{};
        DWORD status = 0;
        auto outStart = Clock::now();
        HRESULT hr = effect->ProcessOutput(0, 1, &ob, &status);
        totalOutput += ms(outStart);
        if (ob.pEvents)
            ob.pEvents->Release();
        Ptr<IMFSample> sample;
        sample.Attach(ob.pSample);
        CHECK(hr);
        require(!!sample, "no-output");
        LONGLONG time;
        CHECK(sample->GetSampleTime(&time));
        require(time == pts && time > last, "timestamp");
        last = time;
        Ptr<IMFMediaBuffer> b;
        CHECK(sample->GetBufferByIndex(0, &b));
        Ptr<IMFDXGIBuffer> dx;
        CHECK(b.As(&dx));
        Ptr<ID3D11Texture2D> target;
        CHECK(dx->GetResource(IID_PPV_ARGS(&target)));
        D3D11_TEXTURE2D_DESC td{};
        target->GetDesc(&td);
        Ptr<ID3D11Device> owner;
        target->GetDevice(&owner);
        require(owner.Get() == dev.Get() && td.Width == w && td.Height == h &&
                    td.Format == (hdr ? DXGI_FORMAT_R10G10B10A2_UNORM : DXGI_FORMAT_B8G8R8A8_UNORM),
                "output-texture");
        UINT idx;
        CHECK(dx->GetSubresourceIndex(&idx));
        if (benchmark)
        {
            if (++frames % 24 == 0)
            {
                printf("frame=%d inputMs=%.4f outputMs=%.4f totalMs=%.4f\n", frames, totalInput/24, totalOutput/24, ms(blockStart)/24);
                totalInput = totalOutput = 0;
                blockStart = Clock::now();
            }
            return;
        }
        // Diagnostic readback only. Sample a fixed grid without storing images.
        if (!staging)
        {
            td.BindFlags = 0;
            td.MiscFlags = 0;
            td.Usage = D3D11_USAGE_STAGING;
            td.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            td.ArraySize = 1;
            CHECK(dev->CreateTexture2D(&td, nullptr, &staging));
        }
        ctx->CopySubresourceRegion(staging.Get(), 0, 0, 0, 0, target.Get(), idx, nullptr);
        D3D11_MAPPED_SUBRESOURCE m{};
        CHECK(ctx->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &m));
        uint64_t sum[3]{};
        uint64_t hash = 14695981039346656037ull;
        unsigned pixels = 0;
        for (UINT y = 0; y < h; y += 16)
            for (UINT x = 0; x < w; x += 16)
            {
                auto c = (const BYTE *)m.pData + m.RowPitch * y + 4 * x;
                unsigned value;
                memcpy(&value, c, 4);
                for (unsigned k = 0; k < 3; k++)
                {
                    unsigned v = hdr ? (value >> (10 * k)) & 1023 : c[2 - k];
                    sum[k] += v;
                    hash = (hash ^ v) * 1099511628211ull;
                }
                pixels++;
            }
        ctx->Unmap(staging.Get(), 0);
        printf("frame %lld %016llx %.4f %.4f %.4f\n", time - bias, hash, double(sum[0]) / pixels,
               double(sum[1]) / pixels, double(sum[2]) / pixels);
        frames++;
    }
    void Finish()
    {
        CHECK(effect->ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0));
        CHECK(effect->ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING, 0));
    }
};

// System HEVC decoder control. Use the same transform and output negotiation.
void Reference(Pipeline &pipe, const wchar_t *path, int limit)
{
    Ptr<IMFAttributes> opts;
    CHECK(MFCreateAttributes(&opts, 4));
    CHECK(opts->SetUnknown(MF_SOURCE_READER_D3D_MANAGER, pipe.manager.Get()));
    CHECK(opts->SetUINT32(MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, TRUE));
    Ptr<IMFSourceReader> reader;
    CHECK(MFCreateSourceReaderFromURL(path, opts.Get(), &reader));
    const DWORD vi = MF_SOURCE_READER_FIRST_VIDEO_STREAM;
    Ptr<IMFMediaType> desired;
    CHECK(MFCreateMediaType(&desired));
    CHECK(desired->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video));
    CHECK(desired->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_P010));
    CHECK(reader->SetCurrentMediaType(vi, nullptr, desired.Get()));
    Ptr<IMFMediaType> current;
    CHECK(reader->GetCurrentMediaType(vi, &current));
    UINT w, h, num, den;
    WCHAR profile[32]{};
    CHECK(current->GetString(MF_MT_VIDEO_RENDERER_EXTENSION_PROFILE, profile, 32, nullptr));
    require(!wcscmp(profile, L"dvhe.05"), "reference-profile");
    CHECK(MFGetAttributeSize(current.Get(), MF_MT_FRAME_SIZE, &w, &h));
    CHECK(MFGetAttributeRatio(current.Get(), MF_MT_FRAME_RATE, &num, &den));
    pipe.Configure(w, h, num, den);
    while (pipe.frames < limit)
    {
        Ptr<IMFSample> input;
        DWORD flags = 0;
        CHECK(reader->ReadSample(vi, 0, nullptr, &flags, nullptr, &input));
        require(!(flags & (MF_SOURCE_READERF_ERROR | MF_SOURCE_READERF_ENDOFSTREAM)), "reference-read");
        if (!input)
            continue;
        // Timestamp zero is treated as empty on the tested extension. Shift the entire
        // transform-local timeline by one 100 ns tick, including any lookahead units.
        LONGLONG time;
        CHECK(input->GetSampleTime(&time));
        CHECK(input->SetSampleTime(time + 1));
        Ptr<IMFCollection> units;
        if (SUCCEEDED(input->GetUnknown(MFSampleExtension_ForwardedDecodeUnits, IID_PPV_ARGS(&units))))
        {
            DWORD count;
            CHECK(units->GetElementCount(&count));
            for (DWORD i = 0; i < count; i++)
            {
                Ptr<IUnknown> u;
                CHECK(units->GetElement(i, &u));
                Ptr<IMFSample> unit;
                CHECK(u.As(&unit));
                CHECK(unit->GetSampleTime(&time));
                CHECK(unit->SetSampleTime(time + 1));
            }
        }
        pipe.Frame(input.Get(), 1);
    }
}
struct Decode
{
    FfmpegMediaSource source;
    winrt::NoiraPlayer::Native::implementation::D3D11SharedDecodeBridge bridge;
    AVCodecContext *cc = nullptr;
    AVPacket *pkt = av_packet_alloc();
    AVFrame *frame = av_frame_alloc();
    ~Decode()
    {
        av_frame_free(&frame);
        av_packet_free(&pkt);
        avcodec_free_context(&cc);
        bridge.Close();
        source.Close();
    }
    void Run(Pipeline &pipe, const wchar_t *url, int limit, Mode mode)
    {
        require(pkt && frame, "allocation");
        source.Open(winrt::hstring(url));
        const int vi = source.FindRequiredStream(AVMEDIA_TYPE_VIDEO, -1);
        auto st = source.Stream(vi);
        auto side = av_packet_side_data_get(st->codecpar->coded_side_data, st->codecpar->nb_coded_side_data,
                                            AV_PKT_DATA_DOVI_CONF);
        require(side, "no-dovi-config");
        auto dv = winrt::NoiraPlayer::Native::implementation::TryParseDolbyVisionConfigurationRecord(side->data,
                                                                                                     side->size);
        require(dv && IsUnsupportedPureDolbyVision(*dv) && dv->RpuPresent &&
                    st->codecpar->codec_id == AV_CODEC_ID_HEVC,
                "not-pure-dv5");
        source.RegisterStream(vi);
        printf("transport=%s\n", source.TransportCallSnapshot().Provider.c_str());
        const auto rate = st->avg_frame_rate.num > 0 ? st->avg_frame_rate : st->r_frame_rate;
        require(rate.num > 0 && rate.den > 0, "frame-rate");
        pipe.Configure(st->codecpar->width, st->codecpar->height, rate.num, rate.den);
        auto codec = avcodec_find_decoder(AV_CODEC_ID_HEVC);
        cc = avcodec_alloc_context3(codec);
        require(codec && cc && avcodec_parameters_to_context(cc, st->codecpar) >= 0, "hevc");
        cc->hw_device_ctx = av_hwdevice_ctx_alloc(AV_HWDEVICE_TYPE_D3D11VA);
        require(cc->hw_device_ctx, "d3d11va");
        auto hw = reinterpret_cast<AVD3D11VADeviceContext *>(
            reinterpret_cast<AVHWDeviceContext *>(cc->hw_device_ctx->data)->hwctx);
        dv5::InputSurface surface;
        const bool shared = mode == Mode::Shared || mode == Mode::LocalCopy;
        if (shared)
            require(bridge.Initialize(pipe.dev.Get(), pipe.ctx.Get()), "shared-device");
        hw->MiscFlags = shared ? bridge.DecoderTextureMiscFlags() : 0;
        hw->device = shared ? bridge.DecoderDevice() : pipe.dev.Get();
        hw->device->AddRef();
        require(av_hwdevice_ctx_init(cc->hw_device_ctx) >= 0, "device-context");
        cc->get_format = [](AVCodecContext *, const AVPixelFormat *p) {
            for (; *p != AV_PIX_FMT_NONE; p++)
                if (*p == AV_PIX_FMT_D3D11)
                    return *p;
            return AV_PIX_FMT_NONE;
        };
        require(avcodec_open2(cc, codec, nullptr) >= 0, "decoder-open");
        while (pipe.frames < limit)
        {
            int result = avcodec_receive_frame(cc, frame);
            if (result == AVERROR(EAGAIN))
            {
                bool ok = source.TryReadPacket(vi, pkt);
                require(avcodec_send_packet(cc, ok ? pkt : nullptr) >= 0, "send-packet");
                av_packet_unref(pkt);
                continue;
            }
            require(result == 0 && frame->format == AV_PIX_FMT_D3D11 && frame->pts != AV_NOPTS_VALUE,
                    "d3d11-frame");
            auto rpu = av_frame_get_side_data(frame, AV_FRAME_DATA_DOVI_RPU_BUFFER);
            require(rpu && rpu->size && rpu->data[0] == 0x19 &&
                        av_frame_get_side_data(frame, AV_FRAME_DATA_DOVI_METADATA),
                    "missing-rpu");
            auto tex = reinterpret_cast<ID3D11Texture2D *>(frame->data[0]);
            UINT slice = (UINT)(uintptr_t)frame->data[1];
            D3D11_TEXTURE2D_DESC d{};
            tex->GetDesc(&d);
            require(d.Format == DXGI_FORMAT_P010 && slice < d.ArraySize && d.Width == pipe.w && d.Height == pipe.h,
                    "p010-layout");
            Ptr<ID3D11Texture2D> sharedTexture;
            if (shared)
            {
                uint64_t fence = 0;
                require(bridge.ExportFrame(tex, sharedTexture, fence) && bridge.WaitForFrame(fence),
                        "shared-input");
                tex = sharedTexture.Get();
                if (mode == Mode::LocalCopy)
                {
                    tex = surface.Copy(pipe.dev.Get(), tex, slice);
                    slice = 0;
                }
            }
            Ptr<IMFSample> input;
            CHECK(MFCreateSample(&input));
            Ptr<IMFMediaBuffer> buf;
            CHECK(MFCreateDXGISurfaceBuffer(__uuidof(ID3D11Texture2D), tex, slice, FALSE, &buf));
            CHECK(input->AddBuffer(buf.Get()));
            constexpr AVRational ticks{1, 10000000};
            const LONGLONG bias = mode == Mode::RawTime ? 0 : 1;
            LONGLONG timestamp = av_rescale_q(frame->pts, st->time_base, ticks) + bias;
            CHECK(input->SetSampleTime(timestamp));
            CHECK(input->SetSampleDuration(av_rescale_q(1, av_inv_q(rate), ticks)));
            if (mode != Mode::MissingRpu)
                dv5::Forward(input.Get(), {rpu->data, rpu->size}, timestamp, mode != Mode::MissingTime);
            pipe.Frame(input.Get(), bias);
            if (shared)
                require(bridge.FinishReadingFrame(), "shared-output");
            if (pipe.frames == 1)
                source.MarkPresented();
            av_frame_unref(frame);
        }
    }
};

int wmain(int argc, wchar_t **argv)
try
{
    require(argc == 5 || (argc == 6 && std::wstring_view(argv[5]) == L"bench"), "usage: input frames sdr|pq ffmpeg|shared|copy|raw-time|reference|missing-time|missing-rpu");
    const int limit = _wtoi(argv[2]);
    require(limit > 0 && limit <= 2400, "frame-count");
    const std::wstring_view output = argv[3], kind = argv[4];
    require(output == L"pq" || output == L"sdr", "output");
    Mode mode = Mode::FFmpeg;
    if (kind == L"copy") mode = Mode::LocalCopy;
    else if (kind == L"shared")
        mode = Mode::Shared;
    else if (kind == L"raw-time")
        mode = Mode::RawTime;
    else if (kind == L"reference")
        mode = Mode::Reference;
    else if (kind == L"missing-time")
        mode = Mode::MissingTime;
    else if (kind == L"missing-rpu")
        mode = Mode::MissingRpu;
    else
        require(kind == L"ffmpeg", "mode");
    winrt::init_apartment();
    CHECK(MFStartup(MF_VERSION));
    {
        Pipeline pipe(output == L"pq");
        pipe.benchmark = argc == 6;
        if (mode == Mode::Reference)
            Reference(pipe, argv[1], limit);
        else
        {
            Decode decoder;
            decoder.Run(pipe, argv[1], limit, mode);
        }
        pipe.Finish();
    }
    CHECK(MFShutdown());
    winrt::uninit_apartment();
    return 0;
}
catch (winrt::hresult_error const &e)
{
    printf("winrt=%08x\n", (unsigned)e.code().value);
    return 1;
}
catch (...)
{
    return 1;
}
