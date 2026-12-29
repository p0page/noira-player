<p align="center">
  <img src="src/NoiraPlayer.App/Assets/Square150x150Logo.png" width="88" height="88" alt="">
</p>
<h1 align="center">Noira Player</h1>
<p align="center">An open-source Emby client for Xbox and Windows, designed for a controller and a big screen.</p>
<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#build-and-run-on-windows">Build from source</a> ·
  <a href="docs/store/support.md#english">Help</a> ·
  <a href="docs/README.md">Docs (中文)</a> ·
  <a href="https://github.com/p0page/noira-player/issues">Issues</a>
</p>

I started Noira because I wanted to sit down on the couch, pick up my Xbox controller and press A to finish the movie I’d started the night before.

As the project grew, building the player became a hobby in its own right. One Xbox test involved playing the same clip ten times, each time [simulating an 18-second interruption](docs/qa/xbox-read-ahead.md#18-秒连续停供) to see if the movie would keep playing.

I’ve open-sourced Noira in the hope that it’ll find a place in your living room, too.

> **1.0 candidate** · You can [build Noira from source on Windows x64](#build-and-run-on-windows). Some playback tests have run on Xbox Series X in Developer Mode. The release package still needs [console testing and Microsoft Store certification](docs/store/verification.md).

## Using Noira

You’ll need an Emby account with access to a server and media library. Noira doesn’t provide accounts or media. The interface is available in English and Simplified Chinese.

1. **Connect to your server.** Enter your server address, such as `https://media.example.org/emby`, and sign in with your Emby account. Noira uses HTTPS by default. Anyone using this device can open saved accounts.
2. **Play your first movie.** Open **Libraries**, pick a movie and select **Play** on its details page. For a series, choose **Episodes** to change seasons or episodes. Versions, audio tracks, subtitles and chapters depend on your library.
3. **Pick up where you left off.** Noira syncs watch progress with Emby. On Home, select a title under **Continue Watching** and press **A** or **Enter** to resume. Press **X** on the controller or **I** on the keyboard to open details.

<details>
<summary>Server addresses, ports and language</summary>

- If you enter just a host, Noira uses HTTPS on port 8920 for private LAN addresses, single-label hosts and names ending in `.local` or `.lan`. Other domains use HTTPS on port 443.
- Finish editing the address and press Down, then move left or right to the protocol or port. Press **A** or **Enter** to select or edit. An empty port field uses the suggested value. Selecting HTTP suggests 8096 unless you supplied a port. **HTTP sends credentials and tokens in plain text. Use it only on a trusted local network.**
- You can include a port in the host, such as `nas:8097`. A full URL keeps its path and uses the standard port if omitted, 80 for HTTP or 443 for HTTPS.
- Before signing in, press Up from the address field, then **A** or **Enter** to choose a language. After signing in, use the account menu.

</details>

<details>
<summary>Controller and keyboard shortcuts</summary>

| In the library | Xbox controller | Keyboard |
| --- | --- | --- |
| Move focus | D-pad or left stick | Arrow keys |
| Cycle through Home, Libraries and Favorites | LB / RB | Page Up / Page Down |
| Select or go back | A / B | Enter / Esc |
| Open details in Continue Watching | X | I |

To refresh Home, press **A** or **Enter** on the already selected Home tab. You can also search your library, save favorites and mark titles as watched.

| During playback | Xbox controller | Keyboard |
| --- | --- | --- |
| Pause or resume with controls hidden | A | Space or Enter |
| Skip back or forward 10 seconds | Tap left or right on the D-pad or left stick | Tap Left / Right |
| Skip back or forward 60 seconds | Tap LB / RB | — |
| Preview a time | Hold left or right on the D-pad or left stick | Hold Left / Right or press Shift + Left / Right |
| Confirm or cancel preview | A / B | Enter / Esc |
| Show controls | X or up/down on the D-pad or left stick | X or Up / Down |
| Hide controls | B or X | Esc or X |
| Open playback options | Menu | M |

With controls hidden or the timeline focused, quick taps add up or cancel each other out. Noira jumps about half a second after the last release. Hold to accelerate the preview, release to keep the target time, then tap left or right to fine-tune it in two-second steps. A preview only takes effect when you confirm it.

With controls visible, move left or right between buttons. Press Up to focus the timeline and Down to return to the buttons. During normal playback, the controls hide after five seconds of inactivity.

</details>

<details>
<summary>Switching servers, routes and versions, or retrying playback</summary>

Select the server name at the top right of Home.

- **Switch servers or accounts.** Choose **Switch server**, move left or right and press **A** or **Enter** to switch. In the server picker, press **Y** to add a server and choose **Add and switch** or **Save only**. Press **X** to rename, sign in again or remove the selected account.
- **Use another address for the same server.** Choose **Manage routes → Add route**. The new route uses your existing account. Saving it leaves the current route active. Select a route under the server name to switch. If Noira can’t verify the server’s identity, check the full address before allowing it to receive your sign-in token.

During playback, the route control changes the server address and the source control selects a different version of the same title. Both can appear when alternatives are available. If playback fails, you can retry from the player or choose another available route or version.

</details>

**Audio and video output** depend on the file and device. Audio uses 48 kHz stereo, 5.1 or 7.1 PCM. Unknown layouts use stereo. Bitstream passthrough and native Dolby Vision output are unavailable.

When you open a cast profile, Noira may request a missing photo or biography from Wikimedia. Related titles come from your library. See the [privacy notice](docs/store/privacy.md#english).

## Build and run on Windows

These commands target a local x64 Windows PC. Xbox deployment is a separate step.

- Windows 10 (build 19041 or later) or Windows 11, with Developer Mode enabled for local registration
- Visual Studio 2026 with UWP development tools, MSVC v145 and Windows SDK 10.0.26100.0
- .NET SDK 10, Node.js 24 and npm

Open PowerShell at the repository root. To try the Debug build, close Noira first. This command builds, registers and launches the app. Registration can replace an existing installation with the same package identity for the current user.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Register-NoiraModernUwp.ps1 -Configuration Debug -Platform x64 -Launch
```

To compile without installing or launching the app, use the build target instead.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Build -Configuration Debug -Platform x64
```

The build restores NuGet dependencies and bundles the web interface. You can also open [NoiraPlayer.sln](NoiraPlayer.sln) in Visual Studio.

## Architecture

The library interface runs in WebView2. When you press play, the UWP host passes the selected source, tracks and resume position to the native player. Video decoding and presentation run outside the web view.

| Component | Responsibility |
| --- | --- |
| [Web](src/NoiraPlayer.Web/) | Sign-in, browsing, search, media details and directional focus in React and TypeScript |
| [App](src/NoiraPlayer.App/) | C# and XAML shell, controller input, web bridge and playback controls |
| [Core](src/NoiraPlayer.Core/) | Emby API models, playback policy and session management |
| [Native](src/NoiraPlayer.Native/) | C++/WinRT playback engine using FFmpeg, Direct3D 11 and XAudio2 |

For a closer look at the player, see the engineering notes on [buffering and resume](docs/playback-buffering.md) and [matching film frames to display refreshes](docs/qa/refresh-alignment-release.md) (in Chinese).

## Feedback and contributions

Feedback, documentation fixes and code contributions are welcome. When [reporting a problem](https://github.com/p0page/noira-player/issues), include your device, version or commit, steps to reproduce and what you expected and observed. For playback issues, include the container, codecs and audio channel count if available.

**GitHub issues are public. Keep passwords, tokens, server addresses, raw logs and screenshots of private libraries out of reports.**

See the [development workflow](docs/development-workflow.md) before opening a pull request. Describe what the change fixes, which checks you ran and what remains untested. Report simulations and physical device tests separately.

## Development

Run the [test harness](tools/harness/README.md) from the repository root with Node.js 24 and PowerShell 7. Restore dependencies once, then run the core module for .NET, native and web tests, scripts, TypeScript and shared contracts.

```powershell
dotnet restore .\tests\NoiraPlayer.Core.Tests
pwsh -NoProfile -File .\tools\quality-run\Restore-NativePackages.ps1 -Configuration Release
npm --prefix .\src\NoiraPlayer.Web ci
node tools/harness/run.mjs --module core
```

Preview the checks for your changes with `node tools/harness/run.mjs --plan`. Run `--module focus` for browser navigation or `--module routes` for local multi-route checks.

<details>
<summary>Full Windows regression</summary>

Follow the [setup instructions](tools/harness/README.md#运行前准备) for a matching installed Release build, local lab and QA account. The harness drives the app externally and leaves installation to you. The full run plays pinned media, including Dolby Vision Profile 5, and updates watch history.

```powershell
node tools/harness/run.mjs --full --target qa
```

Use `--perf` separately for performance comparisons. The [development workflow](docs/development-workflow.md) covers publishing, registration and [targeted playback diagnostics](docs/qa/playback-core-quality-validation.md). Publishing treats Native AOT/trimming warnings as blockers (IL2xxx and IL3xxx).

</details>

## License

Noira is an independent project released under the [GNU General Public License v3.0 or later](LICENSE) (GPL-3.0-or-later). See [NOTICE.md](NOTICE.md) for FFmpeg and other third-party licenses. Noira is unaffiliated with Emby or Microsoft. All trademarks belong to their respective owners.
