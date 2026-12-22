# Noira 使用帮助 / Support

[隐私说明 / Privacy notice](privacy.md) · [GitHub Issues](https://github.com/p0page/noira-player/issues)

## 简体中文

Noira 是独立的 Emby 客户端。需要你有权访问的服务器、账号和媒体。项目维护者 p0page 无法创建或重置你的 Emby 账号，也不能查看服务器日志或替你删除观看记录。

### 常见问题

- **连接自建服务器**　填写主机可以访问的服务器地址和端口。优先使用 HTTPS。家庭 NAS 未配置 TLS 时，可在可信局域网手动选择 HTTP，或粘贴完整 HTTP 地址。HTTP 不会加密登录信息。使用 HTTPS 时请检查证书是否有效且与服务器名称匹配。
- **要求重新登录**　登录过期或升级后无法确认旧凭据归属时，请检查服务器地址、协议和端口，再重新登录。请通过自己的服务器管理页面处理密码或访问权限问题。
- **播放卡顿或没有声音**　先试一条较低码率的视频。检查网络、所选音轨及电视或接收器的输出设置。若只有单个文件出现问题，请记下封装格式、编解码器和声道数。
- **手柄操作**　用方向键或左摇杆移动焦点，按 A 确认，按 B 返回。播放中可暂停、继续和定位。音轨与字幕选项取决于片源。

### 联系维护者

请先浏览[已知问题](https://github.com/p0page/noira-player/issues)，也可以[提交一般问题或隐私咨询](https://github.com/p0page/noira-player/issues/new)。说明应用版本、设备型号、复现步骤和预期结果即可。GitHub 上的讨论是公开的，提交需要 GitHub 账号。

**请勿发布密码、令牌、服务器地址、个人信息、原始日志或私人片库截图。** 若意外公开了凭据，请立即在自己的服务器上撤销令牌或更换密码。

## English

Noira is an independent Emby client. You need access to a server, account and media that you are authorized to use. The maintainer, p0page, cannot create or reset your Emby account, inspect server logs or delete your viewing history.

### Common questions

- **Connecting to a home server** — Enter an address and port reachable from your console. Prefer HTTPS. For a home NAS without TLS, select HTTP or paste its HTTP address on a trusted local network. HTTP sends credentials without encryption. For HTTPS, check that the certificate is valid and matches the server name.
- **Asked to sign in again** — Sessions can expire. An upgrade may also require a fresh sign-in if an older credential cannot be matched safely. Check the address, protocol and port, then sign in again. Manage passwords and permissions on your own server.
- **Stuttering or missing audio** — Try a lower-bitrate video. Check the network, selected audio track and TV or receiver output. If only one file is affected, note its container, codecs and channel layout.
- **Controller** — Move with the D-pad or left stick, select with A and return with B. During playback you can pause, resume and seek. Audio and subtitle choices depend on the source.

### Contact the maintainer

Check [existing issues](https://github.com/p0page/noira-player/issues) or [open a general support or privacy question](https://github.com/p0page/noira-player/issues/new). Include the app version, device model, reproduction steps and expected behavior. Discussions are public. Posting requires a GitHub account.

**Do not post passwords, tokens, server addresses, personal information, raw logs or screenshots of private libraries.** If you accidentally shared credentials, revoke the token or change the password on your server immediately.
