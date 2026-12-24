#pragma once
#include <chrono>
#include <winrt/Windows.Storage.h>
namespace winrt::NoiraPlayer::Native::implementation::dv5
{
struct Timings
{
    double prepareMs{};
    using Clock = std::chrono::steady_clock;
    double processInputMs{}, processOutputMs{}, scaleMs{};
    unsigned blockFrames{};
    static double Elapsed(Clock::time_point begin, Clock::time_point end)
    {
        return std::chrono::duration<double, std::milli>(end - begin).count();
    }

    // Wall time in synchronous calls, including any driver waits. Avoid logging on each frame.
    void Report(LONGLONG pts) noexcept
    {
        if (++blockFrames != 24)
            return;
        static unsigned blocks = 0;
        if (blocks < 80)
        {
            try
            {
                auto folder = winrt::Windows::Storage::ApplicationData::Current().LocalFolder();
                auto path = std::wstring(folder.Path()) + L"\\dv5-stages.log";
                auto file = CreateFile2(path.c_str(), blocks == 0 ? GENERIC_WRITE : FILE_APPEND_DATA,
                                        FILE_SHARE_READ | FILE_SHARE_WRITE, blocks == 0 ? CREATE_ALWAYS : OPEN_ALWAYS,
                                        nullptr);
                if (file != INVALID_HANDLE_VALUE)
                {
                    char line[192]{};
                    auto size = sprintf_s(
                        line, "localP010 prep=%.3f n=24 end=%.3f inputMs=%.3f outputMs=%.3f scaleMs=%.3f\r\n",
                        prepareMs / 24, pts / 1e7, processInputMs / 24, processOutputMs / 24, scaleMs / 24);
                    DWORD written{};
                    if (size > 0)
                        WriteFile(file, line, static_cast<DWORD>(size), &written, nullptr);
                    CloseHandle(file);
                    ++blocks;
                }
            }
            catch (...)
            {
            }
        }
        blockFrames = 0;
        prepareMs = processInputMs = processOutputMs = scaleMs = 0;
    }
};
} // namespace winrt::NoiraPlayer::Native::implementation::dv5
