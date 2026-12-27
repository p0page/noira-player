# 准备测试样本

[文档首页](../../README.md) · [播放验证](../playback-core-quality-validation.md) · [界面验收](../design-conformance-checklist.md)

本目录只提交本页和脱敏播放模板。真实服务器地址、账号、令牌、条目标识、文件路径、媒体、截图和报告保存在本地。下列命令从仓库根目录运行。

## 检查 Emby 账号

使用 Node.js 24 和 PowerShell 7。在主检出目录创建 `.private/emby-qa.json`，只需填写一次。Git 会忽略这个明文文件。请勿把内容粘贴到对话或日志里。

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

`serverUrl` 对应主线路 `main`，其他线路填写同一账号信任的 HTTPS API 根地址，可保留路径前缀。别名限 1 至 40 个小写英文字母、数字、下划线或连字符，以字母或数字开头。请勿使用含密码、查询或片段的地址。在关联工作树中，将 `NOIRA_QA_CONFIG` 设为主检出目录下该文件的绝对路径。只传路径，不复制内容。

```powershell
node tools/harness/run.mjs --module routes --plan
node tools/harness/run.mjs --module routes
node tools/harness/run.mjs --case routes-live --target qa
node tools/harness/run.mjs --case playback-route --target qa
node tools/harness/run.mjs --full --target qa
```

`tools/emby.mjs` 只导出 `readAccount()`。Harness 仅在明确选择 QA 之后调用它。五线路的本地测试使用合成账号。真实桥接测试在主线路登录一次，逐一添加并选择同账号的备用线路，读取媒体库后切回主线路。未配置主线路和至少一条备用线时，该项标为未验证。远端测试不撤销用户的服务端会话。

应用播放使用已验证的正常 Release 包，会更新测试账号观看进度。已有会话验证身份后复用。首次登录由外部脚本填写正常表单。禁止在候选地址用密码重试或自动批准转交令牌。`--case routes-ui --target qa` 逐线验证、重启并恢复原选择。播放切线单独验证第一条备用线路，与全量中的 SDR 播放共享一次执行。首次选片见 [Harness 说明](../../../tools/harness/README.md)。

## Xbox 调试连接

在 Windows 上用 PowerShell 7 运行 `./tools/harness/integration/Set-XboxPortal.ps1 -Console $env:NOIRA_XBOX`，按提示核对开发主机的证书并输入 Device Portal 凭据。需要其他端口时加 `-Port`，默认使用 11443。配对成功后，主检出的 `.private/xbox-qa.json` 保存用当前 Windows 账户加密的地址、端口、凭据和证书指纹。所有关联 worktree 共用这一份，和 Emby 账号分开。请勿提交、转发文件或在文档里填写真实连接信息。

日常使用 [Xbox 只读取证](../../../tools/harness/integration/XboxIntegration.md) 时无需再传连接参数。地址、端口、证书或账号变更时，核对主机后重新配对。

只读取证不需要 Emby 登录。实机播放期间请勿在 PC 上用同一账号重复登录或登出，部分服务器会使已有会话失效。需要并行播放时请使用独立的测试账号。

## 界面样本

用 `--case routes-ui --target qa` 检查普通界面。使用 `discover.mjs` 固定可搜索的影片后，按 `--case remote-base --target qa` 验证搜索、详情、播放和返回。对受版本控制的文件、非忽略的 QA 文档和 Web 产物进行本地敏感信息检查用 `--case private-scan --target qa`。只报告数量。

## 播放样本

可从[公开清单](../playback-quality-reference-manifest.example.json)选取 HTTP 直链，或复制[播放模板](reference-manifest.template.json)为 `emby-reference-manifest.local.json`，替换示例标识、地址和媒体预期。真实账号播放可能更新服务端观看记录。

如有本地导出的脱敏目录，可用 `tools/quality-run/New-PrivateEmbyReferenceManifest.ps1 -ItemsJsonPath <本地文件> -OutputPath <新清单>` 离线整理。这个清单用于分析，不能替代真实播放的片位绑定。

| 字段 | 填写规则 |
| --- | --- |
| `caseId`、`uri` | 稳定且唯一的脱敏编号。公开直链使用 HTTP/HTTPS，私有 Emby 条目记录实际 `itemId`，需要时绑定 `mediaSourceId` |
| `category`、`severity`、`stability`、`tier` | 正式样本用 `stable` 或 `challenge`，不确定的样本进入 `quarantine`。严重性、稳定性和层级沿用模板 |
| `executionRequirement` | 声明最低证据等级和唯一的 `scenario`。正式播放使用 `native-playback`。`purpose` 描述用途，不能替代场景 |
| `expected` | 依据媒体解析结果填写编码、尺寸、帧率和 HDR 类型。HDR 样本同时保留主期望和 `sdrDisplayFallback` |

- 跳转样本提供 `startPositionTicks`、不同于起点的绝对 `seekTargetPositionTicks` 和 `expected.maxSeekPositionErrorMs`。每 tick 为 100ns，确保目标与片尾之间有足够观察时间。
- 切换音轨至少需要两条真实音轨。字幕样本要有已知 cue 时间窗，区分未遇到字幕和渲染失败。
- 合并多个清单时先检查重复编号。用[播放验证指南](../playback-core-quality-validation.md#准备样本)中的 `validate-manifest` 校验实际输入路径。提交前用 `git status --short -- docs/qa/private` 检查是否混入本地产物。
