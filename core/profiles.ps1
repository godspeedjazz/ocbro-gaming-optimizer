# Per-user settings. Only the static table below can select keys or value names.
$profiles = [ordered]@{
    mouse = @{ label='鼠标'; entries=@(
        @('Control Panel\Mouse','MouseThreshold1','0'),
        @('Control Panel\Mouse','MouseThreshold2','0'),
        @('Control Panel\Mouse','MouseSpeed','0'),
        @('Control Panel\Mouse','MouseSensitivity','10')
    ); live=@(0,0,0,10) }
    keyboard = @{ label='键盘'; entries=@(
        @('Control Panel\Keyboard','KeyboardDelay','0'),
        @('Control Panel\Keyboard','KeyboardSpeed','31')
    ); live=@(0,31) }
    gamemode = @{ label='Windows 游戏模式'; entries=,@('Software\Microsoft\GameBar','AutoGameModeEnabled',1); live=@() }
    gamebar = @{ label='后台录制'; entries=@(
        @('System\GameConfigStore','GameDVR_Enabled',0),
        @('Software\Microsoft\Windows\CurrentVersion\GameDVR','AppCaptureEnabled',0)
    ); live=@() }
}

function Initialize-InputApi {
    if ('OCBroInput' -as [type]) { return }
    Add-Type -ErrorAction Stop -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.ComponentModel;
public static class OCBroInput {
    [DllImport("user32.dll", EntryPoint="SystemParametersInfoW", ExactSpelling=true, SetLastError=true)]
    static extern bool Spi(uint action, uint value, IntPtr buffer, uint flags);
    static void Call(uint action, uint value, IntPtr ptr, uint flags) {
        if (!Spi(action,value,ptr,flags)) throw new Win32Exception(Marshal.GetLastWin32Error());
    }
    static int[] Read(uint action, int count) {
        var ptr=Marshal.AllocHGlobal(count*4);
        try {
            Call(action,0,ptr,0);
            int[] values=new int[count];
            Marshal.Copy(ptr,values,0,count);
            return values;
        } finally { Marshal.FreeHGlobal(ptr); }
    }
    public static int[] Get(bool mouse) {
        if (!mouse) return new int[]{Read(0x16,1)[0],Read(0x0A,1)[0]};
        var m=Read(3,3);
        return new int[]{m[0],m[1],m[2],Read(0x70,1)[0]};
    }
    public static void Set(bool mouse, int[] v) {
        if (!mouse) {
            if (v.Length!=2 || v[0]<0 || v[0]>3 || v[1]<0 || v[1]>31) throw new ArgumentException();
            Call(0x17,(uint)v[0],IntPtr.Zero,3);
            Call(0x0B,(uint)v[1],IntPtr.Zero,3);
            return;
        }
        if (v.Length!=4 || v[0]<0 || v[1]<0 || v[2]<0 || v[2]>2 || v[3]<1 || v[3]>20) throw new ArgumentException();
        var ptr=Marshal.AllocHGlobal(12);
        try { Marshal.Copy(v,0,ptr,3); Call(4,0,ptr,3); }
        finally { Marshal.FreeHGlobal(ptr); }
        Call(0x71,0,new IntPtr(v[3]),3);
    }
}
'@
}

function Get-LiveInput($key) {
    if ($profiles[$key].live.Count) {
        Initialize-InputApi
        [OCBroInput]::Get($key -eq 'mouse')
    }
}
function Set-LiveInput($key,$values) {
    if ($profiles[$key].live.Count) {
        Initialize-InputApi
        [OCBroInput]::Set($key -eq 'mouse',[int[]]$values)
    }
}
function Get-ProfileValue($entry) {
    $reg = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($entry[0])
    if ($null -eq $reg) { return $null }
    try {
        if ($reg.GetValueNames() -notcontains $entry[1]) { return $null }
        $kind = if ($entry[2] -is [string]) {'String'} else {'DWord'}
        if ([string]$reg.GetValueKind($entry[1]) -ne $kind) { throw "注册表类型异常：$($entry[1])" }
        return $reg.GetValue($entry[1])
    } finally { $reg.Dispose() }
}
function Set-ProfileValue($entry,$value) {
    $reg = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($entry[0])
    try {
        if ($null -eq $value) { $reg.DeleteValue($entry[1],$false) }
        elseif ($entry[2] -is [string]) { $reg.SetValue($entry[1],[string]$value,[Microsoft.Win32.RegistryValueKind]::String) }
        else { $reg.SetValue($entry[1],[int]$value,[Microsoft.Win32.RegistryValueKind]::DWord) }
    } finally { $reg.Dispose() }
}
function Get-ProfileState($key,[switch]$Target) {
    $values = @{}
    foreach ($entry in $profiles[$key].entries) {
        if ($Target) { $values[$entry[1]] = $entry[2] }
        else { $values[$entry[1]] = Get-ProfileValue $entry }
    }
    $live = @($profiles[$key].live)
    if (-not $Target) { $live = @(Get-LiveInput $key) }
    [pscustomobject]@{key=$key; live=$live; values=[pscustomobject]$values}
}
function Assert-ProfileState($key,$state) {
    if ($state.key -ne $key -or $state.live -isnot [array] -or $state.live.Count -ne $profiles[$key].live.Count) { throw '备份项目不匹配' }
    foreach ($entry in $profiles[$key].entries) {
        $p = $state.values.PSObject.Properties[$entry[1]]
        if (-not $p) { throw '备份字段不完整' }
        if ($null -ne $p.Value) {
            if ($entry[2] -is [string]) {
                if ($p.Value -isnot [string] -or $p.Value -notmatch '^\d{0,10}$') { throw '输入备份值异常' }
            } elseif ($p.Value -isnot [int] -and $p.Value -isnot [long]) { throw '游戏设置备份值异常' }
        }
    }
}
function Set-ProfileState($key,$state) {
    Assert-ProfileState $key $state
    Set-LiveInput $key $state.live
    foreach ($entry in $profiles[$key].entries) {
        $name = $entry[1]
        Set-ProfileValue $entry $state.values.$name
    }
    $read = Get-ProfileState $key
    if (($read.live -join ',') -ne ($state.live -join ',')) { throw '输入参数回读不一致' }
    foreach ($entry in $profiles[$key].entries) {
        $name = $entry[1]
        if (($null -eq $read.values.$name) -ne ($null -eq $state.values.$name) -or [string]$read.values.$name -cne [string]$state.values.$name) { throw "回读不一致：$name" }
    }
}
function Invoke-ProfileChange($key,$action,$dir) {
    if (-not $profiles.Contains($key) -or $action -notin 'apply','restore') { throw '项目无效' }
    $file = Join-Path $dir "$key.json"
    $saved = $null
    if (Test-Path -LiteralPath $file -ErrorAction Stop) {
        $saved = Read-BackupJson $file
        Assert-ProfileState $key $saved
    }
    if ($action -eq 'restore' -and -not $saved) { return '未检测到待恢复备份，未修改' }
    $before = Get-ProfileState $key
    Assert-ProfileState $key $before
    if ($action -eq 'apply') {
        if (-not $saved) {
            [IO.Directory]::CreateDirectory($dir) | Out-Null
            Write-BackupJson $file $before
            Assert-ProfileState $key (Read-BackupJson $file)
        }
        # A persistent marker prevents legacy system_original.json overwriting a restored profile.
        [IO.File]::WriteAllText((Join-Path $dir "$key.managed"),'1')
        $target = Get-ProfileState $key -Target
    } else { $target = $saved }
    try { Set-ProfileState $key $target }
    catch {
        $reason = $_.Exception.Message
        try { Set-ProfileState $key $before }
        catch { throw "写入失败且回滚失败，已保留备份：$reason" }
        throw "已退回本次操作前的状态：$reason"
    }
    if ($action -eq 'restore') {
        Remove-Item -LiteralPath $file -ErrorAction Stop
        return '已恢复并回读确认'
    }
    return '已应用并回读确认'
}
