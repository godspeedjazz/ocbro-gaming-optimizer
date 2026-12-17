# v1.10.2 检测与风险记录

适用于 GitHub v1.10.2 预发布包。应用未签名，涉及登录计划任务、显卡全局配置和系统电源设置。安全软件提示时请停止并核实，不要绕过系统保护。

## 版本范围

v1.10.2 只调整配色、布局和公告展示，沿用 v1.10.1 的备份修复。

## 与旧版的区别

v1.10.0 在 Windows PowerShell 中未正确拒绝根节点为数组的备份，即使 Linux 环境中同一测试通过。v1.10.2 在解析前检查根节点，在转换后检查非空属性。回归测试覆盖空数组、单元素对象数组、空对象、不完整 JSON、布尔值、数字和字符串。测试也覆盖可读取的正常备份。它无法保证所有外部修改过的备份都有效。

管理员重启时，路径通过子进程环境传递，开发模式下的参数不再直接插入 PowerShell 命令文本。

## 可核查记录

- [Windows 构建和测试](https://github.com/godspeedjazz/ocbro-gaming-optimizer/actions/runs/49965642197) 在 GitHub 托管的 Windows Server 2022 环境运行。测试使用模拟硬件和临时备份数据。
- [CodeQL 与依赖审计](https://github.com/godspeedjazz/ocbro-gaming-optimizer/actions/runs/49965642224) 检查 JavaScript 和构建依赖。CodeQL 未覆盖全部 PowerShell 逻辑。
- [完整 npm audit](security/audit.json) 记录 0 项严重、0 项高危、11 项中危。中危告警涉及构建链中的 glob、minimatch 和依赖它们的包。CI 对高危及以上返回失败。风险评估包括作为开发依赖声明、实际进入成品的 Electron。
- [文件摘要](security/SHA256SUMS) 可用 PowerShell Get-FileHash 或 python security/verify.py 加上文件路径进行离线核对。SHA-256 仅证明文件内容与清单一致。
- [第三方工具摘要](security/vendor.sha256) 对应 [NVIDIA Profile Inspector 2.4.0.4](https://github.com/Orbmu2k/nvidiaProfileInspector/releases/tag/2.4.0.4) 官方发布包中的同一 EXE。

## 发行包核对

本次便携 EXE 来自提交 [74e6be7](https://github.com/godspeedjazz/ocbro-gaming-optimizer/commit/74e6be78a3467701a9b8a6660e375eb93dd5cf5e)。标签和该提交之间只更新文档及检测记录。ZIP 将同一文件原样封装，未重新编译。浏览器下载后可用以下命令核对。

```powershell
Get-FileHash .\OCBro-Gaming-Optimizer-v1.10.2.exe -Algorithm SHA256
Get-FileHash .\OCBro-1.10.2-Windows.zip -Algorithm SHA256
```

- UI 自检通过截图模式启动了便携程序，未执行一键优化。测试平台为 Windows Server 2022，未覆盖 Windows 10 / 11 游戏电脑、真实显卡调参、重启后的调度或游戏实战。
- 解包核对了 JavaScript、界面、PowerShell、配置和显卡工具。对照 Electron 45.8.0 官方 x64 发行包，70 个文件逐字节相同。主程序的代码段一致，资源段包含与本包 app.asar 文件头一致的 SHA-256。不能据此断言整个安装包可逐字节重建。
- [Microsoft Defender 日志](https://github.com/godspeedjazz/ocbro-gaming-optimizer/actions/runs/49965642197/job/154011286238) 记录了对包含便携 EXE 和解包目录的 dist 扫描，病毒库 1.467.33.0，未检出威胁。
- [ClamAV 1.5.5 原始日志](security/clamav.log) 使用病毒库 28210（2026-12-13）在只读、禁网容器中分别扫描便携 EXE 与展开的 111 个文件，两轮均未检出。扫描包含重复内容。ZIP 内 EXE 与扫描对象逐字节一致。
- 尚无 VirusTotal 多引擎报告或代码签名。即使扫描无检出，仍可能存在未知威胁、兼容性和误操作风险。

## 运行权限与反馈

CPU 功能可注册最高权限登录任务。程序使用 PowerShell 运行本地脚本，部分操作可能改变全局驱动、电源和用户输入设置。更新清单及哈希依赖发布站点，未采用独立数字签名。请先阅读[恢复说明](README.md)和[隐私说明](docs/PRIVACY.md)。

如发现异常，请暂停运行，保留文件摘要及脱敏日志。安全问题请通过[站点联系页](https://abu520.fun/contact)私下联系，勿公开原始备份。旧版记录存放于 [1.10.0 归档](security/archive-1.10.0)，不适用于本次发行。
