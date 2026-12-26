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

```powershell
node tools/emby.mjs qa list                     # 仅列出线路别名，不联网
node tools/emby.mjs qa                          # 主线路登录、媒体库元数据探测和退出
node tools/emby.mjs qa --route backup           # 只检查指定线路
node tools/emby.mjs qa --all                    # 逐条检查，任一失败则最终返回非零
node tools/emby.mjs qa manifest                 # 生成或覆盖主线路的播放清单
node tools/emby.mjs qa manifest --route backup  # 为指定线路单独生成或覆盖清单
node tools/emby.mjs local                       # 本地实验账号登录和样片 Range 校验
```

`serverUrl` 对应 `main`。单线路可省略 `routes`。其他别名会出现在输出和文件名中，请使用不含隐私信息的短名称，限 1 至 40 个小写英文字母、数字、下划线或连字符，以字母或数字开头。

所有线路共用同一账号，只填写你信任的同一台 Emby 服务器的 HTTPS API 根地址，保留路径前缀。脚本不跟随重定向，不在失败后自动切线。`--all` 会继续检查余下线路，仅用于探测。清单写入 `docs/qa/private/`，主线路使用 `emby-reference-manifest.local.json`，其他线路使用 `emby-reference-manifest.<别名>.local.json`。

[本地实验](../local-emby-lab.md)沿用自己的账号。已安装应用继续使用自己的登录会话。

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
