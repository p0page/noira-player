#pragma once
#include "../VideoDecoder.h"

namespace winrt::NoiraPlayer::Native::implementation::dv5
{
inline void Attach(DecodedVideoFrame &decoded, AVFrame const *source, AVStream const *stream,
                   std::optional<DolbyVisionConfiguration> const &config)
{
    if (!config || !IsUnsupportedPureDolbyVision(*config))
        return;
    auto rpu = av_frame_get_side_data(source, AV_FRAME_DATA_DOVI_RPU_BUFFER);
    if (!rpu || !rpu->size || rpu->data[0] != 0x19 || source->format != AV_PIX_FMT_D3D11)
        throw winrt::hresult_error(E_FAIL, L"DV5 requires D3D11 and a per-frame RPU.");
    auto rate = stream->avg_frame_rate;
    if (rate.num <= 0 || rate.den <= 0) rate = stream->r_frame_rate;
    if (rate.num <= 0 || rate.den <= 0)
        throw winrt::hresult_error(E_FAIL, L"Missing frame rate for Dolby Vision Profile 5.");
    decoded.DolbyRateNumerator = static_cast<uint32_t>(rate.num);
    decoded.DolbyRateDenominator = static_cast<uint32_t>(rate.den);
    constexpr AVRational ticks{1, 10000000};
    decoded.DolbyDurationTicks = source->duration > 0
        ? av_rescale_q(source->duration, stream->time_base, ticks)
        : av_rescale_q(1, av_inv_q(rate), ticks);
    decoded.Hdr10Metadata.reset();
    decoded.DolbyRpu.assign(rpu->data, rpu->data + rpu->size);
    // Request PQ for the effect output, without changing the source metadata.
    decoded.HdrKind = VideoHdrKind::Hdr10;
}
} // namespace winrt::NoiraPlayer::Native::implementation::dv5
