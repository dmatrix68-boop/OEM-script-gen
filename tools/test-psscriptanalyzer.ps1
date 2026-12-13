<#  PSScriptAnalyzer fuer die erzeugten Skripte und die Werkzeuge in tools/.
    Laeuft in GitHub Actions (Job "psscriptanalyzer"), geht aber auch lokal:

      node tools/emit-scripts.js out
      pwsh -Command "./tools/test-psscriptanalyzer.ps1 -Path out, tools"

    Regeln und Ausnahmen: PSScriptAnalyzerSettings.psd1 im Wurzelverzeichnis.
    Dieselbe Stelle in mehreren Profilen (die Profile teilen sich die Module)
    wird nur einmal gemeldet. In GitHub Actions erscheint jeder Fund als
    Annotation und als Tabelle in der Zusammenfassung des Laufs.
    Exitcode 1, sobald es einen Fund gibt.  #>
param(
    [Parameter(Mandatory)][string[]]$Path,
    [string]$Settings = (Join-Path (Split-Path -Parent $PSScriptRoot) 'PSScriptAnalyzerSettings.psd1'),
    [version]$MinimumVersion = '1.25.0'
)

$ErrorActionPreference = 'Stop'
$repo = (Split-Path -Parent $PSScriptRoot)

$module = Get-Module -ListAvailable -Name PSScriptAnalyzer | Sort-Object Version -Descending | Select-Object -First 1
if (-not $module -or $module.Version -lt $MinimumVersion) {
    Write-Host ('PSScriptAnalyzer {0} oder neuer fehlt - Install-Module PSScriptAnalyzer -Scope CurrentUser' -f $MinimumVersion) -ForegroundColor Red
    exit 2
}
Import-Module $module.Path
Write-Host ('PowerShell {0}, PSScriptAnalyzer {1}, Einstellungen {2}' -f $PSVersionTable.PSVersion, $module.Version, $Settings) -ForegroundColor Cyan

function Get-ShortPath([string]$FullName) {
    $full = [IO.Path]::GetFullPath($FullName)
    $base = [IO.Path]::GetFullPath($repo).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if ($full.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { return $full.Substring($base.Length).Replace('\', '/') }
    return $full.Replace('\', '/')
}

$all = @()
$fileCount = 0
foreach ($p in $Path) {
    $resolved = (Resolve-Path -LiteralPath $p).Path
    $fileCount += @(Get-ChildItem -LiteralPath $resolved -Recurse -File -Include '*.ps1', '*.psm1', '*.psd1').Count
    $all += @(Invoke-ScriptAnalyzer -Path $resolved -Recurse -Settings $Settings)
}

<#  Dieselbe Meldung an derselben Zeile desselben Moduls in mehreren Profilen
    zaehlt einmal; gezeigt wird die erste Fundstelle samt Anzahl der Profile. #>
$groups = @($all | Group-Object { '{0}|{1}|{2}|{3}' -f $_.ScriptName, $_.Line, $_.RuleName, $_.Message } |
    Sort-Object { $_.Group[0].ScriptName }, { $_.Group[0].Line })

$gha = [bool]$env:GITHUB_ACTIONS
foreach ($g in $groups) {
    $r = $g.Group[0]
    $file = Get-ShortPath $r.ScriptPath
    $more = if ($g.Count -gt 1) { ' (+{0} weitere Profile)' -f ($g.Count - 1) } else { '' }
    Write-Host ('{0} {1} {2}:{3}{4}' -f $r.Severity, $r.RuleName, $file, $r.Line, $more) -ForegroundColor Red
    Write-Host ('        ' + $r.Message)
    if ($gha) {
        $level = if ([string]$r.Severity -eq 'Error' -or [string]$r.Severity -eq 'ParseError') { 'error' } else { 'warning' }
        $msg = ($r.Message + $more) -replace '%', '%25' -replace "`r", '%0D' -replace "`n", '%0A'
        <#  Annotationen direkt an der Datei gehen nur fuer Dateien im Repository;
            erzeugte Skripte (out/...) bekommen eine Annotation ohne Dateibezug. #>
        if (@(git -C $repo ls-files -- $file).Count) {
            Write-Host ('::{0} file={1},line={2},col={3},title=PSScriptAnalyzer {4}::{5}' -f $level, $file, $r.Line, $r.Column, $r.RuleName, $msg)
        } else {
            Write-Host ('::{0} title=PSScriptAnalyzer {1}::{2}:{3} {4}' -f $level, $r.RuleName, $file, $r.Line, $msg)
        }
    }
}

if ($env:GITHUB_STEP_SUMMARY) {
    $md = @('## PSScriptAnalyzer', '', ('{0} Dateien geprueft, PSScriptAnalyzer {1}, Regeln aus `PSScriptAnalyzerSettings.psd1`.' -f $fileCount, $module.Version), '')
    if ($groups.Count -eq 0) { $md += 'Keine Funde.' }
    else {
        $md += @('| Schweregrad | Regel | Datei | Zeile | Meldung |', '|---|---|---|---|---|')
        foreach ($g in $groups) {
            $r = $g.Group[0]
            $md += ('| {0} | {1} | `{2}` | {3} | {4} |' -f $r.Severity, $r.RuleName, (Get-ShortPath $r.ScriptPath), $r.Line, ($r.Message -replace '\|', '\|' -replace '\r?\n', ' '))
        }
    }
    $md -join "`n" | Out-File -FilePath $env:GITHUB_STEP_SUMMARY -Append -Encoding utf8
}

if ($groups.Count) {
    Write-Host ('test-psscriptanalyzer: {0} Funde ({1} Meldungen) in {2} Dateien.' -f $groups.Count, $all.Count, $fileCount) -ForegroundColor Red
    exit 1
}
Write-Host ('test-psscriptanalyzer: {0} Dateien ohne Funde.' -f $fileCount) -ForegroundColor Green
exit 0
