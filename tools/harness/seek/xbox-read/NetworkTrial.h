#pragma once
// One source per cold-start test process. The demux thread owns request
// timing and absolute end. Each producer captures its own start position.
// Only the one-shot fault flag is shared between producers.
#include <winrt/Windows.Storage.h>
#include <chrono>
#include <atomic>
#include <cstdio>
namespace winrt::NoiraPlayer::Native::implementation::Trial
{
    using Clock = std::chrono::steady_clock;
    inline Clock::time_point due{}, start{};
    inline int latency{}, rate{}, pause{};
    inline long long cut{-1}, end{};
    inline std::atomic_bool fired{};
    inline std::wstring path;
    inline void Log(const char* kind, long long a, long long b=0, long long c=0)
    {
        auto handle = CreateFile2(path.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, OPEN_ALWAYS, nullptr);
        if (handle == INVALID_HANDLE_VALUE) return;
        char line[192]{};
        auto t = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now()-start).count();
        auto n = sprintf_s(line, "%lld %s %lld %lld %lld\r\n", static_cast<long long>(t),kind,a,b,c);
        DWORD wrote{};
        if (n > 0) WriteFile(handle, line, static_cast<DWORD>(n), &wrote, nullptr);
        CloseHandle(handle);
    }
    inline void Init()
    {
        auto dir = std::wstring(Windows::Storage::ApplicationData::Current().LocalFolder().Path());
        path = dir + L"\\trial.log";
        auto file = CreateFile2((dir+L"\\trial.txt").c_str(), GENERIC_READ, FILE_SHARE_READ, OPEN_EXISTING, nullptr);
        if (file == INVALID_HANDLE_VALUE) throw winrt::hresult_invalid_argument();
        char line[100]{};
        DWORD n{};
        ReadFile(file,line,99,&n,nullptr);
        CloseHandle(file);
        if (sscanf_s(line,"%d %d %lld %d",&latency,&rate,&cut,&pause)!=4 || latency<0 || latency>1000 ||
            rate<0 || rate>1000 || pause<0 || pause>5000) throw winrt::hresult_invalid_argument();
        start = Clock::now();
        Log("trial",latency,rate,pause);
    }
}