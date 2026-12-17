param([Parameter(Mandatory = $true)][string]$Out)

. (Join-Path $PSScriptRoot 'backup.ps1')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$base = 'C:\ProgramData\OCBro'
$stateFile = Join-Path $base 'config.json'
$backupDir = Join-Path $base 'backup'
$origFile = Join-Path $backupDir 'cpu_original.json'

$res = [ordered]@{ ok = $false; message = ''; steps = @() }
$steps = New-Object System.Collections.ArrayList
function Log($t, $ok = $true) { [void]$steps.Add([ordered]@{ text = $t; ok = $ok }) }

try {
    # 1. 删除计划任务
    $task = Get-ScheduledTask -TaskName 'OCBroCoreGuard' -ErrorAction SilentlyContinue
    if ($task) {
        Stop-ScheduledTask -TaskName 'OCBroCoreGuard' -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName 'OCBroCoreGuard' -Confirm:$false
        Log '已删除开机自启任务'
    }
    else { Log '未发现自启任务' }

    # 配置消失时旧守护会自行退出，不能凭残留 PID 杀进程。
    if (Test-Path $stateFile) {
        Remove-Item -LiteralPath $stateFile -Force -ErrorAction Stop
        Log '已取消核心绑定配置，正在运行的游戏请退出后重开'
    }

    # 3. 恢复注册表
    if (Test-Path $origFile) {
        $o = Read-BackupJson $origFile
        if (-not $o.PSObject.Properties['ptOff'] -or -not $o.PSObject.Properties['w32ps']) { throw '旧版 CPU 备份不完整' }
        if ($null -ne $o.ptOff) {
            Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling' -Name 'PowerThrottlingOff' -Value $o.ptOff -Type DWord -Force
        }
        else {
            Remove-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling' -Name 'PowerThrottlingOff' -ErrorAction SilentlyContinue
        }
        if ($null -ne $o.w32ps) {
            Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\PriorityControl' -Name 'Win32PrioritySeparation' -Value $o.w32ps -Type DWord -Force
        }
        Log '已恢复 CPU 调度相关注册表'

        # 旧版只保存了原方案的 AC，绝不猜测 DC 或改写当前其他方案。
        if ($null -ne $o.cpmin -and [string]$o.scheme -match '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$') {
            powercfg /setacvalueindex $o.scheme SUB_PROCESSOR CPMINCORES ([int]$o.cpmin) 2>$null | Out-Null
            if ($LASTEXITCODE -ne 0) { throw '恢复原方案核心停放失败' }
            Log '已恢复原方案的交流核心停放值'
        }
        Log '旧版备份缺少完整核心停放数据，请核对电池及交流设置' $false
        $res.message = '已撤销守护，旧版核心停放设置需人工核对'
    }

    if (-not $res.message) { $res.ok = $true; $res.message = '已撤销守护，重开游戏后生效' }
}
catch {
    $res.ok = $false
    $res.message = $_.Exception.Message
    Log ("失败：" + $_.Exception.Message) $false
}

$res.steps = $steps
[System.IO.File]::WriteAllText($Out, ($res | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
if ($res.ok) { Write-Output 'OK' } else { Write-Output 'FAIL' }
