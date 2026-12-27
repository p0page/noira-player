#include "pch.h"
#include "AudioRenderer.h"

#include <algorithm>

namespace
{
    constexpr size_t MaxSubmittedAudioBuffers = 24;

    void CheckXAudioResult(HRESULT result, wchar_t const* message)
    {
        if (FAILED(result))
        {
            throw winrt::hresult_error(result, message);
        }
    }
}

namespace winrt::NoiraPlayer::Native::implementation
{
    AudioRenderer::VoiceCallback::VoiceCallback(AudioRenderer& owner) noexcept
        : m_owner(owner)
    {
    }

    void AudioRenderer::VoiceCallback::OnBufferEnd(void* context)
    {
        m_owner.ReleaseBuffer(context, true);
    }

    AudioRenderer::AudioRenderer()
        : m_voiceCallback(*this)
    {
    }

    AudioOutput AudioRenderer::Open(int32_t selectedAudioStreamIndex, bool hasSelection, uint64_t inputMask)
    {
        if (hasSelection && selectedAudioStreamIndex < 0)
        {
            throw winrt::hresult_invalid_argument(L"Audio stream index cannot be negative.");
        }

        Stop();

        CheckXAudioResult(XAudio2Create(m_audioEngine.GetAddressOf()), L"Could not create XAudio2 engine.");
        CheckXAudioResult(
            m_audioEngine->CreateMasteringVoice(&m_masteringVoice),
            L"Could not create XAudio2 mastering voice.");

        DWORD speakers{};
        XAUDIO2_VOICE_DETAILS details{};
        m_masteringVoice->GetVoiceDetails(&details);
        m_masteringRate = details.InputSampleRate;
        m_output = SUCCEEDED(m_masteringVoice->GetChannelMask(&speakers))
            ? AudioOutput::Select(inputMask, speakers, details.InputChannels) : AudioOutput{};
        auto result = CreateSourceVoice(&m_sourceVoice);
        if (FAILED(result) && m_output.Channels > 2)
        {
            m_output = {};
            result = CreateSourceVoice(&m_sourceVoice);
        }
        CheckXAudioResult(result, L"Could not create XAudio2 source voice.");

        m_selectedAudioStreamIndex = hasSelection ? selectedAudioStreamIndex : 0;
        m_hasSelection = hasSelection;
        m_open = true;
        m_started = false;
        m_paused = false;
        return m_output;
    }

    HRESULT AudioRenderer::CreateSourceVoice(IXAudio2SourceVoice** target) noexcept
    {
        auto wave = m_output.Format();
        return m_audioEngine->CreateSourceVoice(target, &wave.Format,
            0, XAUDIO2_DEFAULT_FREQ_RATIO, &m_voiceCallback);
    }

    void AudioRenderer::Start()
    {
        if (!m_open || !m_audioEngine)
        {
            return;
        }

        CheckXAudioResult(m_audioEngine->StartEngine(), L"Could not start XAudio2 engine.");
        if (m_sourceVoice != nullptr)
        {
            CheckXAudioResult(m_sourceVoice->Start(0), L"Could not start XAudio2 source voice.");
        }

        m_started = true;
        m_paused = false;
    }

    void AudioRenderer::Pause() noexcept
    {
        if (m_started)
        {
            if (m_sourceVoice != nullptr)
            {
                (void)m_sourceVoice->Stop(0);
            }

            if (m_audioEngine)
            {
                m_audioEngine->StopEngine();
            }

            m_paused = true;
        }
    }

    void AudioRenderer::Resume() noexcept
    {
        if (m_started)
        {
            if (m_audioEngine)
            {
                (void)m_audioEngine->StartEngine();
            }

            if (m_sourceVoice != nullptr)
            {
                (void)m_sourceVoice->Start(0);
            }

            m_paused = false;
        }
    }

    void AudioRenderer::Stop() noexcept
    {
        CloseAudioDevice();
        m_open = false;
        m_started = false;
        m_paused = false;
        m_hasSelection = false;
        m_selectedAudioStreamIndex = 0;
    }

    void AudioRenderer::SwitchStream(int32_t audioStreamIndex)
    {
        if (audioStreamIndex < 0)
        {
            throw winrt::hresult_invalid_argument(L"Audio stream index cannot be negative.");
        }

        m_selectedAudioStreamIndex = audioStreamIndex;
        m_hasSelection = true;
    }

    void AudioRenderer::Flush()
    {
        if (m_sourceVoice != nullptr && QueuedBufferCount() != 0)
        {
            // Flushing queued buffers can deliver OnBufferEnd out of order,
            // even after the next submit. Build a replacement first so failures
            // leave the old voice intact. A paused graph must stay paused.
            IXAudio2SourceVoice* next{};
            CheckXAudioResult(CreateSourceVoice(&next), L"Could not reset XAudio2 source voice.");
            if (m_started && !m_paused)
            {
                auto result = next->Start(0);
                if (FAILED(result))
                {
                    next->DestroyVoice();
                    throw winrt::hresult_error(result, L"Could not start replacement XAudio2 source voice.");
                }
            }

            // DestroyVoice waits for all reads and callbacks. Never hold the
            // buffer mutex here, as the callback needs it to release its PCM.
            m_sourceVoice->DestroyVoice();
            m_sourceVoice = next;
        }
        ResetBuffers();
    }

    void AudioRenderer::ResetBuffers() noexcept
    {
        std::lock_guard lock(m_bufferMutex);
        m_audioBufferAccumulator.Reset();
        m_submittedBuffers.clear();
        m_clock = {};
    }

    bool AudioRenderer::SubmitFrame(DecodedAudioFrame const& frame)
    {
        if (!m_open || m_sourceVoice == nullptr || frame.PcmData.empty() ||
            frame.ChannelCount != m_output.Channels || frame.SampleRate != AudioOutput::SampleRate ||
            frame.Format != AudioSampleFormat::Float ||
            frame.PcmData.size() != static_cast<size_t>(frame.SampleCount) * m_output.Channels * sizeof(float))
        {
            return false;
        }

        std::optional<AccumulatedAudioBuffer> accumulatedBuffer;
        {
            std::lock_guard lock(m_bufferMutex);
            if (m_submittedBuffers.size() >= MaxSubmittedAudioBuffers)
            {
                return false;
            }

            accumulatedBuffer = m_audioBufferAccumulator.Append(
                frame.PcmData,
                frame.SampleCount,
                frame.Position);
        }

        return !accumulatedBuffer || SubmitAccumulatedBuffer(std::move(*accumulatedBuffer));
    }

    bool AudioRenderer::DrainPendingFrame()
    {
        if (!m_open || m_sourceVoice == nullptr)
        {
            return false;
        }

        std::optional<AccumulatedAudioBuffer> accumulatedBuffer;
        {
            std::lock_guard lock(m_bufferMutex);
            if (m_submittedBuffers.size() >= MaxSubmittedAudioBuffers)
            {
                return false;
            }

            accumulatedBuffer = m_audioBufferAccumulator.Drain();
        }

        return !accumulatedBuffer || SubmitAccumulatedBuffer(std::move(*accumulatedBuffer));
    }

    bool AudioRenderer::SubmitAccumulatedBuffer(AccumulatedAudioBuffer buffer)
    {
        auto pcmBuffer = std::make_shared<AccumulatedAudioBuffer>(std::move(buffer));
        auto establishedClockBase = false;
        {
            std::lock_guard lock(m_bufferMutex);
            if (m_submittedBuffers.size() >= MaxSubmittedAudioBuffers)
            {
                return false;
            }

            if (!m_clock.Started())
            {
                m_clock.Start(pcmBuffer->Position.Ticks, CurrentSamplesPlayed());
                establishedClockBase = true;
            }

            m_submittedBuffers.push_back(pcmBuffer);
        }

        XAUDIO2_BUFFER sourceBuffer{};
        sourceBuffer.AudioBytes = static_cast<UINT32>(pcmBuffer->PcmData.size());
        sourceBuffer.pAudioData = pcmBuffer->PcmData.data();
        sourceBuffer.pContext = pcmBuffer.get();

        auto result = m_sourceVoice->SubmitSourceBuffer(&sourceBuffer);
        if (FAILED(result))
        {
            ReleaseBuffer(pcmBuffer.get(), false);
            if (establishedClockBase)
            {
                std::lock_guard lock(m_bufferMutex);
                m_clock = {};
            }

            throw winrt::hresult_error(result, L"Could not submit XAudio2 source buffer.");
        }

        return true;
    }

    size_t AudioRenderer::QueuedBufferCount() const
    {
        std::lock_guard lock(m_bufferMutex);
        return m_submittedBuffers.size();
    }

    double AudioRenderer::EngineLatencyMs() const noexcept
    {
        if (!m_audioEngine || !m_masteringVoice || !m_masteringRate || !m_started || m_paused) return 0;
        XAUDIO2_PERFORMANCE_DATA data{};
        m_audioEngine->GetPerformanceData(&data);
        return 1000.0 * data.CurrentLatencyInSamples / m_masteringRate;
    }

    std::optional<int64_t> AudioRenderer::CurrentPositionTicks() const noexcept
    {
        if (!m_open || m_sourceVoice == nullptr)
        {
            return std::nullopt;
        }

        auto samplesPlayed = CurrentSamplesPlayed();

        std::lock_guard lock(m_bufferMutex);
        return m_clock.Position(samplesPlayed);
    }

    std::optional<int32_t> AudioRenderer::SelectedStreamIndex() const noexcept
    {
        return m_open && m_hasSelection
            ? std::optional<int32_t>{m_selectedAudioStreamIndex}
            : std::nullopt;
    }

    void AudioRenderer::CloseAudioDevice() noexcept
    {
        if (m_sourceVoice != nullptr)
        {
            m_sourceVoice->DestroyVoice();
            m_sourceVoice = nullptr;
        }

        if (m_audioEngine)
        {
            m_audioEngine->StopEngine();
        }

        if (m_masteringVoice != nullptr)
        {
            m_masteringVoice->DestroyVoice();
            m_masteringVoice = nullptr;
        }

        m_audioEngine.Reset();
        ResetBuffers();
    }

    void AudioRenderer::ReleaseBuffer(void* context, bool played) noexcept
    {
        std::lock_guard lock(m_bufferMutex);
        auto buffer = std::find_if(
            m_submittedBuffers.begin(),
            m_submittedBuffers.end(),
            [context](auto const& queuedBuffer)
            {
                return queuedBuffer.get() == context;
            });
        if (buffer != m_submittedBuffers.end())
        {
            if (played) m_clock.Complete((*buffer)->Position, (*buffer)->SampleCount);
            m_submittedBuffers.erase(buffer);
        }
    }

    uint64_t AudioRenderer::CurrentSamplesPlayed() const noexcept
    {
        if (m_sourceVoice == nullptr)
        {
            return 0;
        }

        XAUDIO2_VOICE_STATE state{};
        m_sourceVoice->GetState(&state);
        return state.SamplesPlayed;
    }

}
