// External, process-scoped diagnostic. Emit marker numbers and tone levels, never pixels or PCM.
#define NOMINMAX
#include <windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <mmdeviceapi.h>
#include <d3d11.h>
#include <DirectXPackedVector.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <algorithm>
#include <cmath>
#include <cstdio>

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;

struct Activation : implements<Activation, IActivateAudioInterfaceCompletionHandler> {
    handle ready{CreateEvent(nullptr, TRUE, FALSE, nullptr)};
    HRESULT result = E_FAIL;
    com_ptr<IUnknown> object;
    HRESULT __stdcall ActivateCompleted(IActivateAudioInterfaceAsyncOperation* op) noexcept override {
        HRESULT status = op->GetActivateResult(&result, object.put());
        if (FAILED(status)) result = status;
        SetEvent(ready.get());
        return S_OK;
    }
};

com_ptr<IAudioClient> processAudio(DWORD pid) {
    AUDIOCLIENT_ACTIVATION_PARAMS params{};
    params.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    params.ProcessLoopbackParams.TargetProcessId = pid;
    params.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
    PROPVARIANT data{};
    data.vt = VT_BLOB;
    data.blob = {sizeof(params), reinterpret_cast<BYTE*>(&params)};
    auto handler = make_self<Activation>();
    com_ptr<IActivateAudioInterfaceAsyncOperation> operation;
    check_hresult(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
        __uuidof(IAudioClient), &data, handler.get(), operation.put()));
    if (WaitForSingleObject(handler->ready.get(), 3000) != WAIT_OBJECT_0) throw hresult_error(E_PENDING);
    check_hresult(handler->result);
    auto client = handler->object.as<IAudioClient>();
    WAVEFORMATEX format{WAVE_FORMAT_PCM, 2, 48000, 192000, 4, 16, 0};
    check_hresult(client->Initialize(AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, 2000000, 0, &format, nullptr));
    return client;
}

struct Target { DWORD pid; HWND window{}; };
BOOL CALLBACK matchWindow(HWND window, LPARAM arg) {
    auto& target = *reinterpret_cast<Target*>(arg);
    DWORD process{};
    GetWindowThreadProcessId(window, &process);
    wchar_t name[128]{};
    GetClassNameW(window, name, 128);
    if (process == target.pid && wcscmp(name, L"Windows.UI.Core.CoreWindow") == 0) {
        target.window = GetAncestor(window, GA_ROOT);
        return FALSE;
    }
    return TRUE;
}
BOOL CALLBACK visit(HWND window, LPARAM arg) {
    if (!matchWindow(window, arg)) return FALSE;
    EnumChildWindows(window, matchWindow, arg);
    return !reinterpret_cast<Target*>(arg)->window;
}

// Only the synthetic tracks fixture has a blank lower band. Count bright
// pixels in its centre and in two side gutters. Never persist a frame.
void readSubtitleBand(ID3D11Device* device, ID3D11DeviceContext* context,
    ID3D11Texture2D* texture, D3D11_TEXTURE2D_DESC d, com_ptr<ID3D11Texture2D>& band,
    long long stamp) {
    if (d.Width < 320 || d.Height < 180) return;
    const UINT y = d.Height/2 + static_cast<UINT>(80*std::min(d.Width/640.,d.Height/360.));
    const D3D11_BOX box{d.Width/10,y,0,d.Width*9/10,d.Height*98/100,1};
    d.Width = box.right-box.left;
    d.Height = box.bottom-box.top;
    if (!band) {
        d.Usage = D3D11_USAGE_STAGING;
        d.BindFlags = d.MiscFlags = 0;
        d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        check_hresult(device->CreateTexture2D(&d, nullptr, band.put()));
    }
    context->CopySubresourceRegion(band.get(),0,0,0,0,texture,0,&box);
    D3D11_MAPPED_SUBRESOURCE data{};
    check_hresult(context->Map(band.get(),0,D3D11_MAP_READ,0,&data));
    unsigned centre=0, sides=0;
    for (UINT row=0;row<d.Height;row+=2) {
        auto pixels = static_cast<const BYTE*>(data.pData) + data.RowPitch*row;
        for (UINT x=0;x<d.Width;x+=2) {
            auto p = pixels + x*4;
            if (p[0]>175 && p[1]>175 && p[2]>175) {
                if (x>=d.Width/4 && x<d.Width*3/4) ++centre;
                else ++sides;
            }
        }
    }
    context->Unmap(band.get(),0);
    const double scale = 800000./d.Width/d.Height;
    printf("s %lld %.2f %.2f\n", stamp,centre*scale,sides*scale);
}

int main(int argc, char** argv) try {
    const bool soak = argc == 3 && strcmp(argv[2], "soak") == 0;
    const bool marked = argc == 3 && (strcmp(argv[2], "marked") == 0 || strcmp(argv[2], "marked-pq") == 0);
    const bool tracks = argc == 3 && strcmp(argv[2], "tracks") == 0;
    const bool natural = soak || tracks || (argc == 3 && strcmp(argv[2], "natural") == 0);
    const bool fp16 = argc == 3 && (strcmp(argv[2], "pq") == 0 || strcmp(argv[2], "marked-pq") == 0);
    const bool controls = argc == 3 && strcmp(argv[2], "controls") == 0;
    if (argc != 2 && !natural && !fp16 && !controls && !marked) return 2;
    init_apartment();
    Target target{static_cast<DWORD>(strtoul(argv[1], nullptr, 10))};
    for (int i=0; i<100 && !target.window; ++i) {
        EnumWindows(visit, reinterpret_cast<LPARAM>(&target));
        if (!target.window) Sleep(20);
    }
    if (!target.window) { fprintf(stderr, "window-not-found\n"); return 2; }
    auto client = processAudio(target.pid);
    com_ptr<IAudioCaptureClient> audio;
    check_hresult(client->GetService(IID_PPV_ARGS(audio.put())));
    com_ptr<ID3D11Device> device;
    com_ptr<ID3D11DeviceContext> context;
    check_hresult(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, device.put(), nullptr, context.put()));
    com_ptr<IInspectable> inspectable;
    check_hresult(CreateDirect3D11DeviceFromDXGIDevice(device.as<IDXGIDevice>().get(), inspectable.put()));
    auto interop = get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
    GraphicsCaptureItem item{nullptr};
    check_hresult(interop->CreateForWindow(target.window, guid_of<GraphicsCaptureItem>(), put_abi(item)));
    auto pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
        inspectable.as<Direct3D11::IDirect3DDevice>(), fp16 ? DirectXPixelFormat::R16G16B16A16Float :
            DirectXPixelFormat::B8G8R8A8UIntNormalized, 3, item.Size());
    auto session = pool.CreateCaptureSession(item);
    session.IsCursorCaptureEnabled(false);
    session.StartCapture();
    check_hresult(client->Start());
    com_ptr<ID3D11Texture2D> sample, band;
    UINT captureWidth{}, captureHeight{};
    long long nextBand{};
    const auto start = GetTickCount64();
    if (natural || controls || marked) {
        FILETIME utc{};
        LARGE_INTEGER counter{}, frequency{};
        QueryPerformanceFrequency(&frequency);
        QueryPerformanceCounter(&counter);
        GetSystemTimePreciseAsFileTime(&utc);
        ULARGE_INTEGER fileTime{};
        fileTime.LowPart = utc.dwLowDateTime;
        fileTime.HighPart = utc.dwHighDateTime;
        printf("t %.3f %.3f\n", counter.QuadPart*1000.0/frequency.QuadPart,
            (fileTime.QuadPart-116444736000000000ull)/10000.0);
    }
    while (GetTickCount64()-start < (soak ? 820000u : (natural || marked) ? 185000u : controls ? 36000u : 18000u) && IsWindow(target.window)) {
        UINT32 count{};
        check_hresult(audio->GetNextPacketSize(&count));
        while (count) {
            BYTE* bytes{}; DWORD flags{}; UINT64 qpc{};
            check_hresult(audio->GetBuffer(&bytes, &count, &flags, nullptr, &qpc));
            double x=0, y=0;
            if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT)) {
                for (UINT32 i=0;i<count;++i) {
                    auto v = reinterpret_cast<const short*>(bytes)[i*2];
                    if (natural) {
                        auto r = reinterpret_cast<const short*>(bytes)[i*2+1];
                        x += (double(v)*v + double(r)*r)/2;
                        continue;
                    }
                    auto phase = i * (6.28318530718 * 997 / 48000);
                    x += v*cos(phase); y += v*sin(phase);
                }
            }
            check_hresult(audio->ReleaseBuffer(count));
            printf("a %llu %.1f %u %u\n", qpc, natural ? sqrt(x/count) : hypot(x,y)/count, count, flags);
            check_hresult(audio->GetNextPacketSize(&count));
        }
        if (auto frame = pool.TryGetNextFrame()) {
            auto access = frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
            com_ptr<ID3D11Texture2D> texture;
            check_hresult(access->GetInterface(IID_PPV_ARGS(texture.put())));
            D3D11_TEXTURE2D_DESC d{};
            texture->GetDesc(&d);
            const auto w = d.Width, h = d.Height;
            if (sample && (w!=captureWidth || h!=captureHeight)) {
                fprintf(stderr, "window-resized\n");
                return 2;
            }
            if (tracks && frame.SystemRelativeTime().count()>=nextBand) {
                const auto stamp=frame.SystemRelativeTime().count();
                readSubtitleBand(device.get(),context.get(),texture.get(),d,band,stamp);
                nextBand=stamp+1000000; // 100 ms
            }
            if (!sample) {
                captureWidth=w;
                captureHeight=h;
                d.Height = 2; d.Usage = D3D11_USAGE_STAGING; d.BindFlags = 0;
                d.MiscFlags = 0; d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
                check_hresult(device->CreateTexture2D(&d, nullptr, sample.put()));
            }
            for (int row=0;row<2;row++) {
                UINT y = h/2 + static_cast<int>((row?24:-24)*std::min(w/640.,h/360.));
                D3D11_BOX line{0,y,0,w,y+1,1};
                context->CopySubresourceRegion(sample.get(),0,0,row,0,texture.get(),0,&line);
            }
            D3D11_MAPPED_SUBRESOURCE mapped{};
            check_hresult(context->Map(sample.get(),0,D3D11_MAP_READ,0,&mapped));
            if (natural) {
                unsigned signature = 2166136261u;
                for (unsigned row=0; row<2; ++row) {
                    auto pixels = static_cast<const BYTE*>(mapped.pData) + row*mapped.RowPitch;
                    for (unsigned i=w/5; i<4*w/5; i+=5)
                        signature = (signature ^ (pixels[4*i+1] >> 3)) * 16777619u;
                }
                context->Unmap(sample.get(),0);
                printf("v %lld %u\n", frame.SystemRelativeTime().count(), signature);
                Sleep(3);
                continue;
            }
            int code=0, inverse=0;
            float brightest=0, darkest=10000;
            for (int i=0;i<12;++i) {
                const int offset = static_cast<int>((i-5.5)*std::min(w/640.,h/360.)*32);
                const int center = static_cast<int>(w/2)+offset;
                const int step = static_cast<int>(std::min(w/640.,h/360.)*4);
                int white = 0, black = 0;
                for (int j=-2;j<=2;j++) {
                    const int index = std::clamp(center+j*step,0,static_cast<int>(w)-1);
                    auto pixels = static_cast<const BYTE*>(mapped.pData);
                    if (fp16) {
                        auto green = [&](unsigned row) {
                            auto p = reinterpret_cast<const uint16_t*>(pixels + row*mapped.RowPitch);
                            return DirectX::PackedVector::XMConvertHalfToFloat(p[index*4+1]);
                        };
                        float high=green(0), low=green(1);
                        white += high>0.5f;
                        black += low<0.5f;
                        if (i==0) {
                            brightest=std::max(brightest,high);
                            darkest=std::min(darkest,low);
                        }
                    } else {
                        white += pixels[index*4+1]>120;
                        black += pixels[mapped.RowPitch+index*4+1]<120;
                    }
                }
                code = code*2 + (white>=3);
                inverse = inverse*2 + (black>=3);
            }
            context->Unmap(sample.get(),0);
            if (fp16) printf("p %lld %.4f %.4f\n",frame.SystemRelativeTime().count(),brightest,darkest);
            printf("v %lld %d\n", frame.SystemRelativeTime().count(), code==inverse ? code : -1);
        }
        Sleep(3);
    }
    client->Stop();
    session.Close(); pool.Close();
    return 0;
} catch (const hresult_error& e) {
    fprintf(stderr, "observer HRESULT=%08x\n", static_cast<unsigned>(e.code().value));
    return 2;
}
