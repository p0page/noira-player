#pragma once
#include "../VideoRenderer.h"
#include "InputSurface.h"
#ifdef NOIRA_DV5_LAB
#include "Comparison.h"
#include "Timings.h"
#endif
extern "C"
{
#include <libavutil/pixfmt.h>
}

namespace winrt::NoiraPlayer::Native::implementation::dv5
{
struct Output
{
    Ptr<IMFSample> sample;
    Ptr<ID3D11Texture2D> texture;
    UINT slice{};
};

class Pipeline
{
    MediaFoundation lifetime;
    Ptr<ID3D11Device> dev;
    Ptr<IMFDXGIDeviceManager> manager;
    Ptr<IMFTransform> effect;
    InputSurface surface;
    Ptr<ID3D11Texture2D> shaderInput;
    bool useShader = false;

    ID3D11Texture2D *AsShaderInput(Output const &out)
    {
        D3D11_TEXTURE2D_DESC desc{};
        out.texture->GetDesc(&desc);
        if (desc.ArraySize == 1 && out.slice == 0 && (desc.BindFlags & D3D11_BIND_SHADER_RESOURCE))
            return out.texture.Get();
        require(desc.MipLevels == 1 && out.slice < desc.ArraySize, "Unexpected Dolby RGB slice");
        if (!shaderInput)
        {
            desc.ArraySize = 1;
            desc.MiscFlags = desc.CPUAccessFlags = 0;
            desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
            desc.Usage = D3D11_USAGE_DEFAULT;
            winrt::check_hresult(dev->CreateTexture2D(&desc, nullptr, &shaderInput));
        }
        Ptr<ID3D11DeviceContext> context;
        dev->GetImmediateContext(&context);
        context->CopySubresourceRegion(shaderInput.Get(), 0, 0, 0, 0, out.texture.Get(), out.slice, nullptr);
        return shaderInput.Get();
    }
    LONGLONG last = LLONG_MIN;
    UINT w, h, num, den;
    bool hdr;
    bool discontinuity = false;
    Output primed;
    std::weak_ptr<void> primedSource;
#ifdef NOIRA_DV5_LAB
    Ptr<IMFTransform> reference;
    Timings timings;
    Comparison comparison;
    unsigned remaining = CompareEnabled() ? 36 : 0;
#endif

    Output Transform(IMFTransform *transform, DecodedVideoFrame const &frame, ID3D11Texture2D *texture, UINT index)
    {
        auto timestamp = frame.PositionTicks + 1;
        Ptr<IMFSample> input;
        winrt::check_hresult(MFCreateSample(&input));
        Ptr<IMFMediaBuffer> buffer;
        winrt::check_hresult(MFCreateDXGISurfaceBuffer(__uuidof(ID3D11Texture2D), texture, index, FALSE, &buffer));
        winrt::check_hresult(input->AddBuffer(buffer.Get()));
        // The first RPU and its sample need matching, nonzero timestamps.
        winrt::check_hresult(input->SetSampleTime(timestamp));
        winrt::check_hresult(input->SetSampleDuration(frame.DolbyDurationTicks));
        Forward(input.Get(), {frame.DolbyRpu.data(), frame.DolbyRpu.size()}, timestamp);
#ifdef NOIRA_DV5_LAB
        auto start = Timings::Clock::now();
#endif
        winrt::check_hresult(transform->ProcessInput(0, input.Get(), 0));
#ifdef NOIRA_DV5_LAB
        auto accepted = Timings::Clock::now();
        if (transform == effect.Get()) timings.processInputMs += Timings::Elapsed(start, accepted);
#endif
        MFT_OUTPUT_DATA_BUFFER ob{};
        DWORD status{};
        HRESULT hr = transform->ProcessOutput(0, 1, &ob, &status);
#ifdef NOIRA_DV5_LAB
        if (transform == effect.Get()) timings.processOutputMs += Timings::Elapsed(accepted, Timings::Clock::now());
#endif
        Output out;
        out.sample.Attach(ob.pSample);
        if (ob.pEvents)
            ob.pEvents->Release();
        winrt::check_hresult(hr);
        require(!!out.sample, "no-output");
        LONGLONG time{};
        winrt::check_hresult(out.sample->GetSampleTime(&time));
        require(time == timestamp, "timestamp");
        Ptr<IMFMediaBuffer> b;
        winrt::check_hresult(out.sample->GetBufferByIndex(0, &b));
        Ptr<IMFDXGIBuffer> dx;
        winrt::check_hresult(b.As(&dx));
        winrt::check_hresult(dx->GetResource(IID_PPV_ARGS(&out.texture)));
        winrt::check_hresult(dx->GetSubresourceIndex(&out.slice));
        D3D11_TEXTURE2D_DESC td{};
        out.texture->GetDesc(&td);
        Ptr<ID3D11Device> owner;
        out.texture->GetDevice(&owner);
        require(owner.Get() == dev.Get() && td.Width == w && td.Height == h &&
                    td.Format == (hdr ? DXGI_FORMAT_R10G10B10A2_UNORM : DXGI_FORMAT_B8G8R8A8_UNORM),
                "output-texture");
        return out;
    }

  public:
    Pipeline(ID3D11Device *device, DecodedVideoFrame const &frame, bool pq)
        : dev(device), w(frame.Width), h(frame.Height), num(frame.DolbyRateNumerator),
          den(frame.DolbyRateDenominator), hdr(pq)
    {
        UINT token;
        winrt::check_hresult(MFCreateDXGIDeviceManager(&token, &manager));
        winrt::check_hresult(manager->ResetDevice(dev.Get(), token));
        effect = CreateEffect(manager.Get(), w, h, num, den, hdr);
#ifdef NOIRA_DV5_LAB
        if (remaining)
            reference = CreateEffect(manager.Get(), w, h, num, den, hdr);
#endif
    }

    bool Matches(DecodedVideoFrame const &frame, bool pq) const noexcept
    {
        return w == frame.Width && h == frame.Height && num == frame.DolbyRateNumerator &&
               den == frame.DolbyRateDenominator && hdr == pq;
    }

    void ResetAfterSeek() noexcept
    {
        primed = {};
        primedSource.reset();
        discontinuity = true;
    }

    void Prime(DecodedVideoFrame const &frame)
    {
        primed = Convert(frame);
        primedSource = frame.DecoderFrameLifetime;
    }

  private:
    Output Convert(DecodedVideoFrame const &frame)
    {
        require(frame.Texture && frame.Format == DXGI_FORMAT_P010 && frame.Width == w && frame.Height == h,
                "Expected DV5 P010 input");
        if (discontinuity || frame.PositionTicks <= last)
        {
            winrt::check_hresult(effect->ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0));
            winrt::check_hresult(effect->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0));
#ifdef NOIRA_DV5_LAB
            if (reference)
            {
                winrt::check_hresult(reference->ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0));
                winrt::check_hresult(reference->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0));
            }
            timings = {};
#endif
        }
        discontinuity = false;
        last = frame.PositionTicks;
#ifdef NOIRA_DV5_LAB
        auto begin = Timings::Clock::now();
#endif
        auto local = surface.Copy(dev.Get(), frame.Texture.Get(), frame.TextureArrayIndex, w, h);
#ifdef NOIRA_DV5_LAB
        timings.prepareMs += Timings::Elapsed(begin, Timings::Clock::now());
#endif
        auto out = Transform(effect.Get(), frame, local, 0);
#ifdef NOIRA_DV5_LAB
        if (remaining)
        {
            auto direct = Transform(reference.Get(), frame, frame.Texture.Get(), frame.TextureArrayIndex);
            comparison.Check(last, direct.texture.Get(), direct.slice, out.texture.Get(), out.slice);
            if (--remaining == 0)
            {
                reference.Reset();
                comparison = {};
            }
        }
#endif
        return out;
    }

  public:
    VideoRenderPhaseSample Render(DecodedVideoFrame const &frame, DxDeviceResources &resources)
    {
        Output out;
        // A seek or a dropped first frame can invalidate the cached output even at the same PTS.
        if (primed.sample && frame.DecoderFrameLifetime && primedSource.lock() == frame.DecoderFrameLifetime)
            out = std::move(primed);
        else
        {
            primed = {};
            out = Convert(frame);
        }
#ifdef NOIRA_DV5_LAB
        auto scaleStart = Timings::Clock::now();
#endif
        VideoColorMetadata metadata{};
        metadata.ColorRange = AVCOL_RANGE_JPEG;
        metadata.ColorSpace = AVCOL_SPC_RGB;
        metadata.ColorPrimaries = hdr ? AVCOL_PRI_BT2020 : AVCOL_PRI_BT709;
        metadata.ColorTransfer = hdr ? AVCOL_TRC_SMPTE2084 : AVCOL_TRC_IEC61966_2_1;
        metadata.BitsPerChannel = hdr ? 10 : 8;
        VideoRenderPhaseSample rendered{};
        if (useShader || !resources.TryProcessVideoFrameToBackBuffer(out.texture.Get(), out.slice, w, h, frame.DisplayWidth,
                                                        frame.DisplayHeight, metadata, hdr, nullptr, &rendered))
        {
            if (!resources.TryScaleEncodedRgb(AsShaderInput(out), frame.DisplayWidth, frame.DisplayHeight, hdr))
                throw winrt::hresult_error(
                    E_FAIL, winrt::hstring(L"DV5 RGB scale failed. " + resources.LastVideoProcessorConversionStatus()));
            useShader = true;
            rendered.Path = VideoRenderPath::RgbShader;
        }
#ifdef NOIRA_DV5_LAB
        timings.scaleMs += Timings::Elapsed(scaleStart, Timings::Clock::now());
        timings.Report(last);
#endif
        return rendered;
    }
};
} // namespace winrt::NoiraPlayer::Native::implementation::dv5
