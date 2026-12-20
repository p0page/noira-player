# 界面与手柄验收

[文档首页](../README.md) · [设计系统](../DESIGN.md) · [真实样本](private/README.md#界面样本) · [Xbox 播放](../native-playback-smoke-tests.md)

用真实 Emby 会话验证受影响的路径。桌面先用方向键、Enter 和 Esc 走通，再用 Xbox 十字键、摇杆、A 和 B 复测。不要用鼠标替代焦点移动。设备、媒体或服务器缺少条件时记录未测。

## UI 变更完成条件

每次 UI 改动必须按**新界面**重新确认区块声明、导航契约与实际页面一致，并自动生成受影响范围的回归覆盖。仅当新增或改变交互语义时才补充独立验收用例。共享组件覆盖所有使用方；仅改样式、尺寸、动画也要重验布局。保留历史反例，不能把实测落点直接录成期望。

1. **F0 区块归属。** [区块声明](../../src/NoiraPlayer.Web/src/focus/regions.json) 是 Web 区块类型、键模式、组件绑定及验收路径的登记入口。新行沿用已有语义可复用路径；先核对[导航规范](../DESIGN.md#焦点与导航)。[架构检查](../../src/NoiraPlayer.Web/harness/focus-audit.mjs)不设页面例外：页面自行监听按键、调用焦点注册表、手写快捷按钮或伪造标记均不通过。鼠标代理必须有同区可用成员且不取得独立焦点；同时验证鼠标操作和对应按键的落点。原生控件同步登记 XAML 和输入策略。
2. **F1 逻辑回归。** `node tools/harness/run.mjs --focus-logic` 运行 F0、[生成用例](../../src/NoiraPlayer.Web/src/focus/regionNavigation.test.ts)、组件、路由及原生策略。所有登记区块检查身份恢复和缺项回退；首页行、导航栏、海报网格与登录表单检查四向移动，首页另查可达、边界、反向、禁用、空行及固定种子游走。网格覆盖不同列数、短末行和禁用项。[跨区与入口策略](../../src/NoiraPlayer.Web/src/focus/entryPolicy.test.ts)覆盖详情换行、弹层、输入和过期交接；[无浏览器应用回归](../../src/NoiraPlayer.Web/src/App.focus.test.tsx)覆盖刷新、条目或整行移除、加载失败、收藏和搜索返回。组件测试不计为纯逻辑。失败按种子重放。
3. **F2 页面回归。** UI 或输入变动执行 `node tools/harness/run.mjs --focus`，包含 F0/F1。Edge 以按键前卡片矩形独立核对首页及海报网格移动，按实际行列生成首页往返遍历和网格短行反向路径；[独立路径](../../src/NoiraPlayer.Web/harness/focus-regression.mjs)约束具体落点、确认对象、刷新、失败、弹层、返回和返回首键。禁止直接设焦或点击替代按键。检查 `artifacts/harness/<run>/focus.json`、失败截图及总报告。未登记、区块未走到、缺少进入退出证据、检查未执行或预期不符均不能签收。
4. **F3 宿主复核。** 重大 UI、路由、桥接或手柄改动按[开发流程](../development-workflow.md)复核安装包；修改原生控件还要更新策略测试及安装包输入场景。浏览器、原生策略、安装包和实机分列。焦点专项不能替代实播。影响不明时保守扩大范围，报告漏测风险，不暂停等待。

F2 必须同时验证正常 DOM 交接和独立的宿主拒焦故障注入。正常路径仍要求 DOM 焦点与空间焦点一致；故障路径强制浏览器焦点留在 body，用宿主方向和确认消息核对唯一展开卡、播放光效、实际宽度、顶栏焦点轮廓、当前页和最终播放条目。顶栏需覆盖不按确认连续切页、向下进入、新内容返回、加载失败与重试。

改动任何布局或区块后，须按新页面重审视口声明、更新方向路径与裁切反例。禁止仅以焦点键正确、中心可见或内部按钮可见签收。独立采集实际绘制矩形、祖先裁切、导航栏、弹层固定标题和可用空间，覆盖首页下下上上、已有滚动偏移、缩放、展开与返回。原生覆盖控制条安全区、菜单行和展开信息。修改输入时，逐次对比十字键与左摇杆长按事件，回放阈值抖动、缓慢回中、斜向起推、转向和再次轻推。

## 操作与预期

| 路径 | 检查点 |
| --- | --- |
| 登录 → 首页 | 地址、协议、端口和凭据可达。软键盘不遮挡编辑位置。错误后可重试，已有会话可恢复 |
| 首页 → 媒体库 → 详情 → 返回 | 一次按键只移动一次，长按可控。返回恢复原条目和滚动位置。刷新后条目消失时焦点落到可见目标 |
| 继续观看 | 左右切换影片，A 或 Enter 续播，X 或 I 打开详情。核对按键与[用户说明](../../README.zh-CN.md#开始使用)一致 |
| 导航与搜索 | 进入和关闭菜单后能恢复焦点。输入、清空、无结果、网络失败和重试都能继续操作 |
| 详情 → 播放 → 返回 | 核对实际片源、章节、音轨、字幕和起播位置。返回逐层关闭菜单和播放控件，最终回到原页面 |
| 设置与其他媒体库 | 只验证实际可用的功能。确认取消操作可恢复焦点，空内容和不支持的媒体有可见退路 |

## 画面检查

在电视观看距离检查安全区、长标题、窄窗口、首屏密度和焦点对比度。覆盖亮图、暗图、无图和多版本条目。检查焦点放大时无裁切、遮挡或布局跳动。实播时检查字幕、OSD 和弹层的重叠。截图仅留本地。

## 界面卡死回归

视频继续播放时 UI 线程仍可能失去响应。在仓库根目录用 PowerShell 运行以下桌面检查。确认本轮播放检查成功后再读取本轮产物，避免沿用旧结果。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Test-NoiraModernPlaybackQuality.ps1 `
  -Configuration Debug -Platform x64 `
  -ManifestPath docs\qa\playback-quality-reference-manifest.example.json `
  -CaseId w3c/ui-freeze-regression-sintel -Purpose ui-responsiveness `
  -DurationSeconds 120 -WaitSeconds 180 -RequireQualityPass -KeepRunning
if ($LASTEXITCODE -ne 0) { throw '播放检查失败，请先检查本轮报告。' }

Start-Sleep -Seconds 15
$command = Get-Content docs\qa\private\modern-aot-playback-check-command-summary.local.json -Raw | ConvertFrom-Json
$gate = Get-Content docs\qa\private\modern-aot-playback-check.local.json -Raw | ConvertFrom-Json
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Test-NoiraUiResponsivenessEvidence.ps1 `
  -WatchdogLogPath (Join-Path $command.localState 'ui-responsiveness.log') `
  -QualityReportPath $gate.capturedReportPath `
  -MinimumHealthySeconds 120 -MinimumPostReportHealthySeconds 10
```

Xbox 上登录后浏览至少 15 分钟，完成三次浏览与原生播放往返。每次测试暂停、恢复、跳转、轨道菜单、停止和返回。至少一次自然播完后在一秒内操作控件。核对看门狗窗口、播放终态和实际响应。发生卡死时先保留本地转储，区分 UI 线程阻塞、网络超时和解码失败。

- 顶栏切换后按 B，即使 WebView 未取得 DOM 焦点也应返回卡片；在首页根层连续按 B 不退出。实机额外确认 Xbox 系统键仍可用，浏览器回放不能替代该项。
- 全屏 A 暂停应先出现中央暂停符号，随后仅留左上角“已暂停”，恢复后撤销。右、右、左短按只允许一次约 +10 秒的实际跳转；跳转中继续调节、长按后取消、打开控制栏和离页均不得遗留意外跳转。
