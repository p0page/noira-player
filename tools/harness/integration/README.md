# 应用集成测试与构建隔离

PC 和 Xbox 使用普通应用入口。编译时保留产品的 Dolby Vision Profile 5 支持，原生和应用输出分到 `Dv5` 目录。需要复核拒绝路径时可给构建、注册或 Xbox 打包脚本传 `-DisableDv5`。商店候选包仍使用关闭配置。

## PC

在仓库根目录使用 PowerShell 7。首次配置本机 Emby 前先阅读并接受其条款。已有本地实验配置可以直接复用。

```powershell
./tools/harness/Initialize-EmbyLab.ps1 -Synthetic -AcceptEmbyTerms
./tools/harness/integration/Register-Integration.ps1
node tools/harness/run.mjs --case seek
node tools/harness/run.mjs --module playback --plan
```

注册脚本仅修改当前工作树的独立 Debug 包 `Noira.Integration`，核对布局和二进制指纹。应用用例和完整回归共用 [Harness](../README.md) 的调度与判据。`--plan` 只查看计划。需要真实 QA 账号时，在计划和执行中显式选定 `--target qa`。远端播放会更新该账号的播放进度。

- 本地回环测试复用 `.private/emby`。`media` 仍是无界面网络测试的 homevideos 片库，`movies` 供应用搜索、选源、播放与续播。已有实例首次启动时自动补建电影库。本机测试只为本工作树的隔离包临时开放回环访问，停止时保留原有豁免。
- 本地密码和 QA 登录数据由 `Protect-Login.ps1` 保护，仅写入当前用户隔离包的单次运行文件。QA JSON 只从标准输入读取。不要将登录信息放到命令行、布局或报告。
- `Test-BuildIsolation.ps1` 检查布局中的包身份、原生产品开关、定位探针及登录驱动，拒绝夹带样片或登录文件。未收齐应用、音视频观察和续播证据时，不可据此判定播放通过。

## Xbox 与定位对照

[主机集成](XboxIntegration.md)使用开发模式下的 `Noira.XboxIntegration` 和临时局域网 Emby。主机端没有 PC 外部观察器，实机报告单独保存。[定位恢复对照](../seek/SeekComparison.md)支持同源的 PC 与 Xbox 复核，另有[弱网对照](../seek/SeekNetwork.md)和[历史读取实验](../seek/archive/README.md)。
