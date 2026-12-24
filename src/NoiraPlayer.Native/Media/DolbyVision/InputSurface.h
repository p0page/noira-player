#pragma once
#include <d3d11_4.h>
#include "Effect.h"

namespace winrt::NoiraPlayer::Native::implementation::dv5
{
// Resolve a decoder array slice on the rendering device. Keep the original P010 samples.
class InputSurface
{
    Ptr<ID3D11Texture2D> texture;
    Ptr<ID3D11DeviceContext> context;
    UINT width{}, height{};

  public:
    ID3D11Texture2D *Copy(ID3D11Device *device, ID3D11Texture2D *source, UINT slice, UINT activeWidth = 0, UINT activeHeight = 0)
    {
        D3D11_TEXTURE2D_DESC desc{};
        source->GetDesc(&desc);
        require(desc.Format == DXGI_FORMAT_P010 && desc.MipLevels == 1 && slice < desc.ArraySize, "DV5 P010 input");
        if (activeWidth && activeHeight)
        {
            require(activeWidth <= desc.Width && activeHeight <= desc.Height && !(activeWidth & 1) && !(activeHeight & 1),
                    "DV5 P010 crop");
            desc.Width = activeWidth;
            desc.Height = activeHeight;
        }
        if (!texture || width != desc.Width || height != desc.Height)
        {
            desc.ArraySize = 1;
            desc.MiscFlags = 0;
            desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
            desc.Usage = D3D11_USAGE_DEFAULT;
            desc.CPUAccessFlags = 0;
            winrt::check_hresult(device->CreateTexture2D(&desc, nullptr, texture.ReleaseAndGetAddressOf()));
            device->GetImmediateContext(context.ReleaseAndGetAddressOf());
            width = desc.Width;
            height = desc.Height;
        }
        D3D11_BOX crop{0, 0, 0, width, height, 1};
        context->CopySubresourceRegion(texture.Get(), 0, 0, 0, 0, source, slice, &crop);
        return texture.Get();
    }
};
} // namespace winrt::NoiraPlayer::Native::implementation::dv5
