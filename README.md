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

> **1.0 candidate** · Not Store-certified. The interface supports Simplified Chinese and English. Change language in the account menu. Xbox hardware, HDR10 and audio still need verification.

## Using Noira

You need an account on a reachable Emby-compatible server. HTTPS is the default; HTTP is available by explicit choice. Press Up from the address field, then A or Enter to open the language list before signing in.

- Private LAN addresses, single-label hosts, and names ending in `.local` or `.lan` default to HTTPS on port 8920. Other domains default to HTTPS on port 443. Selecting HTTP suggests 8096 unless you supplied a port.
- Leave **Port** empty to use the number shown as a placeholder. To change the protocol or port, move down from the address field or up from the username field. Use left and right to reach HTTP, HTTPS or Port and press A to select or edit. Switching a local address to HTTPS suggests 8920. Clearing a custom port restores the suggested value.
- You can also enter a port with the host (`nas:8097`) or paste a URL (`https://media.example.org/emby`). A full URL without a port uses 80 for HTTP or 443 for HTTPS. Noira keeps the base path. Use HTTP only on trusted networks.

Your server supplies the media, artwork, and available playback options. Opening a cast profile can fill missing photos or biographies from Wikimedia using public person IDs. The list of related works stays within your library. See the [privacy notice](docs/store/privacy.md).

Audio uses 48 kHz stereo, 5.1 or 7.1 PCM according to the track and output device. Stereo devices and unknown layouts use stereo. Encoded bitstream passthrough is unavailable.

| In the library | Xbox controller | Keyboard |
| --- | --- | --- |
| Move focus | D-pad or left stick | Arrow keys |
| Cycle through Home, Libraries and Favorites | LB / RB | Page Up / Page Down |
| Select | A | Enter |
| Go back | B | Esc |

Select the **server name** at the right of the top bar to open the server picker. Move left or right and press **A** or **Enter** to switch. Press **Y** to add a server and choose **Add and switch** or **Save only**. Press **X** to rename, sign in again, or remove the selected account. Anyone using this device can open saved accounts.

Move left or right along the top bar to switch between Home, Libraries, and Favorites. Noira reuses content from the current session when you switch back. To refresh Home, press **A** or **Enter** on the already selected Home tab.

On **Continue Watching**, move left or right by one title. Press **A** or **Enter** to resume. Press **X** on the controller, press **I** on the keyboard, or click **ⓘ** to choose a video version, switch audio tracks, select subtitles, or jump to a chapter when available. You can also search the library, save favorites, and mark titles as watched.

For a series, open details and choose **Episodes** to change seasons or select an episode. Continue Watching shows the series title alongside the episode when the server provides both.

With the playback controls hidden, use these shortcuts.

| Playback action | Xbox controller | Keyboard |
| --- | --- | --- |
| Pause or resume | A | Space or Enter |
| Skip back or forward 10 seconds | Tap left/right on the D-pad or left stick, or tap LB / RB | Tap Left / Right |
| Preview a time | Hold left/right on the D-pad or left stick | Hold Left / Right or press Shift + Left / Right |
| Confirm or cancel preview | A / B | Enter / Esc |
| Show controls | X or up/down on the D-pad or left stick | X or Up / Down |
| Hide controls | B or X | Esc or X |
| Open playback options | Menu | M |

**With controls hidden**, skipping shows only a small progress bar. Hold to accelerate the preview and release to keep it at the selected time. Each new press starts with a two-second step. Press A or Enter to confirm the preview.

**With controls visible**, use the D-pad, left stick or arrow keys to move between buttons. Press Up to focus the timeline, then Left or Right to adjust in five-second steps. Press A or Enter to seek immediately or wait 1.8 seconds for automatic confirmation. Down returns to the previous button and discards a pending edit. B or Esc hides the controls and cancels any pending edit. During normal playback the controls hide after five seconds of inactivity.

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

Use `node tools/harness/run.mjs` for [unified acceptance](tools/harness/README.md). CutoverCheck checks Release then Debug and calls the same runner with `--full`. PlaybackCheck is a diagnostic only. These commands can register and launch the app and play pinned media on the configured session, updating progress. Publishing treats Native AOT/trimming warnings as blockers (IL2xxx and IL3xxx).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Check -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Check -Configuration Release -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target PlaybackCheck -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target CutoverCheck -Platform x64
```

</details>

When [reporting a playback issue](https://github.com/p0page/noira-player/issues), include your device, build revision, media format, and steps to reproduce. Remove server addresses, access tokens, and personal library details from logs and screenshots.

## License

Noira is an independent project released under the [GNU General Public License v3.0 or later](LICENSE) (GPL-3.0-or-later). See [NOTICE.md](NOTICE.md) for FFmpeg and other third-party licenses. Noira is unaffiliated with Emby or Microsoft. All trademarks belong to their respective owners.
