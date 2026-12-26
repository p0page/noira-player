# Noira Player 1.0 · Store listing draft

Use the reserved product name **Noira Player** for both listings. In-app branding remains Noira.

## zh-CN

Noira Player 是一款从第一天起就为 Xbox 手柄和客厅大屏设计的第三方 Emby 客户端。

昨晚看到哪一集了？
打开首页，「继续观看」会把剧名和正在看的那一集放在一起。按 A 接着看，按 X 进详情选集、挑音轨或换字幕。进度和 Emby 同步，在别的设备上看到一半的电影，回到沙发上也能接着看。

只想倒回去听清一句台词？
不用调出控制栏。十字键向左轻按一下，回看 10 秒，画面上只浮出一条小小的进度条。想找更远的片段，按住方向键加速定位，松手后还能微调。按 A 跳转，按 B 留在原处。

今晚还没想好看什么？
用 LB、RB 在首页、媒体库和收藏之间切换。看到一张熟悉的面孔，可以从演职人员页找到这位演员在你库里的其他作品。按 B 逐层返回，就能从刚才那张海报继续逛。

支持保存和切换多个服务器与账号。界面支持简体中文和英语。Noira Player 一次买断，无需另付客户端订阅费。

购买前请确认
需要自备 Emby 服务器、有效账号及有权播放的媒体。Noira Player 并非 Emby 官方应用，不提供影视内容、账号或订阅。服务器和网络服务可能另行收费。

播放能力取决于片源、设备和服务器。支持双声道、5.1 或 7.1 PCM 输出，不支持多声道直通或原生 Dolby Vision 输出。默认使用 HTTPS。自建服务器未配置 TLS 时可手动选择 HTTP，登录信息会以明文传输，请仅在可信局域网内使用。

## en-US

Noira Player is an independent Emby client built for Xbox from day one. Settle in with your controller and pick up a film right where you left it.

Which episode was that?
Continue Watching puts the show and the episode together on one card. Press A to resume, or X to pick an episode, audio track or subtitle. Noira syncs progress with your Emby server, so you can start a movie on another device and finish it on the big screen.

Missed a line?
Tap left on the D-pad to go back 10 seconds. All you see is a slim progress bar. To find a scene further back, hold left to speed through the timeline, then release to fine-tune the time. Press A to jump or B to stay where you are.

Still deciding what to watch?
Use LB and RB to switch between Home, Libraries and Favorites. Recognize an actor? Open their profile to see what else they're in across your library. Press B to retrace your steps, right back to the poster you started from.

Save and switch between multiple servers and accounts. The interface supports English and Simplified Chinese. Buy Noira Player once, with no subscription to the app.

Before you buy
You need your own Emby server, a valid account and media you have permission to play. Noira Player is not an official Emby app. It includes no movies, shows, accounts or subscriptions. Server and network charges may apply.

Playback depends on your media, device and server. Audio output supports stereo, 5.1 or 7.1 PCM. Multichannel passthrough and native Dolby Vision output are not supported. HTTPS is the default. If your server has no TLS, you can select HTTP on a trusted local network. HTTP sends credentials unencrypted.

## Short descriptions / 简短介绍

- zh-CN · 为 Xbox 手柄和客厅大屏打造的 Emby 客户端。按 A 续播，轻按左键回看 10 秒。一次买断，需自备 Emby 服务器和账号。
- en-US · An Emby client built for Xbox. Press A to resume or tap left to replay 10 seconds. Requires your own server and account.

## Feature fields / 功能亮点

| 简体中文 | English |
| --- | --- |
| 按 A 续播，按 X 选集，观看进度与 Emby 同步 | Press A to resume or X for details. Watch progress syncs with Emby. |
| 轻按方向键跳转 10 秒，长按加速定位，松手后还能微调 | Tap the D-pad to skip 10 seconds, or hold and release to fine-tune your jump. |
| 从演员找到库里的其他作品，按 B 返回刚才浏览的海报 | Explore an actor’s other titles in your library, then press B to return to your poster. |
| 保存多个服务器和账号，直接用手柄切换 | Save multiple servers and accounts and switch between them with your controller. |

## Listing links / 商店链接

- [Privacy / 隐私说明](https://github.com/p0page/noira-player/blob/main/docs/store/privacy.md)
- [Support / 使用帮助](https://github.com/p0page/noira-player/blob/main/docs/store/support.md)

## Screenshot captions / 截图说明

These are in-app captures of the 1.0.3.0 release WebCode at 1920 × 1080 in local Xbox mode with a simulated host and an original sample library. No Xbox hardware verification is implied. Keep the same order in both languages. Match each caption to the actual screen, use cleared artwork and omit private data. Check the saved thumbnails again after replacing images in Partner Center.

| Screen | 简体中文 | English |
| --- | --- | --- |
| Home | 按 A 续播，按 X 查看详情。画面为示例片库，应用不含影片。 | Press A to resume or X for details. Sample library shown. Media not included. |
| Details | 查看播放进度，开播前选好片源、音轨和字幕。 | Check your progress and choose a version, audio track or subtitles before you play. |
| Server selection | 左右选择星轨上的服务器，按 A 切换。 | Move left or right to choose a saved server. Press A to switch. |
| Sign-in | 连接自己的 Emby 服务器，默认使用 HTTPS。 | Connect to your own Emby server. HTTPS is selected by default. |
| Browse | 用十字键或左摇杆浏览最近添加的影片。 | Browse recent additions with the D-pad or left stick. |
| Subtitles | 选择片源提供的字幕，或关闭字幕。 | Choose a subtitle track or turn subtitles off. |

## Certification notes (private submission field only)

Supply the HTTPS server address, test user and password in Partner Center, not in this repository. Keep the account active through review. Use licensed or original media, with at least one resumable movie and one series spanning two seasons. Do not use a personal library or testing credentials tied to development machines.

1. Open Noira Player (branded Noira in the app). Press Up from Server address to change the language, or Down to choose a protocol. Users specify their own Emby server. Some home NAS installations are only reachable over the LAN and have no TLS certificate. Noira supports those servers through an explicit HTTP choice or an HTTP URL. The sign-in screen explains that credentials and session traffic are unencrypted. HTTPS is the default. There is no automatic downgrade. Use the supplied HTTPS server address and sign in. Use the directional pad to focus, A to select and B to go back.
2. Search for Noira Motion. Play for one minute, pause and resume. Switch between two test tones and select an English or Chinese subtitle. Return to Home and reopen the movie to check resume.
3. Find Noira Signals. Open Episodes, change season and select another episode. Confirm the episode title changes. Press A on Play to start it.
4. Pause and resume with A in fullscreen. Tap Right twice, wait for one seek, then use B to return. Confirm that focus is on Play.
5. Search the supplied library. In the account menu, switch language and verify it persists after relaunch. Sign out there when done.

Capability rationale to verify with the publisher: internetClient connects to the user's remote Emby server; privateNetworkClientServer allows local network server access; hevcPlayback is requested for HEVC media playback on Xbox. Do not represent it as granted.
