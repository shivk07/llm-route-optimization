# setup_github_repo.ps1
# ---------------------------------------------------------------------------
# One-shot setup: initialize a local git repo for this prototype and push it
# to GitHub. Run from the outputs folder in PowerShell.
#
# Usage:
#   .\setup_github_repo.ps1 -RepoName "llm-route-optimization" [-Private]
#
# If you have the GitHub CLI installed (gh --version works), the script
# creates the remote repo automatically. Otherwise it prints the exact
# commands to finish from the GitHub website.
# ---------------------------------------------------------------------------

param(
    [string]$RepoName  = "llm-route-optimization",
    [string]$UserName  = "CK",
    [string]$UserEmail = "vulchic@gmail.com",
    [switch]$Private
)

$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "=== LLM Route Optimization - GitHub setup ===" -ForegroundColor Cyan
Write-Host ""

# --- 1. Clean up any broken .git from sandbox ---
if (Test-Path ".git") {
    Write-Host "Removing existing .git folder (sandbox leftover)..." -ForegroundColor Yellow
    Remove-Item -Recurse -Force ".git"
}

# --- 2. git init ---
Write-Host "Initializing repository..." -ForegroundColor Green
git init -q
git branch -M main
git config user.name  $UserName
git config user.email $UserEmail

# --- 3. Stage and commit ---
if (Test-Path "__pycache__") { Remove-Item -Recurse -Force "__pycache__" }

Write-Host "Staging files..." -ForegroundColor Green
git add -A
$staged = git diff --cached --name-only
Write-Host ("  {0} files staged:" -f $staged.Count)
$staged | ForEach-Object { Write-Host "    $_" }

Write-Host ""
Write-Host "Creating initial commit..." -ForegroundColor Green

$commitMsg = @"
Initial prototype: LLM-powered multi-objective route optimization

Five-stage pipeline from the white paper:
  Stage 1: synthetic freight document ingestion
  Stage 2: Claude-based constraint extraction
  Stage 3: Haulage Constraint Ontology (HCO) normalization
  Stage 4: dual-principal objective weighting
  Stage 5: OR-Tools multi-objective VRP solver

Includes Flask web UI with Leaflet map, printable driver manifest,
driver labor + detention cost model, and HOS driving-time enforcement.
"@

git commit -q -m $commitMsg

git log --oneline -1

# --- 4. Create/push remote ---
$ghAvailable = $null
try { $ghAvailable = Get-Command gh -ErrorAction Stop } catch {}

if ($ghAvailable) {
    Write-Host ""
    Write-Host "GitHub CLI detected - creating remote..." -ForegroundColor Green
    $visibility = if ($Private) { "--private" } else { "--public" }
    gh repo create $RepoName $visibility --source=. --push --description "LLM-powered multi-objective route optimization prototype"
    Write-Host ""
    Write-Host "Done. View it with: gh repo view --web" -ForegroundColor Cyan
} else {
    Write-Host ""
    Write-Host "GitHub CLI not found. Finish manually:" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "  1. Go to https://github.com/new" -ForegroundColor White
    Write-Host "     - Repository name: $RepoName" -ForegroundColor White
    Write-Host "     - Leave it empty (no README, no .gitignore, no license)" -ForegroundColor White
    $vis = if ($Private) { "Private" } else { "Public" }
    Write-Host "     - Visibility: $vis" -ForegroundColor White
    Write-Host ""
    Write-Host "  2. Copy your GitHub username, then run:" -ForegroundColor White
    Write-Host ""
    Write-Host "     git remote add origin https://github.com/<your-username>/$RepoName.git" -ForegroundColor Green
    Write-Host "     git push -u origin main" -ForegroundColor Green
    Write-Host ""
    Write-Host "  If you'd like the CLI for next time:" -ForegroundColor DarkGray
    Write-Host "     winget install --id GitHub.cli" -ForegroundColor DarkGray
}

Write-Host ""
