param(
    [ValidateSet('apply','restore','status')][string]$Action,
    [string]$Items,
    [Parameter(Mandatory=$true)][string]$Out
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'backup.ps1')
. (Join-Path $PSScriptRoot 'profiles.ps1')
. (Join-Path $PSScriptRoot 'usb.ps1')
$usbFile = 'C:\ProgramData\OCBro\backup\usb_ac.json'
$dir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'OCBro\profiles'
$result = [ordered]@{ok=$true;steps=@();message='';status=@{}}
$keys = $Items -split ','
if ($Action -eq 'status') { $keys = @($profiles.Keys) + 'usbpower' }
foreach ($key in $keys) {
    try {
        if ($key -eq 'usbpower') {
            if ($Action -eq 'status') {
                $result.status.usbpower = @{saved=(Test-Path -LiteralPath $usbFile); ac=$null}
                try { $result.status.usbpower.ac = Read-UsbAc (Get-UsbPlan) } catch {}
            } else {
                $text = Invoke-UsbChange $Action $usbFile
                $result.steps += @{text=$text;ok=$true}
            }
            continue
        }
        if (-not $profiles.Contains($key)) { throw '项目无效' }
        if ($Action -eq 'status') {
            $state = Get-ProfileState $key
            $result.status[$key] = @{live=$state.live; values=$state.values; saved=(Test-Path -LiteralPath (Join-Path $dir "$key.json"))}
        } else {
            $text = Invoke-ProfileChange $key $Action $dir
            $result.steps += @{text=($profiles[$key].label + '：' + $text);ok=$true}
        }
    } catch {
        $result.ok = $false
        $label = if ($key -eq 'usbpower') {'USB 插电策略'} else {$profiles[$key].label}
        $result.steps += @{text=($label + '：' + $_.Exception.Message);ok=$false}
    }
}
$result.message = if ($result.ok) {'处理完成'} else {'部分项目失败，请查看日志'}
[IO.File]::WriteAllText($Out, ($result | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
