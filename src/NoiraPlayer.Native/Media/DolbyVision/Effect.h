#pragma once
#include <winrt/base.h>
#include <wrl/client.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mftransform.h>
#include <vector>
#pragma comment(lib, "mfuuid.lib")

namespace winrt::NoiraPlayer::Native::implementation::dv5
{
template <typename I> using Ptr = Microsoft::WRL::ComPtr<I>;

inline void require(bool ok, char const *message)
{
    if (!ok)
        throw winrt::hresult_error(E_FAIL, winrt::to_hstring(message));
}

struct MediaFoundation
{
    MediaFoundation()
    {
        winrt::check_hresult(MFStartup(MF_VERSION));
    }
    ~MediaFoundation()
    {
        MFShutdown();
    }
};

inline Ptr<IMFTransform> Activate()
{
    MFT_REGISTER_TYPE_INFO format{MFMediaType_Video, MFVideoFormat_P010};
    IMFActivate **list = nullptr;
    UINT32 count = 0;
    winrt::check_hresult(
        MFTEnumEx(MFT_CATEGORY_VIDEO_RENDERER_EFFECT, MFT_ENUM_FLAG_ALL, &format, nullptr, &list, &count));
    Ptr<IMFActivate> selected;
    for (UINT i = 0; i < count; i++)
    {
        PROPVARIANT profiles{};
        if (SUCCEEDED(list[i]->GetItem(MFT_ENUM_VIDEO_RENDERER_EXTENSION_PROFILE, &profiles)) &&
            profiles.vt == (VT_VECTOR | VT_LPWSTR))
        {
            for (UINT j = 0; j < profiles.calpwstr.cElems; j++)
                if (!wcscmp(profiles.calpwstr.pElems[j], L"dvhe.05"))
                    selected = list[i];
        }
        PropVariantClear(&profiles);
        list[i]->Release();
    }
    CoTaskMemFree(list);
    if (!selected)
        throw winrt::hresult_error(E_NOTIMPL, L"Dolby Vision Profile 5 requires a compatible system video extension.");
    Ptr<IMFTransform> effect;
    winrt::check_hresult(selected->ActivateObject(IID_PPV_ARGS(&effect)));
    return effect;
}

struct Payload
{
    BYTE const *data;
    size_t size;
};

// FFmpeg 8 returns the RPU payload with emulation prevention bytes, without the HEVC header.
// MF expects a NAL unit (UNSPEC62, layer 0, temporal_id_plus1 1) without emulation prevention.
inline void Forward(IMFSample *input, Payload const &rpu, LONGLONG timestamp, bool includeTime = true)
{
    std::vector<BYTE> nal{0x7c, 1};
    for (size_t i = 0; i < rpu.size; i++)
    {
        if (i >= 2 && rpu.data[i] == 3 && !rpu.data[i - 1] && !rpu.data[i - 2] && i + 1 < rpu.size &&
            rpu.data[i + 1] <= 3)
            continue;
        nal.push_back(rpu.data[i]);
    }
    Ptr<IMFCollection> units;
    winrt::check_hresult(MFCreateCollection(&units));
    Ptr<IMFSample> unit;
    winrt::check_hresult(MFCreateSample(&unit));
    Ptr<IMFMediaBuffer> bytes;
    winrt::check_hresult(MFCreateMemoryBuffer((DWORD)nal.size(), &bytes));
    BYTE *p = nullptr;
    winrt::check_hresult(bytes->Lock(&p, nullptr, nullptr));
    memcpy(p, nal.data(), nal.size());
    winrt::check_hresult(bytes->Unlock());
    winrt::check_hresult(bytes->SetCurrentLength((DWORD)nal.size()));
    if (includeTime)
        winrt::check_hresult(unit->SetSampleTime(timestamp));
    winrt::check_hresult(unit->AddBuffer(bytes.Get()));
    winrt::check_hresult(unit->SetUINT32(MFSampleExtension_ForwardedDecodeUnitType, MF_DECODE_UNIT_NAL));
    winrt::check_hresult(units->AddElement(unit.Get()));
    winrt::check_hresult(input->SetUnknown(MFSampleExtension_ForwardedDecodeUnits, units.Get()));
}

inline Ptr<IMFTransform> CreateEffect(IMFDXGIDeviceManager *manager, UINT w, UINT h, UINT num, UINT den, bool hdr)
{
    auto effect = Activate();
    winrt::check_hresult(effect->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, reinterpret_cast<ULONG_PTR>(manager)));
    Ptr<IMFMediaType> in;
    winrt::check_hresult(MFCreateMediaType(&in));
    winrt::check_hresult(in->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video));
    winrt::check_hresult(in->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_P010));
    winrt::check_hresult(in->SetString(MF_MT_VIDEO_RENDERER_EXTENSION_PROFILE, L"dvhe.05"));
    winrt::check_hresult(MFSetAttributeSize(in.Get(), MF_MT_FRAME_SIZE, w, h));
    winrt::check_hresult(MFSetAttributeRatio(in.Get(), MF_MT_FRAME_RATE, num, den));
    winrt::check_hresult(MFSetAttributeRatio(in.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1));
    winrt::check_hresult(in->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive));
    winrt::check_hresult(effect->SetInputType(0, in.Get(), 0));
    for (DWORD i = 0;; i++)
    {
        Ptr<IMFMediaType> out;
        winrt::check_hresult(effect->GetOutputAvailableType(0, i, &out));
        GUID fmt{};
        winrt::check_hresult(out->GetGUID(MF_MT_SUBTYPE, &fmt));
        if (fmt != (hdr ? MFVideoFormat_A2R10G10B10 : MFVideoFormat_ARGB32) ||
            MFGetAttributeUINT32(out.Get(), MF_MT_TRANSFER_FUNCTION, 0) !=
                static_cast<UINT32>(hdr ? MFVideoTransFunc_2084 : MFVideoTransFunc_sRGB) ||
            MFGetAttributeUINT32(out.Get(), MF_MT_VIDEO_PRIMARIES, 0) !=
                static_cast<UINT32>(hdr ? MFVideoPrimaries_BT2020 : MFVideoPrimaries_BT709))
            continue;
        winrt::check_hresult(effect->SetOutputType(0, out.Get(), 0));
        break;
    }
    MFT_OUTPUT_STREAM_INFO oi{};
    winrt::check_hresult(effect->GetOutputStreamInfo(0, &oi));
    require(oi.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES, "sample-allocator");
    winrt::check_hresult(effect->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0));
    winrt::check_hresult(effect->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0));
    return effect;
}
} // namespace winrt::NoiraPlayer::Native::implementation::dv5
