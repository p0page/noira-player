#pragma once

#include "DxDeviceResources.h"
#include "HdrDisplayController.h"
#include "Media/PlaybackGraph.h"
#include "NativePlaybackEngine.g.h"

#include <atomic>
#include <exception>
#include <memory>
#include <mutex>

namespace winrt::NoiraPlayer::Native::implementation
{
    struct NativePlaybackEngine : NativePlaybackEngineT<NativePlaybackEngine>
    {
        NativePlaybackEngine();

        winrt::event_token StateChanged(NoiraPlayer::Native::NativePlaybackStateChangedHandler const& handler);
        void StateChanged(winrt::event_token const& token) noexcept;

        void SetSubtitleBottomInset(float fraction) noexcept;
        void SetAudioDelay(int32_t sdrMs, int32_t hdrMs) noexcept;
        void AttachSurface(winrt::Windows::UI::Xaml::Controls::SwapChainPanel const& panel);
        int64_t CurrentPositionTicks() const;
        int64_t DurationTicks() const;
        bool TryGetSelectedSubtitle(int32_t& streamIndex) const;
        NoiraPlayer::Native::NativePlaybackStatus DisplayStatus() const;
        NoiraPlayer::Native::NativePlaybackQualityMetrics QualityMetrics() const;

        winrt::Windows::Foundation::IAsyncAction OpenAsync(NoiraPlayer::Native::NativePlaybackOpenRequest request);
        winrt::Windows::Foundation::IAsyncAction PauseAsync();
        winrt::Windows::Foundation::IAsyncAction ResumeAsync();
        winrt::Windows::Foundation::IAsyncAction SeekAsync(int64_t positionTicks);
        winrt::Windows::Foundation::IAsyncAction StopAsync();
        winrt::Windows::Foundation::IAsyncAction SwitchAudioStreamAsync(int32_t audioStreamIndex);
        winrt::Windows::Foundation::IAsyncAction SwitchSubtitleStreamAsync(int32_t subtitleStreamIndex);
        winrt::Windows::Foundation::IAsyncAction SwitchExternalSubtitleAsync(int32_t index, winrt::hstring text);
        winrt::Windows::Foundation::IAsyncAction DisableSubtitlesAsync();

    private:
        void ApplySwapChainColorSpace(HdrDisplaySnapshot const& snapshot);
        bool OnGraphHdrOutputChanged(bool desiredHdrOutput, double preferredRefreshRate);
        void OnGraphStateChanged(PlaybackGraphState state, winrt::hstring const& message);
        void RaiseFailed(std::exception const& error);
        void RaiseFailed(winrt::hresult_error const& error);
        void Raise(NoiraPlayer::Native::NativePlaybackState state, winrt::hstring const& message = L"");
        void UpdateDisplayStatus(HdrDisplaySnapshot const& snapshot);
        void ResetLastInteractionTiming() noexcept;
        void StoreLastInteractionTiming(
            winrt::hstring const& scenario,
            PlaybackGraphSwitchTiming const& timing) noexcept;

        winrt::event<NoiraPlayer::Native::NativePlaybackStateChangedHandler> m_stateChanged;
        DxDeviceResources m_dx;
        HdrDisplayController m_hdr;
        std::atomic_bool m_probeOnOpen{true};
        int64_t m_positionTicks{0};
        NoiraPlayer::Native::NativePlaybackStatus m_displayStatus{nullptr};
        mutable std::mutex m_displayMutex;
        mutable std::mutex m_interactionTimingMutex;
        PlaybackGraphSwitchTiming m_lastInteractionTiming;
        winrt::hstring m_lastInteractionScenario;
        uint64_t m_lastInteractionSequence{0};
        // The graph joins its render thread on destruction. Its callbacks use
        // the controller, status and mutexes above until that join completes.
        std::unique_ptr<PlaybackGraph> m_graph;
    };
}

namespace winrt::NoiraPlayer::Native::factory_implementation
{
    struct NativePlaybackEngine : NativePlaybackEngineT<NativePlaybackEngine, implementation::NativePlaybackEngine>
    {
    };
}
