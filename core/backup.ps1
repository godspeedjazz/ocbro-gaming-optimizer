function Write-BackupJson([string]$File, $Data) {
    $temp = $File + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    try {
        $json = ConvertTo-Json -InputObject $Data -Depth 12 -ErrorAction Stop
        [IO.File]::WriteAllText($temp, $json, [Text.UTF8Encoding]::new($false))
        if ([IO.File]::Exists($File)) {
            [IO.File]::Replace($temp, $File, $File + '.prev')
        } else { [IO.File]::Move($temp, $File) }
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
}

function Read-BackupJson([string]$File) {
    $record = Get-Content -LiteralPath $File -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    if ($record -isnot [pscustomobject] -or -not @($record.PSObject.Properties).Count) {
        throw "备份为空或格式错误，请检查 $File"
    }
    return $record
}
