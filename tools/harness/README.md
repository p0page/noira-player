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

## 入口与证据

先判断可能出错的步骤，再选择保留这些步骤的入口。详情页选源、续播传参必须经过详情页。定位播放器内部问题时可以复用现有开发 `quality-run` 直达能力或原生测试，单独注明环境。测试故障只作用于受控本地服务。主流程不会调用测试页面处理函数、伪造登录或修改进度。

- `policy.mjs` 选择和判定范围，`run.mjs` 负责环境与总报告，`suites.mjs` 共享任务。外部 UI 仅由 `release-driver.mjs` 和 `ReleaseUI.ps1` 驱动，`remote.mjs` 绑定目标与采集，`release-evidence.mjs` 依据 [只读诊断契约](../../contracts/playback-diagnostics.json) 核验观察结果。原始应用日志仅在本机短期保留，匿名标签和启动随机量不进入测试报告。
- 每次校验进程、启动时刻、启动标识和连续序号。要求片源绑定、时钟推进、正常输入、外部音画和按代次归属的停止回执。返回详情的本地进度、服务端回报和真实保存分开解释。受控 Emby 会另取服务器保存进度。远端停止回执不能证明服务端已持久化。
- 首播、暂停恢复、定位、重播和两次切线都逐对核对音视频采样。时间戳、帧号和两路时钟须递增，音画相差不超过 250 ms，每路相对首样本的推进与实际经过时间相差不超过 400 ms。重播位置、持续音画和起播耗时分别记录。启动与快进耗时预算只在性能计划中评价。
- 播中切线必须逐跳核对账号、目标服务器、重新打开的片源和轨道、旧音频时钟、新首样本、明确提交与外部输出。回滚旧流算失败。控制请求命中某线路无法证明媒体字节未走 CDN。
- 商店和正常回归默认启用 DV5。只在明确模拟审核预案时使用 `-DisableDv5`。首播和续播都需要纯 Profile 5 源、硬解及 PQ RGB 输出。缺少扩展或显示条件记未验证，正常包误关算失败。外部观察器证明画面变化和音频信号，不能证明面板亮度或物理扬声器效果。
- 单独的性能流程重复三次，按设备、工作负载和配置比较。无可比基线或有效样本不足时不判回退。仅 `--perf --update-baseline` 显式创建或更新基线。功能检查保留采集完整性、卡死、静音、跳转落点、焦点和恢复正确性，不读写性能基线。

## 旧场景与现有证据

原 21 项保留同名选择器。另有线路 UI、敏感信息扫描和 4 项基础检查。运行 `--full --target qa --plan` 可核对 27 项。需要在设备上补验的内容以实际报告为准。

| 范围 | 现有入口和验证边界 |
| --- | --- |
| 离线基础 | 全量 .NET 与焦点策略共用一次运行，生成本轮手柄记录并在 Web 回放前后比对。原生 23 个单测与矩阵的 3 个专用测试覆盖全部 26 个 C++ 测试源。Web 还检查 TypeScript 与 Orbit 图层一致性。 |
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

## Existing probes and interpretation


The native matrix runs separate FFmpeg and Windows demux recovery challenges.
Only the headless test build routes the loopback fixture through the Windows
reader (`windows-loopback-avio`). It must resume at the cut offset with a matching
If-Range after three forced disconnects, show measured reads and bounded recovery,
and render again. This is not a successful HTTPS connection or packaged playback.
The separate transport test rejects an untrusted certificate, checks capped 206
responses and changes of representation, and compares the recovered bytes.
Neither test installs a CA or disables certificate validation.

`deep-resume` is a required native extra, not a separate acceptance path. A
generated 20-minute H.264/E-AC-3 MKV is opened at zero and at 18:59 through
Windows loopback AVIO. The server stalls a cue request, target headers or
the target body, then checks the exact retried offset and If-Range. A playback
seek is tested against the same fault. A permanent stall, changed version or
missing strong validator during a stall must fail before graph-open completes.
Trickling 1 KiB every 450 ms must not reset the landing deadline;
process timeout never counts as rejection. The 4 MiB ceiling is specific to
this synthetic clip (startup seek + first render pass), not a universal
bitrate limit. The helper reports native graph timing and A/V progression.

The native extras also run `mkv-recovery` on a generated H.264/AAC Matroska
clip with an independent local Range server. It checks both the start and
middle of the same video packet. File, clean and paced controls must advance,
and both cuts must resume from the exact next byte in one validated reconnect.
The eight-second 24 fps replay needs at least 188 frames, both clocks past
7.8 s and no terminal freeze. A final freeze fails even if the helper exits zero
and the server has served a valid 206. Inspect the `mkv-<run>` directory in
the isolated native output. This test needs no Emby installation or user media.
For the same generator behind real Emby, see the lab's `-Synthetic` option.

`store-upstream-inputs` reads the candidate MSIX and the pinned NuGet archive
directly. It checks the FFmpeg revision, DLL bytes and configuration, submodule
revisions, archive hashes, and license texts. Its local review tar file contains
the build project, selected dependencies, Git tree and a manifest named by MSIX
SHA-256. Reassemble for inspection by stripping each source archive's outer
directory at its manifest `path` relative to the build project. The scripts are
not executed. A missing cache yields unverified; a mismatch fails. This is
not publisher patch attestation, a public source offer, or Store clearance.

- Playwright serves a fresh isolated source build in Edge or the selected Chromium browser. The installed package
  is fingerprinted separately (EXE, native DLL and every WebCode file). A Web
  mismatch or source changes while running prevent acceptance. A local Release publish receipt binds native binaries to the source snapshot.
- See the [focus maintenance contract](../../docs/qa/design-conformance-checklist.md).
  `focus-change-contract` runs with F0/F1. It compares the working tree (including
  staged and untracked files) to HEAD, or HEAD to its first parent on a clean
  checkout. For a multi-commit change set, set `NOIRA_INTERACTION_BASE` to the
  pre-change revision. Inspect `progress.json` for the resolved base, changed
  journeys and missing assertions. Diff checks are conservative signals, not
  proof that new expectations match the design. F2 also requires observed
  first-column Left attempts for every registered poster grid.
  Application runs always include F0/F1. Web, app, input, harness, unknown
  changes and full runs also select F2. Skipping F2 does not skip required
  playback checks. The browser independently predicts rail and grid destinations from
  pre-input rectangles and keeps exact product journeys as separate assertions.
  The focus-policy receipt reports pure TypeScript tests separately from
  no-layout App route handoffs (jsdom); both are included in the Web total.
  A pass requires the historical refresh, removal, retry, favorites and search
  regressions. Native checks include transport, drawer and manual entry policy.
  Inspect `<run>/focus.json` and failed-path screenshots for each exact input,
  expected/actual key, active scope, visibility, highlighter and modal containment.
  Layout probes using pointer setup are not directional evidence. Native policy
  tests do not observe the running XAML controls. No Xbox device is implied.
- Synthetic Debug activation uses an in-memory dummy session with a loopback-only HTTP
  fixture. A fixed DOM driver clicks the actual card and details button;
  it does not simulate pointer coordinates or test gamepad routing.
  Return uses the native frame stack, checks restored Web focus, then sends
  one Right press/release through the host input adapter. It expects Restart
  when offered, otherwise Favorite. This does not validate a physical controller.
- The native counters and out-of-process Windows Graphics Capture / WASAPI
  observer are separate. The observer cross-checks two inverse rows of a generated
  640×360 30 fps Gray-code clip and a 997 Hz tone with a short quiet interval
  each second. It records no raw pixels or audio. Only a central ten-second
  region is evaluated. The thresholds are smoke-test bounds, not calibrated
  quality targets. Capture gaps, invalid timing and missing markers cannot pass.
- Navigation is injected in the Debug dispatcher; other negative controls
  change the sample itself, not the decoder. Do not attribute an injected
  source fault to Noira. The same detector is used for the normal control.
- The local PQ control also samples the black and nominal 1,000-nit marker
  from a separate FP16 Windows Graphics Capture session. The expected green
  channel is about 12.5 in scRGB. This measures compositor headroom, not
  panel brightness. Build it with `tools\harness\build-observer.cmd pq`.
- Real evidence contains no media, URLs, account or catalog identifiers.
  The observer hashes two central scanlines and computes process-only audio RMS.
  This checks changing imagery and audible samples, not exact natural-content
  lip sync or panel luminance. Capture gaps and prolonged still scenes can
  yield unverified results. HDR requires PQ/BT.2020 source, active HDR, a
  10-bit PQ swap chain and validated PQ video processor conversion at every
  sample. Dolby Vision with an HDR10 base is **not** native DV rendering.
- The opt-in Emby lab covers the headless Windows reader and static streams.
  The local server, HTTP faults and native samples cannot prove packaged recovery.
  Packaged checks require their own actual application attempts. Physical input and Xbox results remain device-specific. No substitute is accepted:
  the loopback fixture is not Emby Server, scripted methods cannot prove input,
  and headless scenarios cannot prove compositor output. See the
  [capability inventory](../../docs/qa/playback-core-quality-validation.md).
