# Noira 隐私说明 / Privacy notice

> 审核草稿，发布前填写真实运营者、联系地址和生效日期，并在公开 HTTPS 页面提供中英文版本。
> Draft: supply the publisher, privacy contact and effective date before publication.

## 简体中文

打开影人资料时，如果简介或头像缺失，应用可使用媒体库提供的公开 IMDb 或 TMDB 人物编号查询 Wikidata，再从维基百科和维基共享资源获取相应资料。维基媒体可看到你的 IP 地址、请求的公开编号和条目。查询不包含 Emby 服务器地址、登录凭据、片名或播放记录。查询结果仅在客户端内存中短时复用。详见[维基媒体隐私政策](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy)。

默认使用 HTTPS。自建局域网 Emby 服务器尚未配置 TLS 时，可在可信网络使用 HTTP。手动选择 HTTP 或输入 HTTP 网址时，账号、密码、令牌和后续请求不受 TLS 加密保护。Noira 不会在 HTTPS 连接失败时自动切换到 HTTP。

Noira 是一个连接你指定的 Emby 服务器的播放器，不提供媒体库。登录时，应用将账号、密码和客户端信息发送到该服务器以取得会话。浏览和播放时，它会按需发送搜索词、媒体与用户标识、设备与应用信息、选用的音轨和字幕、播放状态及进度，以读取内容、同步收藏及续播。服务器可看到你的网络地址。仅连接你信任的服务器；其运营者决定服务端数据的保存时间和其他用途。

应用在本机保存语言选择、服务器地址、用户名和用户标识，使用 Windows 凭据保管库保存访问令牌，不将密码作为登录设置保存。为便于退出后立即续播，应用在当前会话的内存中临时记录最近播放位置，最长两分钟，退出账号或进程结束即清除。为加快页面切换，Noira 在本次登录期间将媒体列表和封面临时保存在内存中，退出登录会清空这些缓存。系统凭据保管库和 WebView 可能按平台设置同步凭据或缓存数据。Noira 不提供自己的广告或用户画像服务。系统诊断与商店服务由平台提供方管理。

选择账户中的“退出登录”可清除应用保存的本次登录信息，语言偏好会保留。这不会删除服务器上的账号、观看记录或撤销其他设备的会话。若需撤销令牌、访问或删除服务器记录，请使用服务器提供的账户控制或联系服务器运营者。若对应用处理信息有疑问，请联系本页列出的发行者。

应用会在本机生成设备标识供 Emby 识别客户端，另用一个安装标识在凭据保管库中区分本机的登录。后者不发送给服务器。退出登录不会重置这些标识。如果应用提示清除失败，请重试，并在需要时联系服务器运营者撤销令牌。

## English

When you open a person’s profile with a missing biography or photo, Noira may look up the public IMDb or TMDB person ID from your library on Wikidata and request matching Wikipedia and Wikimedia Commons content. Wikimedia can see your IP address and the public identifiers and pages requested. Noira excludes Emby server addresses, credentials, media titles and playback history from those requests. The client briefly reuses results in memory. See the [Wikimedia privacy policy](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy).

HTTPS is the default. HTTP is available for self-hosted Emby servers without TLS on a trusted LAN. If you select HTTP or enter an HTTP URL, credentials, tokens and subsequent requests are not protected by TLS. Noira does not fall back to HTTP when HTTPS fails.

To resume promptly, Noira keeps recent stop positions in session memory for up to two minutes. Signing out or ending the process clears them.

Noira connects to the Emby server you choose. It does not supply a media library. To sign in, Noira sends your username, password and client information to that server for a session. Browsing and playback send search terms, user and media identifiers, device and app information, track and subtitle choices, playback state and position as needed to fetch media and sync favorites and progress. The server can see your network address. Only connect to a server you trust. Its operator controls retention and further use of server records.

Noira stores the language preference, server address, username and user ID locally and keeps the access token in Windows Credential Locker. It does not save your password as a login setting. To speed up tab switching, Noira temporarily keeps media lists and artwork in memory for the current session. Signing out clears these caches. System credential and WebView services may sync credentials or cache data according to platform settings. Noira does not run its own advertising or profiling service. The platform provider manages system diagnostics and Store services.

Choose Sign out under your account to remove the saved sign-in from Noira. This keeps the language preference and does not delete your account or viewing history on the server or end sessions on other devices. Use server account controls or contact the server operator to revoke tokens or access or delete server records. For app privacy questions, contact the publisher listed on this page.

The app generates a device ID so Emby can identify this client. A separate installation ID distinguishes this device’s sign-in in Credential Locker and is not sent to Emby. Signing out does not reset these IDs. If Noira reports that it could not clear the sign-in, retry and contact the server operator to revoke the token if necessary.
