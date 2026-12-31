<#
.SYNOPSIS
  Richtet den Server der Ordination ein oder bringt ihn auf einen neuen Stand.
.DESCRIPTION
  Beim ersten Mal: Programm nach C:\Program Files\Ordi, Daten nach C:\ProgramData\Ordi, Start mit Windows,
  Firewall-Regel und tägliche Sicherung. Nochmals ausgeführt: sichern, neue Programmversion, neu starten.
  Vorhandene Daten und Einstellungen werden nie überschrieben.
.PARAMETER Sicherung
  Wohin die tägliche Sicherung soll, z. B. D:\ (andere Festplatte). Dort entsteht der Ordner OrdiSicherung.
.PARAMETER MitSprache
  Installiert die Spracherkennung und lädt das Sprachmodell (mehrere GB).
.PARAMETER Pin
  Nur für automatische Tests. Ohne Angabe wird die PIN verdeckt abgefragt.
#>
[CmdletBinding()]
param(
    [string]$Sicherung = "",
    [switch]$MitSprache,
    [string]$Pin = ""
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$UvVersion = "0.11.32"

$Quelle = Split-Path -Parent $PSScriptRoot
$Basis = Join-Path $env:ProgramFiles "Ordi"
$Programm = Join-Path $Basis "programm"
$Daten = Join-Path $env:ProgramData "Ordi"
$Einstellungen = Join-Path $Daten "ordi.toml"
$DatenOrdner = Join-Path $Daten "daten"
$Aufgabe = "Ordi Server"
$AufgabeSicherung = "Ordi Sicherung"
$Port = 8443

function Schritt([string]$Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }
function Pruefe([string]$Was) { if ($LASTEXITCODE -ne 0) { throw "$Was ist fehlgeschlagen (Code $LASTEXITCODE)." } }

# Nur Windows selbst, Administratoren und das Dienstkonto. SIDs statt Namen: gelten in jeder Windows-Sprache.
function Sperre([string]$Ordner) {
    & icacls.exe $Ordner /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-19:(OI)(CI)M" /Q | Out-Null
    Pruefe "Zugriffsrechte für $Ordner"
}

function Stoppe-Server {
    if (Get-ScheduledTask -TaskName $Aufgabe -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $Aufgabe }
    # Nur Prozesse aus unserem eigenen Programmordner
    foreach ($i in 1..20) {
        $rest = @(Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith("$Basis\", [StringComparison]::OrdinalIgnoreCase) })
        if ($rest.Count -eq 0) { return }
        $rest | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 500
    }
    throw "Der laufende Server lässt sich nicht beenden."
}

function Lebt {
    # curl.exe gehört zu Windows. -k: nur hier am Server selbst, bevor das Zertifikat verteilt ist.
    $antwort = & curl.exe -sk --noproxy localhost --max-time 3 "https://localhost:$Port/api/ordi/lebt"
    return ($LASTEXITCODE -eq 0 -and "$antwort" -match '"status":\s*"ok"')
}

$ich = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $ich.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Bitte als Administrator ausführen (server-einrichten.cmd macht das von selbst)."
}
if ($Quelle -eq $Programm) { throw "Bitte aus dem heruntergeladenen Ordner starten, nicht aus $Programm." }

$ordi = Join-Path $Programm ".venv\Scripts\ordi.exe"
$ErstesMal = -not (Test-Path (Join-Path $DatenOrdner "chairside.db"))
# Eine Aktualisierung behält Sicherungsordner und Spracherkennung bei
$merkdatei = Join-Path $Daten "installation.json"
if (Test-Path $merkdatei) {
    $alt = Get-Content $merkdatei -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $Sicherung) { $Sicherung = $alt.sicherung }
    if ($alt.sprache) { $MitSprache = [switch]$true }
}
if (-not $Sicherung) { $Sicherung = "$env:SystemDrive\" }
# Immer ein eigener Unterordner: Die Zugriffsrechte unten dürfen nie ein ganzes Laufwerk treffen.
if ((Split-Path -Leaf $Sicherung) -ne "OrdiSicherung") { $Sicherung = Join-Path $Sicherung "OrdiSicherung" }

if (-not $ErstesMal -and (Test-Path $ordi)) {
    Schritt "Daten vor der Aktualisierung sichern"
    New-Item -ItemType Directory -Force $Sicherung | Out-Null
    & $ordi --config $Einstellungen --daten $DatenOrdner sichern --ziel $Sicherung
    Pruefe "Sicherung"
}

Schritt "Programm kopieren"
Stoppe-Server
New-Item -ItemType Directory -Force $Programm, $Daten, $Sicherung | Out-Null
& robocopy.exe $Quelle $Programm /MIR /XD .venv .git daten sicherung _site node_modules .mypy_cache .pytest_cache .ruff_cache __pycache__ /XF ordi.toml /R:2 /W:2 /NFL /NDL /NJH /NJS /NP
if ($LASTEXITCODE -ge 8) { throw "Kopieren ist fehlgeschlagen (robocopy $LASTEXITCODE)." }

Schritt "Python und Pakete installieren"
$uv = Join-Path $Basis "uv\uv.exe"
if (-not (Test-Path $uv) -or -not ((& $uv --version) -match [regex]::Escape($UvVersion))) {
    $env:UV_INSTALL_DIR = Join-Path $Basis "uv"
    $env:UV_NO_MODIFY_PATH = "1"
    & ([scriptblock]::Create((Invoke-RestMethod "https://astral.sh/uv/$UvVersion/install.ps1")))
}
# Eigenes Python im Programmordner: Das Dienstkonto kommt an Ordner einzelner Benutzer nicht heran.
$env:UV_PYTHON_INSTALL_DIR = Join-Path $Basis "python"
$env:UV_PYTHON_PREFERENCE = "only-managed"
$env:UV_LINK_MODE = "copy"
$env:UV_COMPILE_BYTECODE = "1"
$argumente = @("sync", "--frozen", "--no-dev", "--python", "3.12", "--project", $Programm)
if ($MitSprache) { $argumente += @("--extra", "sprache") }
& $uv @argumente
Pruefe "Installation der Pakete"

Schritt "Einstellungen und Zugriffsrechte"
$protokoll = Join-Path $Daten "protokoll"
$modelle = Join-Path $Daten "modelle"
New-Item -ItemType Directory -Force $DatenOrdner, $protokoll, $modelle | Out-Null
Sperre $Daten
Sperre $Sicherung
if (-not (Test-Path $Einstellungen)) { Copy-Item (Join-Path $Programm "windows\ordi.beispiel.toml") $Einstellungen }
@{ sicherung = $Sicherung; sprache = [bool]$MitSprache } | ConvertTo-Json | Set-Content $merkdatei -Encoding UTF8

if ($MitSprache) {
    Schritt "Spracherkennung laden (das kann dauern)"
    $env:HF_HOME = $modelle
    & (Join-Path $Programm ".venv\Scripts\python.exe") -c "from faster_whisper import download_model; download_model('large-v3-turbo')"
    Pruefe "Laden der Spracherkennung"
}

if ($ErstesMal) {
    Schritt "Datenbank und Schlüssel anlegen"
    Write-Host "Jetzt die PIN für das Verwaltungskonto ADMIN festlegen (6 Ziffern)."
    $argumente = @("--config", $Einstellungen, "--daten", $DatenOrdner, "init", "--kuerzel", "ADMIN")
    if ($Pin) { $argumente += @("--pin", $Pin) }
    & $ordi @argumente
    Pruefe "Einrichtung der Datenbank"
}

Schritt "Start mit Windows und tägliche Sicherung"
$startdatei = Join-Path $Basis "start.cmd"
@"
@echo off
set HF_HOME=$modelle
set PYTHONUTF8=1
if exist "$protokoll\server.log" move /y "$protokoll\server.log" "$protokoll\server.alt.log" >nul
"$ordi" --config "$Einstellungen" --daten "$DatenOrdner" start >"$protokoll\server.log" 2>&1
"@ | Set-Content $startdatei -Encoding Ascii
$sicherdatei = Join-Path $Basis "sichern.cmd"
@"
@echo off
set PYTHONUTF8=1
"$ordi" --config "$Einstellungen" --daten "$DatenOrdner" sichern --ziel "$Sicherung" >"$protokoll\sicherung.log" 2>&1
"@ | Set-Content $sicherdatei -Encoding Default
# Dienstkonto mit wenig Rechten (LOCAL SERVICE), läuft ohne angemeldete Person
$konto = New-ScheduledTaskPrincipal -UserId "S-1-5-19" -LogonType ServiceAccount -RunLevel Limited
$dauerhaft = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $Aufgabe -Force -Principal $konto -Settings $dauerhaft `
    -Action (New-ScheduledTaskAction -Execute $startdatei) -Trigger (New-ScheduledTaskTrigger -AtStartup) | Out-Null
$taeglich = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Register-ScheduledTask -TaskName $AufgabeSicherung -Force -Principal $konto -Settings $taeglich `
    -Action (New-ScheduledTaskAction -Execute $sicherdatei) -Trigger (New-ScheduledTaskTrigger -Daily -At "20:30") | Out-Null

Schritt "Firewall"
# Nur Praxisnetz (Privat/Domäne) und nur Rechner im selben Netz, nie das öffentliche Profil
Get-NetFirewallRule -Name "OrdiServer" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -Name "OrdiServer" -DisplayName "Ordi Server" -Direction Inbound -Action Allow -Protocol TCP `
    -LocalPort $Port -Profile Private, Domain -RemoteAddress LocalSubnet | Out-Null

Schritt "Server starten"
Start-ScheduledTask -TaskName $Aufgabe
$laeuft = $false
foreach ($i in 1..60) { if (Lebt) { $laeuft = $true; break }; Start-Sleep -Seconds 1 }
if (-not $laeuft) {
    Get-Content (Join-Path $protokoll "server.log") -Tail 30 -ErrorAction SilentlyContinue
    throw "Der Server antwortet nicht. Protokoll: $protokoll\server.log"
}

Schritt "Paket für die Arbeitsplätze"
$paket = Join-Path $Basis "arbeitsplatz"
New-Item -ItemType Directory -Force $paket | Out-Null
Copy-Item (Join-Path $DatenOrdner "tls\ca.pem") (Join-Path $paket "ordi-ca.crt") -Force
Copy-Item (Join-Path $Programm "windows\arbeitsplatz-einrichten.*") $paket -Force
Set-Content (Join-Path $paket "server.txt") $env:COMPUTERNAME -Encoding Ascii
& (Join-Path $paket "arbeitsplatz-einrichten.ps1") -OhneNachfrage

Write-Host "`nDer Server läuft: https://$($env:COMPUTERNAME):$Port" -ForegroundColor Green
Write-Host "Sicherung täglich um 20:30 nach $Sicherung"
if ($ErstesMal) {
    & $ordi --config $Einstellungen --daten $DatenOrdner kopplungscode
    Pruefe "Kopplungscode"
    Write-Host "Diesen Code beim ersten Öffnen eingeben (gilt 10 Minuten)."
    Write-Host "`nWICHTIG: $DatenOrdner\hauptschluessel.bin auf einen USB-Stick kopieren und versperrt aufbewahren." -ForegroundColor Yellow
    Write-Host "Ohne diese Datei ist keine Sicherung lesbar." -ForegroundColor Yellow
}
Write-Host "Für die anderen Rechner den Ordner kopieren: $paket"
