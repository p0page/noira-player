# Noira 文档

Noira 正在开发 1.0。首次使用请按[中文入门](../README.zh-CN.md)或 [English quickstart](../README.md) 在 Windows 上构建、登录并播放影片。Xbox 的输入、音频和 HDR 输出需要在目标设备上验证。

## 操作指南

| 我要做什么 | 入口 |
| --- | --- |
| 开始任务、提交 PR、清理工作树 | [工作树与合并](development-workflow.md#工作树与合并) |
| 编译、注册、检查本机构建 | [Windows 开发与验证](development-workflow.md) |
| 验证焦点、布局、播放返回或界面卡死 | [界面验收](qa/design-conformance-checklist.md) |
| 检查登录失效、取消、切线与续播 | [会话恢复验收](qa/session-recovery.md) |
| 增加真实样本，运行回归或比较两个版本 | [准备样本](qa/private/README.md) · [播放验证](qa/playback-core-quality-validation.md) |
| 复核音画同步、刷新节奏与操作后恢复 | [测试体系](qa/playback-test-system.md) · [逐项场景](qa/playback-test-cases.md) · [指标口径](qa/playback-test-signals.md) |
| 核对电影刷新对齐的生效条件与代价 | [正式调度与实测](qa/refresh-alignment-release.md) · [早期 Kodi 选帧对照](qa/xbox-refresh-selection.md) |
| 排查音轨切换、断流、预读和画面停顿 | [播放回归与历史对照](qa/playback-regressions.md) · [本地 Emby 实验](qa/local-emby-lab.md) |
| 复现外挂字幕乱码、切换编码 | [字幕编码与样本矩阵](qa/subtitle-encoding/README.md) |
| 检查 Xbox 直放、字幕、音频和显示模式 | [实机检查](qa/xbox-playback.md) · [Series X 预读](qa/xbox-read-ahead.md) · [HDR 开播停顿](qa/xbox-hdr-startup.md) |
| 检查 1.0 候选包、审核要求与未验证项 | [商店提交准备](store/README.md) · [候选验证记录](store/verification.md) |

## 参考资料

- [设计系统](DESIGN.md)定义界面颜色、组件、布局与焦点规则。
- [播放器职责、弱网预读与即时续播设计](playback-buffering.md)说明内存预算、响应边界、进度冲突和验收方式，区分现状与拟议行为。
- [指标契约](qa/software-playback-quality-metric-contract.md)定义报告有效性、失败分类和比较条件。
- [Windows 测试工具](../tools/harness/README.md)说明合成样本、画面和声音观测的适用范围。第三方依赖许可见 [NOTICE](../NOTICE.md)。

## 系统如何协作

WebView2 中的 React 页面组织目录、搜索、详情和焦点。UWP 宿主管理持久登录凭据，接收选定的媒体、音轨、字幕和续播意图。Core 处理 Emby 播放信息、策略和会话。Native 通过 C++/WinRT 接入，使用 FFmpeg 解码、Direct3D 11 呈现和 XAudio2 输出音频。退出播放时要恢复浏览位置、焦点和显示模式。

排查问题时先确定发生在哪一步。页面能启动播放，不能证明媒体已经打开。播放器报告 HDR 已开启，也要在电视上确认输入信号。各模块位置见[项目结构](../README.zh-CN.md#技术架构)。

## 维护约定

按 [Diátaxis](https://diataxis.fr/) 区分入门、操作、参考和解释。优先更新现有页面，同一规则只写一处。仓库只保留可复用的说明、公开用例和脱敏模板。临时计划、逐次运行日志和旧决策不单独入库。排查时在本地保留版本、复现条件、实际结果和未测项。
