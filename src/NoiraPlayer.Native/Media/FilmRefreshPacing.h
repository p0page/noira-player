#pragma once

#include "FramePacing.h"
#include "PresentationTiming.h"

#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <optional>

namespace winrt::NoiraPlayer::Native::implementation
{
    // Only adjusts the last wait before rendering. Audio remains the reference
    // and the normal late-frame, refill and seek policies still run.
    class FilmRefreshPacing
    {
        static constexpr double FramesPerSecond = 24000.0 / 1001;
        static constexpr double RefreshHz = 60000.0 / 1001;
        static constexpr unsigned History = 8;
        struct Stamp
        {
            int64_t At{};
            uint32_t Refresh{};
        };

    public:
        explicit FilmRefreshPacing(int64_t frequency) noexcept : m_frequency(frequency) {}

        static bool Supports(double actual, double preferred) noexcept
        {
            return std::abs(actual - FramesPerSecond) <= .002 &&
                std::abs(preferred - FramesPerSecond) <= .002;
        }

        void Reset() noexcept
        {
            *this = FilmRefreshPacing(m_frequency);
        }

        // The feedback normally describes the previous submission. An older
        // flip, a missing ID or a time from another refresh cannot anchor us.
        // Start a new history rather than guessing which frame was displayed.
        void Observe(FrameSubmission const& frame, PresentationFeedback const& feedback, int64_t now) noexcept
        {
            const auto id = feedback.SubmittedId;
            if (m_frequency <= 0 || !id || feedback.Disjoint || frame.DecisionQpc <= 0 ||
                frame.SubmitQpc < frame.DecisionQpc || frame.ReturnQpc < frame.SubmitQpc ||
                now < frame.ReturnQpc || frame.VideoTicks < 0 || frame.AudioTicks < 0)
            {
                Reset();
                return;
            }
            if (m_id && (id != m_id + 1 || frame.DecisionQpc <= m_decision ||
                frame.ManualTicks != m_delay || !Continuous(frame.VideoTicks)))
                Reset();

            auto const shown = feedback.DisplayedId;
            auto const at = feedback.SyncQpc;
            auto const refresh = feedback.PresentRefresh;
            auto const submittedAt = shown == id ? frame.SubmitQpc : shown == m_id ? m_submit : 0;
            if (!shown || !submittedAt || at < submittedAt || at > now || !refresh ||
                refresh != feedback.SyncRefresh)
                Reset();
            else
            {
                if (m_shown && (shown != m_shown + 1 || at <= m_at || refresh <= m_refresh ||
                    at - m_at > m_frequency / 8 ||
                    std::abs(double(at - m_at) * RefreshHz / (refresh - m_refresh) / m_frequency - 1) > .006))
                    Reset();

                auto& old = m_history[m_cursor];
                if (old.At)
                {
                    // Eight intervals distinguish 59.94 from 60.00 without
                    // mistaking one timestamp's rounding for a mode change.
                    m_period = double(at - old.At) / (refresh - old.Refresh);
                    if (std::abs(m_frequency / m_period / FramesPerSecond - 2.5) > .001)
                    {
                        m_period = 0;
                        m_locked = false;
                    }
                }
                old = {at, refresh};
                m_cursor = (m_cursor + 1) % History;
                m_shown = shown;
                m_at = at;
                m_refresh = refresh;
                if (m_locked)
                {
                    m_goal += m_three ? 3 : 2;
                    m_three = !m_three;
                }
            }
            m_id = id;
            m_submit = frame.SubmitQpc;
            m_decision = frame.DecisionQpc;
            m_lastPts = frame.VideoTicks;
            m_delay = frame.ManualTicks;
        }

        // nullopt keeps normal pacing. Zero means our chosen phase is due.
        // Each pass rechecks the audio target and both deadlines, including
        // when the wait wakes early or the renderer was descheduled.
        std::optional<std::chrono::microseconds> Wait(
            int64_t pts, int64_t target, int64_t now, int64_t delay) noexcept
        {
            if (!m_id) return {};
            if (delay != m_delay || !Continuous(pts) || now <= m_decision)
            {
                Reset();
                return {};
            }
            if (!m_period) return {};
            if (now <= m_at || now - m_at > 5 * m_period || now - m_decision > 4 * m_period)
            {
                Reset();
                return {};
            }

            // Bounded phase bias from the paired Xbox trials. The second
            // phase is half a refresh early when the first one lands on
            // time. Center both around the audio target.
            constexpr double SubmitPhase = .38;
            constexpr double Centering = .25;
            constexpr double AudioLeadSeconds = .008;
            const double nominal = (double(pts) - double(target)) / 1.0e7 - AudioLeadSeconds;
            if (std::abs(nominal) > .1)
            {
                Reset();
                return {};
            }
            const double ideal = (now - m_at) + nominal * m_frequency;
            if (pts != m_pending)
            {
                m_pending = pts;
                if (!m_locked)
                {
                    m_goal = int64_t(m_refresh) + std::llround(ideal / m_period - SubmitPhase + Centering);
                    m_three = false;
                    m_bias = 0;
                    m_locked = true;
                }
                m_due = (m_goal - m_refresh + SubmitPhase) * m_period;
                m_bias = m_bias * .9 + (m_due - ideal) * .1;
            }
            // If a plan was refused, never re-arm on the same pending PTS.
            if (!m_locked) return {};
            const double remaining = m_due - (now - m_at);
            if (m_due > 5 * m_period || m_due + (m_at - m_decision) > 4 * m_period ||
                std::abs(m_due - ideal) > m_frequency * .018 ||
                std::abs(m_bias) > m_frequency * .009 || remaining < -m_period)
            {
                m_locked = false;
                return {};
            }
            const double us = remaining * 1.0e6 / m_frequency;
            const auto wait = std::chrono::microseconds(us > 100 ? static_cast<int64_t>(us) : 0);
            if (wait > PlaybackFramePacing::MaxAudioAheadWait())
            {
                m_locked = false;
                return {};
            }
            return wait;
        }

    private:
        bool Continuous(int64_t pts) const noexcept
        {
            return pts >= 0 && std::abs(double(pts - m_lastPts) - 1.0e7 / FramesPerSecond) <= 11000;
        }

        int64_t m_frequency{};
        std::array<Stamp, History> m_history{};
        unsigned m_cursor{};
        uint32_t m_id{}, m_shown{}, m_refresh{};
        int64_t m_submit{}, m_decision{}, m_lastPts{}, m_at{}, m_delay{}, m_pending{-1}, m_goal{};
        double m_period{}, m_due{}, m_bias{};
        bool m_locked{}, m_three{};
    };
}
