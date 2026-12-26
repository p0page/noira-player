# Noira Player 1.0 送审准备

[文档首页](../README.md) · [候选验证记录](verification.md) · [开发与验证](../development-workflow.md)

当前是本地候选，**不是可提交包**。商店素材见[中英介绍和审核步骤](listing.md)、[公开隐私说明](https://github.com/p0page/noira-player/blob/main/docs/store/privacy.md)、[公开使用帮助](https://github.com/p0page/noira-player/blob/main/docs/store/support.md)。所有发行方式下，用户自行提供服务器，默认 HTTPS，可主动选 HTTP 或粘贴 HTTP 地址；不会因证书错误降级。HTTPS 连接要求受信任且匹配的证书。原生媒体由 Windows 负责 HTTPS 读取，不接受自动重定向。按音轨与设备扬声器布局选择 48 kHz 双声道、5.1 或 7.1 PCM，未知布局回退到双声道。未支持码流直通，实体环绕声仍需听测。构建默认包含纯 Profile 5 的解码路径，需验证设备扩展和 PQ 输出。不能宣传原生 Dolby Vision 输出。

**自建局域网是受支持的使用场景。** 许多家庭 NAS 仅在局域网提供 HTTP Emby 服务。正式版和调试版均保留手动切换、粘贴完整地址、指定端口和恢复登录。默认 HTTPS，切换到 HTTP 后原位显示明文传输提示，不增加确认弹窗，不因证书错误降级。审核使用授权的独立 HTTPS 服务器，说明中同时披露可选 HTTP。其他应用的上架情况不能代替本应用的审核结论。

审核待确认：[Microsoft Store 政策 10.5.4](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies#105-personal-information) 要求安全传输个人信息。未找到对用户所选服务器的明确豁免，亦未找到全局禁用 HTTP 或强制弹窗的条款。HTTP 登录会明文传输凭据和令牌；在审核说明和隐私政策如实披露，不假设能通过。

[候选验证记录](verification.md)按版本区分正式身份测试、开发包和本地演练。每次送审都要重新核对待提交文件的摘要与本轮证据。

## 日常更新

在已配置正式身份的 Windows 开发目录中，确认待发布改动已提交，先在 Partner Center 核对上次使用的最高包版本，再执行下面的命令。示例版本只用于演示。

```powershell
node tools/prepare-store.mjs 1.0.1
```

- 输入前三段版本，自动补上用于商店的末段 0。版本只覆盖本轮独立布局，保留 `.private/store-identity.json`、源码清单和现有安装。可以重跑同版本的本地测试。只校验本机配置的最低版本，无法判断远端是否已用过该版本。
- 脚本要求工作树干净以便按提交导出源码。执行身份及版本测试、协议与 Web 检查、Release 打包、资源和依赖核对、会话隔离、回环传输、拆包播放、品牌图与双语页面核对。仅在缺缓存时拉取固定的公开上游材料，在线核对隐私与支持链接。没有上传、安装、签名、UAC 或 Partner Center 写操作。
- 查看 `artifacts/store/releases/<版本>/<run>/` 下的 MSIX、`source.zip` 和 `review.json`。后者记录提交、包摘要、上游归档与素材位置、待核验事项。源码压缩包仅有该次 Git 提交的文件，发行前另核实第三方源码和补丁、安装脚本及实际可访问的对应源码地址。
- 底层 harness 在仅剩 `store-submission` 未核实时返回 2。外层命令核对本机各项通过、文件一致且仅剩该外部项后才写出 review.json 并正常退出。其他失败按日志中的 run 查 `artifacts/harness/<run>.json`。**本地准备成功不代表已过认证或已发布。**
- [更新已有产品](https://learn.microsoft.com/windows/apps/publish/publish-your-app/msix/publish-update-to-your-app-on-store)时，从上一轮资料开始，核对新包、更新说明、Xbox 可用地区及定价。按变化复核隐私、权限、截图、审核访问和分级，避免重复填写未变内容。商店由微软签名。完整安装和 WACK 是独立验证环节，按变更风险安排，保留未通过记录。
- 首次提交并完成分级后，可评估 [Store 提交 API](https://learn.microsoft.com/windows/uwp/monetize/manage-app-submissions) 生成更新草稿。预先配置授权和凭据保管，先核对[定价版本的 API 限制](https://learn.microsoft.com/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services)，保留人工审核发布。

## 正式身份与候选包

在 Partner Center 保留名称并复制[产品身份](https://learn.microsoft.com/en-us/windows/apps/publish/view-app-identity-details)。在被 Git 忽略的 `.private/store-identity.json` 中写入四个字符串字段。用 `Name` 对应 Package/Identity/Name，`Publisher` 对应 Package/Identity/Publisher，`PublisherDisplayName` 对应发布者显示名称，`Version` 使用高于已发布版本的四段版本号，末位保留为 0。该文件不接受密码、证书或额外字段。

```powershell
pwsh -NoProfile -File tools/Test-NoiraStoreIdentity.ps1
pwsh -NoProfile -File tools/New-NoiraStoreCandidate.ps1 -IdentityPath .private/store-identity.json
```

中英文[商店列表的产品名](https://learn.microsoft.com/windows/apps/publish/publish-your-app/msix/add-and-edit-store-listing-info)都选 `Noira Player`。仪表板名称、商店列表和包显示名分别核对。应用内保留 Noira 标志。不要从展示名推导包标识。

指定正式身份后，脚本同步更新独立布局的两个 DisplayName 字段，并用 SDK [MakePri](https://learn.microsoft.com/windows/uwp/app-resources/makepri-exe-command-options) 及本次 Release 的 priconfig.xml 按包名重建索引。拆包后逐项核对资源 URI、路径与嵌入的 XBF，只忽略名称变化和对应的资源图校验和。脚本只修改本次独立布局，原始清单、现有应用和登录态不变。使用 MakeAppx 拆包后逐项比对身份、平台、入口点、依赖、许可与程序哈希。未提供文件时继续生成开发身份的检查包。脚本无法查验发布者实际控制权、版本是否已被使用或市场设置。回执始终保留外部审核待办。不要上传默认开发包。

[上传包](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/upload-app-packages)后在设备系列中明确勾选 Xbox。Windows.Universal 默认不会为新用户选中 Xbox。保留 x64、AppContainer 和所需的互联网及私网访问能力。说明 [hevcPlayback](https://learn.microsoft.com/en-us/windows/uwp/audio-video-camera/hevc-xbox) 用于兼容主机上的 4K 与 HDR 媒体播放，并告知切换游戏时应用可能被挂起和关闭。该产品是媒体播放器，无 Xbox 网络游戏服务。对照[微软准备清单](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist)核查设备、分级、隐私、价格、市场和审核入口。

## 可重做的检查

- 首次在联网开发机上运行 `node tools/harness/run.mjs --store --fetch-sources`，按[版本与哈希锁](../../tools/harness/ffmpeg-sources.json)获取公开上游源码；后续 `--store` 复用本地文件，缺失时标为未验证。不会执行上游脚本或上传文件。GitHub 连接失败或限流时保留已通过核验的缓存，恢复后重跑，不关闭证书校验。上游若重新生成不同内容的 tar，需要先复核差异，不能自动更新锁。
- 检查 `store-upstream-inputs`。在 `artifacts/store/upstream/<构建提交>/<MSIX SHA-256>-review.tar` 中，按同名摘要 JSON 的 `path` 和 `file` 对照，去掉各源码压缩包的首层目录后对应到构建仓库根及各 Libs 子目录。包含 Git 树、实际 DLL 哈希及配置。只用于核查上游输入，不直接对外发布；仍须核实发行方实际补丁、构建环境、源码公开交付与授权。

- 每次生成的 `artifacts/store/<id>/dependencies.json` 记录依赖版本和随包文件 SHA-256；`receipt.json` 同时记录 MSIX 和清单摘要。拆包后对照锁文件、还原目录和原始 FFmpeg nupkg。检查覆盖运行时 Web 依赖、.NET NativeAOT、WinUI、WebView2、C#/WinRT、C++/WinRT、FFmpeg 及其包内许可，另检查清单声明的能力和框架名称。不等于完整软件物料清单、源码交付或授权证明。
- 变更依赖时更新 [依赖核对规则](../../tools/harness/StoreDependencies.ps1)、[NOTICE](../../NOTICE.md) 及检查用例。未登记的 Web 运行时依赖或原生 packages.config 项、新增 DLL、缺失和不匹配的随包声明都会导致检查失败。FFmpeg 更新时必须重新核对包来源、编译配置和实际文件，再修改锁定摘要。
- 在 Windows 开发机执行 `node tools/harness/run.mjs --store`。使用 PowerShell 7、VS 工具链、Windows SDK、Node.js 和已恢复的 Web 依赖。脚本重新发布 x64 Release NativeAOT，生成独立目录和未签名 MSIX，拆包核对 EXE、播放器 DLL、Web 产物、FFmpeg、语言和许可文件。通过回环服务测试原生范围读取及拒绝不受信证书。仅构建和检查，不安装也不连接设备。查看 `artifacts/harness/<run>.json` 的 store-package 和 store-submission，及 `artifacts/store/<id>/receipt.json`。Node 退出码 2 表示存在未验证项，外层 PowerShell 可能只返回 1，以本次 JSON 中的 failed 和 incomplete 区分；不能把本地打包当作认证。
- `--store` 中的 `store-engine` 会在 Windows 交互桌面使用 [XAML 宿主](https://learn.microsoft.com/en-us/uwp/api/windows.ui.xaml.hosting.windowsxamlmanager.initializeforcurrentthread)在进程内运行拆出的播放器，需有 x64 VCLibs 140、图形和音频设备、SDK cppwinrt、带 libx264/libx265 的 ffmpeg。使用包内 winmd 编译调用方并核实后端与实际载入的 FFmpeg 模块来自拆包目录。全新生成 640×360、30 fps、8 秒静音 AAC 的 H.264 SDR 和 HEVC Main10 PQ 样本。每组先试缺文件，再用同一实例打开有效片段、暂停 350 ms、恢复、跳到 4.4 秒并停止。检查时钟、解码、提交、跳转第一帧和应答。报告环境为 unpacked-winrt，不能当作已安装整包、用户可见画面、独立声画采样、HDR 输出或长播证据。
- 用 `--module focus` 检查 Web 操作、布局、输入和原生输入策略；用 `--module native` 检查独立内核矩阵。保持 Windows 交互桌面可见，使用同一源码发布且已安装的普通 Release，再执行 `--full --target qa`。它会实际播放、产生测试音并更新固定样本进度。系统挂起后本次取证不完整，不能算作服务端故障。模拟服务、真实 Emby、独立采样、调试包和 Release 实测分开记录。
- `store-listing` 从当前包的 WebCode 复用标志与字标，在包旁新建 `listing-*/`，保存 9 张 PNG 和 `manifest.json`（MSIX 与每张图的 SHA-256）。[Xbox 素材规范](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images)：`poster.png` 720×1080、`box.png` 1080×1080、`xbox-key.png` 584×800 和 `xbox-hero.png` 1920×1080 的标题保留在上方 2/3。无标题宣传图为 `promo-square.png` 1080×1080 和 `promo-wide.png` 1920×1080，另有 `tile.png` 300×300。两语言共用这套品牌图。两张 `sign-in-*.png` 是 1920×1080 离线 Web 页面预览，宿主响应为模拟，不能充当设备实测。正式截图按语言分别核对、上传；使用获授权素材，移除个人信息，不叠加营销文字。
- 关联正式身份后，按[送审清单](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist)在干净的独立环境安装 Release 并运行 [WACK](https://learn.microsoft.com/windows/uwp/debug-test-perf/windows-app-certification-kit)。Store 分发由微软签名，不要求自购代码签名证书；本地侧载测试证书仅用于测试。确认实际包启动、登录、退出、过期恢复、图片、字幕、切集、立即续播、挂起恢复、断网重连、证书错误拒绝、播放结束后仍响应。记录包哈希、系统版本、设备和报告；版本号相同不代表受测文件相同。
- 按[微软 UWP + Native AOT 发布说明](https://learn.microsoft.com/en-us/windows/uwp/dotnet-native/modernize-uwp-apps-with-dotnet#publishing-to-microsoft-store)，本地 WACK 的 unsupported Win32 APIs 提示单独核对，不作为 Partner Center 必然拒审的结论。保留原始结果，不跳过其他检查；须在 AppContainer 中验证受影响功能。
- 主机测试仅在机主明确允许后执行。按[交互清单](../qa/design-conformance-checklist.md)检查系统键盘、手柄、焦点与返回，按[实机播放清单](../qa/xbox-playback.md)检查声画、HDR10、回退和退出后的显示模式。不要用浏览器模拟、Windows 屏幕截图或桌面 HDR 证据替代。

- `session-isolation` 以 Release 配置链接实际会话存储适配器，使用内存替身模拟系统设置和凭据库，不读真实账号。升级时旧版仅按用户 ID 保存的令牌无法确认归属，要求重新登录；登录成功后清理本机可识别的旧记录。新会话按安装、地址、用户与登录批次隔离。使用[原子组合设置](https://learn.microsoft.com/en-us/uwp/api/windows.storage.applicationdatacompositevalue)保存会话索引，令牌只交给[系统凭据库](https://learn.microsoft.com/en-us/windows/apps/develop/security/credential-locker)。写入设置和凭据库不是一笔跨系统事务；意外中断时可能需要重登。退出失败不可显示成功。

## 商店页面和审核样片

- `node tools/harness/run.mjs --store --check-pages` 还会匿名访问两个公开页面，与本地双语原文比对。需检查正式身份时再加 `--partner-identity`，缺少正式文件会失败。线上页面通过不代表商店已认可隐私政策。
- `node tools/quality-run/review-media.mjs` 使用本机 FFmpeg 和 ffprobe，在 `artifacts/store/review-media-*/` 生成并完整解码检查一部 6 分钟的 Noira Motion、两季各两集的 Noira Signals。每部为合成测试图、两条不同频率的测试音和两种 SRT 字幕，音轨标签供切换测试，音频没有对白。此命令不配置服务器或上传内容。
- 在独立的审核服务器将 Movies 与 Series 分别导入电影和剧集库，使用本地 NFO，关闭在线元数据和图片抓取。使用仅有这两个库播放权限的非管理员账号，先确认能从外网通过 HTTPS 访问。播放 Noira Motion 一分钟后停止，确认续播阈值、字幕和音轨可用，再使用审核步骤。账号只填入 Partner Center 私密审核栏。

## 外部材料与授权

1. 在 Partner Center 关联产品，替换本地 Identity、Publisher、PublisherDisplayName，核对 Xbox 可用性、x64 及[4K 与 HDR10 的 hevcPlayback 能力](https://learn.microsoft.com/en-us/windows/uwp/audio-video-camera/hevc-xbox) 的适用性和授权。[WebView2 已支持 Xbox](https://blogs.windows.com/msedgedev/2023/11/01/webview2-for-xbox-announcement/)，仍须实机核对启动、焦点、输入和挂起恢复。明确 internetClient 和私有网络访问用途。保留[商店版本号末段 0](https://learn.microsoft.com/windows/apps/publish/publish-your-app/package-version-numbering?pivots=store-installer-msix)，重新构建关联后的商店包。
2. 已公开中英文隐私说明和使用帮助，送审前复核运营者、联系方式和线上文本。核对中英文文案、市场和年龄分级；仅提交拥有展示权的内容截图和标志。准备长期可访问、含授权样本的独立审核服务器和账号，凭据仅填入审核私密字段。不能把个人账号或第三方服务器交给审核员。
3. 按 [NOTICE](../../NOTICE.md) 核对 FFmpeg 实际二进制的源代码、补丁、构建参数和源码公开地址和许可义务，复核编解码器及第三方商标权利。已核对 NuGet 包原件、7 个 x64 DLL 与内嵌编译参数；[上游 8.1.2 构建变更](https://github.com/ffmpeginteropx/FFmpegInteropX/pull/475)可用于定位打包脚本，不是对应源码交付证明。随包附带许可证不是全部合规证据。核对 [FFmpeg 发布说明](https://ffmpeg.org/legal.html)、[Store 政策](https://learn.microsoft.com/windows/apps/publish/store-policies) 与[提交清单](https://learn.microsoft.com/windows/apps/publish/store-readiness-checklist)。
4. 当前 store-submission 是人工审核阻断项，不会自动认定已通过；不能通过删除缺项或修改状态值代替实际证据。
