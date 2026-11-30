<#  PowerShell-Tests fuer die erzeugten Skripte - laeuft in GitHub Actions auf
    windows-latest (Windows PowerShell 5.1 und PowerShell 7), Adminrechte.

      node tools/emit-scripts.js out
      powershell -ExecutionPolicy Bypass -File tools/test-powershell.ps1 -Root out [-Functional]

    1. Syntax: jedes .ps1 mit dem PowerShell-Parser; UTF-8 mit BOM (ohne BOM
       liest Windows PowerShell 5.1 Umlaute als ANSI).
    2. autounattend.xml ist wohlgeformtes XML.
    3. PSScriptAnalyzer, nur Schweregrad "Error" (wenn installiert).
    3b. Update-AppCache.ps1 -ParseOnly: ein Manifest, wie "winget download" es
        ablegt, wird richtig ausgewertet (stille Schalter, Erfolgscodes,
        Abhaengigkeiten, ZIP mit eingebettetem Installer).
    4. -Functional: Set-Tweaks.ps1 aus dem Profil "regtest" wirklich ausfuehren
       und die Werte aus samples/Beispiel.reg zuruecklesen; dasselbe Modul aus
       "voll" ausfuehren (alle Tweaks, Default-Profil einbinden); Diagnose.ps1
       laufen lassen; Install-Apps.ps1 aus "cache" mit einem vorbereiteten
       Offline-Cache (cmd.exe als Installer, Abhaengigkeit als ZIP), danach
       Install.ps1 aus "cache" mit Installationsbericht.
       Nur auf einem Wegwerf-System (CI-Runner) verwenden -
       die Tweaks aendern das System.  #>
param(
    [Parameter(Mandatory)][string]$Root,
    [switch]$Functional
)

$ErrorActionPreference = 'Stop'
$script:failures = 0
function Fail([string]$Message) {
    Write-Host ('FEHLER: ' + $Message) -ForegroundColor Red
    $script:failures++
}
function Ok([string]$Message) { Write-Host ('ok      ' + $Message) -ForegroundColor Green }

$Root = (Resolve-Path -LiteralPath $Root).Path
Write-Host ('PowerShell ' + $PSVersionTable.PSVersion + ' (' + $PSVersionTable.PSEdition + ')') -ForegroundColor Cyan

# ---------- 1. Syntax und Kodierung ----------
$scripts = @(Get-ChildItem -LiteralPath $Root -Recurse -Filter '*.ps1' -File)
if ($scripts.Count -eq 0) { Fail 'keine .ps1-Dateien gefunden'; exit 1 }
foreach ($f in $scripts) {
    $tokens = $null; $errors = $null
    [System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tokens, [ref]$errors) | Out-Null
    foreach ($e in $errors) {
        Fail ('{0}:{1}: {2}' -f $f.FullName.Substring($Root.Length + 1), $e.Extent.StartLineNumber, $e.Message)
    }
    $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
    if ($bytes.Length -lt 3 -or $bytes[0] -ne 0xEF -or $bytes[1] -ne 0xBB -or $bytes[2] -ne 0xBF) {
        Fail ('ohne UTF-8-BOM: ' + $f.FullName.Substring($Root.Length + 1))
    }
}
Ok ('Syntax: ' + $scripts.Count + ' Skripte geprueft')

# ---------- 2. Antwortdateien ----------
foreach ($x in @(Get-ChildItem -LiteralPath $Root -Recurse -Filter 'autounattend.xml' -File)) {
    try { [xml](Get-Content -LiteralPath $x.FullName -Raw) | Out-Null; Ok ('XML: ' + $x.FullName.Substring($Root.Length + 1)) }
    catch { Fail ('XML nicht wohlgeformt: ' + $x.FullName + ' - ' + $_.Exception.Message) }
}

# ---------- 3. PSScriptAnalyzer ----------
if (Get-Module -ListAvailable -Name PSScriptAnalyzer) {
    Import-Module PSScriptAnalyzer
    $found = @(Invoke-ScriptAnalyzer -Path $Root -Recurse -Severity Error)
    foreach ($r in $found) {
        Fail ('PSScriptAnalyzer {0}: {1}:{2} {3}' -f $r.RuleName, $r.ScriptName, $r.Line, $r.Message)
    }
    Ok ('PSScriptAnalyzer: ' + $found.Count + ' Fehler')
} else {
    Write-Host 'PSScriptAnalyzer nicht installiert - uebersprungen.' -ForegroundColor Yellow
}

# ---------- 3b. Offline-Cache: Manifest auswerten ----------
$cacheScript = @(Get-ChildItem -LiteralPath $Root -Recurse -Filter 'Update-AppCache.ps1' -File | Select-Object -First 1)
if ($cacheScript.Count -eq 0) { Fail 'Update-AppCache.ps1 nicht gefunden' }
else {
    $tmpM = Join-Path ([IO.Path]::GetTempPath()) ('oem-manifest-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -Path $tmpM -ItemType Directory -Force | Out-Null
    try {
        $exeFile = Join-Path $tmpM 'Test_1.0_Machine_X64_nullsoft.exe'
        [IO.File]::WriteAllText($exeFile, 'MZ')
        $sha = (Get-FileHash -LiteralPath $exeFile -Algorithm SHA256).Hash
        $yaml = @(
            <#  Format wie von winget (libyaml): lange Werte nach ~80 Zeichen auf
                eingerueckte Folgezeilen umgebrochen, Listen ohne Einrueckung. #>
            'PackageIdentifier: Test.Paket', 'PackageVersion: "1.0"', 'PackageName: Test',
            'ShortDescription: Ein langer Text, den libyaml nach ungefaehr achtzig Zeichen umbricht,',
            '  sodass die Fortsetzung tiefer eingerueckt in der naechsten Zeile steht.',
            "Description: 'Erster Absatz mit Doppelpunkt: und Raute # in einer Zeile, die umbricht",
            '  und weitergeht.', '', "  Zweiter Absatz mit ''Apostroph''.'",
            'Tags:', '- tag eins', '- ein sehr langer Tag, der ebenfalls ueber die Zeilenbreite hinausgeht und deshalb',
            '  umgebrochen wird', 'Description2: |-', '  Zeile: eins', '  # kein Kommentar',
            'Installers:', '  - Architecture: x64', '    InstallerType: nullsoft', ('    InstallerSha256: ' + $sha), '    Scope: machine',
            '    InstallerSwitches:', '      Silent: /S /NCRC', "      Custom: '/D=C:\x y'", '    InstallerSuccessCodes:', '      - 2', '      - 3221225477',
            '    Dependencies:', '      PackageDependencies:', '        - PackageIdentifier: Microsoft.VCRedist.2015+.x64', '          MinimumVersion: 14.0',
            'ManifestVersion: 1.6.0', 'ManifestType: merged')
        [IO.File]::WriteAllLines((Join-Path $tmpM 'Test_1.0_Machine_X64_nullsoft.yaml'), $yaml)
        $json = & (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File $cacheScript[0].FullName -ParseOnly (Join-Path $tmpM 'Test_1.0_Machine_X64_nullsoft.yaml') | Out-String
        $info = $json | ConvertFrom-Json
        $want = [ordered]@{ Id = 'Test.Paket'; Version = '1.0'; Type = 'nullsoft'; Silent = '/S /NCRC'; Custom = '/D=C:\x y'; Scope = 'machine'
            File = 'Test_1.0_Machine_X64_nullsoft.exe'; Installable = $true; SuccessCodes = '2,-1073741819'; Dependencies = 'Microsoft.VCRedist.2015+.x64' }
        foreach ($k in $want.Keys) {
            $actual = if ($info.$k -is [array]) { $info.$k -join ',' } else { $info.$k }
            if ($actual -ne $want[$k]) { Fail ('Manifest {0}: "{1}" statt "{2}"' -f $k, $actual, $want[$k]) }
        }
        Ok 'Update-AppCache.ps1 -ParseOnly wertet das Manifest aus'
    } catch { Fail ('Update-AppCache.ps1 -ParseOnly: ' + $_.Exception.Message) }
    finally { Remove-Item -LiteralPath $tmpM -Recurse -Force -ErrorAction SilentlyContinue }
}

# ---------- 4. Funktionstests ----------
if ($Functional) {
    function Find-OemModule([string]$Profile, [string]$Name) {
        foreach ($base in @('sources\$OEM$', '$OEM$')) {
            $p = Join-Path $Root (Join-Path $Profile (Join-Path $base ('$1\Install\Modules\' + $Name)))
            if (Test-Path -LiteralPath $p) { return $p }
        }
        return $null
    }
    <#  reg.exe ohne Abbruch: Windows PowerShell 5.1 macht aus jeder stderr-Zeile
        eines externen Programms einen Fehler, mit 'Stop' also einen Abbruch. #>
    function Invoke-Reg {
        $old = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try { & reg.exe @args 2>&1 | Out-Null; return $LASTEXITCODE }
        finally { $ErrorActionPreference = $old }
    }
    function Invoke-Isolated([string]$Path, [string[]]$Arguments) {
        $exe = (Get-Process -Id $PID).Path
        $all = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $Path) + $Arguments
        $out = & $exe @all 2>&1
        $code = $LASTEXITCODE
        $out | ForEach-Object { Write-Host ('        ' + $_) }
        return $code
    }

    $userKey = 'HKCU:\Software\OEM-Script-Gen-Test'
    $machineKey = 'HKLM:\SOFTWARE\OEM-Script-Gen-Test'
    $classKey = 'HKLM:\SOFTWARE\Classes\.oemscriptgentest'
    foreach ($k in @($userKey, $machineKey, $classKey)) { Remove-Item -LiteralPath $k -Recurse -Force -ErrorAction SilentlyContinue }

    # 4a. .reg-Werte schreiben und zuruecklesen
    $tweaks = Find-OemModule 'regtest' 'Set-Tweaks.ps1'
    if (-not $tweaks) { Fail 'regtest: Set-Tweaks.ps1 nicht gefunden' }
    else {
        $code = Invoke-Isolated $tweaks @()
        if ($code -ne 0) { Fail ('regtest: Set-Tweaks.ps1 Exitcode ' + $code) }
        $key = Get-Item -LiteralPath $userKey -ErrorAction SilentlyContinue
        if (-not $key) { Fail ('Schluessel fehlt: ' + $userKey) }
        else {
            function Check([string]$Name, $Expected, [string]$Kind) {
                $actual = $key.GetValue($Name, $null, 'DoNotExpandEnvironmentNames')
                $kindActual = if ($null -ne $actual) { [string]$key.GetValueKind($Name) } else { '' }
                $same = if ($Expected -is [array]) { $null -ne $actual -and (@(Compare-Object $Expected $actual -SyncWindow 0).Count -eq 0) } else { $actual -eq $Expected }
                if (-not $same -or ($Kind -and $kindActual -ne $Kind)) {
                    Fail ('{0}: {1} ({2}) statt {3} ({4})' -f $Name, ($actual -join ','), $kindActual, ($Expected -join ','), $Kind)
                } else { Ok ('Registry ' + $Name + ' = ' + ($actual -join ',') + ' (' + $kindActual + ')') }
            }
            Check '' 'Standardwert' 'String'
            Check 'Text' ('Gr' + [char]0xFC + [char]0xDF + 'e "zitiert" C:\Pfad\') 'String'
            Check 'DwordMax' -1 'DWord'
            Check 'DwordNull' 0 'DWord'
            Check 'Qword' ([int64]-1) 'QWord'
            Check 'Expand' '%SystemRoot%' 'ExpandString'
            Check 'Multi' @('a', [string][char]0xE4) 'MultiString'
            Check 'Binaer' ([byte[]]@(1, 2, 171)) 'Binary'
            if ($null -ne $key.GetValue('Weg')) { Fail 'Wert "Weg" haette geloescht werden muessen' } else { Ok 'Wert "Weg" geloescht' }
            if (Test-Path -LiteralPath ($userKey + '\Alt')) { Fail 'Schluessel "Alt" haette geloescht werden muessen' } else { Ok 'Schluessel "Alt" geloescht' }
        }
        $m = Get-ItemProperty -LiteralPath $machineKey -ErrorAction SilentlyContinue
        if (-not $m -or $m.Rechner -ne 1) { Fail 'HKLM-Wert "Rechner" fehlt' } else { Ok 'HKLM-Wert "Rechner"' }
        $c = (Get-Item -LiteralPath $classKey -ErrorAction SilentlyContinue)
        if (-not $c -or $c.GetValue('') -ne 'OEMScriptGenTestFile') { Fail 'HKCR wurde nicht nach HKLM\SOFTWARE\Classes geschrieben' } else { Ok 'HKCR -> HKLM\SOFTWARE\Classes' }

        # zweiter Lauf: Loeschen nicht vorhandener Werte/Schluessel darf nicht scheitern
        $code = Invoke-Isolated $tweaks @()
        if ($code -ne 0) { Fail ('regtest, zweiter Lauf: Exitcode ' + $code) } else { Ok 'zweiter Lauf ohne Fehler' }
    }

    # 4b. Volles Tweak-Modul inkl. Default-Profil (reg load)
    $full = Find-OemModule 'voll' 'Set-Tweaks.ps1'
    if (-not $full) { Fail 'voll: Set-Tweaks.ps1 nicht gefunden' }
    else {
        Remove-Item -LiteralPath $userKey -Recurse -Force -ErrorAction SilentlyContinue
        <#  Ausgangszustand im Default-Profil festlegen - sonst koennte ein Wert,
            den das Runner-Image schon mitbringt, den Test zufaellig bestehen. #>
        $hive = Join-Path $env:SystemDrive 'Users\Default\NTUSER.DAT'
        if ((Invoke-Reg load 'HKLM\OEMTESTDEFAULT' $hive) -eq 0) {
            $null = Invoke-Reg delete 'HKLM\OEMTESTDEFAULT\Software\OEM-Script-Gen-Test' /f
            $null = Invoke-Reg add 'HKLM\OEMTESTDEFAULT\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' /v HideFileExt /t REG_DWORD /d 1 /f
            $null = Invoke-Reg unload 'HKLM\OEMTESTDEFAULT'
        } else { Fail 'Default-Profil laesst sich vor dem Test nicht einbinden' }
        $code = Invoke-Isolated $full @()
        if ($code -ne 0) { Fail ('voll: Set-Tweaks.ps1 Exitcode ' + $code) } else { Ok 'voll: Set-Tweaks.ps1' }
        $hive = Join-Path $env:SystemDrive 'Users\Default\NTUSER.DAT'
        if ((Invoke-Reg load 'HKLM\OEMTESTDEFAULT' $hive) -ne 0) { Fail 'Default-Profil laesst sich nicht pruefen (noch eingebunden?)' }
        else {
            try {
                $testKey = 'Registry::HKEY_LOCAL_MACHINE\OEMTESTDEFAULT\Software\OEM-Script-Gen-Test'
                $v = (Get-ItemProperty -LiteralPath $testKey -ErrorAction SilentlyContinue).DwordMax
                <#  0xFFFFFFFF: je nach Weg als Int32 -1 oder als 4294967295 gelesen #>
                if (-not ($v -eq -1 -or $v -eq 4294967295)) {
                    Fail ('Default-Profil: Wert aus Beispiel.reg fehlt (gelesen: ' + $v + ')')
                    Write-Host ('        Schluessel vorhanden: ' + (Test-Path -LiteralPath $testKey))
                    Get-ChildItem -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\OEMTESTDEFAULT\Software' -ErrorAction SilentlyContinue |
                        ForEach-Object { Write-Host ('        Software\' + $_.PSChildName) }
                    Get-ItemProperty -LiteralPath $testKey -ErrorAction SilentlyContinue | Format-List | Out-String | Write-Host
                } else { Ok 'Default-Profil: Wert aus Beispiel.reg vorhanden' }
                $ro = (Get-ItemProperty -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\OEMTESTDEFAULT\Software\Microsoft\Windows\CurrentVersion\RunOnce' -ErrorAction SilentlyContinue).'OEM-UserOnce'
                if ($ro -notmatch 'UserOnce\.ps1') { Fail 'Default-Profil: RunOnce-Eintrag OEM-UserOnce fehlt' } else { Ok ('Default-Profil: RunOnce ' + $ro) }
                $h = (Get-ItemProperty -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\OEMTESTDEFAULT\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' -ErrorAction SilentlyContinue).HideFileExt
                if ($h -ne 0) { Fail 'Default-Profil: Tweak HideFileExt fehlt' } else { Ok 'Default-Profil: Tweak HideFileExt' }
            } finally {
                [gc]::Collect(); [gc]::WaitForPendingFinalizers()
                $null = Invoke-Reg unload 'HKLM\OEMTESTDEFAULT'
            }
        }
    }

    # 4c. Einmal-Skript je Benutzer (perUser-Tweaks, z. B. Suchfeld nur als Symbol)
    $userOnce = Join-Path $env:ProgramData 'OEM-Setup\UserOnce.ps1'
    if (-not (Test-Path -LiteralPath $userOnce)) { Fail ('Einmal-Skript fehlt: ' + $userOnce) }
    else {
        $tokens = $null; $errors = $null
        [System.Management.Automation.Language.Parser]::ParseFile($userOnce, [ref]$tokens, [ref]$errors) | Out-Null
        if ($errors) { $errors | ForEach-Object { Fail ('UserOnce.ps1: ' + $_.Message) } }
        Set-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search' -Name 'SearchboxTaskbarMode' -Value 2 -Type DWord -ErrorAction SilentlyContinue
        $code = Invoke-Isolated $userOnce @()
        $mode = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search' -ErrorAction SilentlyContinue).SearchboxTaskbarMode
        if ($code -ne 0 -or $mode -ne 1) { Fail ('UserOnce.ps1: Exitcode ' + $code + ', SearchboxTaskbarMode = ' + $mode + ' statt 1') }
        else { Ok 'UserOnce.ps1 setzt SearchboxTaskbarMode = 1 (nur Symbol)' }
    }

    # 4e. Offline-Cache: Paket und Abhaengigkeit (ZIP) ohne winget installieren
    $apps = Find-OemModule 'cache' 'Install-Apps.ps1'
    if (-not $apps) { Fail 'cache: Install-Apps.ps1 nicht gefunden' }
    else {
        $cacheDir = Join-Path (Split-Path -Parent (Split-Path -Parent $apps)) 'Apps\Cache'
        $mark = Join-Path ([IO.Path]::GetTempPath()) ('oem-cache-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -Path $mark -ItemType Directory -Force | Out-Null
        $cmd = Join-Path $env:SystemRoot 'System32\cmd.exe'
        $appDir = Join-Path $cacheDir 'OemTest.App'
        $depDir = Join-Path $cacheDir 'OemTest.Dep'
        New-Item -Path $appDir, $depDir, (Join-Path $mark 'zip\sub') -ItemType Directory -Force | Out-Null
        Copy-Item -LiteralPath $cmd -Destination (Join-Path $appDir 'setup.exe')
        Copy-Item -LiteralPath $cmd -Destination (Join-Path $mark 'zip\sub\dep.exe')
        Compress-Archive -Path (Join-Path $mark 'zip\*') -DestinationPath (Join-Path $depDir 'dep.zip')
        $utf8 = New-Object System.Text.UTF8Encoding $false
        [IO.File]::WriteAllText((Join-Path $appDir 'oem-cache.json'), ([ordered]@{
            Id = 'OemTest.App'; Version = '1.0'; File = 'setup.exe'; Type = 'exe'; EffectiveType = 'exe'
            Silent = ('/c echo app>"' + (Join-Path $mark 'app.txt') + '"'); Custom = ''; SuccessCodes = @(); Scope = 'machine'
            Dependencies = @('OemTest.Dep'); Installable = $true; Reason = '' } | ConvertTo-Json), $utf8)
        [IO.File]::WriteAllText((Join-Path $depDir 'oem-cache.json'), ([ordered]@{
            Id = 'OemTest.Dep'; Version = '2.0'; File = 'dep.zip'; Type = 'zip'; EffectiveType = 'exe'; NestedFile = 'sub\dep.exe'
            Silent = ('/c echo dep>"' + (Join-Path $mark 'dep.txt') + '"'); SuccessCodes = @(); Dependencies = @(); Installable = $true } | ConvertTo-Json), $utf8)
        <# Zweites Paket: der Bericht muss je Paket eine eigene Zeile haben #>
        $zweiDir = Join-Path $cacheDir 'OemTest.Zwei'
        New-Item -Path $zweiDir -ItemType Directory -Force | Out-Null
        Copy-Item -LiteralPath $cmd -Destination (Join-Path $zweiDir 'zwei.exe')
        [IO.File]::WriteAllText((Join-Path $zweiDir 'oem-cache.json'), ([ordered]@{
            Id = 'OemTest.Zwei'; Version = '3.1'; File = 'zwei.exe'; Type = 'exe'; EffectiveType = 'exe'
            Silent = '/c exit 0'; SuccessCodes = @(); Dependencies = @(); Installable = $true } | ConvertTo-Json), $utf8)
        Remove-Item -LiteralPath (Join-Path $cacheDir 'HIER-CACHE-ABLEGEN.txt') -Force -ErrorAction SilentlyContinue
        $code = Invoke-Isolated $apps @()
        if ($code -ne 0) { Fail ('cache: Install-Apps.ps1 Exitcode ' + $code) }
        elseif (-not (Test-Path -LiteralPath (Join-Path $mark 'app.txt'))) { Fail 'cache: Paket aus dem Cache wurde nicht ausgefuehrt' }
        elseif (-not (Test-Path -LiteralPath (Join-Path $mark 'dep.txt'))) { Fail 'cache: Abhaengigkeit (ZIP) aus dem Cache wurde nicht ausgefuehrt' }
        else { Ok 'cache: Paket und Abhaengigkeit aus dem Offline-Cache installiert' }

        # 4f. Install.ps1 komplett (Manuell): Installationsbericht mit Ablauf und Anwendungen
        $main = Join-Path (Split-Path -Parent (Split-Path -Parent $apps)) 'Install.ps1'
        $code = Invoke-Isolated $main @('-Phase', 'Manual')
        $logDir = Join-Path (Split-Path -Parent $main) 'Logs'
        $mdReport = Join-Path $logDir 'Installationsbericht.md'
        if ($code -ne 0) { Fail ('cache: Install.ps1 Exitcode ' + $code) }
        elseif (-not (Test-Path -LiteralPath $mdReport) -or -not (Test-Path -LiteralPath (Join-Path $logDir 'Installationsbericht.html'))) { Fail 'Installationsbericht fehlt' }
        else {
            $text = Get-Content -LiteralPath $mdReport -Raw -Encoding UTF8
            $want = @('OEM-Installation durchgef', '| Manuell | Anwendungen | OK |', '| Testpaket | OemTest.App | Offline-Cache | 1.0 | OK |',
                '| Zweites Paket | OemTest.Zwei | Offline-Cache | 3.1 | OK |', '2 von 2 Paketen installiert, davon 2 aus dem Offline-Cache', 'OEM Script Generator', 'Dirk M')
            $missing = @($want | Where-Object { -not $text.Contains($_) })
            if ($missing.Count) { Fail ('Installationsbericht ohne: ' + ($missing -join ' / ')); Write-Host $text }
            else { Ok 'Installationsbericht (Markdown und HTML) mit Ablauf und Anwendungen' }
        }
        Remove-Item -LiteralPath $mark -Recurse -Force -ErrorAction SilentlyContinue
    }

    # 4d. Diagnose.ps1 darf nicht abbrechen
    foreach ($profile in @('voll', 'standard')) {
        $diag = $null
        foreach ($base in @('sources\$OEM$', '$OEM$')) {
            $p = Join-Path $Root (Join-Path $profile (Join-Path $base '$1\Install\Diagnose.ps1'))
            if (Test-Path -LiteralPath $p) { $diag = $p; break }
        }
        if (-not $diag) { Fail ($profile + ': Diagnose.ps1 nicht gefunden'); continue }
        $out = & (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File $diag 2>&1
        $text = ($out | Out-String)
        if ($text -match 'ParserError|Exception calling|is not recognized as the name of a cmdlet|CommandNotFoundException') {
            Fail ($profile + ': Diagnose.ps1 meldet einen Skriptfehler')
            Write-Host $text
        } else { Ok ($profile + ': Diagnose.ps1 laeuft durch') }
    }

    # 4e. Edge-Profil-Backup: samples\EdgeBackup_*.zip (Backslash-Eintraege wie
    #     Compress-Archive unter 5.1) und .7z (7-Zip, LZMA2 wie Backup-EdgeProfile.ps1)
    #     in ein leeres LOCALAPPDATA zurueckspielen - .7z mit dem 7-Zip des Runners
    $edgeHelper = $null
    foreach ($base in @('sources\$OEM$', '$OEM$')) {
        $p = Join-Path $Root (Join-Path 'edge' (Join-Path $base '$1\Install\EdgeBackup\Restore-EdgeProfile.ps1'))
        if (Test-Path -LiteralPath $p) { $edgeHelper = $p; break }
    }
    if (-not $edgeHelper) { Fail 'edge: Restore-EdgeProfile.ps1 nicht gefunden' }
    else {
        $sevenZip = Join-Path $env:ProgramFiles '7-Zip\7z.exe'
        foreach ($ext in @('zip', '7z')) {
            if ($ext -eq '7z' -and -not (Test-Path -LiteralPath $sevenZip) -and -not (Get-Command 7z.exe -ErrorAction SilentlyContinue)) {
                Write-Host 'edge: 7-Zip fehlt auf dem Runner - .7z uebersprungen' -ForegroundColor Yellow
                continue
            }
            $edgeSample = Join-Path (Split-Path -Parent $PSScriptRoot) ('samples\EdgeBackup_REFERENZ-VM_Default_2026-07-10_083000.' + $ext)
            $lad = Join-Path ([IO.Path]::GetTempPath()) ('oem-edge-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
            New-Item -Path $lad -ItemType Directory -Force | Out-Null
            $out = & (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File $edgeHelper `
                -Archive $edgeSample -ProfileName 'Default' -LocalAppData $lad -Force -NoPause 2>&1
            $code = $LASTEXITCODE
            $target = Join-Path $lad 'Microsoft\Edge\User Data\Default'
            $extFile = Join-Path $target 'Local Extension Settings\odfafepnkmbhccpbejgmiehpchacaeak\000003.log'
            if ($code -ne 0) { Fail ('edge ' + $ext + ': Restore-EdgeProfile.ps1 Exitcode ' + $code); Write-Host ($out | Out-String) }
            elseif (-not (Test-Path -LiteralPath $extFile) -or -not (Test-Path -LiteralPath (Join-Path $target 'Preferences'))) {
                Fail ('edge ' + $ext + ': Extension-Einstellungen oder Preferences nicht zurueckgespielt'); Write-Host ($out | Out-String)
            } else { Ok ('edge: .' + $ext + '-Backup in ein neues Edge-Profil zurueckgespielt') }
            Remove-Item -LiteralPath $lad -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    foreach ($k in @($userKey, $machineKey, $classKey)) { Remove-Item -LiteralPath $k -Recurse -Force -ErrorAction SilentlyContinue }
}

if ($script:failures) {
    Write-Host ('test-powershell: ' + $script:failures + ' Fehler.') -ForegroundColor Red
    exit 1
}
Write-Host 'test-powershell: alles in Ordnung.' -ForegroundColor Green
exit 0
