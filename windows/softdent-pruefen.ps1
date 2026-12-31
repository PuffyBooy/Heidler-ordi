<#
.SYNOPSIS
  Prüft am Softdent-Server, welche Daten übernommen werden können.
.DESCRIPTION
  Liest NUR den Aufbau der Datenbank: Namen der Tabellen und Spalten, Datentypen, Anzahl der Zeilen.
  Es werden keine Inhalte gelesen, also keine Patientendaten, und nichts wird geändert.
  Das Ergebnis ist eine Textdatei am Desktop, die man vor dem Weitergeben ansehen kann.
  Angemeldet wird mit dem Windows-Konto, unter dem das Skript läuft. Kennwörter werden nicht abgefragt.
#>
[CmdletBinding()]
param([string[]]$Instanz = @(), [string]$Ziel = "")
$ErrorActionPreference = "Stop"
if (-not $Ziel) { $Ziel = Join-Path ([Environment]::GetFolderPath("Desktop")) "softdent-aufbau.txt" }

if (-not $Instanz) {
    $Instanz = @("HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL",
                 "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Microsoft SQL Server\Instance Names\SQL") |
        Where-Object { Test-Path $_ } | ForEach-Object { (Get-Item $_).Property } | Sort-Object -Unique |
        ForEach-Object { if ($_ -eq "MSSQLSERVER") { "." } else { ".\$_" } }
}
if (-not $Instanz) { throw "Auf diesem Rechner läuft kein SQL Server. Bitte direkt am Softdent-Server starten." }

function Lies($verbindung, [string]$sql) {
    $befehl = $verbindung.CreateCommand()
    $befehl.CommandText = $sql
    $befehl.CommandTimeout = 60
    $tabelle = New-Object Data.DataTable
    $leser = $befehl.ExecuteReader()
    try { $tabelle.Load($leser) } finally { $leser.Close() }
    return , $tabelle
}

$bericht = New-Object Collections.Generic.List[string]
$bericht.Add("Aufbau der Softdent-Datenbank, ohne Inhalte. Erstellt am $(Get-Date -Format 'dd.MM.yyyy HH:mm')")
$gelesen = 0
foreach ($i in $Instanz) {
    Write-Host "Prüfe $i ..."
    $bericht.Add("")
    $bericht.Add("INSTANZ $i")
    $v = New-Object Data.SqlClient.SqlConnection "Server=$i;Database=master;Integrated Security=SSPI;ApplicationIntent=ReadOnly;Connect Timeout=15"
    try {
        $v.Open()
        $bericht.Add("Version $($v.ServerVersion)")
        $datenbanken = Lies $v "SELECT name, HAS_DBACCESS(name) AS darf FROM sys.databases WHERE database_id > 4 AND state = 0 ORDER BY name"
        if ($datenbanken.Rows.Count -eq 0) { $bericht.Add("Keine eigenen Datenbanken sichtbar") }
        foreach ($d in $datenbanken.Rows) {
            $bericht.Add("")
            $bericht.Add("DATENBANK $($d.name)")
            if ($d.darf -ne 1) { $bericht.Add("  Kein Leserecht für dieses Windows-Konto"); continue }
            $v.ChangeDatabase($d.name)
            $spalten = Lies $v @"
SELECT s.name AS sch, o.name AS tab, RTRIM(o.type) AS art, c.name AS spalte, t.name AS typ, c.max_length AS laenge,
  (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = o.object_id AND p.index_id IN (0, 1)) AS zeilen,
  (SELECT TOP 1 rs.name + '.' + ro.name + '.' + rc.name FROM sys.foreign_key_columns f
     JOIN sys.objects ro ON ro.object_id = f.referenced_object_id JOIN sys.schemas rs ON rs.schema_id = ro.schema_id
     JOIN sys.columns rc ON rc.object_id = f.referenced_object_id AND rc.column_id = f.referenced_column_id
     WHERE f.parent_object_id = o.object_id AND f.parent_column_id = c.column_id) AS verweis
FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id JOIN sys.columns c ON c.object_id = o.object_id
JOIN sys.types t ON t.user_type_id = c.user_type_id
WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0 ORDER BY o.type, s.name, o.name, c.column_id
"@
            $vorige = ""
            foreach ($z in $spalten.Rows) {
                $name = "$($z.sch).$($z.tab)"
                if ($name -ne $vorige) {
                    if ($z.art -eq "V") { $bericht.Add("  ANSICHT $name") } else { $bericht.Add("  TABELLE $name ($($z.zeilen) Zeilen)") }
                    $vorige = $name
                }
                $verweis = if ($z.verweis -is [DBNull]) { "" } else { " -> $($z.verweis)" }
                $bericht.Add("    $($z.spalte) $($z.typ)($($z.laenge))$verweis")
            }
            $gelesen++
        }
    } catch [Data.SqlClient.SqlException] {
        # Die Meldung selbst nennt nur Server und Konto
        $bericht.Add("Kein Zugang: $($_.Exception.Message)")
        Write-Warning "$i lässt dieses Windows-Konto nicht hinein."
    } finally { $v.Dispose() }
}
[IO.File]::WriteAllLines($Ziel, $bericht, (New-Object Text.UTF8Encoding $true))
Write-Host ""
if ($gelesen) {
    Write-Host "Fertig: $Ziel" -ForegroundColor Green
    Write-Host "Die Datei enthält nur Namen von Tabellen und Spalten und die Anzahl der Zeilen."
} else {
    Write-Host "Es konnte keine Datenbank gelesen werden. Details stehen in $Ziel" -ForegroundColor Yellow
    Write-Host "Bitte die EDV-Betreuung oder Softdent um einen Lesezugang für dieses Windows-Konto ersuchen."
}
