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
    # Windows PowerShell can wrap an array as a PSObject. Check the JSON root before conversion.
    $raw = [IO.File]::ReadAllText($File, [Text.UTF8Encoding]::new($false,$true)).Trim()
    if (-not $raw.StartsWith('{') -or -not $raw.EndsWith('}')) {
        throw "备份根节点必须为非空对象，请检查 $File"
    }
    $record = ConvertFrom-Json -InputObject $raw -ErrorAction Stop
    if ($record -isnot [pscustomobject] -or -not @($record.PSObject.Properties).Count) {
        throw "备份为空或格式错误，请检查 $File"
    }
    return $record
}
