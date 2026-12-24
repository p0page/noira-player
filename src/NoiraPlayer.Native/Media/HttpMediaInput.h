#pragma once

#include <cstdint>
#include <functional>
#include "ReadAheadPolicy.h"
#include <memory>
#include <string>
#include <utility>
#include <winrt/Windows.Foundation.h>

struct AVDictionary;
struct AVFormatContext;
struct AVIOContext;
struct AVIOInterruptCB;

namespace winrt::NoiraPlayer::Native::implementation
{
    struct HttpMediaInputSnapshot
    {
        std::string Provider{"instrumented-ffmpeg-avio"};
        bool EvidenceAvailable{false};
        uint64_t ReadCalls{0};
        uint64_t SeekCalls{0};
        uint64_t SizeQueryCalls{0};
        uint64_t DataSeekCalls{0};
        uint64_t ForwardDataSeekCalls{0};
        uint64_t BackwardDataSeekCalls{0};
        uint64_t NoOpDataSeekCalls{0};
        uint64_t BytesRead{0};
        uint64_t SeekDistanceBytes{0};
        uint64_t DataSeekDistanceBytes{0};
        uint64_t ForwardDataSeekDistanceBytes{0};
        uint64_t BackwardDataSeekDistanceBytes{0};
        double ReadWaitMs{0.0};
        double SeekWaitMs{0.0};
        double SizeQueryWaitMs{0.0};
        double DataSeekWaitMs{0.0};
        double ForwardDataSeekWaitMs{0.0};
        double BackwardDataSeekWaitMs{0.0};
        double NoOpDataSeekWaitMs{0.0};
        int32_t LastError{0};
    };

    class SecureMediaStream;
    class HttpMediaInput
    {
    public:
        HttpMediaInput();
        ~HttpMediaInput();

        static void ValidateUrl(winrt::hstring const& url);
        void Open(
            std::string const& source,
            AVDictionary** options,
            AVIOInterruptCB const& interruptCallback,
            std::shared_ptr<ReadAheadSignals> signals = {});
        void Attach(AVFormatContext* formatContext);
        void SetReadRetryPolicy(std::function<bool(int)> policy, std::function<bool()> canPrepare)
        {
            m_retryRead = std::move(policy);
            m_canPrepare = std::move(canPrepare);
        }
        bool HandlesReadRetry() const noexcept { return m_secure && bool(m_retryRead); }
        bool ReopenAt(
            int64_t byteOffset,
            AVDictionary** options,
            AVIOInterruptCB const& interruptCallback,
            int& errorCode) noexcept;
        void Close() noexcept;

        bool IsOpen() const noexcept;
        int PendingReadError() const noexcept;
        void BeginSeek() noexcept { m_seeking = true; m_seekError = 0; }
        int EndSeek() noexcept;
        void PrimeForSeek(std::atomic<bool> const& cancelled);
        HttpMediaInputSnapshot Snapshot() const noexcept;

    private:
        static int ReadCallback(void* opaque, uint8_t* buffer, int bufferLength) noexcept;
        static int64_t SeekCallback(void* opaque, int64_t offset, int whence) noexcept;

        AVIOContext* m_innerContext{nullptr};
        std::unique_ptr<SecureMediaStream> m_secure;
        AVIOContext* m_outerContext{nullptr};
        std::string m_source;
        HttpMediaInputSnapshot m_snapshot;
        int64_t m_expectedSize{-1};
        int m_pendingReadError{0};
        std::function<bool(int)> m_retryRead;
        std::function<bool()> m_canPrepare;
        // Latch explicit seek errors and terminal body retry failures. The old
        // response is not readable again until a new seek or fresh open.
        int ResolveRange() noexcept;
        int64_t m_pendingRange{-1}, m_pendingFrom{};
        bool m_seeking{false};
        int m_seekError{0};
        bool m_open{false};
    };
}
