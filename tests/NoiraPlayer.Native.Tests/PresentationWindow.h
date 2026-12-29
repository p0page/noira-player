#pragma once

// Opt-in desktop probe. Present an actual composition swap chain without
// changing the desktop refresh rate, HDR setting, audio endpoint or focus.
#include "DxDeviceResources.h"
#include <cstdio>
#include <dcomp.h>
#include <future>
#include <thread>
#include <vector>
#include <windows.h>
#include <wrl/client.h>
#include <winrt/base.h>

#pragma comment(lib, "dcomp.lib")
#pragma comment(lib, "user32.lib")

class PresentationWindow final
{
public:
    void Attach(ID3D11Device* device, IDXGISwapChain3* swapChain)
    {
        std::promise<HWND> ready;
        auto handle = ready.get_future();
        m_thread = std::thread([this, signal = std::move(ready)]() mutable
        {
            m_threadId = GetCurrentThreadId();
            SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            WNDCLASSW cls{};
            cls.lpfnWndProc = DefWindowProcW;
            cls.hInstance = GetModuleHandleW(nullptr);
            cls.lpszClassName = L"NoiraPresentationProbe";
            auto window = RegisterClassW(&cls) ? CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_NOREDIRECTIONBITMAP | WS_EX_TOPMOST,
                cls.lpszClassName, L"Noira presentation test", WS_POPUP, 32, 32, 640, 360,
                nullptr, nullptr, cls.hInstance, nullptr) : nullptr;
            signal.set_value(window);
            if (!window) return;
            MSG message{};
            while (GetMessageW(&message, nullptr, 0, 0) > 0)
            {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
            DestroyWindow(window);
            UnregisterClassW(cls.lpszClassName, cls.hInstance);
        });
        auto const window = handle.get();
        if (!window) throw winrt::hresult_error(E_FAIL, L"Cannot create presentation test window.");
        Microsoft::WRL::ComPtr<IDXGIDevice> dx;
        winrt::check_hresult(device->QueryInterface(IID_PPV_ARGS(&dx)));
        winrt::check_hresult(DCompositionCreateDevice(dx.Get(), IID_PPV_ARGS(&m_composition)));
        winrt::check_hresult(m_composition->CreateTargetForHwnd(window, TRUE, &m_target));
        winrt::check_hresult(m_composition->CreateVisual(&m_visual));
        winrt::check_hresult(m_visual->SetContent(swapChain));
        winrt::check_hresult(m_target->SetRoot(m_visual.Get()));
        winrt::check_hresult(m_composition->Commit());
        ShowWindowAsync(window, SW_SHOWNOACTIVATE);
        m_window = window;
        m_initialHz = ReadModeHz();
    }

    // Query the active path, not the integer desktop setting or the frame
    // rate suggested by the offscreen policy. Clones have no single target.
    double StableModeHz() const
    {
        if (!m_initialHz) return 0;
        const auto end = ReadModeHz();
        return m_initialHz == end ? end : 0;
    }

    // Run AFTER the media graph stops. Saturate this same VSync swap chain
    // with black frames. No audio, decoder, source rate or HDMI mode change.
    // Deliberately do not report this control as movie playback evidence.
    static void MeasureQueue(winrt::NoiraPlayer::Native::implementation::DxDeviceResources& resources)
    {
        using winrt::NoiraPlayer::Native::implementation::PresentationTiming;
        Microsoft::WRL::ComPtr<IDXGIDevice1> device;
        winrt::check_hresult(resources.Device()->QueryInterface(IID_PPV_ARGS(&device)));
        UINT original{};
        winrt::check_hresult(device->GetMaximumFrameLatency(&original));
        LARGE_INTEGER freq{};
        QueryPerformanceFrequency(&freq);
        auto now = [] {
            LARGE_INTEGER stamp{};
            QueryPerformanceCounter(&stamp);
            return stamp.QuadPart;
        };
        for (UINT requested : {1u, 3u, 1u})
        {
            UINT applied{};
            winrt::check_hresult(device->SetMaximumFrameLatency(requested));
            winrt::check_hresult(device->GetMaximumFrameLatency(&applied));
            PresentationTiming tracker(freq.QuadPart);
            for (unsigned i = 0; i < 96; ++i)
            {
                auto const start = now();
                if (!resources.ClearToBlack()) throw winrt::hresult_error(E_FAIL);
                auto const end = now();
                auto const feedback = resources.ReadPresentationFeedback();
                tracker.Observe({start, start, end}, feedback, now());
            }
            auto const s = tracker.Snapshot(now(), applied);
            std::fprintf(stderr, "labQueue %u %u %llu %llu %u %.3f %.3f\n",
                requested, applied, s.Submitted, s.Matched, s.WindowMatched, s.RefreshHz, s.ReturnToDisplayMs);
        }
        winrt::check_hresult(device->SetMaximumFrameLatency(original));
    }

    ~PresentationWindow()
    {
        if (m_thread.joinable())
        {
            PostThreadMessageW(m_threadId, WM_QUIT, 0, 0);
            m_thread.join();
        }
    }

private:
    double ReadModeHz() const
    {
        const auto monitor = MonitorFromWindow(m_window, MONITOR_DEFAULTTONULL);
        MONITORINFOEXW info{};
        info.cbSize = sizeof(info);
        if (!monitor || !GetMonitorInfoW(monitor, &info)) return 0;
        UINT32 count{}, size{};
        if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &count, &size) != ERROR_SUCCESS ||
            !count || !size) return 0;
        std::vector<DISPLAYCONFIG_PATH_INFO> paths(count);
        std::vector<DISPLAYCONFIG_MODE_INFO> modes(size);
        if (QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &count, paths.data(), &size, modes.data(), nullptr)
            != ERROR_SUCCESS) return 0;
        double hz{};
        for (UINT32 i = 0; i < count; ++i)
        {
            const auto& path = paths[i];
            DISPLAYCONFIG_SOURCE_DEVICE_NAME name{};
            name.header = {DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, sizeof(name),
                path.sourceInfo.adapterId, path.sourceInfo.id};
            if (DisplayConfigGetDeviceInfo(&name.header) != ERROR_SUCCESS) return 0;
            if (lstrcmpiW(info.szDevice, name.viewGdiDeviceName) != 0) continue;
            const auto index = path.targetInfo.modeInfoIdx;
            if (hz || index >= size || modes[index].infoType != DISPLAYCONFIG_MODE_INFO_TYPE_TARGET)
                return 0;
            const auto rate = modes[index].targetMode.targetVideoSignalInfo.vSyncFreq;
            if (!rate.Numerator || !rate.Denominator) return 0;
            hz = double(rate.Numerator) / rate.Denominator;
        }
        return hz;
    }

    HWND m_window{};
    double m_initialHz{};
    DWORD m_threadId{};
    std::thread m_thread;
    Microsoft::WRL::ComPtr<IDCompositionDevice> m_composition;
    Microsoft::WRL::ComPtr<IDCompositionTarget> m_target;
    Microsoft::WRL::ComPtr<IDCompositionVisual> m_visual;
};
