param(
    [Parameter(Mandatory = $true)][string]$Items,
    [Parameter(Mandatory = $true)][string]$Out
)

. (Join-Path $PSScriptRoot 'backup.ps1')
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$base = 'C:\ProgramData\OCBro'
$bakDir = Join-Path $base 'backup'
$origPath = Join-Path $bakDir 'system_original.json'

if (-not (Test-Path $bakDir)) { New-Item -ItemType Directory -Path $bakDir -Force | Out-Null }

$res = [ordered]@{ ok = $true; message = ''; steps = @() }
$steps = New-Object System.Collections.ArrayList
function Log($t, $ok = $true) { [void]$steps.Add([ordered]@{ text = $t; ok = $ok }) }

# ---------- 原始状态记录 ----------
$orig = @{}
function Save-Orig([string]$k, $v) {
    if ($orig.ContainsKey($k)) { return }
    $orig[$k] = $v
    try { Write-BackupJson $origPath $orig }
    catch { $orig.Remove($k); throw }
}
function RegSet([string]$path, [string]$name, $value, [string]$type = 'DWord') {
    try {
        $exists = Test-Path -LiteralPath $path -ErrorAction Stop
        $old = $null
        if ($exists) {
            $reg = Get-Item -LiteralPath $path -ErrorAction Stop
            if ($reg.GetValueNames() -contains $name) {
                if ([string]$reg.GetValueKind($name) -ne $type) { throw "注册表类型不匹配：$name" }
                $old = $reg.GetValue($name)
            }
        }
        Save-Orig "$path|$name" $old
        if (-not $exists) { New-Item -Path $path -Force -ErrorAction Stop | Out-Null }
        New-ItemProperty -Path $path -Name $name -Value $value -PropertyType $type -Force -ErrorAction Stop | Out-Null
        return $true
    }
    catch { throw "保存或写入 $name 失败：$($_.Exception.Message)" }
}
function SvcOff([string]$svc) {
    try {
        $s = Get-Service -Name $svc -ErrorAction SilentlyContinue
        if (-not $s) { Log ("找不到服务，已跳过：" + $svc) $false; return $false }
        Save-Orig "svc|$svc" ([string]$s.StartType)
        Save-Orig "svcstatus|$svc" ([string]$s.Status)
        # 「自动（延迟启动）」在注册表里是 Start=2 + DelayedAutoStart=1 两个值。
        # Get-Service 的 StartType 只看得到 Automatic，不记这个标记的话，还原时会把延迟启动
        # 还原成立即启动 —— 对一个优化工具来说这是反效果（开机反而变慢）。
        $key = "HKLM:\SYSTEM\CurrentControlSet\Services\$svc"
        if (Test-Path $key) {
            $d = (Get-ItemProperty -Path $key -Name 'DelayedAutoStart' -ErrorAction SilentlyContinue).DelayedAutoStart
            Save-Orig "svcdelayed|$svc" $(if ($null -eq $d) { 0 } else { [int]$d })
        }
        Stop-Service -Name $svc -ErrorAction Stop
        Set-Service -Name $svc -StartupType Disabled -ErrorAction Stop
        return $true
    }
    catch { throw }
}

try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw '需要管理员权限'
    }

    if (Test-Path -LiteralPath $origPath -ErrorAction Stop) {
        $loaded = Read-BackupJson $origPath
        foreach ($p in $loaded.PSObject.Properties) { $orig[$p.Name] = $p.Value }
    }
    $list = $Items -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ }

    foreach ($item in $list) {
        switch ($item) {

            'telemetry' {
                $diag = SvcOff 'DiagTrack'
                $push = SvcOff 'dmwappushservice'
                [void](RegSet 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection' 'AllowTelemetry' 0)
                [void](RegSet 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\DataCollection' 'AllowTelemetry' 0)
                if ($diag -and $push) { Log '已写入诊断遥测策略' }
            }

            'hibernate' {
                $hKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\Power'
                $hVal = (Get-ItemProperty -Path $hKey -Name 'HibernateEnabled' -ErrorAction SilentlyContinue).HibernateEnabled
                if ($null -eq $hVal) { throw '无法读取休眠原值，未修改' }
                Save-Orig 'hibernateEnabled' $hVal
                powercfg -h off 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' }
                Log '休眠已关闭（原状态已备份）'
            }

            'faststartup' {
                # 快速启动（Fast Startup / Hiberboot）会把上次关机那一刻的内核会话存进 hiberfil，
                # 开机时恢复的是旧快照：驱动、电源策略、部分服务状态都可能停在改动之前，
                # 表现就是「改完设置不生效」「进游戏偶发卡顿」。这一项对应的就是控制面板
                # 「关闭快速启动」那个勾，写 HiberbootEnabled=0 即可；原值交给 RegSet 记录，随时能还原。
                $fsKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power'
                $fsCur = (Get-ItemProperty -Path $fsKey -Name 'HiberbootEnabled' -ErrorAction SilentlyContinue).HiberbootEnabled
                if ($null -eq $fsCur) {
                    Log '本机没有快速启动项（注册表无 HiberbootEnabled），无需处理'
                }
                elseif ([int]$fsCur -eq 0) {
                    Log '快速启动本来就是关闭的，无需改动'
                }
                elseif (RegSet $fsKey 'HiberbootEnabled' 0) {
                    # 回读确认：写完不等于生效，被策略顶回去要说清楚，别假成功
                    $fsNow = (Get-ItemProperty -Path $fsKey -Name 'HiberbootEnabled' -ErrorAction SilentlyContinue).HiberbootEnabled
                    if ($null -ne $fsNow -and [int]$fsNow -eq 0) {
                        Log '快速启动已关闭（下次开机是全新内核状态，驱动 / 电源改动立即生效）'
                    }
                    else {
                        Log '快速启动没关掉：注册表被策略顶回去了，请到 控制面板 → 电源选项 → 选择电源按钮的功能 里手动取消勾选' $false
                    }
                }
                else {
                    Log '快速启动关闭失败：写注册表出错，请确认以管理员身份运行' $false
                }
            }

            'sysmain' {
                if (SvcOff 'SysMain') { Log 'SysMain 已关闭' }
            }

            'fso' {
                [void](RegSet 'HKCU:\System\GameConfigStore' 'GameDVR_FSEBehaviorMode' 2)
                [void](RegSet 'HKCU:\System\GameConfigStore' 'GameDVR_HonorUserFSEBehaviorMode' 1)
                [void](RegSet 'HKCU:\System\GameConfigStore' 'GameDVR_DXGIHonorFSEWindowsCompatible' 1)
                Log '全屏优化已关闭（减少部分游戏卡顿）'
            }

            'nagle' {
                $ifRoot = 'HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces'
                $n = 0
                Get-ChildItem $ifRoot -ErrorAction SilentlyContinue | ForEach-Object {
                    $p = $_.PSPath
                    if (RegSet $p 'TcpAckFrequency' 1) { }
                    if (RegSet $p 'TCPNoDelay' 1) { }
                    if (RegSet $p 'TcpDelAckTicks' 0) { }
                    $n++
                }
                Log "Nagle 算法已关闭（$n 个网络接口，仅影响 TCP）"
            }

            # 电源计划已独立为第 4 步（core/power_plan.ps1）：先切方案再写异类策略。
            # 这里保留键名只为兼容旧前端，实际不再改动任何电源设置，避免两处逻辑互相覆盖。
            'power' {
                Log '电源计划已移到第 4 步：请用「一键优化」或电源计划区域单独执行' $false
            }

            default { Log "未知项目：$item" $false }
        }
    }

    if ($steps | Where-Object { -not $_.ok }) { $res.ok = $false; $res.message = '部分系统项目未完成，请查看日志' }
    else { $res.message = '系统优化完成' }
}
catch {
    $res.ok = $false
    $res.message = $_.Exception.Message
    Log ("失败：" + $_.Exception.Message) $false
}

$res.steps = $steps
[System.IO.File]::WriteAllText($Out, ($res | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
if ($res.ok) { Write-Output 'OK' } else { Write-Output 'FAIL' }
