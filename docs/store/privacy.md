# Noira 隐私说明 / Privacy notice

**项目维护者 / Project maintainer** · [p0page](https://github.com/p0page/noira-player)

**生效日期 / Effective date** · 2026-12-22

## 简体中文

Noira 是连接个人 Emby 媒体库的独立播放器。你决定连接哪台服务器。Noira 不提供媒体库，也不运营用于接收你登录信息或观看记录的后台服务。

### 连接服务器

登录时，Noira 将用户名、密码和客户端信息发送给你指定的 Emby 服务器以取得会话。浏览和播放时，它会按需发送搜索词、用户和媒体标识、设备与应用信息、音轨和字幕选择、播放状态及进度，用于获取媒体、同步收藏与续播。服务器能看到你的网络地址，其运营者决定如何保存和使用服务端记录。

默认使用 HTTPS。没有配置 TLS 的自建局域网 Emby 服务器也可通过 HTTP 连接。选择 HTTP 或输入 HTTP 地址后，登录信息、访问令牌和后续请求将以明文传输，请仅在可信网络中使用。HTTPS 连接失败时，Noira 不会自动降级。

### 本机保存和清理

- 本机保存语言偏好、当前账号的选择，以及各账号的服务器地址、用户名、用户标识、显示名称和图标随机种子。使用同一设备的人可以直接进入已保存的账号。访问令牌保存在 Windows 凭据保管库。应用不会把密码保存为登录设置。
- 为加快浏览，媒体列表和封面缓存在会话内存中。最近的停止位置最多保留两分钟，供立即续播。切换账号、退出登录或进程结束会清除这些内存记录。
- 应用生成一个设备标识供 Emby 识别客户端，另用一个不发送给服务器的安装标识在本机区分凭据。退出登录保留语言偏好和这两个标识。系统凭据服务和 WebView 可能按平台设置同步凭据或缓存数据。
- 在账户设置中选择“退出登录”可移除当前账号。在服务器选择页打开管理菜单可移除选中的账号或清除全部登录信息。如果清除失败，请重试。要撤销令牌、结束其他设备的会话、访问或删除服务器上的账号和观看记录，请使用服务器账户设置或联系服务器运营者。

### 影人资料与第三方服务

打开缺少简介或头像的影人页面时，Noira 可能使用媒体库提供的公开 IMDb 或 TMDB 影人编号查询 Wikidata，并向维基百科和维基共享资源请求相应资料。维基媒体能看到你的 IP 地址、请求的公开编号与条目。这些请求不包含 Emby 服务器地址、登录凭据、片名或播放记录。客户端会在内存中短时复用查询结果。详见[维基媒体隐私政策](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy)。

Noira 不运营广告或用户画像服务。系统诊断与商店服务由平台提供方管理。如有一般隐私问题，请通过[支持页面](support.md)联系维护者。公开讨论中请勿提供个人信息或登录凭据。

## English

Noira is an independent player for personal Emby libraries. You choose the server. Noira supplies no media library and operates no backend to receive your sign-in information or viewing history.

### Connecting to your server

To sign in, Noira sends your username, password and client information to your chosen Emby server to obtain a session. Browsing and playback send search terms, user and media identifiers, device and app information, track and subtitle choices, playback state and position as needed to retrieve media and sync favorites and progress. Your server sees your network address. Its operator controls retention and use of server records.

HTTPS is the default. HTTP is available for self-hosted Emby servers without TLS on a trusted local network. Selecting HTTP or entering an HTTP address sends credentials, access tokens and subsequent requests without encryption. Noira never switches to HTTP automatically if HTTPS fails.

### Local storage and removal

- Noira stores your language preference, active account selection and each saved account’s server address, username, user ID, display name and random icon seed locally. Anyone using the device can open saved accounts. The access token is kept in Windows Credential Locker. The app does not save your password as a login setting.
- Media lists and artwork are cached in session memory for faster browsing. Recent stop positions are kept in memory for up to two minutes for quick resume. Switching accounts, signing out or ending the process clears these in-memory records.
- Noira generates a device ID for Emby to recognize the client. A separate installation ID distinguishes credentials locally and is never sent to the server. Signing out retains the language preference and both IDs. System credential services and WebView may sync credentials or cache data according to platform settings.
- Choose **Sign out** in account settings to remove the current account. In the server picker, open **Manage server** to remove a specific account or clear all saved sign-ins. If removal fails, retry. Use your server’s account settings or contact its operator to revoke tokens, end other sessions, or access or delete server accounts and viewing history.

### People and external services

When you open a profile with a missing biography or photo, Noira may query Wikidata using a public IMDb or TMDB person ID from the library and request matching Wikipedia and Wikimedia Commons content. Wikimedia sees your IP address and the public identifiers and pages requested. These requests exclude Emby server addresses, credentials, media titles and playback history. The client briefly reuses results in memory. See the [Wikimedia privacy policy](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy).

Noira operates no advertising or profiling service. The platform provider manages system diagnostics and Store services. For general privacy questions, contact the maintainer through [Support](support.md). Keep personal information and credentials out of public discussions.
