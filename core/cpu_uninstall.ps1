param([Parameter(Mandatory = $true)][string]$Out)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$res = [ordered]@{ ok = $false; message = ''; steps = @() }
$steps = New-Object System.Collections.ArrayList
function Log($t, $ok = $true) { [void]$steps.Add([ordered]@{ text = $t; ok = $ok }) }

try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw '请以管理员身份打开工具' }
    if (Get-Process -Name 'TslGame','TslGame_BE','ExecPubg' -ErrorAction SilentlyContinue) { throw '请先退出 PUBG' }
    $task = Get-ScheduledTask -TaskPath '\' -TaskName 'OCBroCoreGuard'
    $expected = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "C:\ProgramData\OCBro\core_guard.ps1"'
    if (@($task.Actions).Count -ne 1 -or $task.Actions[0].Execute -ne 'powershell.exe' -or $task.Actions[0].Arguments -ne $expected) {
        throw '任务内容与旧版不匹配，未清理'
    }
    if ($task.State -eq 'Running') { Stop-ScheduledTask -InputObject $task }
    Unregister-ScheduledTask -InputObject $task -Confirm:$false
    if (Get-ScheduledTask -TaskPath '\' | Where-Object TaskName -eq 'OCBroCoreGuard') { throw '旧任务仍存在，请重试' }
    $res.ok = $true
    $res.message = '已移除旧版登录任务。请重启电脑后再运行游戏'
    Log $res.message
}
catch {
    $res.ok = $false
    $res.message = $_.Exception.Message
    Log ("失败：" + $_.Exception.Message) $false
}

$res.steps = $steps
[System.IO.File]::WriteAllText($Out, ($res | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
if ($res.ok) { Write-Output 'OK' } else { Write-Output 'FAIL' }
