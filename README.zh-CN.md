<p align="center">
  <img src="src/NoiraPlayer.App/Assets/Square150x150Logo.png" width="88" height="88" alt="">
</p>
<h1 align="center">Noira</h1>
<p align="center">为 Xbox 和 Windows 打造的 Emby 客户端，优先适配电视和手柄。</p>
<p align="center">
  <a href="README.md">English</a> ·
  <a href="docs/README.md">项目文档</a> ·
  <a href="https://github.com/p0page/noira-player/issues">问题反馈</a>
</p>

在电视上浏览自己的媒体库，查看下一集，或接着看在其他设备上没看完的电影。Noira 从 Emby 读取观看记录，并将新的播放进度同步到服务器。

> **开发早期** · 目前需要从源码构建，界面以简体中文为主。Xbox 真机验证仍在进行，尤其是 HDR10 输出和音频兼容性。

## 开始使用

准备一个可访问的 Emby 兼容服务器和对应的账号。首次启动时，只需输入服务器 IP 或域名，再填写用户名和密码。

- 局域网 IP、短主机名和以 `.local` 或 `.lan` 结尾的主机名默认使用 HTTP 8096。其他域名默认使用 HTTPS 443。
- 选中地址栏后，在非编辑状态下按左右键或点击协议名称即可切换 HTTP 和 HTTPS。局域网切换到 HTTPS 时默认使用 8920。HTTP 不加密传输，请仅在可信网络使用。
- 也可输入带端口的地址或完整网址，例如 `nas:8097` 或 `https://media.example.org/emby`。完整网址遵循原协议、端口和路径。

影片、海报和可选的播放版本均由服务器提供。

| 浏览操作 | Xbox 手柄 | 键盘 |
| --- | --- | --- |
| 移动焦点 | 十字键或左摇杆 | 方向键 |
| 确认 | A | Enter |
| 返回 | B | Esc |

在首页的「继续观看」中，选中播放按钮并按 A 即可续播。向右移到 **ⓘ** 按钮可进入详情页，选择片源、音轨和字幕。如果影片提供章节，还可以直接跳转。你也可以搜索媒体库、收藏影片或标记已看。

## 在 Windows 上构建和运行

以下命令适用于本机 Windows x64 环境。部署到 Xbox 需要单独操作。

### 开发环境

- Windows 10 内部版本 19041 及以上，或 Windows 11。本机注册应用时请开启开发人员模式
- Visual Studio 2026，包含 UWP 开发工具、MSVC v145 和 Windows SDK 10.0.26100.0
- .NET SDK 10、Node.js 22.12 及以上版本和 npm

在仓库根目录打开 PowerShell，执行以下命令即可发布 Debug 版本、为当前用户注册应用并启动 Noira。注册时可能会关闭正在运行的 Noira。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Register-NoiraModernUwp.ps1 -Configuration Debug -Platform x64 -Launch
```

如果只需要编译，可以执行下面的命令。它不会注册或启动应用。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Build -Configuration Debug -Platform x64
```

构建脚本会还原 NuGet 依赖并打包前端。你也可以在 Visual Studio 中打开 [NoiraPlayer.sln](NoiraPlayer.sln)。

## 技术架构

Noira 在 WebView2 中运行基于 React 和 TypeScript 的浏览界面。按下播放键后，UWP 宿主会将片源、音轨、字幕和续播位置交给原生播放器。视频解码和画面输出均在 WebView2 之外完成。

| 模块 | 职责 |
| --- | --- |
| [Web](src/NoiraPlayer.Web/) | 登录、浏览、搜索、媒体详情与焦点导航 |
| [App](src/NoiraPlayer.App/) | C# 与 XAML 应用外壳、手柄输入、前端通信与播放控件 |
| [Core](src/NoiraPlayer.Core/) | Emby 接口模型、播放策略与会话管理 |
| [Native](src/NoiraPlayer.Native/) | 基于 C++/WinRT 的播放引擎，使用 FFmpeg、Direct3D 11 和 XAudio2 |

## 开发与验证

在仓库根目录运行核心模块和前端测试。

```powershell
dotnet test .\tests\NoiraPlayer.Core.Tests
npm --prefix .\src\NoiraPlayer.Web ci
npm --prefix .\src\NoiraPlayer.Web test
```

[开发流程](docs/development-workflow.md)介绍了 Native AOT 发布、本机注册以及 Debug 和 Release 检查。修改解码、渲染或音画同步逻辑时，请参阅[播放质量验证指南](docs/qa/playback-core-quality-validation.md)。

<details>
<summary>本机发布前检查</summary>

合并前的完整检查（CutoverCheck）会依次运行 Debug、Release 和严格播放质量验证。可按需单独运行前三项。这些检查可能会注册并启动应用，需要准备可用的服务器会话和播放样本。启用 Native AOT 时，IL2xxx 和 IL3xxx 警告会阻止发布。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Check -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Check -Configuration Release -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target PlaybackCheck -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target CutoverCheck -Platform x64
```

</details>

[反馈播放问题](https://github.com/p0page/noira-player/issues)时，请附上设备型号、提交版本、媒体格式和复现步骤。分享日志或截图前，请移除服务器地址、访问令牌及个人媒体库信息。

## 许可

Noira 是独立开源项目，采用 [MIT 许可证](LICENSE)。FFmpeg 等第三方组件的许可信息见 [NOTICE.md](NOTICE.md)。本项目与 Emby 或 Microsoft 无隶属关系，相关商标归各自权利人所有。
