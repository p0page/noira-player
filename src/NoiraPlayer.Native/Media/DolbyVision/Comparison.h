#pragma once
#include <winrt/Windows.ApplicationModel.h>
#include <winrt/Windows.Storage.h>
#include "Effect.h"

namespace winrt::NoiraPlayer::Native::implementation::dv5
{
inline bool CompareEnabled() noexcept
{
    try
    {
        auto root = Windows::ApplicationModel::Package::Current().InstalledLocation().Path();
        auto path = std::wstring(root) + L"\\compare-dv5.txt";
        auto file = CreateFile2(path.c_str(), GENERIC_READ, FILE_SHARE_READ, OPEN_EXISTING, nullptr);
        if (file == INVALID_HANDLE_VALUE)
            return false;
        CloseHandle(file);
        return true;
    }
    catch (...)
    {
        return false;
    }
}

// Only enabled for the parity package. Compare the same RGB10 output pixels
// for each pair, before scaling. No frame data is written to disk.
class Comparison
{
    Ptr<ID3D11Texture2D> staging;
    Ptr<ID3D11DeviceContext> context;
    unsigned pairs{};
    std::vector<UINT> Read(ID3D11Texture2D *texture, UINT index)
    {
        D3D11_TEXTURE2D_DESC desc{};
        texture->GetDesc(&desc);
        if (!staging)
        {
            Ptr<ID3D11Device> device;
            texture->GetDevice(&device);
            device->GetImmediateContext(&context);
            desc.BindFlags = desc.MiscFlags = 0;
            desc.Usage = D3D11_USAGE_STAGING;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            desc.ArraySize = 1;
            winrt::check_hresult(device->CreateTexture2D(&desc, nullptr, &staging));
        }
        std::vector<UINT> grid;
        grid.reserve((desc.Width / 16 + 1) * (desc.Height / 16 + 1));
        context->CopySubresourceRegion(staging.Get(), 0, 0, 0, 0, texture, index, nullptr);
        D3D11_MAPPED_SUBRESOURCE mapped{};
        winrt::check_hresult(context->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &mapped));
        for (UINT y = 8; y < desc.Height; y += 16)
        {
            auto row = reinterpret_cast<UINT const *>(static_cast<BYTE const *>(mapped.pData) + mapped.RowPitch * y);
            for (UINT x = 8; x < desc.Width; x += 16)
                grid.push_back(row[x] & 0x3fffffff);
        }
        context->Unmap(staging.Get(), 0);
        return grid;
    }

  public:
    void Check(LONGLONG pts, ID3D11Texture2D *ref, UINT refIdx, ID3D11Texture2D *texture, UINT idx)
    {
        auto a = Read(ref, refIdx);
        auto b = Read(texture, idx);
        require(!a.empty() && a.size() == b.size(), "comparison-size");
        unsigned different{}, peak{};
        double error{}, mean[2][3]{};
        for (size_t j = 0; j < a.size(); ++j)
        {
            different += a[j] != b[j];
            for (unsigned c = 0; c < 3; ++c)
            {
                int x = (a[j] >> (10 * c)) & 1023, y = (b[j] >> (10 * c)) & 1023;
                auto delta = static_cast<unsigned>(abs(x - y));
                peak = (std::max)(peak, delta);
                error += delta;
                mean[0][c] += x;
                mean[1][c] += y;
            }
        }
        double n = static_cast<double>(a.size());
        auto folder = Windows::Storage::ApplicationData::Current().LocalFolder();
        auto path = std::wstring(folder.Path()) + L"\\dv5-rgb.log";
        auto file = CreateFile2(path.c_str(), pairs ? FILE_APPEND_DATA : GENERIC_WRITE,
                                FILE_SHARE_READ | FILE_SHARE_WRITE, pairs ? OPEN_ALWAYS : CREATE_ALWAYS, nullptr);
        if (file != INVALID_HANDLE_VALUE)
        {
            char line[256]{};
            auto size = sprintf_s(
                line, "pts=%lld pixels=%zu diff=%u max=%u mae=%.3f ref=%.2f,%.2f,%.2f local=%.2f,%.2f,%.2f\r\n", pts,
                a.size(), different, peak, error / (3 * n), mean[0][0] / n, mean[0][1] / n, mean[0][2] / n,
                mean[1][0] / n, mean[1][1] / n, mean[1][2] / n);
            DWORD written{};
            if (size > 0)
                WriteFile(file, line, static_cast<DWORD>(size), &written, nullptr);
            CloseHandle(file);
            ++pairs;
        }
    }
};
} // namespace winrt::NoiraPlayer::Native::implementation::dv5
