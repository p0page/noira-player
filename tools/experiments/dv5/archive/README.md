# 定位读取实验归档

此目录只保存历史补丁与脱敏指标。播放器和服务器初始化不读取这些文件。脚本将补丁应用到工作树内新建的私有目录。

- [PC 复跑步骤](../SeekReadAhead.md#复跑)需要完整 Git 历史。先从 3031f50 取读取器，叠加 RecoveryReader.patch 得到当时并行开发的弱网恢复版本。再按实验模式应用 SeekReadAhead.patch 和 SeekPreparedRetry.patch。current 模式以两份补丁都已应用的版本作对照，候选读取器使用当前源码。
- [Xbox 实验](../xbox-read/README.md)只在临时副本中应用 Trial.patch。用下方命令验证历史四组和当前两组的脚本、补丁与注入点。不会打包、安装或连接设备。
- results.csv、current-results.csv 和 pc-results.jsonl 保留原始汇总，历史数据与新跑结果分开。

```powershell
$stage = "tools/experiments/dv5/xbox-read/New-XboxReadTrial.ps1"
& $stage -RecoveryRoot . -BaseRevision 1 -Revision 330 -StageOnly
& $stage -RecoveryRoot . -BaseRevision 1 -Revision 330 -StageOnly -Current
```

## 2026-12-24 合并复核

Windows 原生无界面实跑，使用已配置的 HEVC 片段和本机回环网络模拟。目标 12 秒，12 次均落在 11.958 秒。两版在 FFmpeg 对照、短暂停供、限速以及 4.5 秒停供下均通过。48 Mbps、140 ms 条件下，历史组恢复 7.20 秒，额外丢 2 帧，连续性检查失败。当前组恢复 11.16 秒，额外丢 0 帧，最大间隔 72.68 ms。整套命令因对照失败返回非零。单轮样本只验证路径和取舍，未晋升基线，未重跑 Xbox 实机网络实验。
