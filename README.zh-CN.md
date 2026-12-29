<p align="center">
  <img src="src/NoiraPlayer.App/Assets/Square150x150Logo.png" width="88" height="88" alt="">
</p>
<h1 align="center">Noira Player</h1>
<p align="center">面向 Xbox 和 Windows 的开源 Emby 客户端，专为手柄和客厅大屏设计。</p>
<p align="center">
  <a href="README.md">English</a> ·
  <a href="#在-windows-上构建和运行">从源码构建</a> ·
  <a href="docs/store/support.md#简体中文">使用帮助</a> ·
  <a href="docs/README.md">项目文档</a> ·
  <a href="https://github.com/p0page/noira-player/issues">问题反馈</a>
</p>

我最初写 Noira，只是想坐在沙发上，拿起 Xbox 手柄，按一下 A 就能接着看昨晚没看完的电影。

后来，项目越做越大，做播放器本身也成了我的爱好。有一次测试，同一段影片在 Xbox 上放了十遍，每次都[模拟 18 秒断流](docs/qa/xbox-read-ahead.md#18-秒连续停供)，就为了看看画面会不会卡住。

我把 Noira 开源，希望它也能在你的客厅里派上用场。

> **1.0 候选版** · 目前可以[在 Windows x64 上从源码构建](#在-windows-上构建和运行)。部分播放测试已在开启开发模式的 Xbox Series X 上完成。正式包仍待[实机验证和 Microsoft Store 认证](docs/store/verification.md)。

## 开始使用

你需要一个能访问 Emby 服务器和媒体库的账号。Noira 不提供影视内容或账号。界面支持简体中文和英语。

1. **连接服务器。** 在登录页输入服务器地址，例如 `https://media.example.org/emby`，再用 Emby 账号登录。默认使用 HTTPS。使用同一设备的人可以直接进入已保存的账号。
2. **播放第一部影片。** 打开「媒体库」，选一部电影，在详情页选择「播放」。看电视剧时可通过「选集」切换季和集。可选的片源、音轨、字幕和章节取决于媒体库里的文件。
3. **从上次的位置续播。** Noira 与 Emby 同步观看进度。在首页「继续观看」选中影片，按手柄 **A** 或键盘 **Enter** 续播，按手柄 **X** 或键盘 **I** 进入详情。

<details>
<summary>服务器地址、端口和语言设置</summary>

- 未指定协议和端口时，局域网 IP、短主机名和以 `.local` 或 `.lan` 结尾的主机名默认使用 HTTPS 8920，其他域名使用 HTTPS 443。
- 退出地址编辑后按下方向键，左右选择协议或端口，按 **A** 或 **Enter** 确认。端口留空时采用提示值。切换到 HTTP 时建议端口为 8096，手填端口保持不变。**HTTP 会明文传输登录信息和令牌，请仅在可信局域网使用。**
- 可以输入带端口的主机名，如 `nas:8097`。完整网址保留路径，未指定端口时使用协议默认端口，HTTP 为 80，HTTPS 为 443。
- 登录前从地址栏按上方向键，再按 **A** 或 **Enter** 选择语言。登录后可在账户菜单切换。

</details>

<details>
<summary>手柄和键盘操作</summary>

| 浏览操作 | Xbox 手柄 | 键盘 |
| --- | --- | --- |
| 移动焦点 | 十字键或左摇杆 | 方向键 |
| 循环切换首页、媒体库和收藏 | LB / RB | Page Up / Page Down |
| 确认或返回 | A / B | Enter / Esc |
| 在「继续观看」打开详情 | X | I |

在已选中的「首页」标签上按 **A** 或 **Enter** 可主动刷新。浏览媒体库时可以搜索、收藏或标记已看。

| 播放操作 | Xbox 手柄 | 键盘 |
| --- | --- | --- |
| 控制栏隐藏时暂停或继续 | A | 空格或 Enter |
| 后退或快进 10 秒 | 轻按十字键左右或轻推左摇杆 | 轻按左右方向键 |
| 后退或快进 60 秒 | 轻按 LB / RB | — |
| 预览目标时间 | 按住十字键左右或持续横推左摇杆 | 长按左右方向键，或 Shift + 左右方向键 |
| 确认或取消预览 | A / B | Enter / Esc |
| 显示控制栏 | X、十字键上下或左摇杆上下 | X 或上下方向键 |
| 收起控制栏 | B 或 X | Esc 或 X |
| 打开播放选项 | 菜单键 | M |

控制栏隐藏或焦点在进度条上时，连续短按左右键会合并为一次跳转，在最后一次松开约半秒后生效。长按会加速预览，松手停在目标时间，此时轻按左右键可每次微调 2 秒，确认后才会跳转。

控制栏显示时，左右选择按钮，按上进入进度条，按下回到按钮。正常播放时，控制栏闲置 5 秒后自动隐藏。

</details>

<details>
<summary>切换服务器、线路和片源，处理播放中断</summary>

选择首页右上角的服务器名称。

- **换服务器或账号。** 选择「切换服务器」，左右浏览，按 **A** 或 **Enter** 切换。在服务器选择页按 **Y** 添加服务器，可选「添加并切换」或「仅保存」。按 **X** 管理账号，可重命名、重新登录或移除。
- **同一台服务器换地址。** 选择「管理线路 → 添加线路」。备用线路沿用当前账号，保存后不会自动切换。要切换时，在服务器名称下选择目标线路。如果提示无法核对服务器身份，请先核实完整地址，再决定是否允许向该地址发送登录令牌。

播放时，控制栏里的「线路」用于切换服务器地址，「片源」用于切换同一部影片的不同版本。有多个选项时，两者可以同时出现。播放中断后可在播放页选择「重试」，也可以改选可用的线路或片源。

</details>

**音视频输出**取决于片源和设备。Noira 输出 48 kHz 双声道、5.1 或 7.1 PCM，未知声道布局回退到双声道。暂不支持音频码流直通或原生 Dolby Vision 输出。

打开演职人员资料时，Noira 可能通过维基媒体补全缺失的头像或简介。相关作品只显示你媒体库里的内容。详见[隐私说明](docs/store/privacy.md#简体中文)。

## 在 Windows 上构建和运行

以下命令用于 Windows x64 本机开发。部署到 Xbox 需要单独操作。

- Windows 10 内部版本 19041 及以上，或 Windows 11。本机注册应用时请开启开发人员模式
- Visual Studio 2026，包含 UWP 开发工具、MSVC v145 和 Windows SDK 10.0.26100.0
- .NET SDK 10、Node.js 24 和 npm

在仓库根目录打开 PowerShell。要试用 Debug 版，请先关闭 Noira。以下命令会构建、注册并启动应用，可能替换当前用户已安装的同标识应用。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Register-NoiraModernUwp.ps1 -Configuration Debug -Platform x64 -Launch
```

只编译时使用下面的命令。它不会注册或启动应用。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Build -Configuration Debug -Platform x64
```

构建脚本会还原 NuGet 依赖并打包前端。也可以在 Visual Studio 中打开 [NoiraPlayer.sln](NoiraPlayer.sln)。

## 技术架构

浏览界面在 WebView2 中运行。按下播放键后，UWP 宿主把片源、音轨、字幕和续播位置交给原生播放器。视频解码与画面输出均在 WebView2 之外完成。

| 模块 | 职责 |
| --- | --- |
| [Web](src/NoiraPlayer.Web/) | 用 React 和 TypeScript 实现登录、浏览、搜索、媒体详情与焦点导航 |
| [App](src/NoiraPlayer.App/) | C# 与 XAML 应用外壳、手柄输入、前端通信与播放控件 |
| [Core](src/NoiraPlayer.Core/) | Emby 接口模型、播放策略与会话管理 |
| [Native](src/NoiraPlayer.Native/) | 基于 C++/WinRT 的播放引擎，使用 FFmpeg、Direct3D 11 和 XAudio2 |

想深入了解播放内核，可以从[弱网预读与即时续播](docs/playback-buffering.md)和[电影帧率与屏幕刷新率如何配合](docs/qa/refresh-alignment-release.md)读起。

## 反馈与贡献

欢迎分享使用体验、补充文档或提交代码。[反馈问题](https://github.com/p0page/noira-player/issues)时，请写明设备型号、版本或提交号、复现步骤、预期和实际结果。播放问题请尽量附上封装格式、编解码器和声道数。

**GitHub Issues 公开可见。请勿上传密码、令牌、服务器地址、原始日志或私人片库截图。**

提交 PR 前请参阅[开发流程](docs/development-workflow.md)。在 PR 中说明改动解决的问题、运行过的检查和未覆盖的场景。请将模拟测试和实机结果分开写。

## 开发与验证

在仓库根目录使用 Node.js 24 和 PowerShell 7 运行[统一测试入口](tools/harness/README.md)。首次还原依赖后，运行 `--module core` 检查 .NET、原生和 Web 单测、脚本、TypeScript 及共享协议。

```powershell
dotnet restore .\tests\NoiraPlayer.Core.Tests
pwsh -NoProfile -File .\tools\quality-run\Restore-NativePackages.ps1 -Configuration Release
npm --prefix .\src\NoiraPlayer.Web ci
node tools/harness/run.mjs --module core
```

用 `node tools/harness/run.mjs --plan` 预览本次改动需要的检查。浏览器导航用 `--module focus`，本地多线路验证用 `--module routes`。

<details>
<summary>完整 Windows 回归</summary>

先按[运行前准备](tools/harness/README.md#运行前准备)确认已安装的 Release 包与当前代码匹配，并配置本地实验服务及测试账号。脚本从应用外部操作界面，不会自动安装或替换应用。全量回归会播放包含 Dolby Vision Profile 5 在内的指定片源，更新观看记录。

```powershell
node tools/harness/run.mjs --full --target qa
```

性能比较单独用 `--perf`。[开发流程](docs/development-workflow.md)介绍发布、注册和[播放专项诊断](docs/qa/playback-core-quality-validation.md)。启用 Native AOT 时，IL2xxx 和 IL3xxx 警告会阻止发布。

</details>

## 许可

Noira 是独立开源项目，采用 [GNU 通用公共许可证第 3 版或更新版本](LICENSE)（GPL-3.0-or-later）。FFmpeg 等第三方组件的许可信息见 [NOTICE.md](NOTICE.md)。本项目与 Emby 或 Microsoft 无隶属关系，相关商标归各自权利人所有。
