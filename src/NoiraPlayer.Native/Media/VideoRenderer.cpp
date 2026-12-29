#include "pch.h"
#include "VideoRenderer.h"
#ifdef NOIRA_ENABLE_DV5
#include "DolbyVision/Renderer.h"
#endif

namespace winrt::NoiraPlayer::Native::implementation
{
    VideoRenderer::VideoRenderer(DxDeviceResources& deviceResources)
        : m_deviceResources(deviceResources)
    {
    }

#ifdef NOIRA_ENABLE_DV5
    void VideoRenderer::PrimeDolbyVision(DecodedVideoFrame const& frame, bool hdr)
    {
        PrepareDolbyVision(frame, hdr);
        m_dv->Prime(frame);
    }

    void VideoRenderer::ResetDolbyVisionAfterSeek() noexcept
    {
        if (m_dv) m_dv->ResetAfterSeek();
    }

    void VideoRenderer::PrepareDolbyVision(DecodedVideoFrame const& frame, bool hdr)
    {
        if (!m_dv || !m_dv->Matches(frame, hdr))
            m_dv = std::make_shared<dv5::Pipeline>(m_deviceResources.Device(), frame, hdr);
    }
#endif

    VideoRenderPhaseSample VideoRenderer::Render(
        DecodedVideoFrame const& frame,
        bool hdrDisplayActive)
    {
        auto outputHdr10 = hdrDisplayActive &&
            ShouldOutputHdr10ForFrame(frame.HdrKind, m_deviceResources.IsTenBitSwapChain());
        if (outputHdr10)
        {
            if (frame.Hdr10Metadata.has_value())
            {
                m_deviceResources.SetHdr10Metadata(frame.Hdr10Metadata.value());
            }
            else if (frame.HdrKind == VideoHdrKind::Hlg)
            {
                m_deviceResources.SetHdr10Metadata(CreateHlgReferenceHdr10Metadata());
            }

            outputHdr10 = m_deviceResources.SetHdr10ColorSpace();
        }

        if (!outputHdr10 && m_currentHdrKind != VideoHdrKind::None)
        {
            m_deviceResources.SetSdrColorSpace();
        }

        m_currentHdrKind = outputHdr10 ? VideoHdrKind::Hdr10 : VideoHdrKind::None;

        VideoRenderPhaseSample sample{};
#ifdef NOIRA_ENABLE_DV5
        if (!frame.DolbyRpu.empty())
        {
            if (hdrDisplayActive && !outputHdr10)
                throw winrt::hresult_error(E_FAIL, L"DV5 HDR display requires a PQ swap chain.");
            PrepareDolbyVision(frame, outputHdr10);
            return m_dv->Render(frame, m_deviceResources);
        }
#endif
        if (frame.Texture)
        {
            if (m_deviceResources.TryCopyToBackBuffer(frame.Texture.Get()))
            {
                sample.Path = VideoRenderPath::DirectCopy;
            }
            else
            {
                m_deviceResources.TryProcessVideoFrameToBackBuffer(
                    frame.Texture.Get(),
                    frame.TextureArrayIndex,
                    frame.Width,
                    frame.Height,
                    frame.DisplayWidth,
                    frame.DisplayHeight,
                    frame.ColorMetadata,
                    outputHdr10,
                    frame.Hdr10Metadata.has_value() ? &frame.Hdr10Metadata.value() : nullptr,
                    &sample);
            }
        }

        if (sample.Path == VideoRenderPath::None && !frame.BgraPixels.empty())
        {
            if (m_deviceResources.DrawBgraFrameToBackBuffer(
                frame.BgraPixels.data(),
                frame.Width,
                frame.Height,
                frame.DisplayWidth,
                frame.DisplayHeight,
                frame.BgraStride))
            {
                sample.Path = VideoRenderPath::Bgra;
            }
        }

        // Publish the final path only. A provisional mapping during every blit
        // races diagnostics and falsely reports an unvalidated conversion.
        if (sample.Path != VideoRenderPath::VideoProcessor)
            m_deviceResources.ObserveVideoColorMapping(frame.ColorMetadata, outputHdr10);
        return sample;
    }

    void VideoRenderer::ClearToBlack(bool keepOutput)
    {
#ifdef NOIRA_ENABLE_DV5
        m_dv.reset();
#endif
        // Black is valid in PQ and SDR. Don't flash P709 while the HDMI link
        // is still HDR. Mastering data belongs only to the previous stream.
        if (keepOutput)
        {
            m_deviceResources.ClearHdr10Metadata();
        }
        else
        {
            m_currentHdrKind = VideoHdrKind::None;
            m_deviceResources.SetSdrColorSpace();
        }
        m_deviceResources.ClearToBlack();
    }
}
