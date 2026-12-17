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
$r.vendor = 'Unknown'
$r.ccdType = 'unknown'
$r.isHybrid = $false
if ($nm -match 'AMD' -or $cpu.Manufacturer -eq 'AuthenticAMD') {
    $r.vendor = 'AMD'
    if ($nm -match 'Ryzen 9.*(7900|7950|9900|9950)') { $r.ccdType = 'dual' }
    elseif ($nm -match 'Ryzen [357] ') { $r.ccdType = 'single' }
} elseif ($nm -match 'Intel' -or $cpu.Manufacturer -eq 'GenuineIntel') {
    $r.vendor = 'Intel'
    $r.isHybrid = $nm -match '(i[79]-12\d{3}|i5-12600[KF]?|i[579]-1[34]\d{3}|Core\(TM\) Ultra|Core Ultra)'
}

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

$r.legacyGuard = $false
try {
    $r.legacyGuard = [bool](Get-ScheduledTask -TaskPath '\' -TaskName 'OCBroCoreGuard' -ErrorAction SilentlyContinue)
} catch {}
# 游戏是否在运行

$r.pubgHz = @()
try {
    $r.pubgHz = @(Get-CimInstance Win32_VideoController -ErrorAction Stop | Where-Object { $_.CurrentHorizontalResolution -and $_.CurrentRefreshRate -gt 1 } | ForEach-Object { [int]$_.CurrentRefreshRate } | Sort-Object -Unique)
} catch {}
$r.gameRunning = [bool](Get-Process -Name 'TslGame','TslGame_BE','ExecPubg' -ErrorAction SilentlyContinue)
$json = $r | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding $false))
Write-Output 'OK'
