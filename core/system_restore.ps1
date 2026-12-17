param([Parameter(Mandatory = $true)][string]$Out)

. (Join-Path $PSScriptRoot 'backup.ps1')
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$base = 'C:\ProgramData\OCBro'
$bakDir = Join-Path $base 'backup'
$origPath = Join-Path $bakDir 'system_original.json'

$res = [ordered]@{ ok = $true; message = ''; steps = @() }
$steps = New-Object System.Collections.ArrayList
function Log($t, $ok = $true) { [void]$steps.Add([ordered]@{ text = $t; ok = $ok }) }

try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw '需要管理员权限'
    }
    $o = [pscustomobject]@{}
    if (Test-Path $origPath) { $o = Read-BackupJson $origPath }
    elseif ((Test-Path (Join-Path $bakDir 'power_plan_original.json')) -or (Test-Path (Join-Path $bakDir 'cpu_policy_original.json'))) {
        Log '仅检测到电源备份，跳过系统设置'
    } else { throw '没有找到系统或电源备份' }
    $regCount = 0
    $svcCount = 0
    $pwrcfgCount = 0

    . (Join-Path $PSScriptRoot 'profiles.ps1')
    $managed = @{}
    $userDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'OCBro\profiles'
    foreach ($key in $profiles.Keys) {
        if (Test-Path -LiteralPath (Join-Path $userDir "$key.managed")) {
            foreach ($entry in $profiles[$key].entries) {
                $managed["HKCU:\$($entry[0])|$($entry[1])"] = $true
            }
        }
    }
    foreach ($p in $o.PSObject.Properties) {
        if ($managed.ContainsKey($p.Name)) { continue }
        $k = $p.Name
        $v = $p.Value

        if ($k -like 'svcstatus|*') { continue }
        if ($k -like 'svcdelayed|*') { continue }   # 延迟启动标记，跟着 svc| 项一起还原，不单独当注册表项处理
        # 电源项（USB 选择性暂停 / PCIe ASPM）：值是对象，不是注册表项。
        # 必须放在下面 *|* 的注册表分支之前拦截，否则会被当成路径去写注册表。
        if ($k -like 'pwrcfg|*') {
            $name = $k.Substring(7)
            try {
                $sch = [string]$v.scheme
                if ($sch) {
                    $map = @{
                        'usbSuspend' = @('2a737441-1930-4402-8d77-b2bebba308a3', '48e6b7a6-50f5-4782-a5d4-53bb8f07e226', 'USB 选择性暂停')
                        'pcieAspm'   = @('501a4d13-42af-4429-9fd1-a8218c268e20', 'ee12f906-d277-404b-b6da-e5fa1a576df5', 'PCIe 链路节能')
                    }
                    if ($map.ContainsKey($name)) {
                        $sub = $map[$name][0]; $guid = $map[$name][1]; $label = $map[$name][2]
                        # 原值读不到就不写，避免把「读不到」当成 0 写回去
                        if ($null -ne $v.ac) { powercfg /setacvalueindex $sch $sub $guid ([int]$v.ac) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                        if ($null -ne $v.dc) { powercfg /setdcvalueindex $sch $sub $guid ([int]$v.dc) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                        $pwrcfgCount++
                        Log ('已恢复「' + $label + '」原值')
                    }
                }
            }
            catch { Log ('恢复 ' + $name + ' 失败：' + $_.Exception.Message) $false }
            continue
        }
        if ($k -like 'svc|*') {
            $svc = $k.Substring(4)
            $st = Get-Service -Name $svc -ErrorAction SilentlyContinue
            if ($st) {
                $key = "HKLM:\SYSTEM\CurrentControlSet\Services\$svc"
                $startMap = @{ 'Automatic' = 2; 'Manual' = 3; 'Disabled' = 4 }
                if ($startMap.ContainsKey([string]$v) -and (Test-Path $key)) {
                    Set-Service -Name $svc -StartupType ([string]$v) -ErrorAction Stop
                    $delayProp = $o.PSObject.Properties["svcdelayed|$svc"]
                    if ($delayProp -and $null -ne $delayProp.Value) {
                        Set-ItemProperty -Path $key -Name 'DelayedAutoStart' -Value ([int]$delayProp.Value) -Type DWord -Force -ErrorAction Stop
                    }
                    $statusKey = "svcstatus|$svc"
                    if ($o.$statusKey -eq 'Running') { Start-Service -Name $svc -ErrorAction Stop }
                    elseif ($o.$statusKey -eq 'Stopped') { Stop-Service -Name $svc -ErrorAction Stop }
                    $svcCount++
                } else { Log ("服务配置不完整：" + $svc) $false }
            } else { Log ("服务不存在：" + $svc) $false }
            continue
        }
        if ($k -eq 'hibernateEnabled') {
            if ($null -ne $v -and [int]$v -eq 1) { powercfg -h on 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
            elseif ($null -ne $v -and [int]$v -eq 0) { powercfg -h off 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
            Log '已恢复休眠原始状态'
            continue
        }

        if ($k -like '*|*') {
            $idx = $k.LastIndexOf('|')
            $path = $k.Substring(0, $idx)
            $name = $k.Substring($idx + 1)
            if ($null -eq $v) {
                if ((Test-Path -LiteralPath $path -ErrorAction Stop) -and ((Get-Item -LiteralPath $path -ErrorAction Stop).GetValueNames() -contains $name)) {
                    Remove-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop
                }
            } else {
                $type = if ($v -is [string]) { 'String' } else { 'DWord' }
                New-ItemProperty -Path $path -Name $name -Value $v -PropertyType $type -Force -ErrorAction Stop | Out-Null
            }
            $regCount++
            continue
        }

        if ($k -eq 'powerScheme' -and $v) {
            powercfg /setactive $v 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' }
            Log '已恢复原电源计划'
        }
    }

    Log "已恢复 $regCount 项注册表设置"
    if ($svcCount -gt 0) { Log "已恢复 $svcCount 个系统服务" }
    if ($pwrcfgCount -gt 0) {
        # 电源项写完要重激活当前方案才落地
        $t = (powercfg /getactivescheme 2>$null) -join "`n"
        if ($t -match '([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})') {
            powercfg /setactive $Matches[1].ToLower() 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' }
        }
        Log "已恢复 $pwrcfgCount 项电源设置（USB/PCIe 节能）"
    }

    # 处理器电源状态（最小/最大状态、睿频、核心停放）：只在备份里确实记录过才还原。
    # v1.4 起这四项不再由软件修改（卓越性能方案自带 100/100/激进/不停放），
    # 若在这里无条件写默认值，会把卓越性能的最小状态从 100 拉回 5，属于还原反而降性能。
    $defs = @(
        @('PROCTHROTTLEMIN', 'powerMin'),
        @('PROCTHROTTLEMAX', 'powerMax'),
        @('PERFBOOSTMODE', 'powerBoost'),
        @('CPMINCORES', 'powerPark')
    )
    $curScheme = $null
    $t = (powercfg /getactivescheme 2>$null) -join "`n"
    if ($t -match '([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})') { $curScheme = $Matches[1].ToLower() }
    $restoredProc = 0
    foreach ($d in $defs) {
        $saved = $o.PSObject.Properties[$d[1]]
        if (-not $saved -or $null -eq $saved.Value -or "$($saved.Value)" -eq '') { continue }
        $ac = [int]$saved.Value
        $dc = $null
        $savedDc = $o.PSObject.Properties[$d[1] + 'DC']
        if ($savedDc -and $null -ne $savedDc.Value -and "$($savedDc.Value)" -ne '') { $dc = [int]$savedDc.Value }
        if ($curScheme) {
            powercfg /setacvalueindex $curScheme SUB_PROCESSOR $d[0] $ac 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' }
            if ($null -ne $dc) {
                powercfg /setdcvalueindex $curScheme SUB_PROCESSOR $d[0] $dc 2>$null | Out-Null
                if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' }
            }
            $restoredProc++
        }
    }
    if ($curScheme -and $restoredProc -gt 0) {
        powercfg /setactive $curScheme 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' }
        Log "已恢复处理器电源状态（$restoredProc 项记录值，仅还原有记录的供电模式）"
    }

    # 恢复 Intel/AMD 异类调度策略与原电源计划
    $policyBak = Join-Path $bakDir 'cpu_policy_original.json'
    if (Test-Path $policyBak) {
        try {
            $po = Read-BackupJson $policyBak
            $scheme = [string]$po.scheme
            if ($scheme) {
                foreach ($entry in @(
                    @('93b8b6dc-0698-4d1c-9ee4-0644e900c85d','schedAC','schedDC'),
                    @('bae08b81-2d5e-4688-ad6a-13243356654b','shortAC','shortDC'),
                    @('7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5','heteroAC','heteroDC')
                )) {
                    $ac = $po.($entry[1]); $dc = $po.($entry[2])
                    if ($null -ne $ac) { powercfg /setacvalueindex $scheme SUB_PROCESSOR $entry[0] ([int]$ac) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                    if ($null -ne $dc) { powercfg /setdcvalueindex $scheme SUB_PROCESSOR $entry[0] ([int]$dc) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                }
                $balanced = '381b4222-f694-41f0-9685-ff5bb260df2e'
                foreach ($entry in @(
                    @('93b8b6dc-0698-4d1c-9ee4-0644e900c85d','balancedSchedAC','balancedSchedDC'),
                    @('bae08b81-2d5e-4688-ad6a-13243356654b','balancedShortAC','balancedShortDC'),
                    @('7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5','balancedHeteroAC','balancedHeteroDC')
                )) {
                    $acB = $po.($entry[1]); $dcB = $po.($entry[2])
                    if ($null -ne $acB) { powercfg /setacvalueindex $balanced SUB_PROCESSOR $entry[0] ([int]$acB) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                    if ($null -ne $dcB) { powercfg /setdcvalueindex $balanced SUB_PROCESSOR $entry[0] ([int]$dcB) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                }
                powercfg /setactive $scheme 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' }
                Log '已恢复原异类调度策略（含生效的异类策略）、平衡计划原值及原活动电源计划'
            }
        } catch { Log ('异类调度策略恢复失败：' + $_.Exception.Message) $false }
    }

    # 恢复第 4 步电源计划（v1.4 结构）：把三项异类策略写回原方案，再切回原方案
    $oldBackupWarn = $false
    $planBak = Join-Path $bakDir 'power_plan_original.json'
    if (Test-Path $planBak) {
        try {
            $pl = Read-BackupJson $planBak
            $origScheme = [string]$pl.scheme
            if (-not $origScheme) { throw '电源备份缺少原方案' }
            if ($origScheme) {
                # 先恢复被优化程序改写的目标方案原值（通常是卓越性能），再切回原活动方案。
                # v1.4.1 新备份包含 targetScheme/target* 字段；旧备份没有时保持兼容。
                $targetScheme = [string]$pl.targetScheme
                if (-not $targetScheme) {
                    # v1.4.0 及更早的备份只记了原活动方案，没记目标方案的三项原值。
                    # applied.scheme 能定位到当年被写入的方案，但原值无从得知；
                    # 拿「当前读到的值」当原值写回去等于没还原，这里只如实提示，不假成功。
                    $legacyScheme = ''
                    try { $legacyScheme = [string]$pl.applied.scheme } catch {}
                    if ($legacyScheme) {
                        $oldBackupWarn = $true
                        Log ('检测到旧版备份：方案 ' + $legacyScheme + ' 的三项原值没有记录，无法精确还原，请在「电源选项 → 高级设置」里手动确认') $false
                    }
                }
                if ($targetScheme) {
                    foreach ($entry in @(
                        @('93b8b6dc-0698-4d1c-9ee4-0644e900c85d','targetSchedAC','targetSchedDC'),
                        @('bae08b81-2d5e-4688-ad6a-13243356654b','targetShortAC','targetShortDC'),
                        @('7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5','targetHeteroAC','targetHeteroDC')
                    )) {
                        $tac = $pl.($entry[1]); $tdc = $pl.($entry[2])
                        if ($null -ne $tac) { powercfg /setacvalueindex $targetScheme SUB_PROCESSOR $entry[0] ([int]$tac) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                        if ($null -ne $tdc) { powercfg /setdcvalueindex $targetScheme SUB_PROCESSOR $entry[0] ([int]$tdc) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                    }
                    Log ('已恢复目标电源方案原值：' + $targetScheme)
                }
                foreach ($entry in @(
                    @('93b8b6dc-0698-4d1c-9ee4-0644e900c85d','schedAC','schedDC'),
                    @('bae08b81-2d5e-4688-ad6a-13243356654b','shortAC','shortDC'),
                    @('7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5','heteroAC','heteroDC')
                )) {
                    $ac = $pl.($entry[1]); $dc = $pl.($entry[2])
                    if ($null -ne $ac) { powercfg /setacvalueindex $origScheme SUB_PROCESSOR $entry[0] ([int]$ac) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                    if ($null -ne $dc) { powercfg /setdcvalueindex $origScheme SUB_PROCESSOR $entry[0] ([int]$dc) 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' } }
                }
                powercfg /setactive $origScheme 2>$null | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'powercfg 执行失败' }
                Log '已恢复原电源方案与三项异类策略原值'
            }
        } catch { Log ('电源计划恢复失败：' + $_.Exception.Message) $false }
    }

    $res.message = '系统设置已还原，建议重启电脑'
    if ($steps | Where-Object { -not $_.ok }) { $res.ok = $false; $res.message = '部分设置未恢复，请查看日志' }
    if ($oldBackupWarn) {
        $res.message += '；旧版备份缺少目标电源方案原值，三项策略需手动确认（见上方日志）'
    }
}
catch {
    $res.ok = $false
    $res.message = $_.Exception.Message
    Log ("失败：" + $_.Exception.Message) $false
}

$res.steps = $steps
[System.IO.File]::WriteAllText($Out, ($res | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
if ($res.ok) { Write-Output 'OK' } else { Write-Output 'FAIL' }
