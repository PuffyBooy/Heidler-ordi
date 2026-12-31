<#
.SYNOPSIS
  Richtet einen Arbeitsplatz ein: Zertifikat des Ordinationsservers und Symbol am Desktop.
.DESCRIPTION
  Den Ordner "arbeitsplatz" vom Server kopieren (USB-Stick) und dort arbeitsplatz-einrichten.cmd starten.
#>
[CmdletBinding()]
param([string]$Server = "", [switch]$OhneNachfrage)
$ErrorActionPreference = "Stop"
$ich = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $ich.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Bitte als Administrator ausführen (arbeitsplatz-einrichten.cmd macht das von selbst)."
}
if (-not $Server) { $Server = (Get-Content (Join-Path $PSScriptRoot "server.txt") -TotalCount 1).Trim() }
$adresse = "https://${Server}:8443"
$datei = Join-Path $PSScriptRoot "ordi-ca.crt"
$zertifikat = New-Object Security.Cryptography.X509Certificates.X509Certificate2 $datei

Write-Host "Server:        $adresse"
Write-Host "Fingerabdruck: $($zertifikat.Thumbprint)"
if (-not $OhneNachfrage) {
    Write-Host "Dieser Rechner vertraut danach dem Zertifikat des Ordinationsservers."
    if ((Read-Host "Stimmt der Fingerabdruck mit der Anzeige am Server überein? (j/n)") -ne "j") { throw "Abgebrochen, nichts geändert." }
}
Import-Certificate -FilePath $datei -CertStoreLocation Cert:\LocalMachine\Root | Out-Null

$edge = @(${env:ProgramFiles(x86)}, $env:ProgramFiles) | Where-Object { $_ } |
    ForEach-Object { Join-Path $_ "Microsoft\Edge\Application\msedge.exe" } | Where-Object { Test-Path $_ } | Select-Object -First 1
$shell = New-Object -ComObject WScript.Shell
$desktop = [Environment]::GetFolderPath("CommonDesktopDirectory")
if ($edge) {
    $symbol = $shell.CreateShortcut((Join-Path $desktop "Ordination Heidler.lnk"))
    $symbol.TargetPath = $edge
    $symbol.Arguments = "--app=$adresse/ --start-maximized"
    $symbol.Description = "Ordinationssoftware"
    $symbol.Save()
    Write-Host "Symbol am Desktop angelegt: Ordination Heidler" -ForegroundColor Green
} else {
    Write-Warning "Microsoft Edge wurde nicht gefunden. Bitte $adresse in Chrome öffnen."
}

& curl.exe -s --ssl-no-revoke --noproxy $Server --max-time 5 -o NUL "$adresse/api/ordi/lebt"
if ($LASTEXITCODE -eq 0) { Write-Host "Verbindung zum Server geprüft." -ForegroundColor Green }
else { Write-Warning "Der Server ist gerade nicht erreichbar (Code $LASTEXITCODE). Gleiches Netz? Netzwerkprofil am Server auf 'Privat'?" }
