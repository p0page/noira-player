#pragma once
#include <winrt/Windows.Storage.h>
#include <chrono>
#include <string>
#include <windows.h>

namespace noira::seekprobe
{
    using Clock = std::chrono::steady_clock;
    inline double Ms(Clock::time_point start) noexcept
    {
        return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
    }

    // Only the synchronous seek thread contributes. No file I/O in the frame loop.
    struct Sample
    {
        double audio{}, decode{}, packet{}, send{}, receive{}, material{}, exportMs{}, wait{}, render{}, present{};
        unsigned frames{};
        void Write(int64_t target, double total, double readWait, bool evidence) const noexcept
        {
            try
            {
                char line[768];
                int n = sprintf_s(line,
                    "target=%lld total=%.3f frames=%u audio=%.3f decode=%.3f packet=%.3f send=%.3f receive=%.3f material=%.3f export=%.3f wait=%.3f render=%.3f present=%.3f io=%.3f evidence=%d\n",
                    static_cast<long long>(target), total, frames, audio, decode, packet, send, receive,
                    material, exportMs, wait, render, present, readWait, static_cast<int>(evidence));
                auto path = std::wstring(winrt::Windows::Storage::ApplicationData::Current().LocalFolder().Path()) + L"\\seek-stages.log";
                auto file = CreateFile2(path.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ, OPEN_ALWAYS, nullptr);
                if (file == INVALID_HANDLE_VALUE) return;
                DWORD written{};
                if (n > 0) WriteFile(file, line, static_cast<DWORD>(n), &written, nullptr);
                CloseHandle(file);
            }
            catch (...) {}
        }
    };
    inline thread_local Sample* current{};
}
