#pragma once
#include "ReadAheadPolicy.h"
#include <winrt/Windows.System.h>
#include <winrt/Windows.System.Profile.h>
#include <winrt/Windows.Security.ExchangeActiveSyncProvisioning.h>
#include <mutex>
#ifdef NOIRA_HEADLESS_MEDIA_TEST
#include <cstdio>
#endif

namespace winrt::NoiraPlayer::Native::implementation
{
    class ReadAheadMemory
    {
        using Manager = Windows::System::MemoryManager;
        using Clock = ReadAheadPolicy::Clock;
        struct Notification
        {
            std::atomic<bool> Dirty{true};
            std::atomic<uint64_t> PendingLimit{};
        };
        std::shared_ptr<Notification> m_event = std::make_shared<Notification>();
        Manager::AppMemoryUsageIncreased_revoker m_up;
        Manager::AppMemoryUsageDecreased_revoker m_down;
        Manager::AppMemoryUsageLimitChanging_revoker m_limit;
        std::mutex m_mutex;
        ReadAheadBudget m_sample{};
        Clock::time_point m_next{};
        ReadAheadPolicy m_policy;
        uint32_t m_credited{};
        std::atomic<bool> m_historyAllowed{};

        static uint32_t Device() noexcept
        {
            try
            {
                auto family = Windows::System::Profile::AnalyticsInfo::VersionInfo().DeviceFamily();
                if (family == L"Windows.Desktop") return 128;
                if (family != L"Windows.Xbox") return 32;
                // A physical peak-memory run must precede any retail uplift.
#if defined(_DEBUG) || defined(NOIRA_XBOX_BUFFER_TRIAL)
                Windows::Security::ExchangeActiveSyncProvisioning::EasClientDeviceInformation info;
                auto model = info.SystemSku();
                if (model.empty()) model = info.SystemProductName();
                if (model == L"Xbox Series X") return 128;
                if (model == L"Xbox Series S" || model == L"Xbox One" ||
                    model == L"Xbox One S" || model == L"Xbox One X") return 64;
#endif
            }
            catch (...) {}
            return 32;
        }

    public:
        ReadAheadMemory()
        {
            static auto const cap = Device();
            m_sample.DeviceMiB = cap;
            // No callback captures a player, response or producer. The next
            // reservation observes pressure even if the previous block was full.
            try
            {
                auto change = [event=m_event](auto const&, auto const&) noexcept { event->Dirty = true; };
                m_up = Manager::AppMemoryUsageIncreased(auto_revoke, change);
                m_down = Manager::AppMemoryUsageDecreased(auto_revoke, change);
                m_limit = Manager::AppMemoryUsageLimitChanging(auto_revoke,
                    [event=m_event](auto const&, auto const& args) noexcept {
                        try { event->PendingLimit = args.NewLimit(); } catch (...) {}
                        event->Dirty = true;
                    });
            }
            catch (...) {} // Unsupported hosts still poll.
        }

#ifdef NOIRA_BUFFER_TEST
        ReadAheadBudget TestBudget{};
        void SetTestBudget(ReadAheadBudget budget)
        {
            std::lock_guard guard(m_mutex);
            TestBudget = budget;
        }
#endif
        // Leave room for a full history and the ordinary playback reserve.
        // Sample WinRT on the producer only. A pending notification vetoes reuse.
        bool HistoryAllowed() const noexcept
        {
#ifdef NOIRA_BUFFER_TEST
            if (TestBudget.Limit) return !TestBudget.High && !TestBudget.Over;
#endif
            return m_historyAllowed.load() && !m_event->Dirty.load();
        }

        uint32_t Sample(uint32_t owned, ReadAheadSignals const& signals)
        {
            std::lock_guard guard(m_mutex);
            auto now = Clock::now();
#ifdef NOIRA_BUFFER_TEST
            if (TestBudget.Limit)
                return m_policy.Update(ReadAheadPolicy::Target(TestBudget, signals.BitRate.load(), owned),
                    signals.Presented.load(), now);
#endif
            if (m_event->Dirty.exchange(false) || now >= m_next)
            {
                m_next = now + std::chrono::seconds(1);
                try
                {
                    auto level = Manager::AppMemoryUsageLevel();
                    m_sample.Over = level == Windows::System::AppMemoryUsageLevel::OverLimit;
                    m_sample.High = level == Windows::System::AppMemoryUsageLevel::High;
                    auto limit = Manager::AppMemoryUsageLimit();
                    auto pending = m_event->PendingLimit.load();
                    if (pending && pending < limit) limit = pending;
                    else if (pending) m_event->PendingLimit.compare_exchange_strong(pending, 0);
                    m_sample.Limit = limit;
                    m_sample.Used = Manager::AppMemoryUsage();
                    // Never credit reservations added since the previous sample.
                    m_credited = (std::min)(owned, m_lastOwned);
                    m_lastOwned = owned;
                }
                catch (...) { m_sample.Limit = 0; m_credited = 0; }
                m_historyAllowed = !m_sample.High && !m_sample.Over &&
                    m_sample.Used && m_sample.Limit != UINT64_MAX && m_sample.Limit > m_sample.Used &&
                    m_sample.Limit - m_sample.Used >= (std::max<uint64_t>)(384ull * ReadAheadPolicy::MB, m_sample.Limit / 4);
            }
#ifdef NOIRA_HEADLESS_MEDIA_TEST
            if (!m_reported)
            {
                wchar_t trial[24]{};
                if (GetEnvironmentVariableW(L"NOIRA_BUFFER_TRIAL", trial, 24))
                    std::fprintf(stderr, "budget %llu %llu %u\n", m_sample.Limit, m_sample.Used, m_sample.DeviceMiB);
                wchar_t simulated[2]{};
                m_simulated = GetEnvironmentVariableW(L"NOIRA_SIMULATED_BUDGET", simulated, 2) == 1 && simulated[0] == L'1';
                m_reported = true;
            }
            if (m_simulated)
            {
                constexpr auto MB = ReadAheadPolicy::MB;
                ReadAheadBudget trial{1536ull * MB, 512ull * MB + owned, 0, 128};
                return m_policy.Update(ReadAheadPolicy::Target(trial, signals.BitRate.load(), owned),
                    signals.Presented.load(), now);
            }
#endif
            auto target = ReadAheadPolicy::Target(m_sample, signals.BitRate.load(),
                (std::min)(owned, m_credited));
            return m_policy.Update(target, signals.Presented.load(), now);
        }

    private:
#ifdef NOIRA_HEADLESS_MEDIA_TEST
        bool m_reported{}, m_simulated{};
#endif
        uint32_t m_lastOwned{};
    };
}
