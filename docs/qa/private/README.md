# 准备测试样本

[文档首页](../../README.md) · [播放验证](../playback-core-quality-validation.md) · [界面验收](../design-conformance-checklist.md)

本目录只提交本页和两个脱敏模板。真实服务器地址、账号、令牌、条目标识、文件路径、媒体、截图和报告保存在本地。下列命令从仓库根目录运行。

## 检查 Emby 账号

使用 Node.js 24 和 PowerShell 7。在每个需要远程测试的工作树根目录创建 `.private/emby-qa.json`，在本机填写一次即可。Git 会忽略这个明文文件。请勿把内容粘贴到对话或日志里。

```json
{
  "serverUrl": "https://main.example.invalid/emby",
  "username": "",
  "password": "",
  "routes": {
    "backup": "https://backup.example.invalid/emby"
  }
}
```

`serverUrl` 对应主线路 `main`，其他线路填写同一账号信任的 HTTPS API 根地址，可保留路径前缀。别名限 1 至 40 个小写英文字母、数字、下划线或连字符，以字母或数字开头。请勿使用含密码、查询或片段的地址。多工作树可显式设置 `NOIRA_QA_CONFIG` 指向同一份本地文件，只传路径，不复制内容。

```powershell
node tools/harness/run.mjs --module routes --plan
node tools/harness/run.mjs --module routes
node tools/harness/run.mjs --case routes-live --target qa
node tools/harness/run.mjs --case playback-route --target qa
node tools/harness/run.mjs --full --target qa
```

`tools/emby.mjs` 只导出 `readAccount()`。Harness 仅在明确选择 QA 之后调用它。五线路的本地测试使用合成账号。真实桥接测试在主线路登录一次，逐一添加并选择同账号的备用线路，读取媒体库后切回主线路。未配置主线路和至少一条备用线时，该项标为未验证。远端测试不撤销用户的服务端会话。

应用播放使用[隔离的测试包](../../../tools/harness/integration/README.md)，会更新观看进度。首次选片见 [Harness 说明](../../../tools/harness/README.md)。播放切线使用配置顺序中的第一条备用线路，和全量中的 SDR 播放共享一次执行。跨线路会话检查与每个独立的应用冷启动分别登录，禁止在候选地址用密码重试。

## 界面样本

复制[界面模板](ui-real-samples.template.json)为同目录下的 `ui-real-samples.local.json`，填入测试账号可访问的真实条目。用保存的会话验证界面，不要恢复已退役的模拟页面路由。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Write-AppUiSampleCommand.ps1 -ManifestPath docs\qa\private\ui-real-samples.local.json -SampleId 'movies/example-details'
```

命令向已安装应用的 LocalState 写入 `dev-command.json`。启动目标 Debug 包，确认打开了指定条目。切换工作树后先核对注册位置。

## 播放样本

可从[公开清单](../playback-quality-reference-manifest.example.json)选取 HTTP 直链，或复制[播放模板](reference-manifest.template.json)为 `emby-reference-manifest.local.json`，替换示例标识、地址和媒体预期。真实账号播放可能更新服务端观看记录。

如需自定义清单路径或数量，也可在本地进程设置 `NOIRAPLAYER_QA_SERVER_URL`、`NOIRAPLAYER_QA_USERNAME`、`NOIRAPLAYER_QA_PASSWORD`。以下命令会写入指定清单，保留手工修改时另选文件名。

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
