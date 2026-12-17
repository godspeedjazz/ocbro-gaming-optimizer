# The profile ID is a closed enum. Validate core pairs rather than assuming
# that a CPU model or a monthly PUBG update implies a particular layout.
function Get-IntelChoices($Topo, [int]$Count, [int]$Threads) {
    if (-not $Topo.ok -or $Count -notin 6,8 -or $Threads -lt 2*$Count -or $Threads -gt 32) {
        throw '不支持此拓扑或处理器组，未改动现有配置'
    }
    $p = @($Topo.cores | Where-Object { $_.efficiencyClass -eq $Topo.maxEff })
    if ($p.Count -ne $Count) { throw 'P 核数不符，无法确认大小核编号' }
    $all = @($Topo.cores | ForEach-Object { $_.lps } | Sort-Object)
    if (($all -join ',') -ne ((0..($Threads-1)) -join ',')) { throw '逻辑处理器编号不完整' }
    $odd = @(); $even = @()
    for ($i=0; $i -lt $Count; $i++) {
        $lp = $i * 2 + 1
        $pair = @($p | Where-Object { $_.lps.Count -eq 2 -and $_.lps -contains $lp -and $_.lps -contains ($lp-1) })
        if ($pair.Count -ne 1) { throw 'P 核线程没有相邻配对，请核对超线程设置' }
        $odd += $lp
        $even += ($lp-1)
    }
    $modes = [ordered]@{
        odd = @{label='仅 P 核奇数'; ids=$odd}
        range = @{label='P 核连续编号，排除 0'; ids=@(1..(2*$Count-1))}
        even = @{label='仅 P 核偶数'; ids=$even}
        excludeOdd = @{label='全部取消 P 核奇数，保留小核'; ids=@($all | Where-Object {$_ -notin $odd})}
    }
    foreach ($name in $modes.Keys) {
        $item = $modes[$name]
        $bits = [int64]0
        foreach ($n in $item.ids) { $bits = $bits -bor ([int64]1 -shl $n) }
        $check = Test-MaskOnPCores -Mask $bits -Topo $Topo
        if ($name -ne 'excludeOdd' -and -not $check.ok) { throw $check.reason }
        if ($name -eq 'excludeOdd' -and ($check.onP.Count -ne $Count -or $check.onE.Count -ne ($Threads-2*$Count))) { throw '混合线程校验失败' }
        [pscustomobject]@{id=$name; mask=$bits; label=$item.label; ids=$item.ids; eCount=$check.onE.Count}
    }
}
