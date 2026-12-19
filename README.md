<p align="center">
  <img src="src/NoiraPlayer.App/Assets/Square150x150Logo.png" width="88" height="88" alt="">
</p>
<h1 align="center">Noira</h1>
<p align="center">A controller-first Emby client for Xbox and Windows.</p>
<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="https://github.com/p0page/noira-player/issues">Issues</a>
</p>

Browse your personal media library on the TV, see which episode is next, and resume a film you started on another device. Noira reads your watch history from Emby and reports playback progress back to the server.

> **Early development** · No prebuilt release is available yet. The interface is primarily in Simplified Chinese. Xbox hardware testing is ongoing, particularly for HDR10 output and audio compatibility.

## Using Noira

You need an account on a reachable Emby-compatible server. Enter the server IP address or hostname, then sign in with your server credentials.

- Private LAN addresses, single-label hosts, and names ending in `.local` or `.lan` default to HTTP on port 8096. Other domains default to HTTPS on port 443.
- With the address field focused and the keyboard closed, press left or right to switch protocols, or click the protocol label. Switching a local address to HTTPS defaults to port 8920. Use unencrypted HTTP only on trusted networks.
- You can specify a port (`nas:8097`) or paste a full URL (`https://media.example.org/emby`). Full URLs keep their scheme, port, and base path.

Your server supplies the media, artwork, and available playback options.

| In the library | Xbox controller | Keyboard |
| --- | --- | --- |
| Move focus | D-pad or left stick | Arrow keys |
| Select | A | Enter |
| Go back | B | Esc |

On **Continue Watching**, select the play button to resume immediately. Move right to the **ⓘ** button to choose a video version, switch audio tracks, select subtitles, or jump to a chapter when available. You can also search the library, save favorites, and mark titles as watched.

## Build and run on Windows

The following commands target a local x64 Windows PC. Xbox deployment is a separate step.

### Prerequisites

- Windows 10 (build 19041 or later) or Windows 11, with Developer Mode enabled for local registration
- Visual Studio 2026 with UWP development tools, MSVC v145, and Windows SDK 10.0.26100.0
- .NET SDK 10, Node.js 22.12 or later, and npm

From the repository root, run this command in PowerShell to publish a Debug build, register it for the current user, and launch Noira. Registration can close a running copy of the app.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Register-NoiraModernUwp.ps1 -Configuration Debug -Platform x64 -Launch
```

To compile without installing or launching the app, use the build target instead.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Build -Configuration Debug -Platform x64
```

The build restores NuGet dependencies and bundles the web interface. You can also open [NoiraPlayer.sln](NoiraPlayer.sln) in Visual Studio.

## Architecture

The React and TypeScript interface runs in WebView2. When you press play, the UWP host passes the selected source, tracks, and resume position to the native player. Video decoding and presentation run outside the web view.

| Component | Responsibility |
| --- | --- |
| [Web](src/NoiraPlayer.Web/) | Sign-in, browsing, search, media details, and directional focus |
| [App](src/NoiraPlayer.App/) | C# and XAML shell, controller input, web bridge, and playback controls |
| [Core](src/NoiraPlayer.Core/) | Emby API models, playback policy, and session management |
| [Native](src/NoiraPlayer.Native/) | C++/WinRT playback engine using FFmpeg, Direct3D 11, and XAudio2 |

## Development

Run the core and web tests from the repository root.

```powershell
dotnet test .\tests\NoiraPlayer.Core.Tests
npm --prefix .\src\NoiraPlayer.Web ci
npm --prefix .\src\NoiraPlayer.Web test
```

The [development workflow](docs/development-workflow.md) covers Native AOT publishing, app registration, and the Debug and Release checks. For changes to decoding, rendering, or synchronization, see [playback quality validation](docs/qa/playback-core-quality-validation.md).

<details>
<summary>Local release checks</summary>

The modern-only cutover gate (CutoverCheck) is the primary local readiness gate. It runs the first two checks and a strict playback check. Run individual checks as needed. These checks can register and launch the app and require a configured session and media samples. Publishing treats Native AOT/trimming warnings as blockers (IL2xxx and IL3xxx).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Check -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Check -Configuration Release -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target PlaybackCheck -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target CutoverCheck -Platform x64
```

</details>

When [reporting a playback issue](https://github.com/p0page/noira-player/issues), include your device, build revision, media format, and steps to reproduce. Remove server addresses, access tokens, and personal library details from logs and screenshots.

## License

Noira is an independent project released under the [MIT License](LICENSE). See [NOTICE.md](NOTICE.md) for FFmpeg and other third-party licenses. Noira is unaffiliated with Emby or Microsoft. All trademarks belong to their respective owners.
