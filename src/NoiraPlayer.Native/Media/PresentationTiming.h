#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include "PresentationCadence.h"

namespace winrt::NoiraPlayer::Native::implementation
{
    // QPC timestamps and present IDs belong to a single swap chain. The
    // Present that returned most recently need not be the one on screen.
    struct PresentationFeedback
    {
        uint32_t SubmittedId{};
        uint32_t DisplayedId{};
        uint32_t PresentRefresh{};
        uint32_t SyncRefresh{};
        int64_t SyncQpc{};
        bool Disjoint{};
    };

    struct FrameSubmission
    {
        int64_t DecisionQpc{};
        int64_t SubmitQpc{};
        int64_t ReturnQpc{};
        int64_t AudioTicks{-1};
        int64_t VideoTicks{};
        int64_t ManualTicks{};
        double EngineMs{};
    };

    struct PresentationTimingSnapshot
    {
        uint32_t Generation{};
        uint32_t QueueLimit{};
        uint64_t Submitted{};
        uint64_t Matched{};
        uint64_t Estimated{};
        uint32_t WindowMatched{};
        uint32_t WindowEstimated{};
        double RefreshHz{};
        double ReturnToDisplayMs{};
        double DecisionToDisplayMs{};
        double EngineMs{};
        double OutputLeadMs{};
        PresentationCadenceSnapshot Cadence{};
    };

    // Passive telemetry. Never feeds the A/V clock, presentation target,
    // frame-drop policy or recovery thresholds. Only the graph lock owns it.
    class PresentationTiming
    {
        static constexpr unsigned Capacity = 32;
        struct Pending
        {
            uint32_t Id{};
            FrameSubmission Frame{};
            PresentationCadence::Stamp Cadence{};
        };
        struct Measurement
        {
            double RefreshHz{};
            double ReturnToDisplayMs{};
            double DecisionToDisplayMs{};
            double EngineMs{};
            double OutputLeadMs{};
        };

    public:
        explicit PresentationTiming(int64_t frequency) noexcept : m_frequency(frequency) {}

        void Reset() noexcept
        {
            ++m_generation;
            m_cadence = {};
            m_submitted = m_matched = m_estimated = 0;
            m_lastId = m_displayedId = m_refresh = 0;
            m_lastReturn = m_displayedAt = m_lastMatch = m_lastEstimate = 0;
            for (auto& p : m_pending) p.Id = 0;
        }

        void Observe(FrameSubmission const& frame, PresentationFeedback const& feedback, int64_t now) noexcept
        {
            if (m_frequency <= 0) return;
            const auto id = feedback.SubmittedId;
            if (feedback.Disjoint || (m_lastId && id != m_lastId + 1) ||
                (m_lastMatch && now - m_lastMatch > m_frequency / 4) ||
                (m_lastReturn && (frame.ReturnQpc <= m_lastReturn ||
                    frame.ReturnQpc - m_lastReturn > m_frequency / 4 || m_manual != frame.ManualTicks)))
                Reset();

            ++m_submitted;
            const auto stamp = m_cadence.Submitted(frame.VideoTicks, m_submitted - 1);
            m_lastReturn = frame.ReturnQpc;
            m_manual = frame.ManualTicks;
            m_lastId = id;
            if (!id || frame.DecisionQpc <= 0 || frame.SubmitQpc < frame.DecisionQpc ||
                frame.ReturnQpc < frame.SubmitQpc || now < frame.ReturnQpc)
                return;
            m_pending[id % Capacity] = {id, frame, stamp};

            // Only accept a direct timestamp. A vblank from another refresh,
            // even with a plausible rate, is not proof of this frame's time.
            const auto shown = feedback.DisplayedId;
            const auto at = feedback.SyncQpc;
            const auto refresh = feedback.PresentRefresh;
            if (feedback.Disjoint || !shown || shown <= m_displayedId || shown > id ||
                !refresh || refresh != feedback.SyncRefresh || at <= m_displayedAt || at > now)
                return;
            auto const& entry = m_pending[shown % Capacity];
            auto const& f = entry.Frame;
            if (entry.Id != shown || at < f.SubmitQpc || at - f.DecisionQpc > m_frequency / 3)
                return;

            m_cadence.Displayed(entry.Cadence, m_displayedId && shown == m_displayedId + 1,
                at - m_displayedAt, m_frequency, refresh, m_refresh);
            Measurement value{};
            if (m_displayedAt && refresh > m_refresh)
            {
                auto const hz = double(refresh - m_refresh) * m_frequency / double(at - m_displayedAt);
                if (hz >= 10 && hz <= 1000) value.RefreshHz = hz;
            }
            // A flip can be observed before the submitting thread resumes.
            // Keep the signed value rather than manufacturing a zero.
            value.ReturnToDisplayMs = 1000.0 * (at - f.ReturnQpc) / m_frequency;
            value.DecisionToDisplayMs = 1000.0 * (at - f.DecisionQpc) / m_frequency;
            if (f.AudioTicks >= 0 && f.VideoTicks >= 0 && f.EngineMs > 0 && f.EngineMs <= 150)
            {
                value.EngineMs = f.EngineMs;
                value.OutputLeadMs = (f.AudioTicks - f.VideoTicks) / 10000.0 +
                    value.DecisionToDisplayMs - f.EngineMs;
                ++m_estimated;
                m_lastEstimate = now;
            }
            m_samples[m_matched++ % Capacity] = value;
            m_lastMatch = now;
            m_displayedAt = at;
            m_displayedId = shown;
            m_refresh = refresh;
        }

        PresentationTimingSnapshot Snapshot(int64_t now, uint32_t queueLimit) const noexcept
        {
            PresentationTimingSnapshot s{m_generation, queueLimit, m_submitted, m_matched, m_estimated};
            s.Cadence = m_cadence.Snapshot();
            if (!m_matched || now < m_displayedAt || now - m_displayedAt > m_frequency / 4) return s;
            s.WindowMatched = static_cast<uint32_t>((std::min)(m_matched, uint64_t{Capacity}));
            std::array<double, Capacity> values;
            auto median = [&](double Measurement::* field)
            {
                uint32_t n{};
                for (uint32_t i = 0; i < s.WindowMatched; ++i)
                {
                    auto const& row = m_samples[i];
                    if (field == &Measurement::RefreshHz && !row.RefreshHz) continue;
                    if ((field == &Measurement::OutputLeadMs || field == &Measurement::EngineMs) && !row.EngineMs)
                        continue;
                    values[n++] = row.*field;
                }
                if (field == &Measurement::EngineMs) s.WindowEstimated = n;
                if (!n) return 0.0;
                std::sort(values.begin(), values.begin() + n);
                return (values[n / 2] + values[(n - 1) / 2]) / 2;
            };
            s.RefreshHz = median(&Measurement::RefreshHz);
            s.ReturnToDisplayMs = median(&Measurement::ReturnToDisplayMs);
            s.DecisionToDisplayMs = median(&Measurement::DecisionToDisplayMs);
            if (m_lastEstimate && now >= m_lastEstimate && now - m_lastEstimate <= m_frequency / 4)
            {
                s.EngineMs = median(&Measurement::EngineMs);
                s.OutputLeadMs = median(&Measurement::OutputLeadMs);
            }
            return s;
        }

    private:
        PresentationCadence m_cadence{};
        int64_t m_frequency;
        uint32_t m_generation{1}, m_lastId{}, m_displayedId{}, m_refresh{};
        int64_t m_lastReturn{}, m_displayedAt{}, m_manual{}, m_lastMatch{}, m_lastEstimate{};
        uint64_t m_submitted{}, m_matched{}, m_estimated{};
        std::array<Pending, Capacity> m_pending{};
        std::array<Measurement, Capacity> m_samples{};
    };
}
