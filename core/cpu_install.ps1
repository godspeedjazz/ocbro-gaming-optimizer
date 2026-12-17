param(
    [Parameter(Mandatory = $true)][int64]$Mask,
    [string]$Title = '',
    [ValidateSet('odd','range','even','excludeOdd')][string]$IntelMode,
    [string]$Release = '',
    [string]$Priority = 'High',
    [switch]$SkipAdvanced,
    [Parameter(Mandatory = $true)][string]$Out
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$base = 'C:\ProgramData\OCBro'
$stateFile = Join-Path $base 'config.json'
$backupDir = Join-Path $base 'backup'
$guardFile = Join-Path $base 'core_guard.ps1'
$srcGuard = Join-Path $PSScriptRoot 'core_guard.ps1'

$res = [ordered]@{ ok = $false; message = ''; steps = @() }
$steps = New-Object System.Collections.ArrayList

function Log($t, $ok = $true) { [void]$steps.Add([ordered]@{ text = $t; ok = $ok }) }

try {
    # ---------- 0. 管理员检查 ----------
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw '需要管理员权限，请右键以管理员身份运行本软件'
    }

    # 对安装请求再次读实际拓扑，只有明确的 excludeOdd 模式可包含 E 核。
    if (Get-Process -Name 'TslGame','TslGame_BE','ExecPubg' -ErrorAction SilentlyContinue) { throw '请退出 PUBG 后再更改方案' }
    try {
        . (Join-Path $PSScriptRoot 'cpu_topology.ps1')
        $topo = Get-CpuTopology
        if (-not $topo.ok) { throw $topo.error }
        if ($IntelMode) {
            . (Join-Path $PSScriptRoot 'intel_affinity.ps1')
            $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
            $pc = if ($cpu.Name -match 'i5-1[34]600') {6} elseif ($cpu.Name -match 'i[79]-1[234](700|900)') {8} else {0}
            $valid = @(Get-IntelChoices $topo $pc $cpu.NumberOfLogicalProcessors | Where-Object { $_.id -ceq $IntelMode -and $_.mask -eq $Mask })
            if ($valid.Count -ne 1) { throw '所选方案与硬件不符' }
        }
        $chk = Test-MaskOnPCores -Mask $Mask -Topo $topo
        if (-not $chk.ok -and $IntelMode -ne 'excludeOdd') { throw $chk.reason }
        Log ('已核对勾选编号：' + ((Get-MaskNumbers $Mask) -join ' '))
    }
    catch { throw ('已拒绝安装：' + $_.Exception.Message) }

    if (-not (Test-Path $base)) { New-Item -ItemType Directory -Path $base -Force | Out-Null }
    # 只部署游戏调度，保留旧版 cpu_original.json 供还原。
    # ---------- 2. 写配置 ----------
    $cfg = [ordered]@{
        affinityMask = $Mask
        mode         = $IntelMode
        release      = $Release
        presetTitle  = $Title
        priority     = $Priority
        advanced     = (-not $SkipAdvanced)
        installedAt  = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    }
    . (Join-Path $PSScriptRoot 'backup.ps1')
    if (-not (Test-Path $srcGuard)) { throw '缺少守护脚本' }
    Write-BackupJson $stateFile $cfg
    Log "已写入调度配置：绑定掩码 $Mask ($Title)"

    # ---------- 3. 部署守护脚本 ----------
    if (-not (Test-Path $srcGuard)) { throw "缺少守护脚本：$srcGuard" }
    Copy-Item $srcGuard $guardFile -Force
    Log '守护脚本已部署到 C:\ProgramData\OCBro'

    Log '保留 Windows 全局时间片、核心停放和电源节流设置'

    # ---------- 5. 计划任务 ----------
    $arg = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $guardFile + '"'
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    $set.ExecutionTimeLimit = 'PT0S'
    $set.MultipleInstances = 'IgnoreNew'
    $prin = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
    Register-ScheduledTask -TaskName 'OCBroCoreGuard' -Action $action -Trigger $trigger -Settings $set -Principal $prin -Force | Out-Null
    Log '已创建开机自启守护任务（OCBroCoreGuard）'

    # ---------- 6. 启动守护 ----------
    $guardPidFile = Join-Path $base 'guard.pid'
    # 仅停止本工具的计划任务，不依据可能复用的 PID 终止进程。
    Stop-ScheduledTask -TaskName 'OCBroCoreGuard' -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $guardPidFile -Force -ErrorAction SilentlyContinue
    Start-ScheduledTask -TaskName 'OCBroCoreGuard'

    # 等守护进程真正起来（最多 8 秒）
    $deadline = (Get-Date).AddSeconds(8)
    $guardAlive = $false
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 400
        if (Test-Path $guardPidFile) {
            $np = 0
            try { $np = [int](Get-Content $guardPidFile -ErrorAction SilentlyContinue | Select-Object -First 1) } catch {}
            if ($np -gt 0 -and (Get-Process -Id $np -ErrorAction SilentlyContinue)) { $guardAlive = $true; break }
        }
    }
    if ($guardAlive) { Log '核心调度守护已启动（后台常驻）' }
    else { throw '8 秒内未确认守护启动，请检查计划任务' }

    # 仅在游戏退出时安装，守护在下次游戏启动时应用。
    Log '下次启动 PUBG 时应用所选编号'
    $res.ok = $true
    $res.message = '安装完成'
}
catch {
    $res.ok = $false
    $res.message = $_.Exception.Message
    Log ("失败：" + $_.Exception.Message) $false
}

$res.steps = $steps
$json = $res | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding $false))
if ($res.ok) { Write-Output 'OK' } else { Write-Output 'FAIL' }
