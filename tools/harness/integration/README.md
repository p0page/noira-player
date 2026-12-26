# 应用与设备验证

统一用例选择、登录、片源、构建要求和证据见 [自动化验证](../README.md)。在仓库根目录执行。

```powershell
node tools/harness/run.mjs --full --target qa --plan
node tools/harness/run.mjs --case routes-ui --target qa
node tools/harness/run.mjs --module fixtures
```

PC 功能回归使用已安装的普通 Release。缺失或指纹不匹配时不替换安装。工具只向自己启动并核实的窗口输入。账号和线路仅由外部脚本读取，不写入应用命令文件。

检测器自检使用已注册的普通 Debug、本机回环授权和合成片源。缺少这些条件时单列未验证，不会自动修改回环权限。它不证明 Release 输入、真实账号登录或播放通过。

[PC 定位恢复对照](../seek/SeekComparison.md)同样需要普通 Debug 和回环权限。使用本地片源清单启动临时 Emby 实例。会话与本地实验室分开，不需要连接 Xbox。

构建默认启用 DV5。`Test-BuildIsolation.ps1` 检查布局内的包身份和功能配置，禁止测试专用入口混入发布布局。设备验证另见 [Xbox 辅助取证](XboxIntegration.md)。
