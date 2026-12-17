# v1.10.0 检测与风险记录

2026-12-17 · Windows x64 · 公开测试版。未签名。存在未解决的依赖风险，建议先在隔离环境评估，不在日常使用的电脑上直接授权运行。未完成 Windows 真机、PUBG 实战或全流程恢复测试。

## 文件核对

从 [官网](https://abu520.fun/ai) 重新下载 EXE，与原包比对。ZIP 仅包含同一份 EXE。[SHA-256](security/SHA256SUMS) 可用 PowerShell Get-FileHash 或下方离线脚本复核。摘要仅验证文件一致性，不能证明运行安全。

```text
python security/verify.py OCBro-Gaming-Optimizer-v1.10.0.exe OCBro-1.10.0-Windows.zip
```

## 检查结果与边界

| 检查 | 记录 |
|---|---|
| [ClamAV 原始日志](security/clamav.log) | 1.5.5，病毒库 28210（2026-12-13）。109 个扫描对象，0 个检出。包含重复内容，单引擎检测会漏报。 |
| [npm audit 原始结果](security/audit.json) | 18 项依赖告警，严重 1、高危 9、中危 8。包含传递依赖与构建链，不能直接等同于 18 个可触发的软件问题。 |
| 运行时 | Electron 30.5.1 存在高危告警，运行时包含在发布包内。仅执行 npm audit --omit=dev 会漏掉这一风险。 |
| 构建工具 | tar 有严重告警，electron-builder 有高危告警。构建时仅使用可信输入，隔离构建环境。升级和兼容性测试尚未完成。 |
| 源码对照 | 解包后复核了主进程、预加载、更新器、PUBG 配置模块、界面、PowerShell 和显卡配置文件。71 个运行时文件与 Electron 官方发行包对应文件一致。此对照未证明整个外层安装包可逐字节重建。 |
| 第三方程序 | 内置 NVIDIA Profile Inspector 与原作者 2.4.0.4 发布包中的 EXE 一致，见 [摘要](security/vendor.sha256)。elevate.exe 与本次 NSIS 3.0.4.1 工具目录中的文件一致。 |
| 逻辑测试 | Linux 下 19 项 Node 测试通过，PowerShell 备份、拓扑、输入及 USB 模拟测试通过。未在真实 Windows 上更改设置。 |
| 其他检测 | VirusTotal 未取得报告。GitHub Actions 中的 CodeQL、Windows 构建与 Defender 状态以对应提交的运行日志为准。工作流配置本身不能算通过。 |

扫描使用禁网容器，挂载目录只读。镜像为 clamav/clamav@sha256:46eb6eaa5c37f92e472b9347090a5bb09f6d2ed57a0fce36af0843ddea98eddd。扫描命令如下。

```text
clamscan -r --max-filesize=512M --max-scansize=1500M --max-scantime=300000 /target
```

日志中的 website.exe 是官网便携包，Windows.zip 是相同版本压缩包，expanded 是程序解包目录，asar 是单独展开的应用代码。使用其他病毒库或扫描配置时结果可能不同。

## 运行前需要了解

- 部分操作请求管理员权限。应用启动 PowerShell 子进程时可使用进程级执行策略 Bypass。CPU 功能可注册最高权限的登录任务，执行本地守护脚本。请确认系统允许这些更改。不要禁用 Defender 或其他防护来运行程序。
- 代码启用 Electron 沙箱、上下文隔离并禁用页面 Node 集成。更新机制校验来源、大小和 SHA-256，发布清单未做独立数字签名，仍需信任分发站点。
- 部分设置修改会影响其他应用，删除 EXE 不等于恢复设置。详见 [恢复范围](README.md) 和 [数据使用](docs/PRIVACY.md)。

## 报告问题

如果发现可能危及用户的行为，请停止运行，保留文件摘要、系统版本和已脱敏的日志，通过[站点联系页](https://abu520.fun/contact)私下联系维护者。不要在公开 Issue 中上传个人信息、密钥或原始备份。

## Windows 环境复核

[Windows Server 2022 测试](https://github.com/godspeedjazz/ocbro-gaming-optimizer/actions/runs/49959306819) 发现，Windows PowerShell 读取内容为 `[]` 的备份时没有按预期报错。该项测试失败。输入、USB 和 Intel 拓扑模拟通过。请保留独立备份，不能依赖本版处理损坏的备份。Linux 模拟结果不能代替 Windows 测试。

CodeQL 对 main.js 中重启时的开发模式参数转义发出一项高危告警。打包版该参数列表为空，尚未确认其对发行版的实际影响。此记录没有将告警标记为已修复。
