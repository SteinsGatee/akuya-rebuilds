function Get-Credit {
    param([long]$Count, [long]$Points)
    if ($Count -le 0 -or $Points -le 0) { return 0 }
    $extra = [Math]::Min($Count, 5)
    return $Count * $Points + $extra
}
