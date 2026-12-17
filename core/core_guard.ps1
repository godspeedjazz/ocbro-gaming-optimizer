# OCBro 核心调度守护进程
# 由计划任务在登录时自动启动，常驻后台，PUBG 一启动就把进程绑到指定核心
$ErrorActionPreference = 'SilentlyContinue'

$base = 'C:\ProgramData\OCBro'
$cfgFile = Join-Path $base 'config.json'
$logFile = Join-Path $base 'guard.log'
$lockFile = Join-Path $base 'guard.lock'
$pidFile = Join-Path $base 'guard.pid'

# 单实例：独占打开锁文件，第二个实例会失败直接退出
$lock = $null
try {
    $lock = [System.IO.File]::Open($lockFile, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
}
catch {
    exit
}

# 记录自己的 PID，卸载时据此精确结束
try { [System.IO.File]::WriteAllText($pidFile, [string]$PID) } catch {}

# 目标游戏进程名（PUBG 本体 / 国服 / 训练场）
$targets = @('TslGame', 'TslGame_BE')

function Write-Log($msg) {
    try {
        $line = (Get-Date).ToString('MM-dd HH:mm:ss') + '  ' + $msg
        Add-Content -Path $logFile -Value $line -Encoding UTF8
        # 日志超过 200KB 就截断，避免无限增长
        if ((Get-Item $logFile).Length -gt 204800) { Set-Content -Path $logFile -Value ($line) -Encoding UTF8 }
    } catch {}
}

$mask = 0
$priority = 'High'
$lastCfgWrite = $null

Write-Log "守护启动 pid=$PID"

while ($true) {
    # 配置被改过就重新读；没变就不读（原来每 1.5 秒读一次文件 + 解析 JSON，纯属浪费）
    try {
        if (Test-Path $cfgFile) {
            $w = (Get-Item $cfgFile).LastWriteTimeUtc
            if ($w -ne $lastCfgWrite) {
                $cfg = Get-Content $cfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
                $mask = [int64]$cfg.affinityMask
                if ($cfg.priority) { $priority = [string]$cfg.priority }
                $lastCfgWrite = $w
                Write-Log ("配置已加载 掩码=" + $mask + " 优先级=" + $priority)
            }
        }
        else {
            # 配置不存在 = 用户已经卸载/还原。此时必须退出，否则会一直拿旧掩码绑核，
            # 表现就是「明明点了还原，游戏还是被绑在几个核上」。
            Write-Log '配置文件不存在，守护进程退出'
            break
        }
    } catch {}

    if ($mask -le 0) { Start-Sleep -Seconds 3; continue }

    $procs = @(Get-Process -Name $targets -ErrorAction SilentlyContinue)
    foreach ($p in $procs) {
        $t = $p.ProcessName
        try {
            $p.Refresh()
            $cur = [int64]$p.ProcessorAffinity
            $needAff = ($cur -ne $mask)
            $needPri = ($priority -ne 'Normal' -and $p.PriorityClass -ne $priority)

            if ($needAff) {
                $p.ProcessorAffinity = [IntPtr]$mask
                Write-Log ("绑定 " + $t + " pid=" + $p.Id + " 掩码 " + $mask)
            }
            if ($needPri) {
                try { $p.PriorityClass = $priority } catch {}
            }
        }
        catch {}
    }

    if ($procs.Count) { Start-Sleep -Milliseconds 1500 } else { Start-Sleep -Seconds 3 }
}

# 正常退出（配置被删）时把 pid 文件清掉，避免界面按残留 pid 误判「守护还在跑」
try {
    if (Test-Path $pidFile) {
        $cur = [int](Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($cur -eq $PID) { Remove-Item $pidFile -Force -ErrorAction SilentlyContinue }
    }
} catch {}
try { if ($lock) { $lock.Close() } } catch {}
