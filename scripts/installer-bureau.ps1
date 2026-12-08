<#
.SYNOPSIS
  Installe Bourse Tracker comme application de bureau Windows : icône, raccourcis Bureau et menu Démarrer.

.DESCRIPTION
  Le raccourci lance « pythonw -m bourse_tracker.desktop » (aucune console) depuis le dossier du projet.
  L'application s'ouvre dans sa propre fenêtre ; la fermer arrête le serveur local.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\installer-bureau.ps1
  powershell -ExecutionPolicy Bypass -File scripts\installer-bureau.ps1 -Desinstaller
#>
param([switch]$Desinstaller)

$ErrorActionPreference = "Stop"
$projet = Split-Path -Parent $PSScriptRoot
$nom = "Bourse Tracker"
$dossierApp = Join-Path $env:LOCALAPPDATA "BourseTracker"
$icone = Join-Path $dossierApp "bourse-tracker.ico"
$raccourcis = @(
  (Join-Path ([Environment]::GetFolderPath("Desktop")) "$nom.lnk"),
  (Join-Path ([Environment]::GetFolderPath("Programs")) "$nom.lnk")
)

if ($Desinstaller) {
  foreach ($r in $raccourcis) { if (Test-Path $r) { Remove-Item $r; Write-Host "Supprimé : $r" } }
  Write-Host "Raccourcis retirés. Les données de l'application restent dans $dossierApp."
  exit 0
}

# Python du projet (environnement virtuel) ou Python du système
$pythonw = Join-Path $projet ".venv\Scripts\pythonw.exe"
$python = Join-Path $projet ".venv\Scripts\python.exe"
if (-not (Test-Path $pythonw)) {
  $pythonw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
  $python = (Get-Command python.exe -ErrorAction SilentlyContinue).Source
}
if (-not $pythonw) { throw "Python introuvable : créez l'environnement .venv (voir README)." }

# Icône générée à partir du logo
New-Item -ItemType Directory -Force $dossierApp | Out-Null
Push-Location $projet
try { & $python -c "from bourse_tracker.icon import write_icon; write_icon(r'$icone')" } finally { Pop-Location }

$shell = New-Object -ComObject WScript.Shell
foreach ($r in $raccourcis) {
  $lnk = $shell.CreateShortcut($r)
  $lnk.TargetPath = $pythonw
  $lnk.Arguments = "-m bourse_tracker.desktop"
  $lnk.WorkingDirectory = $projet
  $lnk.IconLocation = "$icone,0"
  $lnk.Description = "Suivi de cours boursiers avec croisement des sources"
  $lnk.Save()
  Write-Host "Créé : $r"
}
Write-Host "Bourse Tracker est installé : double-cliquez sur l'icône du Bureau ou cherchez-le dans le menu Démarrer."
