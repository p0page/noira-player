// Exercise the actual unpacked WinRT component. No registration, installed app
// activation or machine-wide DLL search changes. Not an AppContainer test.
#define NOMINMAX
#include <windows.h>
#undef GetCurrentTime
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.UI.Xaml.Hosting.h>
#include <winrt/Windows.UI.Xaml.Controls.h>
#include <winrt/NoiraPlayer.Native.h>
#include <atomic>
#include <filesystem>
#include <iostream>
#include <stdexcept>

using namespace winrt;
using namespace winrt::NoiraPlayer::Native;
using namespace winrt::Windows::Foundation;
namespace fs = std::filesystem;

static char const* stage = "load";
static void require(bool valid)
{
    if (!valid) throw std::runtime_error(stage);
}

template<class T> T activate(HMODULE module)
{
    using GetFactory = HRESULT(WINAPI*)(void*, void**);
    auto get = reinterpret_cast<GetFactory>(GetProcAddress(module, "DllGetActivationFactory"));
    require(get != nullptr);
    hstring name{name_of<T>()};
    IActivationFactory factory{nullptr};
    check_hresult(get(get_abi(name), put_abi(factory)));
    return factory.ActivateInstance<T>();
}

static void pump()
{
    MSG msg{};
    while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE))
    {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    Sleep(10);
}

static void wait(IAsyncAction const& action)
{
    while (action.Status() == AsyncStatus::Started) pump();
    action.GetResults();
}

static void snapshot(char const* phase, NativePlaybackEngine const& engine)
{
    auto m = engine.QualityMetrics();
    std::cout << "{\"phase\":\"" << phase << "\",\"codec\":\"" << to_string(m.ObservedVideoCodec())
              << "\",\"range\":\"" << to_string(m.ObservedVideoRange())
              << "\",\"transfer\":\"" << to_string(m.ObservedColorTransfer())
              << "\",\"width\":" << m.ObservedVideoWidth() << ",\"height\":" << m.ObservedVideoHeight()
              << ",\"decoded\":" << m.DecodedVideoFrames() << ",\"rendered\":" << m.RenderedVideoFrames()
              << ",\"hardware\":" << m.HardwareDecodedVideoFrames() << ",\"audio\":" << m.SubmittedAudioFrames()
              << ",\"position\":" << engine.CurrentPositionTicks() << ",\"video\":" << m.VideoPositionTicks()
              << ",\"audioClock\":" << m.AudioClockTicks() << ",\"first\":" << m.FirstPresentedPositionTicks()
              << ",\"recoveryMs\":" << m.SeekRecoveryDurationMs() << "}" << std::endl;
}

static void probe(fs::path const& folder, wchar_t const* file)
{
    auto const library = folder / L"NoiraPlayer.Native.dll";
    auto module = LoadLibraryExW(library.c_str(), nullptr,
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_USER_DIRS);
    check_bool(module != nullptr);
    stage = "dependency-origin";
    for (auto name : { L"NoiraPlayer.Native.dll", L"avformat-62.dll", L"avcodec-62.dll",
        L"avutil-60.dll", L"swresample-6.dll", L"swscale-9.dll" })
    {
        wchar_t path[32768]{};
        auto loaded = GetModuleHandleW(name);
        require(loaded && GetModuleFileNameW(loaded, path, 32768) && fs::equivalent(path, folder / name));
    }
    stage = "activation";
    auto engine = activate<NativePlaybackEngine>(module);
    auto request = activate<NativePlaybackOpenRequest>(module);
    stage = "surface";
    Windows::UI::Xaml::Controls::SwapChainPanel panel;
    engine.AttachSurface(panel);
    request.VideoFrameRate(30);
    std::atomic<int> state{-1};
    auto handler = engine.StateChanged(auto_revoke, [&](auto s, auto const&) { state = static_cast<int>(s); });
    stage = "missing-file";
    request.DirectStreamUrl((fs::path(file).wstring() + L".missing"));
    wait(engine.OpenAsync(request));
    require(state == 5);
    std::cout << "{\"phase\":\"missing\",\"state\":" << state.load() << "}" << std::endl;
    request.DirectStreamUrl(file);
    stage = "open";
    wait(engine.OpenAsync(request));
    require(state == 3);
    stage = "play";
    auto playTo = [&](int64_t target)
    {
        auto until = GetTickCount64() + 5000;
        while (engine.CurrentPositionTicks() < target && state == 3 && GetTickCount64() < until) pump();
        snapshot(stage, engine);
        require(state == 3 && engine.CurrentPositionTicks() >= target);
    };
    playTo(10000000);
    stage = "pause";
    wait(engine.PauseAsync());
    require(state == 4);
    snapshot("paused", engine);
    auto end = GetTickCount64() + 350;
    while (GetTickCount64() < end) pump();
    snapshot("held", engine);
    stage = "resume";
    wait(engine.ResumeAsync());
    playTo(17000000);
    stage = "seek";
    wait(engine.SeekAsync(44000000));
    playTo(54000000);
    stage = "stop";
    wait(engine.StopAsync());
    require(state == 0);
    std::cout << "{\"phase\":\"stop\",\"state\":" << state.load() << "}" << std::endl;
}

int wmain(int argc, wchar_t** argv)
try
{
    if (argc != 4) return 2;
    check_bool(AddDllDirectory(argv[3]) != nullptr);
    init_apartment(apartment_type::single_threaded);
    auto xaml = Windows::UI::Xaml::Hosting::WindowsXamlManager::InitializeForCurrentThread();
    probe(argv[1], argv[2]);
    xaml.Close();
    return 0;
}
catch (...)
{
    std::cerr << "Failure at " << stage << " HRESULT=" << std::hex << to_hresult().value << '\n';
    return 1;
}
