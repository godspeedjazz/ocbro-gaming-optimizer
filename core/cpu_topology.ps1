# CPU 拓扑探测：判断某个亲和性掩码落在 P 核还是 E 核上
#
# 为什么需要它：
#   Intel 大小核机型上，「勾选奇数编号」这个做法依赖两个前提 ——
#     1. 超线程是开着的（P 核每核 2 个逻辑处理器，编号相邻成对，如 (0,1)(2,3)）
#     2. Windows 把 P 核排在前面，E 核排在后面
#   只要 BIOS 里关了超线程，或主板改了枚举顺序，奇数编号就可能落到 E 核（小核）上。
#   游戏被绑到小核会严重掉帧，比不绑核还糟。
#   所以绑定前必须用 GetLogicalProcessorInformationEx 实际读一次拓扑来确认，
#   不能只凭型号字符串猜掩码。
#
# 用法（在 detect.ps1 里）：
#   . (Join-Path $PSScriptRoot 'cpu_topology.ps1')
#   $topo = Get-CpuTopology
#   $chk  = Test-MaskOnPCores -Mask 43690 -Topo $topo
#   if (-not $chk.ok) { ... }

$script:CpuTopoTypeLoaded = $false

function Initialize-CpuTopoType {
    if ($script:CpuTopoTypeLoaded) { return }
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class OCBroCpuTopo {
    public enum LOGICAL_PROCESSOR_RELATIONSHIP {
        RelationProcessorCore = 0,
        RelationNumaNode = 1,
        RelationCache = 2,
        RelationProcessorPackage = 3,
        RelationGroup = 4
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct GROUP_AFFINITY {
        public UIntPtr Mask;
        public ushort Group;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 3)]
        public ushort[] Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESSOR_RELATIONSHIP {
        public byte Flags;
        public byte EfficiencyClass;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 20)]
        public byte[] Reserved;
        public ushort GroupCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct INFO_EX_HEADER {
        public LOGICAL_PROCESSOR_RELATIONSHIP Relationship;
        public uint Size;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetLogicalProcessorInformationEx(
        LOGICAL_PROCESSOR_RELATIONSHIP RelationshipType,
        IntPtr Buffer,
        ref uint ReturnedLength);

    // 返回每个物理核一行：eff|efficiencyClass|flags|逗号分隔的逻辑处理器编号
    public static List<string> Dump() {
        var rows = new List<string>();
        uint len = 0;
        GetLogicalProcessorInformationEx(LOGICAL_PROCESSOR_RELATIONSHIP.RelationProcessorCore, IntPtr.Zero, ref len);
        if (len == 0) { rows.Add("ERR|len=0"); return rows; }

        IntPtr buf = Marshal.AllocHGlobal((int)len);
        try {
            if (!GetLogicalProcessorInformationEx(LOGICAL_PROCESSOR_RELATIONSHIP.RelationProcessorCore, buf, ref len)) {
                rows.Add("ERR|win32=" + Marshal.GetLastWin32Error());
                return rows;
            }
            int offset = 0;
            int hdrSize = Marshal.SizeOf(typeof(INFO_EX_HEADER));
            int relSize = Marshal.SizeOf(typeof(PROCESSOR_RELATIONSHIP));
            int gmSize  = Marshal.SizeOf(typeof(GROUP_AFFINITY));

            while (offset + hdrSize <= len) {
                var hdr = (INFO_EX_HEADER)Marshal.PtrToStructure(
                    IntPtr.Add(buf, offset), typeof(INFO_EX_HEADER));
                if (hdr.Size == 0) break;

                var core = (PROCESSOR_RELATIONSHIP)Marshal.PtrToStructure(
                    IntPtr.Add(buf, offset + hdrSize), typeof(PROCESSOR_RELATIONSHIP));

                int gmOffset = offset + hdrSize + relSize;
                ulong mask = 0;
                for (int g = 0; g < core.GroupCount; g++) {
                    var gm = (GROUP_AFFINITY)Marshal.PtrToStructure(
                        IntPtr.Add(buf, gmOffset + g * gmSize), typeof(GROUP_AFFINITY));
                    if (gm.Group != 0) return new List<string> { "ERR|multiple processor groups" };
                    mask |= (ulong)gm.Mask.ToUInt64();
                }

                var lps = new List<int>();
                for (int i = 0; i < 64; i++) {
                    if ((mask & (1UL << i)) != 0) lps.Add(i);
                }
                rows.Add(string.Format("OK|{0}|{1}|{2}",
                    core.EfficiencyClass, core.Flags, string.Join(",", lps)));
                offset += (int)hdr.Size;
            }
        } finally {
            Marshal.FreeHGlobal(buf);
        }
        return rows;
    }
}
'@
    $script:CpuTopoTypeLoaded = $true
}

function Get-CpuTopology {
    <#
      返回结构：
      @{
        ok       = $true / $false      探测是否成功
        error    = 失败原因
        cores    = @( @{ efficiencyClass=1; flags=1; lps=@(0,1) }, ... )
        pMask    = [int64]  所有 P 核（EfficiencyClass 最高的那一档）的逻辑处理器掩码
        eMask    = [int64]  其余（E 核）掩码
        isHybrid = $true / $false       是否存在两种不同 EfficiencyClass
        maxEff   = 最高 EfficiencyClass
        threads  = 逻辑处理器总数
      }
    #>
    $r = [ordered]@{
        ok = $false; error = ''; cores = @()
        pMask = [int64]0; eMask = [int64]0
        isHybrid = $false; maxEff = 0; threads = 0
    }

    try {
        Initialize-CpuTopoType
        $rows = [OCBroCpuTopo]::Dump()
        if ($rows.Count -eq 0) { $r.error = '拓扑探测返回空'; return $r }
        if ($rows[0] -like 'ERR|*') { $r.error = '拓扑探测失败: ' + $rows[0]; return $r }

        $cores = New-Object System.Collections.ArrayList
        $maxEff = 0
        foreach ($row in $rows) {
            $parts = $row -split '\|'
            if ($parts[0] -ne 'OK') { continue }
            $eff = [int]$parts[1]
            $flags = [int]$parts[2]
            $lps = @()
            if ($parts[3]) {
                foreach ($x in ($parts[3] -split ',')) {
                    if ($x -ne '') { $lps += [int]$x }
                }
            }
            [void]$cores.Add([ordered]@{ efficiencyClass = $eff; flags = $flags; lps = $lps })
            if ($eff -gt $maxEff) { $maxEff = $eff }
        }
        if ($cores.Count -eq 0) { $r.error = '拓扑解析后没有物理核'; return $r }

        $pMask = [int64]0
        $eMask = [int64]0
        $effSet = @{}
        foreach ($c in $cores) {
            $effSet[[string]$c.efficiencyClass] = $true
            foreach ($lp in $c.lps) {
                if ($lp -ge 62) { continue }   # int64 装不下第 62 位以上，交给调用方处理
                $bit = [int64]1 -shl $lp
                if ($c.efficiencyClass -eq $maxEff) { $pMask = $pMask -bor $bit }
                else { $eMask = $eMask -bor $bit }
            }
        }

        $r.cores = $cores
        $r.pMask = $pMask
        $r.eMask = $eMask
        $r.maxEff = $maxEff
        $r.isHybrid = ($effSet.Keys.Count -gt 1)
        $r.threads = [int]$env:NUMBER_OF_PROCESSORS
        $r.ok = $true
    }
    catch {
        $r.error = '拓扑探测异常: ' + $_.Exception.Message
    }
    return $r
}

function Test-MaskOnPCores {
    <#
      检查掩码里的每个逻辑处理器是否都落在 P 核上。
      返回：@{ ok=$bool; reason=...; onE=@(编号); missing=@(编号) }
    #>
    param(
        [Parameter(Mandatory = $true)][int64]$Mask,
        [Parameter(Mandatory = $true)]$Topo
    )
    $res = [ordered]@{ ok = $false; reason = ''; onE = @(); onP = @() }

    if (-not $Topo.ok) {
        $res.reason = '无法读取 CPU 拓扑（' + $Topo.error + '），不做绑定'
        return $res
    }
    if ($Mask -le 0) { $res.reason = '掩码为空'; return $res }

    $seen = [int64]0
    $onP = New-Object System.Collections.ArrayList
    $onE = New-Object System.Collections.ArrayList
    foreach ($c in $Topo.cores) {
        foreach ($lp in $c.lps) {
            if ($lp -ge 62) { continue }
            $bit = [int64]1 -shl $lp
            if (($Mask -band $bit) -eq 0) { continue }
            $seen = $seen -bor $bit
            if ($c.efficiencyClass -eq $Topo.maxEff) { [void]$onP.Add($lp) }
            else { [void]$onE.Add($lp) }
        }
    }

    $res.onP = @($onP)
    $res.onE = @($onE)

    if ($seen -ne $Mask) {
        $res.reason = '掩码包含不存在或不支持的逻辑处理器'
        return $res
    }
    if ($onP.Count -eq 0) {
        $res.reason = '掩码里的编号一个都不在 P 核上'
        return $res
    }
    if ($onE.Count -gt 0) {
        $res.reason = ('掩码里有 ' + $onE.Count + ' 个编号落在 E 核上：' + (($onE | Sort-Object) -join ','))
        return $res
    }
    $res.ok = $true
    return $res
}

function Get-MaskNumbers {
    param([int64]$Mask)
    $out = @()
    for ($i = 0; $i -lt 62; $i++) {
        if (($Mask -band ([int64]1 -shl $i)) -ne 0) { $out += $i }
    }
    return $out
}
