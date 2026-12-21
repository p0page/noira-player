#pragma once

#include <winrt/Windows.Web.Http.h>
#include <winrt/Windows.Web.Http.Headers.h>
#include <winrt/Windows.Web.Http.Filters.h>
#include <winrt/Windows.Storage.Streams.h>
#include "MediaReadAhead.h"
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
        std::chrono::steady_clock::time_point m_retry{};
        AVIOInterruptCB m_interrupt;
        int64_t m_size{-1};
        int64_t m_position{0};
        int64_t m_responseEnd{-1}; // exclusive; a server may cap an open-ended Range
        winrt::hstring m_strongTag;
        bool m_seekable{false};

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

        Windows::Web::Http::HttpResponseMessage Request(Windows::Web::Http::HttpClient const& client, int64_t offset)
        {
            using namespace Windows::Web::Http;
            HttpRequestMessage request(HttpMethod::Get(), m_uri);
            if (!request.Headers().TryAppendWithoutValidation(L"Range", L"bytes=" + std::to_wstring(offset) + L"-"))
                throw winrt::hresult_invalid_argument();
            if (!m_strongTag.empty() && !request.Headers().TryAppendWithoutValidation(L"If-Range", m_strongTag))
                throw winrt::hresult_invalid_argument();
            return Await(client.SendRequestAsync(request, HttpCompletionOption::ResponseHeadersRead));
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

        void Open(int64_t offset)
        {
            using namespace Windows::Web::Http;
            if (offset < 0 || (m_size >= 0 && offset >= m_size)) throw winrt::hresult_invalid_argument();
            if (m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque)) throw winrt::hresult_canceled();
            Windows::Web::Http::HttpResponseMessage response{nullptr};
            try { response = Request(m_client, offset); }
            catch (winrt::hresult_error const& error)
            {
                // WinHTTP may abort the next send during rapid seeks while the
                // previous body is being cancelled. Retry a validated GET once
                // on a fresh filter. Explicit timeouts and interrupts always win.
                if (error.code() != E_ABORT || m_strongTag.empty() || !m_seekable ||
                    (m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque))) throw;
                std::this_thread::sleep_for(std::chrono::milliseconds(25));
                if (m_interrupt.callback && m_interrupt.callback(m_interrupt.opaque)) throw winrt::hresult_canceled();
                auto fresh = CreateClient();
                response = Request(fresh, offset);
                m_client = fresh;
            }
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
            auto stream = Await(response.Content().ReadAsInputStreamAsync());
            // Drop unread bytes with the old response. Cancellation may have
            // invalidated its underlying handle; never close the new stream.
            m_ahead.reset();
            if (m_response)
            {
                try { m_response.Close(); }
                catch (winrt::hresult_error const& ex) { if (ex.code() != E_HANDLE) throw; }
            }
            m_response = response;
            m_stream = stream;
            m_size = size;
            m_responseEnd = end;
            if (strong) m_strongTag = tag;
            m_position = offset;
            m_seekable = status == HttpStatusCode::PartialContent;
        }

        // A reconnect must not splice a different representation into the demuxer.
        bool CanResume() const noexcept { return m_stream && m_seekable && !m_strongTag.empty(); }
        bool Seekable() const noexcept { return m_seekable; }
        int64_t Size() const noexcept { return m_size; }
#ifdef NOIRA_BUFFER_TEST
        void SimulateBudget(ReadAheadBudget budget) { m_memory->TestBudget = budget; }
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
                    if (!m_ahead && !m_signals->Paused && m_responseEnd - m_position >= 512 * 1024 &&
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
                    m_ahead.reset();
                    m_stream = nullptr;
                    m_response = nullptr;
                    Open(m_position);
                    bytes = read(true);
                }
                if (!bytes) return m_size > m_position ? AVERROR(EIO) : AVERROR_EOF;
                m_position += bytes;
                return static_cast<int>(bytes);
            }
            catch (winrt::hresult_canceled const&)
            {
                m_ahead.reset();
                m_buffer = nullptr;
                m_stream = nullptr;
                m_response = nullptr;
                return AVERROR(ETIMEDOUT);
            }
            catch (...) { return AVERROR(EIO); }
        }

        int64_t Seek(int64_t offset, int whence) noexcept
        {
            whence &= ~AVSEEK_FORCE;
            if (whence == AVSEEK_SIZE) return m_size;
            if (!m_seekable || (whence != SEEK_SET && whence != SEEK_CUR && whence != SEEK_END))
                return AVERROR(EINVAL);
            auto base = whence == SEEK_CUR ? m_position : whence == SEEK_END ? m_size : 0;
            if (offset < -base || offset > m_size - base) return AVERROR(EINVAL);
            auto position = base + offset;
            if (position == m_size) return m_position = position;
            try
            {
                if (position != m_position || !m_stream) Open(position);
                return position;
            }
            catch (...) { return AVERROR(EIO); }
        }
    };
}
