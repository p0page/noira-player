# Noira Player 1.0 · Store listing draft

Use the reserved product name **Noira Player** for both listings. In-app branding remains Noira.

## zh-CN

需要自备 Emby 服务器、有效账号及你有权播放的媒体。默认使用 HTTPS。自建局域网服务器未配置 TLS 时，可手动选择 HTTP。登录信息将以明文传输，请仅在可信网络使用。Noira Player 不提供影视内容、账号或订阅。服务器及网络服务可能另行收费。

在电视上用手柄浏览个人媒体库、搜索影片、收藏喜欢的内容，或从上次停下的位置继续。查看剧名与当前单集，进入详情切换季和集。浏览演职人员，查看影人简介和媒体库内的相关作品。播放时可以调节进度，并在片源提供时切换音轨和字幕。界面支持简体中文和英语。

可播放的格式取决于片源、设备及服务器。音频可按片源和设备输出双声道、5.1 或 7.1 PCM，不支持多声道直通或原生 Dolby Vision 输出。Noira Player 是独立客户端，并非 Emby 官方应用。

## en-US

Requires your own Emby server, a valid account and media you have permission to play. HTTPS is the default. For a self-hosted Emby server without TLS on a trusted LAN, you can select HTTP. This sends credentials unencrypted. Noira Player does not provide movies, shows, accounts or subscriptions. Separate server and network charges may apply.

Browse your own library with a controller, search for a movie, save favorites or pick up where you left off. See the show and current episode together, then open details to choose a season and episode. Explore the cast, read available biographies and find other titles in your library. Seek during playback and switch audio tracks and subtitles when available. The interface supports Simplified Chinese and English.

Playback depends on the file, device and server. PCM audio output supports stereo, 5.1 and 7.1 depending on the source and device. Multichannel passthrough and native Dolby Vision output are not supported. Noira Player is an independent client, not an official Emby app.

## Short descriptions / 简短介绍

- zh-CN · 用手柄浏览自己的 Emby 媒体库，在电视上选集、续播、查看演职人员。需要自备服务器和账号。
- en-US · Browse your Emby library, explore the cast and resume playback on TV. Requires your own server and account.

## Feature fields / 功能亮点

| 简体中文 | English |
| --- | --- |
| 用手柄浏览媒体库、搜索和收藏 | Browse, search and save favorites with a controller. |
| 从首页续播，或进入详情选择季和集 | Resume from Home or choose a season and episode in details. |
| 在播放时切换片源提供的音轨和字幕 | Switch between available audio tracks and subtitles during playback. |
| 浏览演职人员，查看媒体库中的相关作品 | Explore the cast and discover more of their work in your library. |

## Listing links / 商店链接

- [Privacy / 隐私说明](https://github.com/p0page/noira-player/blob/main/docs/store/privacy.md)
- [Support / 使用帮助](https://github.com/p0page/noira-player/blob/main/docs/store/support.md)

## Screenshot captions / 截图说明

Capture the final app on the target device in each language. Use only cleared media and omit any personal information. Match each caption to the actual screen before use. Do not upload the offline login previews as device screenshots.

| Screen | 简体中文 | English |
| --- | --- | --- |
| Home | 在首页查看剧名和上次看到的那一集。 | See the show and the episode you were watching on Home. |
| Details | 切换季，选择想看的单集。 | Switch seasons and choose an episode. |
| Player | 在播放控件中查看进度，跳到想看的位置。 | Check your progress and seek to a different point in the video. |
| Sign-in | 通过 HTTPS 连接自己的 Emby 服务器。 | Connect to your Emby server over HTTPS. |

## Certification notes (private submission field only)

Supply the HTTPS server address, test user and password in Partner Center, not in this repository. Keep the account active through review. Use licensed or original media, with at least one resumable movie and one series spanning two seasons. Do not use a personal library or testing credentials tied to development machines.

1. Open Noira Player (branded Noira in the app). Press Up from Server address to change the language, or Down to choose a protocol. Users specify their own Emby server. Some home NAS installations are only reachable over the LAN and have no TLS certificate. Noira supports those servers through an explicit HTTP choice or an HTTP URL. The sign-in screen explains that credentials and session traffic are unencrypted. HTTPS is the default. There is no automatic downgrade. Use the supplied HTTPS server address and sign in. Use the directional pad to focus, A to select and B to go back.
2. Search for Noira Motion. Play for one minute, pause and resume. Switch between two test tones and select an English or Chinese subtitle. Return to Home and reopen the movie to check resume.
3. Find Noira Signals. Open Episodes, change season and select another episode. Confirm the episode title changes. Press A on Play to start it.
4. Pause and resume with A in fullscreen. Tap Right twice, wait for one seek, then use B to return. Confirm that focus is on Play.
5. Search the supplied library. In the account menu, switch language and verify it persists after relaunch. Sign out there when done.

Capability rationale to verify with the publisher: internetClient connects to the user's remote Emby server; privateNetworkClientServer allows local network server access; hevcPlayback is requested for HEVC media playback on Xbox. Do not represent it as granted.
