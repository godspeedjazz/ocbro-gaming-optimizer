$ErrorActionPreference='Stop'
$core=Join-Path (Split-Path $PSScriptRoot) 'core'
. (Join-Path $core 'backup.ps1')
. (Join-Path $core 'profiles.ps1')
Initialize-InputApi
# The following mocks replace every Windows read/write. No real settings are touched.
$script:live=@{mouse=@(6,10,1,12);keyboard=@(2,27);gamemode=@();gamebar=@()}
$script:reg=@{MouseThreshold1='6';MouseThreshold2='10';MouseSpeed='1';MouseSensitivity='12';KeyboardDelay='2';KeyboardSpeed='27';GameDVR_Enabled=1}
function Get-LiveInput($key) { $script:live[$key] }
function Set-LiveInput($key,$values) { $script:live[$key]=$values }
function Get-ProfileValue($entry) { $script:reg[$entry[1]] }
function Set-ProfileValue($entry,$value) {
    if ($script:failField -eq $entry[1]) { $script:failField=''; throw 'injected write failure' }
    if ($null -eq $value) { $script:reg.Remove($entry[1]) } else { $script:reg[$entry[1]]=$value }
}
function Require($condition,$message) { if (-not $condition) { throw $message } }
function ExpectError([scriptblock]$test) {
    try { & $test } catch { return }
    throw '操作未按预期被拒绝'
}
$dir=Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
try {
    foreach ($key in $profiles.Keys) { Invoke-ProfileChange $key apply $dir }
    Require ($script:reg.MouseSensitivity -eq '10' -and $script:reg.MouseSpeed -eq '0' -and $script:reg.KeyboardDelay -eq '0' -and $script:reg.KeyboardSpeed -eq '31') '输入目标不正确'
    Require ($script:reg.AutoGameModeEnabled -eq 1 -and $script:reg.GameDVR_Enabled -eq 0 -and $script:reg.AppCaptureEnabled -eq 0) '游戏目标不正确'
    Invoke-ProfileChange mouse apply $dir
    Invoke-ProfileChange mouse restore $dir
    Require ($script:reg.MouseSensitivity -eq '12' -and $script:reg.MouseSpeed -eq '1' -and ($script:live.mouse -join ',') -eq '6,10,1,12') '重复执行覆盖首次备份'
    Require ($script:reg.KeyboardSpeed -eq '31' -and $script:reg.AutoGameModeEnabled -eq 1 -and $script:reg.GameDVR_Enabled -eq 0) '单独恢复鼠标误改其他设置'
    $script:reg.MouseSensitivity='7'; $script:live.mouse[3]=7
    Invoke-ProfileChange mouse apply $dir
    Invoke-ProfileChange keyboard restore $dir
    Require ($script:reg.MouseSensitivity -eq '10' -and $script:reg.KeyboardDelay -eq '2' -and $script:reg.KeyboardSpeed -eq '27') '键盘恢复未隔离'
    Invoke-ProfileChange mouse restore $dir
    Require ($script:reg.MouseSensitivity -eq '7') '第二轮未保存新原值'
    Invoke-ProfileChange gamemode restore $dir
    Invoke-ProfileChange gamebar restore $dir
    Require (-not $script:reg.ContainsKey('AutoGameModeEnabled') -and -not $script:reg.ContainsKey('AppCaptureEnabled') -and $script:reg.GameDVR_Enabled -eq 1) '缺失原值未删除'
    $script:failField='KeyboardSpeed'
    ExpectError {Invoke-ProfileChange keyboard apply $dir}
    Require ($script:reg.KeyboardDelay -eq '2' -and ($script:live.keyboard -join ',') -eq '2,27') '失败后未回滚'
    Invoke-ProfileChange keyboard apply $dir
    $script:failField='KeyboardSpeed'
    ExpectError {Invoke-ProfileChange keyboard restore $dir}
    Require ($script:reg.KeyboardDelay -eq '0' -and (Test-Path (Join-Path $dir 'keyboard.json'))) '恢复失败丢失备份'
    Invoke-ProfileChange keyboard restore $dir
    Invoke-ProfileChange keyboard restore $dir
    [IO.File]::WriteAllText((Join-Path $dir 'mouse.json'),'{')
    ExpectError {Invoke-ProfileChange mouse apply $dir}
    ExpectError {Invoke-ProfileChange mouse restore $dir}
    ExpectError {Invoke-ProfileChange unknown apply $dir}
    Require ($script:reg.MouseSensitivity -eq '7') '损坏记录导致写入'
    'Profiles: PASS'
} finally { if (Test-Path $dir) {Remove-Item $dir -Recurse -Force} }

. (Join-Path $core 'usb.ps1')
Initialize-UsbApi
$script:plan='11223344-5566-7788-99aa-bbccddeeff00'
$script:ac=1
function Get-UsbPlan { $script:plan }
function Read-UsbAc($scheme) { $script:ac }
function Write-UsbAc($scheme,$value) { $script:written=$scheme; $script:ac=$value }
$file=Join-Path $dir 'usb.json'
try {
    Invoke-UsbChange apply $file
    Invoke-UsbChange apply $file
    Require ($script:ac -eq 0) '插电策略写入失败'
    $old=$script:plan
    $script:plan=[guid]::NewGuid().ToString()
    ExpectError {Invoke-UsbChange apply $file}
    Invoke-UsbChange restore $file
    Require ($script:ac -eq 1 -and $script:written -eq $old -and -not (Test-Path $file)) '原方案还原失败'
    'USB: PASS'
} finally {if (Test-Path $dir) {Remove-Item $dir -Recurse -Force}}
