#pragma once

#include <winrt/Windows.Web.Http.h>
#include <winrt/Windows.Web.Http.Headers.h>
#include <winrt/Windows.Web.Http.Filters.h>
#include <winrt/Windows.Storage.Streams.h>
#include "MediaReadAhead.h"
#include "SeekHistory.h"
#include <algorithm>
#include <chrono>
#include <memory>
#include <string>
#include <string_view>

namespace winrt::NoiraPlayer::Native::implementation
{
    // Only invoked on the demux worker. Keep Windows' certificate, hostname
    // and revocation checks; never retry a failed handshake via FFmpeg.
    class SecureMediaStream
    {
        Windows::Foundation::Uri m_uri;
        Windows::Web::Http::HttpClient m_client{nullptr};
        Windows::Web::Http::HttpResponseMessage m_response{nullptr};
        Windows::Storage::Streams::IInputStream m_stream{nullptr};
        Windows::Storage::Streams::Buffer m_buffer{256 * 1024};
        std::shared_ptr<ReadAheadSignals> m_signals;
        std::shared_ptr<ReadAheadMemory> m_memory{std::make_shared<ReadAheadMemory>()};
        std::unique_ptr<MediaReadAhead> m_ahead;
        std::unique_ptr<MediaReadAhead> m_saved, m_prefix;
        int64_t m_savedStart{}, m_savedEnd{};
        SeekHistory m_history;
        std::chrono::steady_clock::time_point m_lastLanding{};
        bool m_browsing{};
        uint32_t m_historyRemaining{};
        std::chrono::steady_clock::time_point m_retry{};
        AVIOInterruptCB m_interrupt;
        int64_t m_size{-1};
        int64_t m_position{0};
        int64_t m_responseEnd{-1}; // exclusive; a server may cap an open-ended Range
        winrt::hstring m_strongTag;
        bool m_seekable{false};

        using Send = Windows::Foundation::IAsyncOperationWithProgress<
            Windows::Web::Http::HttpResponseMessage, Windows::Web::Http::HttpProgress>;
        Send m_prepared{nullptr};
        int64_t m_preparedOffset{-1};

        using Response = Windows::Web::Http::HttpResponseMessage;
        struct Body
        {
            Response Message{nullptr};
            decltype(Message.Content().ReadAsInputStreamAsync()) Opening{nullptr};
            Windows::Storage::Streams::IInputStream Stream{nullptr};
            std::unique_ptr<MediaReadAhead> Ahead;
            int64_t Size{}, End{};
            winrt::hstring Tag;
            bool Seekable{};
        };
        std::unique_ptr<Body> m_staged;
        bool m_rejected{};

        Body Validate(Response const& response, int64_t offset)
        {
            using namespace Windows::Web::Http;
            auto status = response.StatusCode();
            if (status != HttpStatusCode::PartialContent && (offset || m_seekable || status != HttpStatusCode::Ok))
                throw winrt::hresult_error(E_FAIL, L"Invalid media response.");
            auto tag = response.Headers().TryLookup(L"ETag").value_or(winrt::hstring{});
            if (!m_strongTag.empty() && m_strongTag != tag)
                throw winrt::hresult_error(E_FAIL, L"Media version changed.");
            auto headers = response.Content().Headers();
            int64_t size = -1;
            int64_t end = -1;
            if (status == HttpStatusCode::PartialContent)
            {
                auto range = headers.ContentRange();
                if (!range || range.Unit() != L"bytes" || !range.FirstBytePosition() ||
                    range.FirstBytePosition().Value() != static_cast<uint64_t>(offset) ||
                    !range.LastBytePosition() || !range.Length() || range.Length().Value() > INT64_MAX ||
                    range.LastBytePosition().Value() < static_cast<uint64_t>(offset) ||
                    range.LastBytePosition().Value() >= range.Length().Value())
                    throw winrt::hresult_error(E_FAIL, L"Invalid media byte range.");
                size = static_cast<int64_t>(range.Length().Value());
                end = static_cast<int64_t>(range.LastBytePosition().Value()) + 1;
                if (auto length = headers.ContentLength(); length && length.Value() != static_cast<uint64_t>(end - offset))
                    throw winrt::hresult_error(E_FAIL, L"Inconsistent media response length.");
            }
            else if (auto length = headers.ContentLength())
            {
                if (length.Value() > INT64_MAX) throw winrt::hresult_invalid_argument();
                size = end = static_cast<int64_t>(length.Value());
            }
            const bool strong = tag.size() >= 2 && tag.front() == L'"' && tag.back() == L'"' &&
                std::all_of(tag.begin() + 1, tag.end() - 1, [](wchar_t c) {
                    return c == 0x21 || (c >= 0x23 && c <= 0x7e) || (c >= 0x80 && c <= 0xff);
                });
            if (end < size && !strong)
                throw winrt::hresult_error(E_FAIL, L"Segmented response needs a strong media validator.");
            if (m_size >= 0 && size != m_size) throw winrt::hresult_error(E_FAIL, L"Media size changed.");
            Body body;
            body.Message = response;
            body.Size = size;
            body.End = end;
            if (strong) body.Tag = tag;
            body.Seekable = status == HttpStatusCode::PartialContent;
            body.Opening = response.Content().ReadAsInputStreamAsync();
            return body;
        }

        void Adopt(Body body, int64_t offset)
        {
            if (!body.Stream) body.Stream = Await(body.Opening);
            DiscardResponse();
            m_response = std::move(body.Message);
            m_stream = std::move(body.Stream);
            m_ahead = std::move(body.Ahead);
            m_size = body.Size;
            m_responseEnd = body.End;
            m_strongTag = std::move(body.Tag);
            m_position = offset;
            m_seekable = body.Seekable;
        }

        void CancelPrepared() noexcept
        {
            m_preparedOffset = -1;
            m_rejected = false;
            if (m_staged)
            {
                m_staged->Ahead.reset();
                try { if (m_staged->Opening) m_staged->Opening.Cancel(); } catch (...) {}
                try { m_staged->Message.Close(); } catch (...) {}
                m_staged.reset();
            }
            if (!m_prepared) return;
            try { m_prepared.Cancel(); } catch (...) {}
            m_prepared = nullptr;
        }

        void DiscardResponse() noexcept
        {
            CancelPrepared();
            m_historyRemaining = 0;
            m_prefix.reset();
            m_ahead.reset();
            m_stream = nullptr;
            if (m_response)
            {
                try { m_response.Close(); }
                catch (...) { /* The abandoned response may already be cancelled. */ }
                m_response = nullptr;
            }
        }

        template<typename Operation> auto Await(Operation operation, std::chrono::seconds timeout = std::chrono::seconds(20))
        {
            if (operation.Status() == Windows::Foundation::AsyncStatus::Started)
            {
                auto done = std::make_shared<winrt::handle>(CreateEventExW(nullptr, nullptr, 0, EVENT_ALL_ACCESS));
                if (!*done) winrt::throw_last_error();
                operation.Completed([done](auto const&, auto) noexcept { SetEvent(done->get()); });
                auto deadline = std::chrono::steady_clock::now() + timeout;
                while (WaitForSingleObjectEx(done->get(), 50, FALSE) != WAIT_OBJECT_0)
                {
                    if ((m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque)) ||
                        std::chrono::steady_clock::now() >= deadline)
                    {
                        operation.Cancel();
                        throw winrt::hresult_canceled();
                    }
                }
            }
            return operation.GetResults();
        }

        static Windows::Web::Http::HttpClient CreateClient()
        {
            using namespace Windows::Web::Http::Filters;
            HttpBaseProtocolFilter filter;
            filter.AllowAutoRedirect(false);
            filter.AllowUI(false);
            filter.AutomaticDecompression(false);
            filter.CookieUsageBehavior(HttpCookieUsageBehavior::NoCookies);
            filter.CacheControl().ReadBehavior(HttpCacheReadBehavior::NoCache);
            filter.CacheControl().WriteBehavior(HttpCacheWriteBehavior::NoCache);
            return Windows::Web::Http::HttpClient(filter);
        }

        Send StartRange(Windows::Web::Http::HttpClient const& client, int64_t offset)
        {
            using namespace Windows::Web::Http;
            HttpRequestMessage request(HttpMethod::Get(), m_uri);
            if (!request.Headers().TryAppendWithoutValidation(L"Range", L"bytes=" + std::to_wstring(offset) + L"-"))
                throw winrt::hresult_invalid_argument();
            if (!m_strongTag.empty() && !request.Headers().TryAppendWithoutValidation(L"If-Range", m_strongTag))
                throw winrt::hresult_invalid_argument();
            return client.SendRequestAsync(request, HttpCompletionOption::ResponseHeadersRead);
        }

    public:
        SecureMediaStream(std::string const& source, AVIOInterruptCB interrupt,
            std::shared_ptr<ReadAheadSignals> signals = {})
            : m_uri(winrt::to_hstring(source)),
              m_signals(signals ? std::move(signals) : std::make_shared<ReadAheadSignals>()), m_interrupt(interrupt)
        {
            m_client = CreateClient();
            Open(0);
        }

        ~SecureMediaStream() { DiscardResponse(); }

        // Only the demux thread may initiate a request. The failed producer
        // will never commit more bytes, so position + unread is stable.
        int64_t MissingOffset() const noexcept
        {
            if (m_historyRemaining || !m_ahead || m_preparedOffset >= 0 || m_responseEnd != m_size || !CanResume() ||
                !m_signals->Presented || ReadAheadSignals::Suspended) return -1;
            auto const left = m_ahead->FailedTail();
            return left >= 128 * 1024 && left < m_size - m_position ? m_position + left : -1;
        }
        void PrepareRetry(int64_t offset) noexcept
        {
            // At most one send for this failed response. A synchronous send
            // failure is not permission to repeat on every buffered read.
            if (m_preparedOffset >= 0 || offset < 0) return;
            m_preparedOffset = offset;
            try { m_prepared = StartRange(m_client, offset); } catch (...) {}
        }

        // Poll only from the demux thread. The failed producer can no longer
        // commit. As it drains, fill the validated continuation under the same
        // process cap. No byte crosses into AVIO until the normal retry at EIO.
        void PumpPrepared() noexcept
        {
            if (m_preparedOffset < 0 || m_rejected || ReadAheadSignals::Suspended ||
                (m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque))) return;
            try
            {
                using Windows::Foundation::AsyncStatus;
                if (!m_staged)
                {
                    if (!m_prepared || m_prepared.Status() != AsyncStatus::Completed) return;
                    auto response = m_prepared.GetResults();
                    m_prepared = nullptr;
                    m_staged = std::make_unique<Body>(Validate(response, m_preparedOffset));
                }
                auto& body = *m_staged;
                if (!body.Stream)
                {
                    if (body.Opening.Status() != AsyncStatus::Completed) return;
                    body.Stream = body.Opening.GetResults();
                    body.Opening = nullptr;
                }
                if (body.End - m_preparedOffset < 512 * 1024) return;
                if (!body.Ahead) body.Ahead = std::make_unique<MediaReadAhead>(
                    body.End - m_preparedOffset, m_signals, m_memory);
                body.Ahead->FillReleasedSpace(body.Stream);
            }
            catch (...)
            {
                // Never retry a rejected validator with a second request.
                // Report the error at the boundary, after the valid prefix.
                m_rejected = true;
            }
        }

        void Open(int64_t offset, bool reposition = false)
        {
            using namespace Windows::Web::Http;
            if (offset < 0 || (m_size >= 0 && offset >= m_size)) throw winrt::hresult_invalid_argument();
            if (m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque)) throw winrt::hresult_canceled();
            Windows::Web::Http::HttpResponseMessage response{nullptr};
            // Reserve time for one identical, validated Range before the demux
            // deadline. Initial opens and sequential read recovery have their own budgets.
            auto const timedRange = reposition && m_seekable && !m_strongTag.empty();
            auto const timeout = std::chrono::seconds(timedRange ? 3 : 20);
            Send pending{nullptr};
            if (!reposition && offset == m_preparedOffset)
            {
                if (m_rejected) throw winrt::hresult_error(E_FAIL);
                if (m_staged)
                {
                    auto staged = std::move(m_staged);
                    Adopt(std::move(*staged), offset);
                    return;
                }
                pending = std::move(m_prepared);
            }
            CancelPrepared();
            try { response = Await(pending ? pending : StartRange(m_client, offset), timeout); }
            catch (winrt::hresult_error const& error)
            {
                // WinHTTP may abort the next send during rapid seeks while the
                // previous body is being cancelled. Retry a validated GET once
                // on a fresh filter. Stop, superseding seeks and the outer deadline win.
                // Previous read cancellation can invalidate the next send's handle.
                // Limit these errors to a reposition before any response is accepted.
                auto const interruptedRange = timedRange && (error.code() == HRESULT_FROM_WIN32(ERROR_CANCELLED) ||
                    error.code() == WININET_E_OPERATION_CANCELLED || error.code() == E_HANDLE);
                if ((!interruptedRange && error.code() != E_ABORT) || m_strongTag.empty() || !m_seekable ||
                    (m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque))) throw;
                std::this_thread::sleep_for(std::chrono::milliseconds(25));
                if (m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque)) throw winrt::hresult_canceled();
                auto fresh = CreateClient();
                response = Await(StartRange(fresh, offset), timeout);
                m_client = fresh;
            }
            Adopt(Validate(response, offset), offset);
        }

        // A reconnect must not splice a different representation into the demuxer.
        bool CanResume() const noexcept { return m_stream && m_seekable && !m_strongTag.empty(); }
        bool CanRetryBody() const noexcept { return CanResume() && m_position < m_responseEnd; }
        bool Seekable() const noexcept { return m_seekable; }
        int64_t Size() const noexcept { return m_size; }
#ifdef NOIRA_BUFFER_TEST
        bool HasPendingRead() const { return m_ahead && m_ahead->HasPendingRead(); }
        uint32_t StagedBytes() const
        {
            return m_staged && m_staged->Ahead ? m_staged->Ahead->Snapshot().Available : 0;
        }
        void SimulateBudget(ReadAheadBudget budget) { m_memory->SetTestBudget(budget); }
#endif
        MediaReadAhead::Metrics BufferSnapshot() const
        {
            return m_ahead ? m_ahead->Snapshot() : MediaReadAhead::Metrics{};
        }
        int64_t Position() const noexcept { return m_position; }

        int Read(uint8_t* data, int length) noexcept
        {
            try
            {
                if (m_position == m_size) return AVERROR_EOF;
                if (m_historyRemaining)
                {
                    if (m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque)) return AVERROR(ETIMEDOUT);
                    auto n = m_history.Copy(m_position, data,
                        (std::min)(m_historyRemaining, static_cast<uint32_t>(length)));
                    if (!n) return AVERROR(EIO);
                    m_position += n;
                    m_historyRemaining -= n;
                    return static_cast<int>(n);
                }
                if (!m_memory->HistoryAllowed()) m_history.Reset();
                if (m_prefix)
                {
                    auto const n = m_prefix->ConsumeStopped(data, static_cast<uint32_t>(length));
                    if (!n) return AVERROR(EIO);
                    m_history.Record(m_position, data, n);
                    m_position += n;
                    if (m_position == m_savedEnd) m_prefix.reset();
                    return static_cast<int>(n);
                }
                // A second timeout is terminal at this offset. FFmpeg may
                // call Read again for another stream before surfacing the error.
                if (!m_stream) return AVERROR(ETIMEDOUT);
                if (m_position == m_responseEnd) Open(m_position);
                if (!m_buffer) m_buffer = Windows::Storage::Streams::Buffer(256 * 1024);
                auto count = (std::min)(static_cast<uint32_t>(length), m_buffer.Capacity());
                if (m_responseEnd >= 0 && m_responseEnd - m_position < count)
                    count = static_cast<uint32_t>(m_responseEnd - m_position);
                auto read = [&](bool retry) -> uint32_t {
                    // Once the first frame is visible give the one validated
                    // reconnect time to survive a longer outage. AVIO's outer
                    // deadline, Stop and Seek interrupt both waits.
                    auto timeout = std::chrono::seconds(!CanResume() ? 20 :
                        (retry && m_signals->Presented ? 12 : 4));
                    if (!m_ahead && !ReadAheadSignals::Suspended && m_responseEnd - m_position >= 512 * 1024 &&
                        std::chrono::steady_clock::now() >= m_retry)
                        m_ahead = std::make_unique<MediaReadAhead>(m_responseEnd - m_position, m_signals, m_memory);
                    if (m_ahead)
                    {
                        auto n = m_ahead->Read(m_stream, data, count, m_interrupt, timeout);
                        if (n != MediaReadAhead::DirectRead) return n;
                        // No read in flight and no unread data. Continue on the very same response.
                        m_ahead.reset();
                        m_retry = std::chrono::steady_clock::now() + std::chrono::seconds(1);
                    }
                    auto chunk = Await(m_stream.ReadAsync(m_buffer, count,
                        Windows::Storage::Streams::InputStreamOptions::Partial), timeout);
                    if (chunk.Length()) std::memcpy(data, chunk.data(), chunk.Length());
                    return chunk.Length();
                };
                uint32_t bytes;
                try { bytes = read(false); }
                catch (winrt::hresult_canceled const&)
                {
                    // Cancellation is asynchronous. Never hand an outstanding read's
                    // buffer to the replacement stream. User interruption wins.
                    m_buffer = Windows::Storage::Streams::Buffer(256 * 1024);
                    if (!CanResume() || (m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque))) throw;
                    // Cancel may have already invalidated the WinHTTP handle.
                    DiscardResponse();
                    Open(m_position);
                    bytes = read(true);
                }
                if (!bytes) return m_size > m_position ? AVERROR(EIO) : AVERROR_EOF;
                m_history.Record(m_position, data, bytes);
                m_position += bytes;
                return static_cast<int>(bytes);
            }
            catch (winrt::hresult_canceled const&)
            {
                DiscardResponse();
                m_buffer = nullptr;
                return AVERROR(ETIMEDOUT);
            }
            catch (...) { return AVERROR(EIO); }
        }

        void PrimeForSeek(std::atomic<bool> const& cancelled)
        {
            if (m_ahead && !m_historyRemaining && !m_prefix && m_responseEnd == m_size)
                m_ahead->PrimeForSeek(m_interrupt, cancelled, m_browsing);
            m_lastLanding = std::chrono::steady_clock::now();
        }

        void FinishProbe() noexcept { m_saved.reset(); }

        int64_t Seek(int64_t offset, int whence, bool demuxSeek = false) noexcept
        {
            whence &= ~AVSEEK_FORCE;
            if (whence == AVSEEK_SIZE) return m_size;
            if (!m_seekable || (whence != SEEK_SET && whence != SEEK_CUR && whence != SEEK_END))
                return AVERROR(EINVAL);
            auto base = whence == SEEK_CUR ? m_position : whence == SEEK_END ? m_size : 0;
            if (offset < -base || offset > m_size - base) return AVERROR(EINVAL);
            auto position = base + offset;
            if (position == m_position && m_stream) return position;
            if (demuxSeek)
                m_browsing = m_lastLanding != std::chrono::steady_clock::time_point{} &&
                    std::chrono::steady_clock::now() - m_lastLanding < std::chrono::milliseconds(2500);
            // Freeze the old queue on the first tiny index probe.
            // Never keep two live producers or reuse bytes from a weak tag.
            auto saved = std::move(m_saved);
            if (demuxSeek && !saved && CanResume() && m_ahead &&
                m_responseEnd == m_size && position > m_position &&
                position < m_size && m_size - position <= 65536)
            {
                m_ahead->Stop();
                m_savedStart = m_position;
                m_savedEnd = m_position + m_ahead->Snapshot().Available;
                m_saved = std::move(m_ahead);
            }
            // Pin only previously validated, full-tail responses. Do not
            // change the offset of ordinary reads, probes or recovery GETs.
            uint32_t history = 0;
            if (demuxSeek && CanResume() && m_signals->Presented && !m_signals->Paused &&
                m_responseEnd == m_size && position < m_size - 65536)
                history = m_history.Select(position, m_size, m_memory->HistoryAllowed());
            DiscardResponse();
            if (position == m_size) return m_position = position;
            try
            {
                if (demuxSeek && saved && position >= m_savedStart && position < m_savedEnd &&
                    m_savedEnd < m_size && m_savedEnd - position >= 1024 * 1024 &&
                    m_savedEnd - position >= history)
                {
                    saved->ConsumeStopped(nullptr, static_cast<uint32_t>(position - m_savedStart));
                    // Revalidate before publishing even the first cached byte.
                    Open(m_savedEnd, true);
                    m_prefix = std::move(saved);
                    m_position = position;
                }
                else
                {
                    saved.reset();
                    Open(position + history, true);
                    if (history)
                    {
                        m_historyRemaining = history;
                        m_position = position;
                        // Decode the old prefix while the next validated body fills.
                        if (m_responseEnd - position - history >= 512 * 1024)
                        {
                            m_ahead = std::make_unique<MediaReadAhead>(
                                m_responseEnd - position - history, m_signals, m_memory);
                            m_ahead->Start(m_stream);
                        }
                    }
                }
                return position;
            }
            catch (winrt::hresult_canceled const&) { return AVERROR(ETIMEDOUT); }
            catch (winrt::hresult_error const& error)
            {
#ifdef NOIRA_HEADLESS_MEDIA_TEST
                std::fprintf(stderr, "rangeSeekError=%08x\n", static_cast<unsigned>(error.code().value));
#elif defined(_DEBUG)
                AppendNativePlaybackDiagnostic(L"SecureMediaStream range seek failed hresult=" +
                    std::to_wstring(error.code().value));
#else
                (void)error;
#endif
                return AVERROR(EIO);
            }
            catch (...) { return AVERROR(EIO); }
        }
    };
}
