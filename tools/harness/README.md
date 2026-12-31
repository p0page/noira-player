# Noira 自动化验证

统一入口为 `node tools/harness/run.mjs`。同一用例在单独执行、模块验证和全量回归中复用动作与断言。应用回归在普通 Release 进程外操作 UI，仅读取产品产生的事实和独立音画采样。模拟、开发夹具、原生无界面、安装包与 Xbox 证据分别报告。

## 选择要验证的问题

| 参数 | 行为 |
| --- | --- |
| `--plan` | 预览变更影响、依赖和未检查设备。可与下面的选择器组合。不打开私密文件、不启动应用。 |
| 无参数 | 变更影响决定 L1 至 L3。身份或片源未获明确选择时不代用当前登录。 |
| `--module core` | 离线 .NET 全量、原生 C++ 单测、工具自测、契约、Web 类型和逻辑。可用 `--case core-dotnet`、`core-units`、`core-tools`、`web-types` 进一步缩小范围。 |
| `--case private-scan --target qa` | 本机检查仓库、非忽略的 QA 文档与 Web 输出中是否含账号、密码或任意已配置线路。只报告数量。 |
| `--module focus` | Web 单测、真实浏览器中的模拟宿主、布局、焦点及原生输入策略。 |
| `--module routes` | 五个回环地址、真实桥接、身份冲突、会话恢复和切线单测。 |
| `--module routes --target qa` | 追加真实服务器协议、正常应用界面切线与冷启动恢复、SDR 播放中切线。 |
| `--case routes-live --target qa` | 只验证真实协议和媒体库。 |
| `--case routes-ui --target qa` | 外部脚本登录或恢复、补齐线路、逐条切换、重启检验并恢复原选择。不播放。 |
| `--case playback-route --target qa` | 复用 SDR 详情和续播，选择首条备线并切回主线。 |
| `--module playback --target qa` | 本地 Emby 标记片、轨道、断流和长播，三种真实片源及原生矩阵。 |
| `--case remote-dv5 --target qa` | 同一应用上验证纯 Profile 5 的实际首播和续播。其余为 `remote-base`、`remote-hdr`。 |
| `--full --target qa` | 完整 Windows 回归，包含以上功能验证。共用三次真实播放，SDR 同时采集切线证据。 |
| `--module native` | 原生播放矩阵、传输和可控故障。 |
| `--module fixtures` | 在普通 Debug 包中自检模拟信号和故障检测。可选 `--case fixture-controls` 等。不写远端账号。 |
| `--perf --case focus-web` | 重复测量 Web 热切页。另可选 `native-matrix`、`long-play`（十分钟内存采样）或带 `--target qa` 的真实播放片位。 |
| `--store` | 产出并解包本机未签名候选，校验 NativeAOT、依赖、Web、声明及离线输入。[商店检查](../../docs/store/README.md)单列。 |
| `--emby-lab` | 用[本地 Emby](../../docs/qa/local-emby-lab.md)比较文件与网络读入。可用 `--lab-profile=soak --lab-seconds=600` 或 `--lab-reader=both --lab-repeat=3`。 |

变更影响检查不能代替完整验收。功能退出码 0、1、2 分别表示所选范围通过、失败、未验证。打开 `artifacts/harness/<run>.json` 看结果，执行中看同名目录中的 `progress.json`。只有显式完整 QA 功能计划才会给出完整 Windows 验收结论。查看每个缺项和实际平台。单模块、仅本地、性能结果均不能代替全量结果。

## 运行前准备

使用 Node 24、PowerShell 7、.NET 10、Windows SDK、MSVC、FFmpeg。按[仓库说明](../../README.zh-CN.md#开发与验证)恢复 Core、原生 FFmpeg 包和 Web 依赖。浏览器可通过 `NOIRA_CHROMIUM` 指向本机 Chromium。PC 保持交互桌面和应用窗口可见，确保没有正在使用的 Noira 实例。一次运行一个应用测试计划。

1. 应用回归需要匹配的已安装 Release。`./tools/Build-NoiraModernUwp.ps1 -Target Publish -Configuration Release` 只发布文件。需要构建和注册本地布局时，先关闭应用，再显式运行 `./tools/Register-NoiraModernUwp.ps1 -Configuration Release`。这会替换同身份的现有注册。`-SkipBuild -ValidateOnly` 只用现有产物新建校验布局。默认以本 worktree 的普通 `src/NoiraPlayer.App/bin/Dv5/AppxLayouts/Release/x64/NativeAot` 布局核对。也可以把 `NOIRA_RELEASE_LAYOUT` 指向该候选的暂存或解包目录。测试不会自动注册、卸载、替换或强关日用包。会核对实际身份、版本、已发布 EXE、原生 DLL、依赖、Web 和源文件变化。只有 MSIX 文件而没有匹配安装时返回未验证。
2. 只有 `--target qa` 使用 [本机账号文件](../../docs/qa/private/README.md)。`readAccount()` 只读账号和线路。多 worktree 可显式设置 `NOIRA_QA_CONFIG` 指向已忽略的文件。不能在终端显示账号、地址、密码、令牌或日志原文。账号不匹配时停止。外部驱动通过已绑定窗口、目的地址和受保护控件填表，不使用剪贴板或应用启动参数。正常播放会更新观看记录。已有测试会话会复用，不算首次登录覆盖。选择 `--target qa` 即允许按现有进度正常播放固定片目。播放前独立读取服务端进度，核对详情页续播状态、实际起播位置和两路时钟。服务端读数不可用时不启动该次播放。
   - 第一次正常返回、停止上报成功且有可信的配对时钟后，先在固定片目旁写入私有分段回执。第二次打开失败仍保留该阶段，整项不通过。只有完整成功才能更新为正式回执。回执中的最后采样是位置估计，不能证明服务端已保存。
   - 再次运行时只将同账号、主地址、片目和版本且与服务器相差不超过两秒的回执认作上次测试。跳转中断的回执另限 30 分钟。性能重播只允许从未播放的零位置开始，或匹配一份从未播放状态开始、允许重播的完整测试回执。普通非零进度、分段与中断回执都不能授权性能重置。
3. 片位保存在当前 worktree 忽略的 `.private/harness`。首次可用 `node tools/harness/discover.mjs --target qa` 或 `node tools/harness/discover.mjs hdr 40 --target qa` 查询元数据，再用 `node tools/harness/discover.mjs --pin hdr hdr-40 0` 固定已核准版本。片位是 sdr、hdr、dv。缺失、歧义、实际版本不符均不换片重试。
   - 从旧版升级时，先把旧的 `.private/harness` 整个移到同一个已忽略的 `.private` 下另一个未使用的目录保留，再重新发现并确认片目。比较时只在本机核对片目与版本。旧候选缺少账号绑定，不能直接固定，旧回执也不能授权重播。发现仅列出未观看且进度为零的片目，旧片已有观看进度时请重新选片。新版固定后仍可沿用该片的非零进度。新 worktree 直接从首次发现开始。
4. 本地场景需要已初始化的实验服务和已授权的目标包回环。测试不更改回环豁免。所有本地场景共用固定回环代理，仅断流用例拦截目标片的媒体请求。本地账号经普通界面切换，恢复失败或 UI 自动化进程超时时停止后续应用操作。超时后应用可能保持打开，重跑前需核对账号和线路并关闭应用。在可控测试用户中运行需要新会话的验证。线路管理会补充配置中缺失的地址，切换后恢复原选择，绝不自动确认向未知目标转交令牌。
5. 从空白应用单跑本地用例会留下 NoiraLab 账号。要改用远端 QA 时先在正常界面切换活动账号，驱动会拒绝覆盖未知会话。本机不需要运行独立测试包。需要测试实际设备时参阅 [Xbox 辅助取证](integration/XboxIntegration.md)。PC 键盘、UI Automation、模拟手柄和 Xbox 实际手柄是不同证据。没有设备时报告未验证。

### Linux 离线验证

在仓库根目录使用 .NET 10、Node 24、PowerShell 7（`pwsh`）和 Chromium。先安装依赖，再按需单独跑用例。浏览器模拟宿主不会访问真实账号。

```bash
node tools/harness/run.mjs --plan
dotnet restore tests/NoiraPlayer.Core.Tests
npm --prefix src/NoiraPlayer.Web ci
export NOIRA_CHROMIUM="$(command -v chromium)"
node tools/harness/run.mjs --case core-dotnet
node tools/harness/run.mjs --case core-tools
node tools/harness/run.mjs --case web-types
node tools/harness/run.mjs --module focus
node tools/harness/run.mjs --case routes-bridge
pwsh -NoProfile -File tools/quality-run/run-native-headless-harness-smoke-test.ps1 -IsolatedOutput -ParserContractOnly
```

`-ParserContractOnly` 用模拟程序检验原生输出的解析规则，不启动解码器。`core-dotnet` 使用 Release。改动 Debug 专项采集时另跑 `dotnet test tests/NoiraPlayer.Core.Tests -c Debug --no-restore`。`--module core` 包含依赖 Windows 原生工具链的 `core-units`，在 Linux 上该项标为未验证。原生矩阵、安装包和 Xbox 验收仍需在对应平台执行。

## 入口与证据

先判断可能出错的步骤，再选择保留这些步骤的入口。详情页选源、续播传参必须经过详情页。定位播放器内部问题时可以复用现有开发 `quality-run` 直达能力或原生测试，单独注明环境。测试故障只作用于受控本地服务。主流程不会调用测试页面处理函数、伪造登录或修改进度。

- `policy.mjs` 选择和判定范围，`run.mjs` 负责环境与总报告，`suites.mjs` 共享任务。外部 UI 仅由 `release-driver.mjs` 和 `ReleaseUI.ps1` 驱动，`remote.mjs` 绑定目标与采集，`release-evidence.mjs` 依据 [只读诊断契约](../../contracts/playback-diagnostics.json) 核验观察结果。原始应用日志仅在本机短期保留，匿名标签和启动随机量不进入测试报告。
- 每次校验进程、启动时刻、启动标识和连续序号。要求片源绑定、时钟推进、正常输入、外部音画和按代次归属的停止回执。返回详情的本地进度、服务端回报和真实保存分开解释。受控 Emby 会另取服务器保存进度。远端停止回执不能证明服务端已持久化。
- 首播、暂停恢复、定位、重播和两次切线都逐对核对音视频采样。时间戳、帧号和两路时钟须递增，音画相差不超过 250 ms，每路相对首样本的推进与实际经过时间相差不超过 400 ms。重播位置、持续音画和起播耗时分别记录。启动与快进耗时预算只在性能计划中评价。
- 在首播、暂停恢复、跳转后的各个连续区间，额外检查同方向的持续偏移。已知帧率时，连续至少 8 个采样、跨度至少 4 秒、相邻间隔至多 1 秒，且每次偏移都大于 50 ms 和一帧加 10 ms，才记录 `segments[].sustained`。音频时钟减最近提交的视频时间戳，正值表示音频时钟领先。若有整段满足同样的连续性条件且每次还超过 100 ms，优先报告该段并单独报 `*-sustained-offset` 失败。瞬时偏移仍执行原有的 250 ms 检查。这些数值用于测试，播放器追帧不依赖日志采样。
- 同步与采样覆盖分开。完整连续段不足 4 秒、少于 8 个有效样本、帧率未知或存在超过 1 秒的采样空洞，主动回归会列出 `*-clock-coverage`。已证实的局部严重偏差仍保留。被动 Xbox 报告由同一函数生成 `clock`，有手动补偿时还会单列 `adjustedClock`，不能用校正后的结果代替零补偿基线。
- 比较基线时先确认测试片源的实际手动补偿为 0 ms。手动补偿生效时，原有采样对前面会多一行 `av-offset`。Xbox 汇总另外给出实际补偿中位数 `appliedDelayMs` 和剩余偏差中位数 `residualMs`。每个样本的剩余偏差等于音频时钟减去视频时间戳，再加已生效的声音延后值。回归阈值仍检查原始时钟，工具不改本机偏好。
- 播中切线必须逐跳核对账号、目标服务器、重新打开的片源和轨道、旧音频时钟、新首样本、明确提交与外部输出。回滚旧流算失败。控制请求命中某线路无法证明媒体字节未走 CDN。
- 商店和正常回归默认启用 DV5。只在明确模拟审核预案时使用 `-DisableDv5`。首播和续播都需要纯 Profile 5 源、硬解及 PQ RGB 输出。缺少扩展或显示条件记未验证，正常包误关算失败。外部观察器证明画面变化和音频信号，不能证明面板亮度或物理扬声器效果。
- 单独的性能流程重复三次，按设备、工作负载和配置比较。无可比基线或有效样本不足时不判回退。仅 `--perf --update-baseline` 显式创建或更新基线。功能检查保留采集完整性、卡死、静音、跳转落点、焦点和恢复正确性，不读写性能基线。

## 旧场景与现有证据

原 21 项保留同名选择器。另有线路 UI、敏感信息扫描和 4 项基础检查。运行 `--full --target qa --plan` 可核对 27 项。需要在设备上补验的内容以实际报告为准。

| 范围 | 现有入口和验证边界 |
| --- | --- |
| 离线基础 | 全量 .NET 与焦点策略共用一次运行，生成本轮手柄记录并在 Web 回放前后比对。原生单测与矩阵专用测试共同覆盖[原生测试目录](../../tests/NoiraPlayer.Native.Tests)，数量按当前文件清单校验。Web 还检查 TypeScript 与 Orbit 图层一致性。 |
| 焦点、布局 | `focus-logic`、`focus-native`、`focus-web`、`auth-layout` 检查策略与模拟宿主。安装包内返回后是否恢复焦点、能否继续导航由真实详情用例检查。 |
| 账号与线路 | `routes-bridge` 在回环中覆盖现有目录、旧单账号迁移、切线持久化及过期隔离，`routes-live` 走真实协议，`routes-ui` 走正常应用和重启。 |
| 详情与播放 | `detail-play-return`、`marked-av`、`pause`、`seek` 共用同一段实际操作，检查恢复焦点、音画、暂停时钟、三次方向键合并与首帧落点。 |
| 本地实验 | `hdr`、`subtitle`、`audio-switch`、`long-play`、`network-recovery` 按各自片源验证。十分钟内存样本必须完整。预算判定只在 `--perf --case long-play` 进行。混合性能计划先测远端，再在本地场景恢复已核对的 QA 会话。 |
| 远端片源 | `remote-base`、`remote-hdr`、`remote-dv5` 以使用者的入口选源和续播。`codec-matrix` 必须收到三次不同尝试。`playback-route` 再检查 SDR 往返切线。 |
| 原生 | `native-matrix` 单独保留解码器、传输和故障验证。 |
| 旧 Debug 自动附加项 | `--case fixture-controls` 保留开播菜单、播放中换版本、两类长按取消、暂停反馈、合并跳转、两次播放的进度 POST 和重进。`--module fixtures` 同时自检导航失败、静帧、静音、延迟与 HDR。夹具收到 POST 只证明受控服务实际收到请求。真实服务保存与否另看本地 Emby 回读。 |

## 独立工具的范围

- `tools/quality-run` 的 CLI 和报告工具负责导入、校验、分析历史测量结果和 [Debug 直达播放诊断](../../docs/qa/playback-core-quality-validation.md)。`--module core` 枚举离线工具测试，`--module native` 运行真实内核故障与恢复场景。App 差异守卫单独用于限定调优实验。
- `--store` 核验商店候选和依赖。需要归档时 `tools/prepare-store.mjs` 委托同一套检查。资源导出、开发服务器、实验服务初始化、应用注册和 Xbox 辅助取证需要明确的目标或副作用，保持独立。
- `tools/Test-NoiraHybridTransport.ps1` 使用明确指定的匿名端点核对跨域访问。`tools/Write-WebViewDevServerUrl.ps1` 用于开发服务器，`tools/Test-NoiraUiResponsivenessEvidence.ps1` 检查调试看门狗记录。对应的离线自测由核心模块执行。
- `tools/quality-run/long-buffer.mjs` 和 `review-media.mjs` 属于专项实验与素材检查，输入和运行时长由操作者指定。
- `--emby-lab` 是可选的可控网络参数实验。`seek/` 的分析工具读指定实验记录。旧探针和专用测试包不再参与构建。调试夹具单列，不能给真实应用用例签发通过。

## 如何判读专项结果

### 显示反馈

[测试体系](../../docs/qa/playback-test-system.md)列出各观测所在的管线位置和适用条件。[场景表](../../docs/qa/playback-test-cases.md)和[指标表](../../docs/qa/playback-test-signals.md)由离线检测器核对覆盖。修改用例或增加指标时同步更新。

`node tools/harness/measure-presentation.mjs --repeat 3 --sweep` 是可选的本机可见窗口测试。Windows 桌面保持解锁，需原生编译环境、Node、FFmpeg 的 libx265 和 dca 编码器。默认自动生成同画面的 4K PQ 与 SDR 静音短片，或同时传入 `--pq <文件> --sdr <文件>` 使用本地配对素材。默认每轮 10 秒，`--seconds` 可选 5–60，重复 1–5 轮。测试窗口会置顶但不抢焦点。不会切换桌面模式、注册应用或登录服务器。使用自己的素材时会正常播放声音。

- 报告在 `artifacts/quality-run/presentation-<id>/presentation.json`。观察实际刷新率、驱动队列上限、帧号配对和估算覆盖。缺乏有效反馈时报告 `unverified` 并返回 2。测量完成只代表有证据，不能据此宣称口型或性能合格。选项 `--sweep` 在首轮 SDR 播放停止后压满同一条交换链，单列上限 1、3、1 的黑帧队列对照。
- `--module core` 用 Xbox 记录回放时钟与帧号，`--module native` 保留离屏矩阵和断流校准。离屏的 `displayRefreshRateHz` 为软件候选，可能与桌面完全不同。驱动反馈写入 `sync.presentation`，若无匹配，保留未知。`offscreen` 即使返回成对反馈，也没有可见桌面的证据。原始时钟阈值、丢帧和恢复预算不变。只有显式要求匹配刷新率的旧用例检查媒体节奏，23.976 fps 和 59.94 Hz 已支持 2.5 倍匹配。
- Release 分播放、恢复、跳转及再次打开分别记录。Xbox 采集加 `-IncludeSync`。报告不会把某次快照的补偿套到下一次。字段含义、时间基准和实机结果见[显示测量](../../docs/qa/presentation-timing.md)。
- [Xbox 选帧对照](../../docs/qa/xbox-refresh-selection.md)使用专用逐帧记录。离线复算主实验用 `node tools/harness/cadence/xbox-selection.mjs <console-53 目录> 53`，独立时钟复核用 `node tools/harness/cadence/xbox-selection.mjs <console-55 目录> 55 --clock`。加 `--csv` 导出逐轮数据。两批的调度组合不同，不能拼在一起。脚本按预定顺序核对模式、样本、硬解、补偿、队列和帧反馈，不操作设备。
- `node tools/harness/refresh-cadence.mjs --hz 59.94006 <逐帧记录>` 只用于 23.976 fps 到实测 59.94 Hz 的电影节奏。输入为实验记录，不能从普通 Release 的半秒快照或 PC 的 240 Hz 结果推算。分别报告潜在、有效、缺测、冲突和未交替窗口，冲突计入缺测。缺少有效窗口或模式不适用时退出码为 2。详见 [Xbox 交叉对照](../../docs/qa/xbox-refresh-alignment.md)。
- [断流回归](../../docs/qa/hdr-retry.md)区分准确续传、最终失败与按钮重新打开。同时覆盖时间戳空洞内停止、暂停时连续定位和不断音推进。运行 `--module native` 与 `--module core` 时在同一工作树中依次执行，两者都会使用原生无界面测试的独占锁。

普通日志保留累计次数。查看 `displayEvidence.sync` 的输出估计、实际补偿、残差、P95、波动和首尾差。单次 `measured` 只说明观测覆盖，不能保证口型准确。查看 `displayEvidence.cadence` 的连续三帧交替情况及缺测界限，另看 `cadence.holds` 的一刷到四刷以上计数、有效间隔和 P99 档位。机内实际输出模式不明、反馈过期、旧日志缺少帧序时，不使用软件候选或当前提交返回时间代填。PC 可见探针通过 [QueryDisplayConfig](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-querydisplayconfig) 对照窗口所在显示器的活动目标模式，未找到唯一目标时保留未知。

离线对照用 `--phase=startup`、`--phase=steady` 分别看普通播放前两秒与稳定段。第一批还可用 `--phase=beforeSeek`、`--phase=afterSeek`、`--phase=resumed`。不要把三帧窗口与两帧实际显示间隔共用分母。使用 x64 开发者命令行，从仓库根目录将复算程序放到本机已有的 `artifacts` 目录。以下示例中 `<记录包>` 为本地解压后的脱敏记录目录。

```text
cl /nologo /EHsc /std:c++20 /W4 /WX /utf-8 /Isrc/NoiraPlayer.Native/Media tools/harness/cadence/ReplayPresentation.cpp /Fo:artifacts/ReplayPresentation.obj /Fe:artifacts/ReplayPresentation.exe
node tools/harness/cadence/check-presentation.mjs ./artifacts/ReplayPresentation.exe "<记录包>/console-53"
node tools/harness/cadence/check-presentation.mjs ./artifacts/ReplayPresentation.exe "<记录包>/console-55" --clock
```

逐帧复算验证每次匹配、滚动中位数、窗口与间隔计数。普通日志的半秒汇总从本轮原始记录重新采样，不能与实机发布版本新写出的日志混用。正式调度的边界和长时间仿真见 [FilmRefreshPacingTests](../../tests/NoiraPlayer.Native.Tests/FilmRefreshPacingTests.cpp)，随核心模块执行。仓库只保留历史实验的离线读取器，不包含实验选帧器或设备入口。

### 原生读取与恢复

在 `--module native` 中，[`retry-hdr`](retry-hdr.mjs) 通过本地 Windows 读取路径制造续传校验失败，再让同一个播放图遇到一次开流失败、按原进度重试、切换 SDR 和 HDR、最后停止。检查下一帧改写颜色之前的交换链状态。离屏测试未验证 Xbox 的 HDMI 握手和手柄输入。参见 [HDR 重试边界](../../docs/qa/hdr-retry.md)。

`native-matrix` 分别验证 FFmpeg 和 Windows 读取器。只有测试构建会把本机 HTTP 回环接到 Windows 读取路径（`windows-loopback-avio`）。强制断开三次后要核对续传偏移、`If-Range`、实际读取、恢复次数和重新呈现。另用传输测试核对限长 206、版本变化、逐字节结果和不受信任证书拒绝。两者都不能证明真实 HTTPS 开播或已安装应用的表现。

| 原生场景 | 要看的证据 |
| --- | --- |
| [深位置续播](deep-resume.mjs) | 20 分钟 H.264/E-AC-3 MKV 从零和 18:59 开始，另测播放中定位。索引、目标响应头或正文停发后核对续传位置与版本。持续停顿、版本改变、缺强校验和每 450 ms 只送 1 KiB 的慢流均应按预期失败。进程超时不能代替拒绝。读取小于 4 MiB 的要求仅用于该样片的定位和首次呈现 |
| [取消打开](cancel-open.mjs) | 两种读取器分别在响应头和正文未完成时中止，再打开可用线路。核对中断与切换次数、实际读取器、取消耗时及恢复后的时钟 |
| [MKV 包边界](mkv-recovery.mjs) | 对比本地文件、无故障和限速对照。在同一视频包开头和中部断开，均须一次续传到准确字节。8 秒 24 fps 样本至少呈现 188 帧，音视频时钟均达到 7.8 秒，片尾不能冻结。原生输出下的 `mkv-<run>` 保存追踪记录 |
| [MKV 正文超时](mkv-recovery.mjs) | 在常规采样完成后另测断点续传也超时。只允许从零和精确断点读取，禁止解复用器往回请求同一包。必须报告超时，不能误报片尾 |
| [停供时操作](stalled-playback.mjs) | `stall-seek` 和 `stall-stop` 先同步查询片长，要求值正确且用时小于 250 ms。再分别按原有 1500 ms 门槛验证跳转、停止 |
| [断流后音画校准](av-sync-recovery.mjs) | 原生矩阵停供 3.1 秒，保留视频，分别引入 0、500、1500、10000 ms 音频时间戳缺口。1500 ms 另测提前和延后 125 ms。六次检查各自核对补偿、剩余偏差、画面推进和片尾时钟，结果在 `extra.av-sync-recovery.measure.trials`。可用 `node tools/harness/av-sync-recovery.mjs <原生输出目录> <毫秒>` 单测一个缺口 |
| [带补偿的换轨](switch-offset.mjs) | 0、±250 ms 各测开关包缓存。覆盖播放中换音轨、暂停连换三次音轨、暂停换内嵌字幕。等待补偿完全生效，检查时钟跳变、即时重绘、恢复推进、残差和非预卷丢帧。结果见 `extra.switch-offset.measure.trials` |
| [HEVC 预卷](open-preroll.mjs) | 用含重排帧的长 GOP 测试七处开播，对照 ffprobe 给出的原始 PTS 逐一验证首帧和后续采样。核对非预卷丢帧、音频推进和时钟残差，记录软硬解帧数。仅软件解码时只能证明回退路径。结果见 `extra.open-preroll.measure.trials` |
| [音轨、慢速和突发断流](../../docs/qa/playback-regressions.md) | 检查目标音轨、时钟、呈现和停止。区分恢复成功与画面连续，性能比较单独运行 |

独立的 MKV 回环测试不需要真实媒体库。要让同一生成器经过真实的本地 Emby 服务，见[本地实验](../../docs/qa/local-emby-lab.md)的 `-Synthetic` 用法。无界面实验不能替代已安装应用的恢复测试。

### 焦点与窗口

- Playwright 使用独立构建和独立浏览器上下文。另行检查安装目录中的 EXE、原生 DLL 和每个 WebCode 文件。Release 发布回执绑定源码和原生文件。Web 不一致或运行中源码变化时不能验收。
- [焦点变更检查](../../src/NoiraPlayer.Web/harness/interaction-audit.mjs)随 F0/F1 执行。有本地变更时对比 `HEAD`，包括暂存和未跟踪文件。干净工作树默认对比 `HEAD^`。改动跨多个提交时，用 `NOIRA_INTERACTION_BASE` 指定改动前的提交。检查 `progress.json` 中的基准、旅程和遗漏断言。
- 对照[界面与手柄清单](../../docs/qa/design-conformance-checklist.md)查看 `focus.json` 和失败截图，核对按键、预期与实际焦点、可见性、高亮和弹窗边界。纯 TypeScript 和 jsdom 交接测试都计入 Web 总数。鼠标布置场景不能证明方向导航，原生策略测试也不能证明运行中的 XAML 控件已响应。

### 模拟信号与真实采样

| 证据 | 可以判断的范围 |
| --- | --- |
| Debug 回环夹具 | 内存模拟会话通过 DOM 驱动进入详情并播放，返回时核对原生导航栈和 Web 焦点，再由宿主模拟手柄向右按下和释放各一次。能从头播放时预期落在从头播放，否则落在收藏。导航失败由调试分发器注入，其他反例改动样片。用正常样片复核同一检测器 |
| 独立声画观测 | [窗口和音频观测器](observer.cpp)与原生计数分开。640 × 360、30 fps 的合成片含两排互逆格雷码及每秒短暂停顿的 997 Hz 音调。只评估中间 10 秒，不留原始像素或音频。采集缺口、无效时间和缺失标记不能判通过 |
| 本机 PQ 对照 | `tools\harness\build-observer.cmd pq` 构建独立 FP16 采样。比较黑色与标称 1,000 尼特标记，scRGB 绿色通道预期约 12.5。只能说明合成器输出，不能测出面板亮度 |
| 真实片源 | 中央两行的摘要和进程音频 RMS 用于确认画面变化与声音信号。长时间静景或采集缺口可能导致未验证。HDR10 还需 PQ/BT.2020 来源、HDR 激活、10 位 PQ 交换链和转换证据。HDR10 基础层不能证明原生 Dolby Vision 渲染 |

### 商店上游材料

`store-upstream-inputs` 读取候选 MSIX 和锁定的 NuGet 归档，核对 FFmpeg 版本、DLL、编译配置、子模块、归档摘要和许可。按 MSIX 摘要查找本机归档和清单。复核时去掉各源码归档的外层目录，再按清单 `path` 放到构建项目的相对位置。检查不执行上游脚本。缓存缺失记未验证，内容不符记失败。发布方补丁、公开源码交付和商店许可需[单独核对](../../docs/store/README.md)。
