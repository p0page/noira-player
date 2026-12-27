#pragma once

// Opt-in desktop probe. Present an actual composition swap chain without
// changing the desktop refresh rate, HDR setting, audio endpoint or focus.
#include "DxDeviceResources.h"
#include <cstdio>
#include <dcomp.h>
#include <future>
#include <thread>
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
    DWORD m_threadId{};
    std::thread m_thread;
    Microsoft::WRL::ComPtr<IDCompositionDevice> m_composition;
    Microsoft::WRL::ComPtr<IDCompositionTarget> m_target;
    Microsoft::WRL::ComPtr<IDCompositionVisual> m_visual;
};
