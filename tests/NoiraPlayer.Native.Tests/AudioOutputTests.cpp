#include "pch.h"
#include "Media/AudioResampler.h"
#include "Media/AudioRenderer.h"
#include <cassert>
#include <iostream>
#include <thread>

using namespace winrt::NoiraPlayer::Native::implementation;
using namespace winrt::NoiraPlayer::Native::implementation::audio;

void CheckLayout(uint32_t mask, AudioOutput output)
{
    AVCodecContext codec{};
    codec.sample_fmt = AV_SAMPLE_FMT_FLT;
    codec.sample_rate = 48000;
    assert(av_channel_layout_from_mask(&codec.ch_layout, mask) == 0);
    auto resampler = CreateResampler(&codec, output);
    auto channels = codec.ch_layout.nb_channels;
    AVFrame frame{};
    frame.nb_samples = 960;
    frame.sample_rate = codec.sample_rate;
    std::vector<float> input(frame.nb_samples * channels);
    for (int i = 0; i < channels; ++i) input[i * channels + i] = 0.125f;
    auto data = reinterpret_cast<uint8_t*>(input.data());
    frame.extended_data = &data;
    auto pcm = ConvertFrameToPcm(&frame, resampler, output.Channels);
    auto wave = output.Format();
    assert(wave.Format.nChannels == output.Channels && wave.Format.nSamplesPerSec == 48000);
    assert(wave.Format.nBlockAlign == output.Channels * sizeof(float));
    assert(pcm.size() == frame.nb_samples * wave.Format.nBlockAlign);
    auto samples = reinterpret_cast<float const*>(pcm.data());
    if (output.Channels > 2)
    {
        assert(wave.dwChannelMask == output.Mask && wave.Format.wFormatTag == WAVE_FORMAT_EXTENSIBLE);
        assert(wave.Format.cbSize == 22 && wave.SubFormat.Data1 == WAVE_FORMAT_IEEE_FLOAT);
    }
    if (output.Channels == channels)
    {
        for (int i = 0; i < channels * channels; ++i) assert(samples[i] == input[i]);
    }
    else if (channels == 1) assert(samples[0] > 0 && samples[0] == samples[1]);
    else
    {
        // Downmix preserves the center and the left/right surround pairs.
        int n = output.Channels;
        assert(samples[0] > 0 && samples[1] == 0 && samples[n] == 0 && samples[n+1] > 0);
        if (n == 2) assert(samples[4] > 0 && samples[4] == samples[5]);
        else assert(samples[2*n+2] > 0 && samples[3*n+3] > 0);
        for (int i = 4; i < channels; i += 2)
        {
            int left = i*n + n-2;
            assert(samples[left] > 0 && samples[left+1] == 0);
            assert(samples[left+n] == 0 && samples[left+n+1] > 0);
        }
    }
    swr_free(&resampler);
    av_channel_layout_uninit(&codec.ch_layout);
}

void CheckPlaybackClock()
{
    AudioPlaybackClock clock;
    assert(!clock.Position(0));
    constexpr uint64_t origin = 48'000;
    constexpr int64_t start = 21'000'000;
    clock.Start(start, origin);
    assert(clock.Position(0) == start);

    // Fractional sample durations and rounded MKV timestamps must not accumulate error.
    for (uint64_t i = 0; i < 480; ++i)
    {
        auto const pts = start + static_cast<int64_t>(i * 1024 * 1000 / 48'000) * 10'000;
        clock.Complete({ pts, true }, 1024);
    }
    auto samples = origin + 480 * 1024;
    auto ticks = start + 102'400'000;
    assert(clock.Position(samples) == ticks);
    auto complete = [&](int64_t gap)
    {
        clock.Complete({ ticks + gap, true }, 960);
        samples += 960;
        ticks += 200'000;
    };

    // A spike, a backwards timestamp and inconsistent jumps cannot move the clock.
    for (auto gap : { 100'000'000, 0, -5'000'000, -5'000'000, -5'000'000,
        5'000'000, 6'000'000, 7'000'000, 0 })
    {
        complete(gap);
        assert(clock.Position(samples) == ticks);
    }

    for (auto gap : { 5'000'000, 15'000'000, 100'000'000 })
    {
        complete(gap);
        complete(gap + 10'000);
        assert(clock.Position(samples) == ticks);
        complete(gap);
        ticks += gap;
        assert(clock.Position(samples) == ticks);
        complete(0);
        assert(clock.Position(samples + 480) == ticks + 100'000);
    }

    // A new voice or seek must not inherit a pending correction.
    complete(10'000'000);
    complete(10'000'000);
    clock.Start(0, samples);
    clock.Complete({ 10'000'000, true }, 960);
    assert(clock.Position(samples + 960) == 200'000);
}

void CheckSparseTimestamps()
{
    // A single outlier followed by inferred timestamps must not turn into
    // three observations. Real timestamps can still confirm a sustained gap.
    for (bool sustained : { false, true })
    {
        AudioFrameTimeline timeline;
        AudioBufferAccumulator accumulator;
        AudioPlaybackClock clock;
        clock.Start(0, 0);
        for (int i = 0; i < 7; ++i)
        {
            std::optional<int64_t> timestamp = i * 200'000;
            if (i == 1 || (sustained && i > 1)) *timestamp += 100'000'000;
            if (i == 2 || i == 3 || i == 5) timestamp.reset();
            auto const position = timeline.Resolve(timestamp, 960, 48'000);
            auto const buffer = accumulator.Append(std::vector<uint8_t>(960 * 8), 960, position);
            assert(buffer);
            clock.Complete(buffer->Position, buffer->SampleCount);
            auto const expected = (i + 1) * 200'000 + (sustained && i == 6 ? 100'000'000 : 0);
            assert(clock.Position((i + 1) * 960) == expected);
        }
    }
}

void CheckDevice()
{
    Microsoft::WRL::ComPtr<IXAudio2> engine;
    winrt::check_hresult(XAudio2Create(engine.GetAddressOf()));
    IXAudio2MasteringVoice* master{};
    winrt::check_hresult(engine->CreateMasteringVoice(&master));
    DWORD mask{};
    winrt::check_hresult(master->GetChannelMask(&mask));
    XAUDIO2_VOICE_DETAILS details{};
    master->GetVoiceDetails(&details);
    std::cout << "Endpoint channels=" << details.InputChannels << " mask=" << mask << std::endl;
    for (auto layout : { AudioOutput{0x3f,6}, AudioOutput{0x60f,6}, AudioOutput{0x63f,8} })
    {
        auto wave = layout.Format();
        IXAudio2SourceVoice* voice{};
        winrt::check_hresult(engine->CreateSourceVoice(&voice,&wave.Format));
        voice->DestroyVoice();
    }
    master->DestroyVoice();
    engine.Reset();
    AudioRenderer renderer;
    auto checkDrainedAt = [&](int64_t position)
    {
        for (int i = 0; i < 100 && renderer.QueuedBufferCount(); ++i)
            std::this_thread::sleep_for(std::chrono::milliseconds(10));
        assert(!renderer.QueuedBufferCount());
        assert(renderer.CurrentPositionTicks() == position);
    };
    for (uint32_t input : { 3, 0x3f, 0x63f, 3 })
    {
        auto output = renderer.Open(0, true, input);
        assert(output.Mask == AudioOutput::Select(input, mask, details.InputChannels).Mask);
        DecodedAudioFrame frame{48000,output.Channels,480,AudioSampleFormat::Float,{0,true}};
        frame.PcmData.resize(frame.SampleCount * output.Channels * sizeof(float));
        renderer.Start();
        renderer.Pause();
        assert(renderer.SubmitFrame(frame));
        assert(renderer.DrainPendingFrame());
        renderer.Resume();
        checkDrainedAt(100000);
        renderer.Pause();
        renderer.Flush();
        assert(!renderer.CurrentPositionTicks());
        renderer.Stop();
    }

    // Queue both sides of a gap while paused. The future PTS must take
    // effect only when XAudio2 consumes the corresponding samples.
    auto output = renderer.Open(0, true, 3);
    DecodedAudioFrame frame{48000,output.Channels,960,AudioSampleFormat::Float,{0,true}};
    frame.PcmData.resize(frame.SampleCount * output.Channels * sizeof(float));
    renderer.Start();
    renderer.Pause();
    assert(renderer.SubmitFrame(frame));
    for (int i = 1; i <= 4; ++i)
    {
        frame.Position.Ticks = 15'000'000 + i * 200'000;
        assert(renderer.SubmitFrame(frame));
    }
    assert(renderer.CurrentPositionTicks() == 0);
    renderer.Resume();
    checkDrainedAt(16'000'000);

    // Seek several times before resuming. No old callback may release a new
    // buffer, advance its clock or cause playback to restart while paused.
    renderer.Pause();
    renderer.Flush();
    for (int round = 0; round < 5; ++round)
    {
        auto const baseTicks = 30'000'000 + round * 10'000'000;
        for (int i = 0; i < 8; ++i)
        {
            frame.Position.Ticks = baseTicks + i * 200'000;
            assert(renderer.SubmitFrame(frame));
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(30));
        assert(renderer.QueuedBufferCount() == 8);
        assert(renderer.CurrentPositionTicks() == baseTicks);
        renderer.Flush();
        assert(!renderer.QueuedBufferCount() && !renderer.CurrentPositionTicks());
    }

    frame.Position.Ticks = 90'000'000;
    assert(renderer.SubmitFrame(frame));
    renderer.Resume();
    checkDrainedAt(90'200'000);

    // A subtitle rebase can also flush during active output. The new voice
    // must drain without an extra Resume call.
    for (int i = 0; i < 12; ++i)
    {
        frame.Position.Ticks += 200'000;
        assert(renderer.SubmitFrame(frame));
    }
    renderer.Flush();
    assert(!renderer.CurrentPositionTicks());
    frame.Position.Ticks = 120'000'000;
    assert(renderer.SubmitFrame(frame));
    checkDrainedAt(120'200'000);
    renderer.Stop();
}

int main(int argc, char**)
{
    winrt::init_apartment();
    using A = AudioOutput;
    for (auto layout : { A{3,2}, A{0x3f,6}, A{0x60f,6}, A{0x63f,8} })
    {
        for (uint32_t input : { 4, 3, 0x3f, 0x60f, 0x63f })
        {
            auto result = A::Select(input, layout.Mask, layout.Channels);
            assert(result.Channels == (std::min)(input < 5 ? 2 : input == 0x63f ? 8 : 6, int(layout.Channels)));
            CheckLayout(input, result);
        }
    }
    assert(A::Select(0,0x63f,8).Channels == 2 && A::Select(0x3f,0,6).Channels == 2);
    assert(A::Select(0x3f,0x63f,6).Channels == 2);
    CheckPlaybackClock();
    CheckSparseTimestamps();
    if (argc > 1) CheckDevice();
    std::cout << "AudioOutputTests passed." << std::endl;
}
