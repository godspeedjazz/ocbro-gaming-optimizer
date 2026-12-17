$ErrorActionPreference = 'Stop'
$core = Join-Path (Split-Path $PSScriptRoot) 'core'
foreach ($file in Get-ChildItem $core -Filter '*.ps1') {
    $issues = $null
    $tree = [System.Management.Automation.Language.Parser]::ParseFile($file.FullName,[ref]$null,[ref]$issues)
    if ($issues.Count) { throw "$file $issues" }
    # 仅加载文件备份相关函数，不调用硬件/系统操作。
    foreach ($fn in $tree.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in 'Backup-Drs','Assert-DrsBackup','Save-Orig','Read-BackupJson','Write-BackupJson' },$false)) {
        . ([scriptblock]::Create($fn.Extent.Text))
    }
}
function ExpectFailure([scriptblock]$Block) {
    try { & $Block } catch { return }
    throw "Expected rejection at line $($MyInvocation.ScriptLineNumber), input [$bad]"
}
$root = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $root | Out-Null
try {
    $origPath = Join-Path $root 'test.json'
    $orig = @{}
    Save-Orig 'one' 0
    Save-Orig 'one' 1
    Save-Orig 'two' ''
    Save-Orig 'three' $null
    $record = Read-BackupJson $origPath
    if ($record.one -ne 0 -or $null -eq $record.two -or $null -ne $record.three -or -not $record.PSObject.Properties['three']) { throw '原值不一致' }
    if ((Read-BackupJson ($origPath+'.prev')).PSObject.Properties['three']) { throw '上一版不正确' }
    foreach ($bad in '{','{}','null','[]',' [ ] ','[{"one":1}]','true','0','"abc"','{ }','{"one":}') {
        [IO.File]::WriteAllText($origPath,$bad)
        ExpectFailure { Read-BackupJson $origPath }
    }
    $origPath = Join-Path $root 'missing/test.json'
    ExpectFailure { Save-Orig 'failed' 10 }
    if ($orig.ContainsKey('failed')) { throw '保存失败后仍有缓存' }
    $drs = Join-Path $root 'driver'
    $bakDir = Join-Path $root 'backup'
    New-Item -ItemType Directory -Path $drs | Out-Null
    [IO.File]::WriteAllText((Join-Path $drs 'nvdrsdb0.bin'),'one')
    ExpectFailure { Backup-Drs }
    if (Test-Path (Join-Path $bakDir '.done')) { throw '误标完成' }
    [IO.File]::WriteAllText((Join-Path $drs 'nvdrsdb1.bin'),'two')
    if (-not (Backup-Drs)) { throw '显卡备份失败' }
    [IO.File]::WriteAllText((Join-Path $bakDir 'nvdrsdb0.bin'),'bad')
    ExpectFailure { Backup-Drs }
    'PowerShell backup tests: PASS'
} finally { Remove-Item -LiteralPath $root -Recurse -Force }

. (Join-Path $core 'cpu_topology.ps1')
Initialize-CpuTopoType
$topo = @{ ok=$true; maxEff=1; cores=@(@{efficiencyClass=1;lps=@(0,1)},@{efficiencyClass=0;lps=@(2)}) }
if (-not (Test-MaskOnPCores 3 $topo).ok) { throw '合法掩码被拒绝' }
foreach ($mask in 0,5,9) {
    if ((Test-MaskOnPCores $mask $topo).ok) { throw "非法掩码通过：$mask" }
}
'CPU mask tests: PASS'
