#include "pch.h"
#include "HdrDisplayController.h"
#include "HdrDisplayRefreshRateSnapshot.h"
#include "HdrDisplayModePolicy.h"
#include "NativePlaybackDiagnostics.h"

#include <cmath>
#include <memory>
#include <ppl.h>
#include <sdkddkver.h>
#include <string>

#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Metadata.h>
#include <winrt/Windows.Graphics.Display.h>
#include <winrt/Windows.Graphics.Display.Core.h>

namespace winrt::NoiraPlayer::Native::implementation
{
    using namespace winrt::Windows::Foundation::Metadata;
    using namespace winrt::Windows::Graphics::Display;
    using namespace winrt::Windows::Graphics::Display::Core;

    namespace
    {
        bool IsStaThread()
        {
#ifdef NTDDI_WIN10_CO
            return winrt::impl::is_sta_thread();
#else
            return winrt::impl::is_sta();
#endif
        }

        bool WaitForDisplayModeResult(winrt::Windows::Foundation::IAsyncOperation<bool> const& operation)
        {
            if (operation.Status() == winrt::Windows::Foundation::AsyncStatus::Completed)
            {
                return operation.GetResults();
            }

            if (!IsStaThread())
            {
                return operation.get();
            }

            auto sync = std::make_shared<Concurrency::event>();
            operation.Completed([sync](auto&&, auto&&)
            {
                sync->set();
            });
            sync->wait();
            return operation.GetResults();
        }

        std::wstring FormatDisplayMode(HdmiDisplayMode const& mode)
        {
            if (mode == nullptr)
            {
                return L"null";
            }

            return std::to_wstring(mode.ResolutionWidthInRawPixels()) +
                L"x" +
                std::to_wstring(mode.ResolutionHeightInRawPixels()) +
                L"@" +
                std::to_wstring(mode.RefreshRate()) +
                L" color=" +
                std::to_wstring(static_cast<int32_t>(mode.ColorSpace())) +
                L" smpte2084=" +
                (mode.IsSmpte2084Supported() ? L"true" : L"false") +
                L" smpte2086=" +
                (mode.Is2086MetadataSupported() ? L"true" : L"false") +
                L" stereo=" +
                (mode.StereoEnabled() ? L"true" : L"false");
        }

        HdmiModeInfo Describe(HdmiDisplayMode const& mode)
        {
            return {mode.ResolutionWidthInRawPixels(), mode.ResolutionHeightInRawPixels(),
                mode.RefreshRate(), mode.StereoEnabled(),
                mode.ColorSpace() == HdmiDisplayColorSpace::BT2020, mode.IsSmpte2084Supported()};
        }

        HdmiDisplayMode FindDisplayMode(
            HdmiDisplayInformation const& hdmi, HdmiDisplayMode const& current,
            bool enableHdr, double preferredRefreshRate, HdmiDisplayMode* fallback = nullptr)
        {
            HdmiDisplayMode selected = nullptr;
            std::optional<HdmiModeRank> best, second;
            auto const initial = Describe(current);
            for (auto const& mode : hdmi.GetSupportedDisplayModes())
            {
                auto const rank = RankHdmiMode(Describe(mode), initial, enableHdr, preferredRefreshRate);
                if (!rank) continue;
                if (!best || *rank < *best)
                {
                    if (fallback) *fallback = selected;
                    second = best;
                    best = rank;
                    selected = mode;
                }
                else if (fallback && (!second || *rank < *second))
                {
                    *fallback = mode;
                    second = rank;
                }
            }
            AppendNativePlaybackDiagnostic(L"HdrDisplayController.FindDisplayMode selected " + FormatDisplayMode(selected));
            return selected;
        }

        bool RequestMode(HdmiDisplayInformation const& hdmi, HdmiDisplayMode const& mode, bool hdr)
        {
            auto option = hdr ? HdmiDisplayHdrOption::Eotf2084 : HdmiDisplayHdrOption::None;
            try
            {
                return WaitForDisplayModeResult(hdmi.RequestSetCurrentDisplayModeAsync(mode, option));
            }
            catch (winrt::hresult_error const& error)
            {
                AppendNativePlaybackDiagnostic(L"HDMI mode request failed: " + std::to_wstring(error.code().value));
                return false;
            }
        }

        void CaptureRefreshRate(HdrDisplaySnapshot& snapshot, HdmiDisplayMode const& mode)
        {
            snapshot.RefreshRateHz = HdrDisplayRefreshRateSnapshot::Normalize(
                mode != nullptr ? mode.RefreshRate() : 0.0);
        }
    }

    HdrDisplaySnapshot HdrDisplayController::Probe()
    try
    {
        AppendNativePlaybackDiagnostic(L"HdrDisplayController.Probe begin");
        HdrDisplaySnapshot snapshot;
        auto advancedHdrActive = false;
        m_desktopHdrActive = false;
        m_hdmi = nullptr;

        auto info = DisplayInformation::GetForCurrentView();
        AppendNativePlaybackDiagnostic(info != nullptr
            ? L"HdrDisplayController.Probe DisplayInformation available"
            : L"HdrDisplayController.Probe DisplayInformation unavailable");
        if (info != nullptr)
        {
            auto advanced = info.GetAdvancedColorInfo();
            AppendNativePlaybackDiagnostic(advanced != nullptr
                ? L"HdrDisplayController.Probe AdvancedColorInfo available"
                : L"HdrDisplayController.Probe AdvancedColorInfo unavailable");
            if (advanced != nullptr &&
                advanced.CurrentAdvancedColorKind() == AdvancedColorKind::HighDynamicRange)
            {
                snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_On;
                snapshot.IsHdrDisplayAvailable = true;
                snapshot.IsHdrOutputActive = true;
                advancedHdrActive = true;
                m_desktopHdrActive = true;
                AppendNativePlaybackDiagnostic(L"HdrDisplayController.Probe current view already HDR");
            }
        }

        if (!ApiInformation::IsTypePresent(L"Windows.Graphics.Display.Core.HdmiDisplayInformation"))
        {
            if (!advancedHdrActive)
            {
                snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Unsupported;
                snapshot.Message = L"HdmiDisplayInformation is unavailable.";
            }
            AppendNativePlaybackDiagnostic(L"HdrDisplayController.Probe HdmiDisplayInformation unavailable");
            return Remember(snapshot);
        }

        AppendNativePlaybackDiagnostic(L"HdrDisplayController.Probe GetForCurrentView begin");
        auto hdmi = HdmiDisplayInformation::GetForCurrentView();
        m_hdmi = hdmi;
        AppendNativePlaybackDiagnostic(hdmi != nullptr
            ? L"HdrDisplayController.Probe GetForCurrentView end available"
            : L"HdrDisplayController.Probe GetForCurrentView end null");
        if (hdmi == nullptr)
        {
            if (!advancedHdrActive)
            {
                snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Unsupported;
                snapshot.Message = L"No HDMI display information is available.";
            }
            return Remember(snapshot);
        }

        AppendNativePlaybackDiagnostic(L"HdrDisplayController.Probe GetCurrentDisplayMode begin");
        auto current = hdmi.GetCurrentDisplayMode();
        AppendNativePlaybackDiagnostic(current != nullptr
            ? L"HdrDisplayController.Probe GetCurrentDisplayMode end available"
            : L"HdrDisplayController.Probe GetCurrentDisplayMode end null");
        CaptureRefreshRate(snapshot, current);
        if (advancedHdrActive)
        {
            return Remember(snapshot);
        }

        snapshot.IsHdrDisplayAvailable =
            current != nullptr &&
            FindDisplayMode(hdmi, current, true, 0.0) != nullptr;
        snapshot.IsHdrOutputActive = false;
        snapshot.Status = snapshot.IsHdrDisplayAvailable
            ? NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Off
            : NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Unsupported;
        AppendNativePlaybackDiagnostic(snapshot.IsHdrDisplayAvailable
            ? L"HdrDisplayController.Probe end hdr display available"
            : L"HdrDisplayController.Probe end hdr display unavailable");
        return Remember(snapshot);
    }
    catch (winrt::hresult_error const& error)
    {
        AppendNativePlaybackDiagnostic(L"HDR probe failed: " + std::to_wstring(error.code().value));
        HdrDisplaySnapshot snapshot;
        snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Failed;
        snapshot.Message = L"Could not query the display for HDR10.";
        return Remember(snapshot);
    }

    HdrDisplaySnapshot HdrDisplayController::EnterHdr10(double videoFrameRate)
    {
        AppendNativePlaybackDiagnostic(L"HdrDisplayController.EnterHdr10 begin");
        auto current = m_lastSnapshot;
        CaptureInitialStateIfNeeded(current);

        if (current.IsHdrOutputActive)
        {
            AppendNativePlaybackDiagnostic(L"HdrDisplayController.EnterHdr10 already active");
            return current;
        }

        AppendNativePlaybackDiagnostic(L"HdrDisplayController.EnterHdr10 Apply(true) begin");
        return Apply(true, videoFrameRate);
    }

    HdrDisplaySnapshot HdrDisplayController::LeaveHdr10()
    {
        AppendNativePlaybackDiagnostic(L"HdrDisplayController.LeaveHdr10 begin");
        // A new SDR stream can return to the stored SDR mode immediately.
        // Release it on success so a later Stop won't request it a second time.
        if (m_initialMode != nullptr && !m_initialHdrActive)
            return RestoreInitialState();
        if (!m_lastSnapshot.IsHdrOutputActive && m_initialMode == nullptr)
            return m_lastSnapshot;
        CaptureInitialStateIfNeeded(m_lastSnapshot);
        return Apply(false, 0.0);
    }

    HdrDisplaySnapshot HdrDisplayController::RestoreInitialState()
    {
        AppendNativePlaybackDiagnostic(L"HdrDisplayController.RestoreInitialState begin");
        if (!m_hasInitialState)
        {
            return m_lastSnapshot;
        }

        // Restore the captured mode object, including resolution and exact
        // fractional refresh, rather than ranking it as a video frame rate.
        auto result = m_lastSnapshot;
        if (m_initialMode != nullptr || (m_hdmi == nullptr && m_desktopHdrActive))
        {
            result = Apply(m_initialHdrActive, 0.0, true);
            if (result.Status == NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Failed)
                return result;
        }
        m_hasInitialState = false;
        m_initialMode = nullptr;
        return result;
    }

    HdrDisplaySnapshot HdrDisplayController::Apply(bool enableHdr, double preferredRefreshRate, bool restoring)
    try
    {
        AppendNativePlaybackDiagnostic(enableHdr
            ? L"HdrDisplayController.Apply enable begin"
            : L"HdrDisplayController.Apply disable begin");
        HdrDisplaySnapshot snapshot;

        // Desktop Advanced Color is controlled by Windows. An absent HDMI mode
        // API prevents refresh-rate switching, not presentation to an HDR desktop.
        // Keep SDR content in a P709 swap chain without changing the desktop mode.
        if (m_hdmi == nullptr && m_desktopHdrActive)
        {
            snapshot.IsHdrDisplayAvailable = true;
            snapshot.IsHdrOutputActive = enableHdr;
            snapshot.Status = enableHdr
                ? NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_On
                : NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Off;
            snapshot.Message = L"Windows Advanced Color; desktop refresh rate unchanged.";
            return Remember(snapshot);
        }

        if (!ApiInformation::IsTypePresent(L"Windows.Graphics.Display.Core.HdmiDisplayInformation"))
        {
            snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Unsupported;
            snapshot.Message = L"HdmiDisplayInformation is unavailable.";
            AppendNativePlaybackDiagnostic(L"HdrDisplayController.Apply HdmiDisplayInformation unavailable");
            return Remember(snapshot);
        }

        auto hdmi = m_hdmi;
        if (hdmi == nullptr)
        {
            snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Unsupported;
            snapshot.Message = L"No HDMI display information is available.";
            return Remember(snapshot);
        }

        AppendNativePlaybackDiagnostic(L"HdrDisplayController.Apply GetCurrentDisplayMode begin");
        auto mode = hdmi.GetCurrentDisplayMode();
        AppendNativePlaybackDiagnostic(mode != nullptr
            ? L"HdrDisplayController.Apply GetCurrentDisplayMode end available"
            : L"HdrDisplayController.Apply GetCurrentDisplayMode end null");
        if (mode == nullptr)
        {
            snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Failed;
            snapshot.Message = L"Current HDMI display mode is unavailable.";
            return Remember(snapshot);
        }

        CaptureRefreshRate(snapshot, mode);
        HdmiDisplayMode fallback = nullptr;
        auto targetMode = restoring
            ? m_initialMode
            : FindDisplayMode(hdmi, mode, enableHdr, preferredRefreshRate, &fallback);
        if (targetMode == nullptr)
        {
            snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Unsupported;
            snapshot.Message = enableHdr
                ? L"No matching BT.2020 / PQ HDMI mode for HDR10."
                : L"No matching SDR HDMI display mode.";
            return Remember(snapshot);
        }

        auto result = RequestMode(hdmi, targetMode, enableHdr);
        // Some receivers advertise a mode but reject it. Try the next
        // compatible mode once. Never substitute another mode on restore.
        if (!result && !restoring && enableHdr && fallback != nullptr)
            result = RequestMode(hdmi, fallback, true);
        if (!result)
        {
            snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Failed;
            snapshot.Message = restoring ? L"Failed to restore the initial HDMI mode." :
                enableHdr ? L"Failed to enter HDR10 display mode." : L"Failed to enter SDR display mode.";
            AppendNativePlaybackDiagnostic(snapshot.Message.c_str());
            return Remember(snapshot);
        }

        if (!restoring && m_initialMode == nullptr)
            m_initialMode = mode;

        // Requested Hz is not evidence of the actual signal. Failure of this
        // optional readback must not undo a successful mode change.
        snapshot.RefreshRateHz = 0.0;
        try { CaptureRefreshRate(snapshot, hdmi.GetCurrentDisplayMode()); }
        catch (winrt::hresult_error const&) {}
        snapshot.IsHdrDisplayAvailable = true;
        snapshot.IsHdrOutputActive = enableHdr;
        snapshot.Status = enableHdr
            ? NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_On
            : NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Off;
        AppendNativePlaybackDiagnostic(enableHdr
            ? L"HdrDisplayController.Apply enable end active"
            : L"HdrDisplayController.Apply disable end inactive");
        return Remember(snapshot);
    }
    catch (winrt::hresult_error const& error)
    {
        AppendNativePlaybackDiagnostic(L"HDMI mode change failed: " + std::to_wstring(error.code().value));
        HdrDisplaySnapshot snapshot;
        snapshot.Status = NoiraPlayer::Native::NativeHdrStatus::NativeHdrStatus_Failed;
        snapshot.Message = L"HDMI display mode change failed.";
        return Remember(snapshot);
    }

    HdrDisplaySnapshot HdrDisplayController::Remember(HdrDisplaySnapshot const& snapshot)
    {
        m_lastSnapshot = snapshot;
        return snapshot;
    }

    void HdrDisplayController::CaptureInitialStateIfNeeded(HdrDisplaySnapshot const& snapshot)
    {
        if (m_hasInitialState)
        {
            return;
        }

        m_hasInitialState = true;
        m_initialHdrActive = snapshot.IsHdrOutputActive;
        AppendNativePlaybackDiagnostic(snapshot.IsHdrOutputActive
            ? L"HdrDisplayController initial HDR state active"
            : L"HdrDisplayController initial HDR state inactive");
    }
}
