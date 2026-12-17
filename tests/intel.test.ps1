$ErrorActionPreference='Stop'
$core=Join-Path (Split-Path $PSScriptRoot) 'core'
. (Join-Path $core 'cpu_topology.ps1')
. (Join-Path $core 'intel_affinity.ps1')
function New-TestLayout([int]$pairs,[int]$small) {
    $cores=@()
    for($i=0;$i -lt $pairs;$i++) {
        $a=2*$i
        $cores+=@{efficiencyClass=1;lps=@($a,($a+1))}
    }
    for($i=0;$i -lt $small;$i++) { $cores+=@{efficiencyClass=0;lps=@(2*$pairs+$i)} }
    @{ok=$true;maxEff=1;cores=$cores}
}
function MustReject([scriptblock]$work) {
    try { & $work } catch {return}
    throw '错误拓扑未被拒绝'
}
foreach ($spec in @(@(6,8,2730,4094,1365),@(8,4,43690,65534,21845),@(8,16,43690,65534,21845))) {
    $n,$small,$odd,$range,$even=$spec
    $t=2*$n+$small
    $layout=New-TestLayout $n $small
    $options=@(Get-IntelChoices $layout $n $t)
    if($options.Count -ne 4 -or $options[0].mask -ne $odd -or $options[1].mask -ne $range -or $options[2].mask -ne $even) { throw 'P 核掩码错误' }
    if($options[3].mask -ne ([int64][math]::Pow(2,$t)-1-$odd) -or $options[3].eCount -ne $small) { throw '取消奇数的掩码错误' }
    foreach ($opt in $options) {
        if (((Get-MaskNumbers $opt.mask) -join ',') -ne ($opt.ids -join ',')) {throw '界面与掩码不一致'}
    }
    Write-Output "P=$n E=$small masks=$($options.mask -join ',')"
}
$bad=New-TestLayout 6 8
$bad.cores[1].lps=@(1,3)
$bad.cores[0].lps=@(0,2)
MustReject {Get-IntelChoices $bad 6 20}
MustReject {Get-IntelChoices (New-TestLayout 6 8) 8 20}
MustReject {Get-IntelChoices (New-TestLayout 6 8) 6 18}
MustReject {Get-IntelChoices @{ok=$false} 6 20}
'Intel topology: PASS'
