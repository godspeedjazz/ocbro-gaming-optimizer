param(
    [Parameter(Mandatory = $true)][ValidateSet('perf', 'gsync', 'restore', 'backup')][string]$Action,
    [Parameter(Mandatory = $true)][string]$NpiDir,
    [Parameter(Mandatory = $true)][string]$Out
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$base = 'C:\ProgramData\OCBro'
$bakDir = Join-Path $base 'backup\nvdrs'
$drs = 'C:\ProgramData\NVIDIA Corporation\Drs'

$res = [ordered]@{ ok = $false; message = ''; steps = @() }
$steps = New-Object System.Collections.ArrayList
function Log($t, $ok = $true) { [void]$steps.Add([ordered]@{ text = $t; ok = $ok }) }

function Assert-DrsBackup {
    $mark = Join-Path $bakDir '.done'
    if (-not (Test-Path -LiteralPath $mark)) { throw '缺少 NVIDIA 备份完成标记' }
    $hashes = @(Get-Content -LiteralPath $mark -ErrorAction Stop)
    $legacy = $hashes.Count -eq 1 -and $hashes[0] -eq 'ok'
    foreach ($index in 0,1) {
        $file = Join-Path $bakDir "nvdrsdb$index.bin"
        if ((Get-Item -LiteralPath $file -ErrorAction Stop).Length -le 0) { throw "备份为空：$file" }
        if (-not $legacy -and (Get-FileHash -LiteralPath $file -Algorithm SHA256 -ErrorAction Stop).Hash -ne $hashes[$index]) {
            throw "备份校验失败：$file"
        }
    }
    if ($legacy) { Log '旧版显卡备份没有哈希，仅检查了文件是否存在且非空' }
}

function Backup-Drs {
    $mark = Join-Path $bakDir '.done'
    if (Test-Path $mark) { Assert-DrsBackup; return $true }
    if (-not (Test-Path $drs)) { throw '未找到 NVIDIA 配置库' }
    New-Item -ItemType Directory -Path $bakDir -Force -ErrorAction Stop | Out-Null
    $hashes = foreach ($index in 0,1) {
        $name = "nvdrsdb$index.bin"
        $src = Join-Path $drs $name
        $dst = Join-Path $bakDir $name
        if (Test-Path $dst) { throw "存在未完成的备份，请先核查 $bakDir" }
        (Get-FileHash -LiteralPath $src -Algorithm SHA256 -ErrorAction Stop).Hash
    }
    foreach ($index in 0,1) {
        $name = "nvdrsdb$index.bin"
        $dst = Join-Path $bakDir $name
        Copy-Item -LiteralPath (Join-Path $drs $name) -Destination $dst -ErrorAction Stop
        if ((Get-Item $dst -ErrorAction Stop).Length -le 0 -or (Get-FileHash $dst -Algorithm SHA256 -ErrorAction Stop).Hash -ne $hashes[$index]) {
            throw "显卡配置备份不完整：$name"
        }
    }
    $hashes | Set-Content -LiteralPath $mark -Encoding ASCII -ErrorAction Stop
    Assert-DrsBackup
    return $true
}

# 驱动数据库指纹：用来判断 NPI 是否真的把配置写进了驱动，而不是「退出码 0 但什么都没干」
function Get-DrsState {
    $parts = @()
    foreach ($f in @('nvdrsdb0.bin', 'nvdrsdb1.bin')) {
        $p = Join-Path $drs $f
        if (Test-Path $p) {
            try { $parts += "$f=" + (Get-FileHash -Path $p -Algorithm SHA256 -ErrorAction Stop).Hash }
            catch { $parts += "$f=unreadable" }
        }
        else { $parts += "$f=missing" }
    }
    return ($parts -join ';')
}

# 新版 NVIDIA App / 控制面板会在启动时把自己那套设置写回驱动库，
# 把 NPI 导入的全局设置覆盖掉。这里只提示，不擅自结束用户进程。
function Test-NvAppUi {
    $p = Get-Process -ErrorAction SilentlyContinue |
         Where-Object { $_.ProcessName -match '^(NVIDIA App|nvcplui)$' } |
         Select-Object -First 1
    return [bool]$p
}

# 静默导入 .nip 并回读校验。实测 NPI 2.4.0.4 约 0.8 秒返回，退出码 0，
# 且会改写 nvdrsdb0/1.bin；若数据库指纹没变，就说明导入被驱动/NVIDIA App 挡了。
# 注意：不要在这里重启 NVIDIA 服务 —— 实测重启服务会再次改写驱动库，
# 有把刚导入的值冲掉的风险；NVAPI 写入本身就是即时生效的。
function Invoke-NpiImport([string]$NipFile) {
    $before = Get-DrsState
    $p = Start-Process -FilePath $npi -ArgumentList '-silentImport', "`"$NipFile`"" `
         -WorkingDirectory $NpiDir -PassThru -WindowStyle Hidden
    if (-not $p.WaitForExit(30000)) { $p.Kill(); throw '配置导入超时，请关闭 NVIDIA 控制面板后重试' }
    if ($p.ExitCode -ne 0) { throw "配置导入失败，退出码 $($p.ExitCode)" }
    Start-Sleep -Milliseconds 800
    if ((Get-DrsState) -eq $before) {
        throw '驱动数据库没有变化，配置没写进去：请关闭 NVIDIA App / 控制面板后重试，或确认驱动版本是否过新'
    }
}

try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw '需要管理员权限'
    }

    if (-not (Test-Path $base)) { New-Item -ItemType Directory -Path $base -Force | Out-Null }

    $npi = Join-Path $NpiDir 'nvidiaProfileInspector.exe'
    if (-not (Test-Path $npi)) { throw "安装包缺少 NVIDIA Profile Inspector（$npi），请重新下载完整版" }

    $nv = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '*NVIDIA*' }
    if (-not $nv) { throw '未检测到 NVIDIA 显卡，本功能不适用' }
    Log ("检测到显卡：" + ($nv | Select-Object -First 1).Name)

    switch ($Action) {
        'backup' {
            if (Backup-Drs) { Log '已备份当前 NVIDIA 配置库' }
            else { Log '未找到 NVIDIA 配置库，跳过备份' $false }
            $res.ok = $true
            $res.message = '备份完成'
        }

        'perf' {
            [void](Backup-Drs)
            $nip = Join-Path $NpiDir 'ocbro1.nip'
            if (-not (Test-Path $nip)) { throw "缺少配置文件：$nip" }
            Log '已备份原始显卡配置'

            Invoke-NpiImport $nip
            Log '已加载 ocbro1.nip 全局配置（关垂直同步 / 预渲染 1 帧 / 最高性能 / 线程优化开），驱动数据库已确认更新'
            if (Test-NvAppUi) { Log '提示：NVIDIA App / 控制面板正开着，它可能覆盖全局设置；关掉后重开游戏再确认一次' }
            Log '重开吃鸡后生效；部分隐藏项在 N 卡控制面板里不显示，属正常'
            $res.ok = $true
            $res.message = 'N 卡性能优化已应用'
        }

        'gsync' {
            [void](Backup-Drs)
            $nip = Join-Path $NpiDir 'gsync.nip'
            if (-not (Test-Path $nip)) { throw "缺少配置文件：$nip" }
            Invoke-NpiImport $nip
            Log '已加载 gsync.nip，驱动数据库已确认更新'
            if (Test-NvAppUi) { Log '提示：NVIDIA App / 控制面板正开着，它可能覆盖全局设置' }
            Log '重开吃鸡后生效'
            $res.ok = $true
            $res.message = 'G-SYNC 已开启'
        }

        'restore' {
            Assert-DrsBackup
            if (Get-Process -Name 'nvidiaProfileInspector' -ErrorAction SilentlyContinue) { throw '请先退出 NVIDIA Profile Inspector' }
            $running = @(Get-Service -Name 'NVDisplay.ContainerLocalSystem','NvContainerLocalSystem' -ErrorAction SilentlyContinue | Where-Object Status -eq 'Running')
            try {
                foreach ($svc in $running) { Stop-Service -Name $svc.Name -ErrorAction Stop }
                foreach ($name in 'nvdrsdb0.bin','nvdrsdb1.bin') {
                    Copy-Item -LiteralPath (Join-Path $bakDir $name) -Destination (Join-Path $drs $name) -Force -ErrorAction Stop
                }
            } finally {
                foreach ($svc in $running) {
                    try { Start-Service -Name $svc.Name -ErrorAction Stop }
                    catch { Log ("服务未恢复：" + $svc.Name) $false }
                }
            }
            if ($steps | Where-Object { -not $_.ok }) { throw '请检查显卡服务状态' }
            Log '还原后建议重启一次电脑完全生效'
            $res.ok = $true
            $res.message = 'N 卡配置已还原'
        }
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
