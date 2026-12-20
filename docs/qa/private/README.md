# 准备测试样本

[文档首页](../../README.md) · [播放验证](../playback-core-quality-validation.md) · [界面验收](../design-conformance-checklist.md)

本目录只提交本页和两个脱敏模板。真实服务器地址、账号、令牌、条目标识、文件路径、媒体、截图和报告保存在本地。下列命令从仓库根目录运行。

## 界面样本

复制[界面模板](ui-real-samples.template.json)为同目录下的 `ui-real-samples.local.json`，填入测试账号可访问的真实条目。用保存的会话验证界面，不要恢复已退役的模拟页面路由。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Write-AppUiSampleCommand.ps1 -ManifestPath docs\qa\private\ui-real-samples.local.json -SampleId 'movies/example-details'
```

命令向已安装应用的 LocalState 写入 `dev-command.json`。启动目标 Debug 包，确认打开了指定条目。切换工作树后先核对注册位置。

## 播放样本

可从[公开清单](../playback-quality-reference-manifest.example.json)选取 HTTP 直链，或复制[播放模板](reference-manifest.template.json)为 `emby-reference-manifest.local.json`，替换示例标识、地址和媒体预期。真实账号播放可能更新服务端观看记录。

如需从 Emby 生成清单，先在本地进程设置 `NOIRAPLAYER_QA_SERVER_URL`、`NOIRAPLAYER_QA_USERNAME`、`NOIRAPLAYER_QA_PASSWORD`。以下命令会写入指定清单，保留手工修改时另选文件名。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\quality-run\New-PrivateEmbyReferenceManifest.ps1 -OutputPath docs\qa\private\emby-reference-manifest.local.json -Limit 1000
```

| 字段 | 填写规则 |
| --- | --- |
| `caseId`、`uri` | 稳定且唯一的脱敏编号。公开直链使用 HTTP/HTTPS，私有 Emby 条目记录实际 `itemId`，需要时绑定 `mediaSourceId` |
| `category`、`severity`、`stability`、`tier` | 正式样本用 `stable` 或 `challenge`，不确定的样本进入 `quarantine`。严重性、稳定性和层级沿用模板 |
| `executionRequirement` | 声明最低证据等级和唯一的 `scenario`。正式播放使用 `native-playback`。`purpose` 描述用途，不能替代场景 |
| `expected` | 依据媒体解析结果填写编码、尺寸、帧率和 HDR 类型。HDR 样本同时保留主期望和 `sdrDisplayFallback` |

- 跳转样本提供 `startPositionTicks`、不同于起点的绝对 `seekTargetPositionTicks` 和 `expected.maxSeekPositionErrorMs`。每 tick 为 100ns，确保目标与片尾之间有足够观察时间。
- 切换音轨至少需要两条真实音轨。字幕样本要有已知 cue 时间窗，区分未遇到字幕和渲染失败。
- 合并多个清单时先检查重复编号。用[播放验证指南](../playback-core-quality-validation.md#准备样本)中的 `validate-manifest` 校验实际输入路径。提交前用 `git status --short -- docs/qa/private` 检查是否混入本地产物。
