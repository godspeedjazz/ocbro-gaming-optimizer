# 超频兄弟 · PUBG 一键优化

Windows 10 / 11 x64 · v1.10.2 公开测试版 · MIT

为 PUBG 玩家提供 CPU 绑核、显卡配置、输入设置和电源策略调整。每台电脑的结果可能不同。程序会改变系统设置，部分操作需要管理员权限。

**使用前请阅读 [检测与风险记录](SECURITY.md)**。本版尚未签名，存在未解决的依赖风险，未完成 Windows 真机验证。遇到系统拦截请暂停操作，保留安全防护。

[GitHub 预发布下载](https://github.com/godspeedjazz/ocbro-gaming-optimizer/releases/tag/v1.10.2) · [SHA-256 清单](security/SHA256SUMS) · [隐私说明](docs/PRIVACY.md) · [更新记录](CHANGELOG.md)

![使用模拟硬件的界面示例](docs/interface.png)

## 选择配色

新用户默认使用「战场黑金」。若之前选择过其他主题，软件保留原选择。点击右上角「配色」的第一枚黑金色块即可切换。主图、字体均随应用分发，打开界面无需从网站加载素材。Anton 字体按 [SIL OFL](renderer/OFL.txt) 授权。战场背景为 AI 生成的示意图，本软件是独立第三方工具。

## 选择合适的操作

如果只是想试另一套 Intel 核心编号，退出游戏，选择方案并点「仅更新绑核」。重启游戏后核对实际绑定。再次运行「一键智能优化」会使用本版默认方案，并调整其他系统项目。

以系统将六对大核线程编号为 0 至 11、小核为 12 至 19 的 i5-14600K 为例，任务管理器打勾表示允许运行。

| 方案 | 允许运行的逻辑处理器 |
|---|---|
| 本版默认 odd | 1、3、5、7、9、11 |
| range | 1 至 11 |
| even | 0、2、4、6、8、10 |
| excludeOdd | 0、2、4、6、8、10 和 12 至 19，包含小核 |

编号依赖实际硬件拓扑。程序会检查型号和线程配对，校验失败会跳过新方案。已有配置需手动恢复。

## 修改范围和恢复

| 操作 | 影响 | 如何撤回 |
|---|---|---|
| CPU 绑核 | 可创建登录任务 OCBroCoreGuard，以当前账户最高权限运行本地 PowerShell 守护脚本 | 退出游戏，选择恢复默认调度，核对计划任务已移除 |
| NVIDIA | 可改变全局驱动配置，影响其他游戏 | 使用显卡配置恢复，需要原驱动配置备份 |
| 鼠标和键盘 | 关闭指针加速、设置速度及按键重复参数，无法据此推断端到端延迟 | 分别使用鼠标或键盘的恢复按钮 |
| 游戏模式和后台录制 | 改变 Windows 游戏模式及系统录制设置 | 各项可单独恢复 |
| 电源和 USB | 切换电源方案、处理器策略及插电 USB 选择性暂停，可能增加耗电与发热 | 用系统恢复功能并核对当前电源方案，USB 可单独恢复 |
| PUBG 配置 | 手动备份、恢复或撤销 GameUserSettings.ini | 在配置功能中单独撤销，不属于一键优化流程 |

操作前请备份重要设置。保留 C:\ProgramData\OCBro 以及当前用户本地应用数据中的 OCBro 目录。逐项检查执行日志，部分失败时其他项目可能已生效。删除便携 EXE 不会撤销系统设置。备份缺失或损坏时，无法保证还原。

## 核对 GitHub 便携包

在下载目录执行以下 PowerShell 命令，将结果与 [发布清单](security/SHA256SUMS) 对照。ZIP 内为同一份便携 EXE。校验不一致请勿运行。

```powershell
Get-FileHash .\OCBro-Gaming-Optimizer-v1.10.2.exe -Algorithm SHA256
```

## 从源码构建

在隔离的 Windows 测试环境准备 Node.js 24 和 npm。先检查锁文件和依赖审计结果。运行下列命令时需要联网下载构建组件。

```powershell
npm ci --ignore-scripts
npm test
npm run test:windows
node node_modules/electron-builder/cli.js --win portable --x64 --publish never "-c.compression=normal" "-c.win.signAndEditExecutable=false"
```

输出目录为 dist。v1.10.2 的 EXE 取自 GitHub Actions 的 Windows 构建。ZIP 只包含相同的便携 EXE。重新构建的文件可能因时间戳等差异产生不同摘要。CI 不会自动更换官网文件或推送更新。请勿混用不同版本的校验值。

## 反馈

普通问题可提交 Issue，注明 Windows 版本、硬件型号、软件版本及可复现步骤。请删除用户名、本机路径、账号、二维码和其他个人信息。安全问题请按 [安全说明](SECURITY.md) 私下报告。

项目代码采用 [MIT](LICENSE)。内置 NVIDIA Profile Inspector 2.4.0.4 来自 [Orbmu2k](https://github.com/Orbmu2k/nvidiaProfileInspector/releases/tag/2.4.0.4)，附[许可声明](security/nv-license.txt)。Electron 及 Chromium 组件遵循各自许可证。
