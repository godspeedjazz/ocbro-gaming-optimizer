# USB selective suspend, AC only. Use a GUID rather than localized powercfg output.
function Initialize-UsbApi {
    if ('OCBroUsb' -as [type]) { return }
    Add-Type -ErrorAction Stop -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.ComponentModel;
public static class OCBroUsb {
    static Guid sub=new Guid("2a737441-1930-4402-8d77-b2bebba308a3");
    static Guid setting=new Guid("48e6b7a6-50f5-4782-a5d4-53bb8f07e226");
    [DllImport("powrprof.dll")] static extern uint PowerReadACValueIndex(IntPtr root, ref Guid plan, ref Guid group, ref Guid key, out uint value);
    [DllImport("powrprof.dll")] static extern uint PowerWriteACValueIndex(IntPtr root, ref Guid plan, ref Guid group, ref Guid key, uint value);
    [DllImport("powrprof.dll")] static extern uint PowerGetActiveScheme(IntPtr root, out IntPtr plan);
    [DllImport("powrprof.dll")] static extern uint PowerSetActiveScheme(IntPtr root, ref Guid plan);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
    static void Check(uint code) { if (code!=0) throw new Win32Exception((int)code); }
    public static Guid Active() {
        IntPtr p;
        Check(PowerGetActiveScheme(IntPtr.Zero,out p));
        try {return (Guid)Marshal.PtrToStructure(p,typeof(Guid));}
        finally {LocalFree(p);}
    }
    public static int Read(Guid plan) {
        uint v;
        Check(PowerReadACValueIndex(IntPtr.Zero,ref plan,ref sub,ref setting,out v));
        if(v>1) throw new ArgumentException("USB");
        return (int)v;
    }
    public static void Write(Guid plan,uint v) {
        if(v>1) throw new ArgumentException("USB");
        Check(PowerWriteACValueIndex(IntPtr.Zero,ref plan,ref sub,ref setting,v));
        if(Active()==plan) Check(PowerSetActiveScheme(IntPtr.Zero,ref plan));
        if(Read(plan)!=v) throw new InvalidOperationException("USB verification failed");
    }
}
'@
}
function Get-UsbPlan { Initialize-UsbApi; [OCBroUsb]::Active().ToString() }
function Read-UsbAc($scheme) { Initialize-UsbApi; [OCBroUsb]::Read([guid]$scheme) }
function Write-UsbAc($scheme,$value) { Initialize-UsbApi; [OCBroUsb]::Write([guid]$scheme,$value) }
function Invoke-UsbChange($action,$file) {
    $record = $null
    if (Test-Path -LiteralPath $file -ErrorAction Stop) {
        $record = Read-BackupJson $file
        if ($record.scheme -notmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' -or $null -eq $record.ac -or [string]$record.ac -notmatch '^[01]$') { throw 'USB 备份无效' }
    }
    if ($action -eq 'restore') {
        if (-not $record) {return '没有待恢复的 USB 备份，未修改'}
        $scheme=$record.scheme
        $before=Read-UsbAc $scheme
        $target=[int]$record.ac
    } elseif ($action -eq 'apply') {
        $scheme=Get-UsbPlan
        if ($record -and $record.scheme -ne $scheme) {throw '请先恢复此前电源方案的 USB 设置'}
        $before=Read-UsbAc $scheme
        if ($before -eq 0) { return '当前方案插电时已关闭 USB 选择性暂停' }
        if (-not $record) {
            [IO.Directory]::CreateDirectory((Split-Path $file)) | Out-Null
            Write-BackupJson $file @{scheme=$scheme;ac=$before}
        }
        $target=0
    } else {throw 'USB 操作无效'}
    try { Write-UsbAc $scheme $target }
    catch {
        $reason=$_.Exception.Message
        try { Write-UsbAc $scheme $before } catch { throw "USB 回滚失败，已保留备份：$reason" }
        throw "USB 修改失败，已回滚：$reason"
    }
    if ($action -eq 'restore') {
        Remove-Item -LiteralPath $file -ErrorAction Stop
        return '已还原备份方案的 USB 插电设置'
    }
    return '已关闭插电时 USB 选择性暂停，电池和 PCIe 设置不变'
}
