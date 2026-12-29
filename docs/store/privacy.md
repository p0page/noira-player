# Noira 隐私说明 / Privacy notice

**项目维护者 / Project maintainer** · [p0page](https://github.com/p0page/noira-player)

**生效日期 / Effective date** · 2026-12-22

**最近更新 / Last updated** · 2026-12-29

## 简体中文

Noira 是连接个人 Emby 媒体库的独立播放器。你决定连接哪台服务器。Noira 不提供媒体库，也不运营用于接收你登录信息或观看记录的后台服务。

### 连接服务器

登录时，Noira 将用户名、密码和客户端信息发送给你指定的 Emby 服务器以取得会话。浏览和播放时，它会按需发送搜索词、用户和媒体标识、设备与应用信息、音轨和字幕选择、播放状态及进度，用于获取媒体、同步收藏与续播。服务器能看到你的网络地址，其运营者决定如何保存和使用服务端记录。

默认使用 HTTPS。没有配置 TLS 的自建局域网 Emby 服务器也可通过 HTTP 连接。选择 HTTP 或输入 HTTP 地址后，登录信息、访问令牌和后续请求将以明文传输，请仅在可信网络中使用。HTTPS 连接失败时，Noira 不会自动降级。

### 备用线路与登录令牌

同一账号的多条线路共用访问令牌。新增线路、更改地址或切换线路时，Noira 会查询目标地址公开的服务器信息。若本机缺少原服务器标识，Noira 会先尝试向原地址查询。这些公开信息查询都不携带访问令牌。

- 标识一致时，Noira 会向目标地址发送当前账号的令牌，验证能否访问媒体库。即使只添加备用地址、暂不切换，也会进行这一步。
- 标识不一致时，Noira 会拒绝该地址，不向它发送令牌。
- 如果目标地址正常响应，但任一方缺少服务器标识，Noira 会显示完整的目标地址。只有你确认后，应用才会向该地址发送令牌。**请只添加和确认你信任的地址。**

### 本机保存和清理

- **账号与线路。** 本机保存当前账号和线路的选择、服务器名称和标识、线路地址和别名、用户名、用户标识、显示名称及图标随机种子。访问令牌保存在 Windows 凭据保管库。应用不会把密码保存为登录设置。使用同一设备的人可以直接进入已保存的账号。
- **浏览与续播。** 浏览界面在内存中缓存媒体列表和封面，并为当前登录会话暂存最多 24 条待核对的续播记录，包括影片或单集信息、播放位置和停止时间。停止播放约两分钟后，Noira 可能再次向服务器核对进度。未确认的记录可以保留超过两分钟。切换账号、退出登录或结束应用进程会清除这些浏览缓存和记录。
- **重新登录后续播。** 如果服务器还未确认最近一次停止播放时提交的进度，应用可在内存中单独保留这条记录，供同一账号重新登录后续播。记录包括影片和片源标识、播放位置、完播状态和停止时间。收到服务器的成功回执后，应用会清除这条记录。你从本机移除该账号或结束应用进程时，记录也会清除。
- **播放偏好。** 本机可保存 SDR 和 HDR 的音画同步默认值、特定账号和片源的同步偏移，以及特定服务器地址、账号、片源和字幕轨的编码选择。退出登录或清除登录信息会保留这些设置。在「设置」中选择「全部归零」并保存可重置两个默认值。播放时可让当前片源恢复跟随默认值，也可将字幕编码改回「自动」，分别移除对应的单独设置。
- **语言与设备标识。** 应用生成一个设备标识供 Emby 识别客户端，另用一个不发送给服务器的安装标识在本机区分凭据。退出登录保留语言偏好和这两个标识。系统凭据服务和 WebView 可能按平台设置同步凭据或缓存数据。

在账户设置中选择「退出登录」可移除当前账号。在服务器选择页打开管理菜单可移除选中的账号或清除全部登录信息。如果清除失败，请重试。要撤销令牌、结束其他设备的会话、访问或删除服务器上的账号和观看记录，请使用服务器账户设置或联系服务器运营者。

### 本机播放诊断

为排查播放问题，Noira 在本机记录时间、播放位置、音轨和字幕轨编号、错误类别及音视频性能数据。日志用每次启动时生成的随机值对服务器地址、用户名、媒体和片源标识做哈希处理。Noira 不会自动将这些日志上传给项目维护者。

退出登录不会删除诊断日志。每份播放诊断日志最多 3 MiB，达到上限后会覆盖旧内容。应用启动时会尝试清理旧日志，只保留本次运行的日志和最近两份历史日志。调试版还可能产生额外的启动、输入和播放日志。请勿在公开反馈中附上原始日志。

### 影人资料与第三方服务

打开缺少简介或头像的影人页面时，Noira 可能使用媒体库提供的公开 IMDb 或 TMDB 影人编号查询 Wikidata，并向维基百科和维基共享资源请求相应资料。维基媒体能看到你的 IP 地址、请求的公开编号与条目。这些请求不包含 Emby 服务器地址、登录凭据、片名或播放记录。客户端会在内存中短时复用查询结果。详见[维基媒体隐私政策](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy)。

Noira 不运营广告或用户画像服务。系统诊断与商店服务由平台提供方管理。如有一般隐私问题，请通过[支持页面](support.md)联系维护者。公开讨论中请勿提供个人信息或登录凭据。

## English

Noira is an independent player for personal Emby libraries. You choose the server. Noira supplies no media library and operates no backend to receive your sign-in information or viewing history.

### Connecting to your server

To sign in, Noira sends your username, password and client information to your chosen Emby server to obtain a session. Browsing and playback send search terms, user and media identifiers, device and app information, track and subtitle choices, playback state and position as needed to retrieve media and sync favorites and progress. Your server sees your network address. Its operator controls retention and use of server records.

HTTPS is the default. HTTP is available for self-hosted Emby servers without TLS on a trusted local network. Selecting HTTP or entering an HTTP address sends credentials, access tokens and subsequent requests without encryption. Noira never switches to HTTP automatically if HTTPS fails.

### Alternate routes and access tokens

Routes for the same account share an access token. When you add a route, change its address or switch routes, Noira requests the destination’s public server information. If the original server ID is missing locally, Noira first tries to retrieve it from the original address. Neither public information request includes your access token.

- If the IDs match, Noira sends the account’s token to the destination to check library access. This also happens when you save a backup address without switching to it.
- If the IDs differ, Noira rejects the address without sending it the token.
- If the destination responds successfully but an ID is missing on either side, Noira shows the full address and waits for your confirmation before sending the token there. **Only add or confirm addresses you trust.**

### Local storage and removal

- **Accounts and routes.** Noira stores the active account and route selection, server names and IDs, route addresses and aliases, usernames, user IDs, display names and random icon seeds locally. Access tokens are kept in Windows Credential Locker. The app does not save your password as a login setting. Anyone using the device can open saved accounts.
- **Browsing and resume.** The library interface caches media lists and artwork in memory. It also holds up to 24 pending resume records for the current session, including movie or episode details, playback position and stop time. Noira may check progress again about two minutes after playback stops. Unconfirmed records can remain in memory for longer than two minutes. Switching accounts, signing out or ending the app process clears these browsing caches and records.
- **Resuming after signing in again.** While the most recent stop report is unconfirmed, the app can separately keep that one record in memory so the same account can resume after signing in again. It includes the item and version IDs, position, completion status and stop time. A successful acknowledgment, removal of the account or termination of the app process clears this record.
- **Playback preferences.** Noira can save local SDR and HDR audio delay defaults, custom delays for an account and video version, and subtitle encodings for a specific server address, account, version and subtitle track. These settings survive sign-out and removal of saved sign-ins. To reset both defaults, choose **Reset both** in **Settings** and save. During playback, restore the default delay for a version or set subtitle encoding back to **Auto** to remove the corresponding override.
- **Language and device identifiers.** Noira generates a device ID for Emby to recognize the client. A separate installation ID distinguishes credentials locally and is never sent to the server. Signing out retains the language preference and both IDs. System credential services and WebView may sync credentials or cache data according to platform settings.

Choose **Sign out** in account settings to remove the current account. In the server picker, open **Manage server** to remove a specific account or clear all saved sign-ins. If removal fails, retry. Use your server’s account settings or contact its operator to revoke tokens, end other sessions, or access or delete server accounts and viewing history.

### Local playback diagnostics

To troubleshoot playback, Noira logs timestamps, playback positions, audio and subtitle track numbers, error categories and performance data on the device. The log uses a random value generated at each launch to hash server addresses, usernames, media IDs and version IDs. Noira does not automatically upload these logs to the project maintainer.

Signing out leaves these logs on the device. Each playback diagnostic file is limited to 3 MiB and overwrites older entries when full. At startup, Noira tries to remove older files, keeping the current log and the two most recent previous logs. Debug builds may also produce separate startup, input and playback logs. Please keep raw logs out of public reports.

### People and external services

When you open a profile with a missing biography or photo, Noira may query Wikidata using a public IMDb or TMDB person ID from the library and request matching Wikipedia and Wikimedia Commons content. Wikimedia sees your IP address and the public identifiers and pages requested. These requests exclude Emby server addresses, credentials, media titles and playback history. The client briefly reuses results in memory. See the [Wikimedia privacy policy](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy).

Noira operates no advertising or profiling service. The platform provider manages system diagnostics and Store services. For general privacy questions, contact the maintainer through [Support](support.md). Keep personal information and credentials out of public discussions.
