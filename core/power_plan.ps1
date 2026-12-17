param(
    [Parameter(Mandatory = $true)][ValidateSet('Intel','AMD')][string]$Vendor,
    [Parameter(Mandatory = $true)][ValidateSet('single','dual','unknown')][string]$CcdType,
    [Parameter(Mandatory = $true)][string]$Out
)
. (Join-Path $PSScriptRoot 'backup.ps1')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# ============================================================
# 第 4 步 · 电源计划
#   顺序固定：先切方案 → 再写三项异类策略（三项是存在每个方案里的，先写会被切走）
#   Intel     ：卓越性能 + 生效的异类策略=0 + 短运行线程=高性能处理器(1) + 线程调度=自动(5)
#   AMD 单 CCD：卓越性能 + 生效的异类策略=4 + 短运行线程=所有处理器(0) + 线程调度=所有处理器(0)
#   AMD 双 CCD：平衡     + 同上三个 AMD 值（X3D 双 CCD 只有平衡方案才对）
#   最小/最大处理器状态、睿频模式、核心停放：不写，卓越性能方案自带（实测 100/100/激进/不停放）
# ============================================================

$base    = 'C:\ProgramData\OCBro'
$bakDir  = Join-Path $base 'backup'
$bakFile = Join-Path $bakDir 'power_plan_original.json'

$SCHED  = '93b8b6dc-0698-4d1c-9ee4-0644e900c85d'   # 异类线程调度策略
$SHORT  = 'bae08b81-2d5e-4688-ad6a-13243356654b'   # 异类短运行线程调度策略
$HETERO = '7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5'   # 生效的异类策略

$BALANCED = '381b4222-f694-41f0-9685-ff5bb260df2e'
$HIGH     = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
$ULTRA    = 'e9a42b02-d5df-448d-aa00-03f14749eb61'

$res = [ordered]@{ ok = $false; message = ''; steps = @() }
$steps = New-Object System.Collections.ArrayList
function Log($t, $ok = $true) { [void]$steps.Add([ordered]@{ text = $t; ok = $ok }) }

function Get-ActScheme {
    $t = (powercfg /getactivescheme 2>$null) -join "`n"
    if ($t -match '([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})') { return $Matches[1].ToLower() }
    return $null
}
function Get-SchemeName([string]$guid) {
    $all = (powercfg /list 2>$null) -join "`n"
    if ($all -match ([regex]::Escape($guid) + '[^\r\n]*?\(([^)]+)\)')) { return $Matches[1] }
    return $guid
}
function Test-Scheme([string]$guid) {
    $all = (powercfg /list 2>$null) -join "`n"
    return [bool]($all -match [regex]::Escape($guid))
}
function Get-Pair([string]$scheme, [string]$setting) {
    $q = (powercfg /qh $scheme SUB_PROCESSOR $setting 2>$null) -join "`n"
    $ac = $null; $dc = $null
    # 必须带 A-F：只写 [0-9a-f] 时，遇到大写十六进制（如 0x0000000A）会只匹配到 0x0000000 就截断，
    # 解析出错误值，回读校验就会误报「写入不一致」。
    if ($q -match '(?:当前交流电源设置索引|Current AC Power Setting Index)\s*[:：]\s*(0x[0-9a-fA-F]+)') { $ac = [Convert]::ToInt32($Matches[1], 16) }
    if ($q -match '(?:当前直流电源设置索引|Current DC Power Setting Index)\s*[:：]\s*(0x[0-9a-fA-F]+)') { $dc = [Convert]::ToInt32($Matches[1], 16) }
    $exists = $q -match [regex]::Escape($setting)
    return [pscustomobject]@{ ac = $ac; dc = $dc; exists = $exists }
}
function Set-One([string]$scheme, [string]$setting, [int]$value, [bool]$writeDc) {
    powercfg /setacvalueindex $scheme SUB_PROCESSOR $setting $value 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "写入 $setting 交流值失败（退出码 $LASTEXITCODE）" }
    if ($writeDc) {
        powercfg /setdcvalueindex $scheme SUB_PROCESSOR $setting $value 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "写入 $setting 直流值失败（退出码 $LASTEXITCODE）" }
    }
}
function Get-WriteDcPolicy {
    # Win32_Battery 不能单独代表笔记本：台式机接 UPS/虚拟电池驱动时也可能枚举出电池。
    # 优先按机箱类型判断；只有机箱信息缺失时才回退到电池枚举。
    $laptopTypes = @(8, 9, 10, 11, 12, 14, 18, 21, 30, 31, 32) # Portable/Laptop/Notebook/Tablet 等
    $desktopTypes = @(3, 4, 5, 6, 7, 15, 16, 17, 23)          # Desktop/Tower/MiniTower/Server 等
    try {
        $types = @(Get-CimInstance Win32_SystemEnclosure -ErrorAction Stop |
            ForEach-Object { $_.ChassisTypes } | ForEach-Object { [int]$_ } | Where-Object { $_ -gt 0 })
        if (@($types | Where-Object { $laptopTypes -contains $_ }).Count -gt 0) {
            return [pscustomobject]@{ writeDc = $false; reason = ('检测到便携式机箱类型：' + ($types -join ',')) }
        }
        if (@($types | Where-Object { $desktopTypes -contains $_ }).Count -gt 0) {
            return [pscustomobject]@{ writeDc = $true; reason = ('检测到台式机/工作站机箱类型：' + ($types -join ',')) }
        }
    } catch {}
    try {
        $pcType = [int](Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).PCSystemType
        if ($pcType -in @(2, 8, 9)) {
            return [pscustomobject]@{ writeDc = $false; reason = ('系统类型为移动设备：' + $pcType) }
        }
        if ($pcType -in @(1, 3, 4, 5, 6, 7)) {
            return [pscustomobject]@{ writeDc = $true; reason = ('系统类型为台式机/工作站：' + $pcType) }
        }
    } catch {}
    $hasBattery = [bool](Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue)
    return [pscustomobject]@{ writeDc = (-not $hasBattery); reason = $(if ($hasBattery) { '机箱类型未知且枚举到电池，按移动设备保守处理' } else { '机箱类型未知且未枚举到电池，按台式机处理' }) }
}
function Get-OverlayAc {
    $k = 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes'
    if (-not (Test-Path $k)) { return $null }
    return (Get-ItemProperty -Path $k -Name 'ActiveOverlayAcPowerScheme' -ErrorAction SilentlyContinue).ActiveOverlayAcPowerScheme
}

try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw '需要管理员权限'
    }
    New-Item -ItemType Directory -Path $bakDir -Force | Out-Null

    $powerSourcePolicy = Get-WriteDcPolicy
    $writeDc = [bool]$powerSourcePolicy.writeDc
    Log ('电源参数写入范围：' + $powerSourcePolicy.reason + $(if ($writeDc) { '；交流/直流均写入并校验' } else { '；仅写交流，保留电池供电策略' }))

    # ---------- 1. 备份原方案与三项原值（只备份第一次） ----------
    $orig = $null
    if (Test-Path $bakFile) {
        $orig = Read-BackupJson $bakFile
        if (-not $orig.scheme) { throw '电源备份缺少原方案，已停止' }
    }
    if (-not $orig) {
        $cur0 = Get-ActScheme
        if (-not $cur0) { throw '无法读取当前电源方案，未做任何修改' }
        $o = [ordered]@{ scheme = $cur0 }
        foreach ($m in @(@('sched', $SCHED), @('short', $SHORT), @('hetero', $HETERO))) {
            $p = Get-Pair $cur0 $m[1]
            $o[$m[0] + 'AC'] = $p.ac
            $o[$m[0] + 'DC'] = $p.dc
        }
        Write-BackupJson $bakFile $o
        Log ('已备份原电源方案「' + (Get-SchemeName $cur0) + '」及三项异类策略原值')
    }
    else {
        Log '检测到已有电源计划备份，本次不覆盖（保证能还原到最初状态）'
    }

    # ---------- 2. 决定目标方案 ----------
    $dualCcd = ($Vendor -eq 'AMD' -and $CcdType -eq 'dual')
    $wanted = if ($dualCcd) { $BALANCED } else { $ULTRA }
    $targetLabel = if ($dualCcd) { '平衡' } else { '卓越性能' }

    $originalWanted = $wanted
    if (-not (Test-Scheme $wanted)) {
        # powercfg -duplicatescheme 每次都生成全新 GUID。若每次重新复制，
        # 默认没有「卓越性能」的客户机点几次就攒下几个同名方案，
        # 备份里的 targetScheme 也永远对不上。把自建副本记进备份，下次直接复用。
        $reused = $false
        if (Test-Path $bakFile) {
            try {
                $prev = Get-Content $bakFile -Raw -Encoding UTF8 | ConvertFrom-Json
                $prevFor = [string]$prev.createdFor
                $prevScheme = [string]$prev.createdScheme
                if ($prevFor -eq $originalWanted -and $prevScheme -and (Test-Scheme $prevScheme)) {
                    $wanted = $prevScheme
                    $reused = $true
                    Log '复用上次创建的电源方案，未新建副本'
                }
            } catch {}
        }
        if (-not $reused) {
            $dup = (powercfg -duplicatescheme $originalWanted 2>$null) -join ' '
            if ($dup -match '([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})') {
                $wanted = $Matches[1].ToLower()
                try {
                    $meta = Get-Content $bakFile -Raw -Encoding UTF8 | ConvertFrom-Json
                    $meta | Add-Member -NotePropertyName createdFor -NotePropertyValue $originalWanted -Force
                    $meta | Add-Member -NotePropertyName createdScheme -NotePropertyValue $wanted -Force
                    Write-BackupJson $bakFile $meta
                } catch { throw }
                Log ('本机没有「' + $targetLabel + '」方案，已创建副本并记录 GUID，后续复用')
            }
            else {
                if (-not $dualCcd) {
                    if (Test-Scheme $HIGH) {
                        $wanted = $HIGH; $targetLabel = '高性能'
                        Log '本机不支持「卓越性能」，退回「高性能」方案' $false
                    }
                    else {
                        $wanted = $BALANCED; $targetLabel = '平衡'
                        Log '本机既无「卓越性能」也无「高性能」，退回「平衡」方案' $false
                    }
                }
                else {
                    $wanted = $BALANCED; $targetLabel = '平衡'
                    Log '本机没有「平衡」方案，退回当前方案，仅写入三项策略' $false
                }
            }
        }
    }

    # ---------- 2.5 备份目标方案原值 ----------
    # 仅备份当前活动方案是不够的：从「平衡」切到「卓越性能」时，真正被修改的是目标方案。
    # 必须在写入目标值之前，把目标方案的三项 AC/DC 原值一并保存，供完整还原。
    $planBackup = Get-Content $bakFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $planBackup.PSObject.Properties['targetScheme']) {
        $targetBackup = [ordered]@{ targetScheme = $wanted }
        foreach ($m in @(@('targetSched', $SCHED), @('targetShort', $SHORT), @('targetHetero', $HETERO))) {
            $pair = Get-Pair $wanted $m[1]
            if ($null -eq $pair.ac -or ($writeDc -and $null -eq $pair.dc)) { throw '无法读取目标方案原值，已停止' }
            $targetBackup[$m[0] + 'AC'] = $pair.ac
            $targetBackup[$m[0] + 'DC'] = $pair.dc
        }
        foreach ($key in $targetBackup.Keys) {
            $planBackup | Add-Member -NotePropertyName $key -NotePropertyValue $targetBackup[$key] -Force
        }
        Write-BackupJson $bakFile $planBackup
        Log ('已备份目标电源方案「' + (Get-SchemeName $wanted) + '」的三项异类策略原值')
    }
    elseif ([string]$planBackup.targetScheme -ne [string]$wanted) {
        throw '目标电源方案与备份不一致，未切换或写入策略'
    }
    else {
        Log '目标电源方案原值备份已存在，本次不覆盖'
    }

    foreach ($field in 'targetSched','targetShort','targetHetero') {
        if ($null -eq $planBackup.($field + 'AC') -or ($writeDc -and $null -eq $planBackup.($field + 'DC'))) {
            throw "目标方案缺少 $field 原值，已停止"
        }
    }

    # ---------- 3. 先切方案 ----------
    $cur = Get-ActScheme
    if (-not $cur) { throw '无法读取当前电源方案' }
    if ($cur -ne $wanted) {
        powercfg /setactive $wanted 2>$null | Out-Null
        Start-Sleep -Milliseconds 400
        if ((Get-ActScheme) -ne $wanted) {
            # 再试一次，有些机器第一次切换会被电源服务吞掉
            powercfg /setactive $wanted 2>$null | Out-Null
            Start-Sleep -Milliseconds 600
        }
        if ((Get-ActScheme) -eq $wanted) {
            Log ('电源方案已切换：' + (Get-SchemeName $wanted))
        }
        else {
            throw ('「' + $targetLabel + '」方案没能切过去（可能被系统「电源模式/节能模式」锁住），请到 设置 → 系统 → 电源和电池 手动选择「最佳性能」后重试')
        }
    }
    else {
        Log ('当前已是「' + (Get-SchemeName $wanted) + '」方案，无需切换')
    }

    $apply = Get-ActScheme
    if ($apply -ne $wanted) { throw '活动方案与目标不符，停止写入' }

    # ---------- 4. 写三项策略 ----------
    if ($Vendor -eq 'Intel') {
        $wantSched = 5; $wantShort = 1; $wantHetero = 0
        $descSched = '自动(5)'; $descShort = '高性能处理器(1)'; $descHetero = '0'
    }
    else {
        $wantSched = 0; $wantShort = 0; $wantHetero = 4
        $descSched = '所有处理器(0)'; $descShort = '所有处理器(0)'; $descHetero = '4（首选高效处理器）'
    }

    # 老平台（无大小核、老版本 Windows）可能根本没有这几项设置，先探测再决定写不写
    $supSched  = (Get-Pair $apply $SCHED).exists
    $supShort  = (Get-Pair $apply $SHORT).exists
    $supHetero = (Get-Pair $apply $HETERO).exists
    $anySupported = ($supSched -or $supShort -or $supHetero)

    if ($anySupported) {
        if ($supSched) { Set-One $apply $SCHED $wantSched $writeDc; Log ('异类线程调度策略 = ' + $descSched) }
        else { Log '本机电源方案不提供「异类线程调度策略」，该项跳过' $false }
        if ($supShort) { Set-One $apply $SHORT $wantShort $writeDc; Log ('异类短运行线程调度策略 = ' + $descShort) }
        else { Log '本机电源方案不提供「异类短运行线程调度策略」，该项跳过' $false }
        if ($supHetero) {
            Set-One $apply $HETERO $wantHetero $writeDc
            Log ('生效的异类策略 = ' + $descHetero + '（' + $(if ($Vendor -eq 'Intel') { 'Intel 大小核' } else { 'AMD' }) + '）')
        }
        else { Log '本机电源方案不提供「生效的异类策略」，该项跳过' $false }
    }
    else {
        Log '本机电源方案没有异类调度相关设置（非大小核平台或系统版本过旧），只切换电源方案，不改策略'
    }
    powercfg /setactive $apply 2>$null | Out-Null
    Start-Sleep -Milliseconds 500

    # ---------- 5. 回读校验 ----------
    $bad = @()
    $checks = @(
        @{ guid = $SCHED;  val = $wantSched;  name = '异类线程调度策略';       skip = (-not $supSched) },
        @{ guid = $SHORT;  val = $wantShort;  name = '异类短运行线程调度策略'; skip = (-not $supShort) },
        @{ guid = $HETERO; val = $wantHetero; name = '生效的异类策略';         skip = (-not $supHetero) }
    )
    foreach ($c in $checks) {
        if ($c.skip) { continue }
        $now = Get-Pair $apply $c.guid
        if ($null -eq $now.ac) { $bad += ($c.name + '（交流值读不到）'); continue }
        if ([int]$now.ac -ne [int]$c.val) {
            $bad += ('{0}（期望交流={1}，实际={2}）' -f $c.name, $c.val, $now.ac)
            continue
        }
        if (-not $writeDc) {
            Log ('{0}：交流={1} 已确认（笔记本用电池保持原策略）' -f $c.name, $now.ac)
        }
        elseif ($null -eq $now.dc) {
            Log ('{0}：交流={1} 已确认（直流值本机不可读）' -f $c.name, $now.ac)
        }
        elseif ([int]$now.dc -ne [int]$c.val) {
            $bad += ('{0}（期望直流={1}，实际={2}）' -f $c.name, $c.val, $now.dc)
        }
        else {
            Log ('{0}：交流={1} 直流={2} 回读一致' -f $c.name, $now.ac, $now.dc)
        }
    }
    if ($bad.Count -gt 0) {
        throw ('三项策略写入后回读不一致：' + ($bad -join '；'))
    }
    Log ('电源计划第 4 步完成（方案：' + (Get-SchemeName $apply) + '）')

    # ---------- 6. 记下生效值，供还原与自检 ----------
    if (Test-Path $bakFile) {
        try {
            $j = Get-Content $bakFile -Raw -Encoding UTF8 | ConvertFrom-Json
            $ap = [ordered]@{
                sched   = $wantSched
                shortv  = $wantShort
                hetero  = $wantHetero
                dc      = $writeDc
                scheme  = $apply
                vendor  = $Vendor
                ccd     = $CcdType
            }
            $j | Add-Member -NotePropertyName applied -NotePropertyValue $ap -Force
            Write-BackupJson $bakFile $j
        }
        catch {}
    }

    # ---------- 7. 节能模式提示 ----------
    $ov = Get-OverlayAc
    if ($ov) {
        $ov = ([string]$ov).Trim().TrimStart('{').TrimEnd('}').ToLower()
        if ($ov -eq '961cc777-2547-4f9d-8174-7d86181b8a7a') {
            Log '注意：系统「电源模式」当前是最佳能效/节能，会压制上面的设置。到 设置 → 系统 → 电源和电池 改成「最佳性能」' $false
        }
    }

    $res.ok = $true
    $res.message = '电源计划已切换到「' + (Get-SchemeName $apply) + '」，三项异类策略已写入并回读确认'
}
catch {
    $res.ok = $false
    $res.message = $_.Exception.Message
    Log ('失败：' + $_.Exception.Message) $false
}

$res.steps = $steps
[IO.File]::WriteAllText($Out, ($res | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding $false))
if ($res.ok) { 'OK' } else { 'FAIL' }
