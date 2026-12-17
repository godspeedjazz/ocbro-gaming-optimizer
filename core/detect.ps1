param([Parameter(Mandatory = $true)][string]$Out)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$r = [ordered]@{}

# ---------- 管理员权限 ----------
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$r.isAdmin = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# ---------- CPU ----------
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$r.cpuName = $cpu.Name.Trim()
$r.cores = [int]$cpu.NumberOfCores
$r.threads = [int]$cpu.NumberOfLogicalProcessors
$r.maxClockMHz = [int]$cpu.MaxClockSpeed

$nm = $r.cpuName
# 亲和性掩码最多 64 位，但 PowerShell 的 [int64] 是有符号的，装不下 64 个 1。
# 63 线程及以上（Threadripper / EPYC / 双路）直接算 [math]::Pow(2,threads) 会溢出抛异常，
# 而本脚本 $ErrorActionPreference='Stop'，一抛就整个硬件识别失败、什么优化都做不了。
# 这类 CPU 也不需要固定绑核，所以直接标记为不绑核。
$maskOverflow = ($r.threads -ge 63)
if ($maskOverflow) { $allMask = [int64]::MaxValue }
else { $allMask = [int64](([math]::Pow(2, $r.threads)) - 1) }

$preset = 'generic'
$mask = $allMask
$bindDesc = "全部 $($r.threads) 个线程"
$vendor = 'Unknown'
$title = '通用'
$ccdType = 'unknown'
$isHybrid = $false
$affinitySupported = $false

# 绑核拓扑验证结果（Intel 奇数编号方案用）
$r.topoOk = $false
$r.topoIsHybrid = $false
$r.topoPCores = 0
$r.topoECores = 0
$r.maskOnP = @()
$r.maskOnE = @()
$r.maskVerified = $false
$r.maskVerifyNote = ''

if ($nm -match 'AMD') {
    $vendor = 'AMD'
    # Ryzen 9 双 CCD 型号清单；未知型号不猜 CCD 数量。
    if ($nm -match 'Ryzen 9.*(7900|7950|9900|9950)(X3D|X)?') {
        $ccdType = 'dual'
        if ($nm -match '(7900X3D|9900X3D)') {
            $preset = 'amd_dualccd_6'
            $mask = 4095       # 已知 6 核 CCD 的 12 个逻辑线程
            $bindDesc = '游戏 CCD 12 线程（需实机拓扑验证）'
            $title = 'AMD 双 CCD X3D（6 核 CCD）'
            $affinitySupported = $false # CCD 到 Windows 逻辑处理器编号映射需在具体主板/BIOS 上验证，不盲目固定掩码
        }
        elseif ($nm -match '(7950X3D|9950X3D)') {
            $preset = 'amd_dualccd_8'
            $mask = 65535      # 已知 8 核 CCD 的 16 个逻辑线程
            $bindDesc = '游戏 CCD 16 线程（需实机拓扑验证）'
            $title = 'AMD 双 CCD X3D（8 核 CCD）'
            $affinitySupported = $false # 同上：双 CCD 逻辑处理器编号不应仅凭型号猜测
        }
        else {
            $preset = 'amd_dualccd_full'
            $mask = $allMask
            $bindDesc = "全部 $($r.threads) 个线程"
            $title = 'AMD 双 CCD（非 X3D）'
        }
    }
    else {
        $ccdType = 'single'
        $preset = 'amd_full'
        $mask = $allMask
        $bindDesc = "全核心 $($r.threads) 线程"
        $title = 'AMD 单 CCD / 全核心'
        $affinitySupported = $true
    }
}
elseif ($nm -match 'Intel') {
    $vendor = 'Intel'
    # 识别已知 Intel 混合架构代际；其他 Intel CPU 仍使用自动电源调度，不盲目绑核。
    if ($nm -match '(i[79]-12\d{3}|i5-12600[KF]?|i[579]-1[34]\d{3}|Core\(TM\) Ultra|Core Ultra)') {
        $isHybrid = $true
    }

    # 沿用历史机型 ID，实际模式由本次发行配置决定。
    $oddCount = 0
    if ($nm -match 'i5-1[34]600') {
        $preset = 'intel_6p_odd'
        $oddCount = 6
        $title = 'Intel i5-13600 / 14600 系列'
    }
    elseif ($nm -match 'i[79]-12(700|900)') {
        # 12 代 i7-12700 / i9-12900（含 K/KF/KS）同为 8 大核，走与 13/14 代 i7/i9 相同的奇数线程方案
        $preset = 'intel_12_8p_odd'
        $oddCount = 8
        $title = 'Intel i7-12700 / i9-12900 系列（12 代）'
    }
    elseif ($nm -match 'i[79]-1[34](700|900)') {
        $preset = 'intel_8p_odd'
        $oddCount = 8
        $title = 'Intel i7/i9-13700 / 14700 / 13900 / 14900 系列'
    }

    if ($oddCount -gt 0) {
        try {
            . (Join-Path $PSScriptRoot 'cpu_topology.ps1')
            . (Join-Path $PSScriptRoot 'intel_affinity.ps1')
            $release = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'intel-release.json') -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
            $topo = Get-CpuTopology
            $choices = @(Get-IntelChoices $topo $oddCount $r.threads)
            $choice = @($choices | Where-Object { $_.id -ceq $release.groups.$preset })
            if ($choice.Count -ne 1) { throw '发行方案无效' }
            $active = $choice[0]
            $mask = [int64]$active.mask
            $chk = Test-MaskOnPCores -Mask $mask -Topo $topo
            $r.topoOk = $true
            $r.topoIsHybrid = [bool]$topo.isHybrid
            $r.topoPCores = $oddCount
            $r.topoECores = $topo.cores.Count - $oddCount
            $r.maskOnP = @($chk.onP)
            $r.maskOnE = @($chk.onE)
            $r.intelChoices = $choices
            $r.intelMode = $active.id
            $r.intelRelease = [string]$release.version
            $r.intelLabel = [string]$release.label
            $r.maskVerified = $true
            $r.maskVerifyNote = "已核对 $oddCount 对 P 核线程，选中 $($chk.onP.Count) 个大核线程、$($chk.onE.Count) 个小核线程"
            $bindDesc = "$($active.label) · 勾选 $($active.ids -join ' ')"
            $title = "$title · $($active.label)"
            $affinitySupported = $true
        }
        catch {
            $r.maskVerified = $false
            $r.maskVerifyNote = '未通过验证：' + $_.Exception.Message
            $affinitySupported = $false
            $mask = $allMask
            $bindDesc = '跳过绑核，已有守护不会自动撤销'
        }
    }
    else {
        $preset = 'intel_auto'
        $mask = $allMask
        $bindDesc = "Windows 自动调度（$($r.threads) 线程）"
        $title = 'Intel 自动调度'
    }
}
# 63 线程及以上一律不固定绑核：掩码装不进 int64，硬写会漏掉最高位线程，
# 这类 CPU（Threadripper / EPYC / 双路）本来也不需要绑核，交给 Windows 调度更稳。
if ($maskOverflow) { $affinitySupported = $false }

$r.preset = $preset
$r.presetTitle = $title
$r.suggestMask = $mask
$r.suggestBindDesc = $bindDesc
$r.vendor = $vendor
$r.ccdType = $ccdType
$r.isHybrid = $isHybrid
$r.affinitySupported = $affinitySupported
$r.cpuFamily = if ($vendor -eq 'AMD') { 'AMD Ryzen' } elseif ($vendor -eq 'Intel') { 'Intel Core' } else { 'Unknown' }

# ---------- 显卡 ----------
$gpus = @()
try {
    $gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name.Trim() })
} catch {}
$r.gpus = $gpus
$r.isNvidia = [bool]($gpus -match 'NVIDIA' | Select-Object -First 1)

# ---------- 内存 ----------
try {
    $os = Get-CimInstance Win32_OperatingSystem
    $r.ramGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
    $r.osName = $os.Caption.Trim()
    $r.osBuild = $os.BuildNumber
} catch {}

# ---------- 当前安装状态 ----------
$stateFile = 'C:\ProgramData\OCBro\config.json'
$r.installed = $false
$r.installMask = 0
$r.installTitle = ''
if (Test-Path $stateFile) {
    try {
        $st = Get-Content $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($st.affinityMask -gt 0) {
            $r.installed = $true
            $r.installMask = [int64]$st.affinityMask
            $r.installTitle = $st.presetTitle
            $r.installedRelease = [string]$st.release
            $r.installedNumbers = @(for ($index=0; $index -lt 62; $index++) {
                if (($r.installMask -band ([int64]1 -shl $index)) -ne 0) { $index }
            })
        }
    } catch {}
}

# 守护进程是否在跑（按 pid 文件精确判断）
$r.guardRunning = $false
try {
    $pidFile = 'C:\ProgramData\OCBro\guard.pid'
    if (Test-Path $pidFile) {
        $gp = [int](Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($gp -gt 0) { $r.guardRunning = [bool](Get-Process -Id $gp -ErrorAction SilentlyContinue) }
    }
} catch {}

# 计划任务是否存在
$r.taskExists = $false
try { $r.taskExists = [bool](Get-ScheduledTask -TaskName 'OCBroCoreGuard' -ErrorAction SilentlyContinue) } catch {}

# 游戏是否在运行

$r.pubgHz = @()
try {
    $r.pubgHz = @(Get-CimInstance Win32_VideoController -ErrorAction Stop | Where-Object { $_.CurrentHorizontalResolution -and $_.CurrentRefreshRate -gt 1 } | ForEach-Object { [int]$_.CurrentRefreshRate } | Sort-Object -Unique)
} catch {}
$r.gameRunning = [bool](Get-Process -Name 'TslGame','TslGame_BE','ExecPubg' -ErrorAction SilentlyContinue)
# 读取游戏当前实际亲和性，不将配置文件当作已经生效。
$r.actualNumbers = @()
$r.actualMask = 0
if ($r.gameRunning -and $vendor -eq 'Intel') {
    try {
        $game = Get-Process -Name 'TslGame' -ErrorAction Stop | Select-Object -First 1
        $r.actualMask = $game.ProcessorAffinity.ToInt64()
        $r.actualNumbers = @(for ($k=0; $k -lt 62; $k++) {
            if (($r.actualMask -band ([int64]1 -shl $k)) -ne 0) { $k }
        })
    } catch {}
}
$json = $r | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding $false))
Write-Output 'OK'
