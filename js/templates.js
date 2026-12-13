/* Erzeugt sämtliche Dateien der $OEM$-Struktur. */
(function (global) {
  'use strict';

  const NL = '\r\n';

  /* ---------- Hilfsfunktionen ---------- */

  function psq(s) { return "'" + String(s === null || s === undefined ? '' : s).replace(/'/g, "''") + "'"; }

  function psArray(items, indent) {
    const pad = ' '.repeat(indent || 0);
    return items.map((i) => pad + psq(i)).join(',' + NL);
  }

  function toCRLF(s) { return s.replace(/\r?\n/g, NL); }

  function banner(title, project) {
    return toCRLF([
      '#requires -Version 5.1',
      '<#',
      '    ' + title,
      '    Projekt : ' + (project || '-'),
      '    Erzeugt : ' + new Date().toISOString().slice(0, 19).replace('T', ' '),
      '    Quelle  : OEM Script Generator',
      '',
      '    Automatisch erzeugt - Aenderungen gehen beim naechsten Export verloren.',
      '#>',
      ''
    ].join('\n'));
  }

  function relFromRoot(installRoot) {
    // 'C:\Install' -> 'Install'  (Ablage unter $OEM$\$1\)
    return String(installRoot).replace(/^[A-Za-z]:\\?/, '').replace(/\\+$/, '') || 'Install';
  }

  /* ---------- Lib/OEM-Common.ps1 ---------- */

  function libCommon(st) {
    return banner('Gemeinsame Funktionen fuer alle Installationsschritte.', st.meta.name) + toCRLF(`
$Global:OemRoot = Split-Path -Parent $PSScriptRoot
$Global:OemLogDir = Join-Path $Global:OemRoot 'Logs'
$Global:OemLogFile = Join-Path $Global:OemLogDir 'oem-setup.log'
$script:MountedHives = @()
$script:UserRegRoots = $null

function Initialize-OemLog {
    param([string]$Name = 'oem-setup')
    if (-not (Test-Path -LiteralPath $Global:OemLogDir)) {
        New-Item -Path $Global:OemLogDir -ItemType Directory -Force | Out-Null
    }
    $Global:OemLogFile = Join-Path $Global:OemLogDir ($Name + '.log')
}

function Write-Log {
    param(
        [Parameter(Mandatory)][string]$Message,
        [ValidateSet('Info','Warn','Error','Step','Debug')][string]$Level = 'Info'
    )
    $line = '[{0}] [{1}] {2}' -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $Level.ToUpper().PadRight(5), $Message
    switch ($Level) {
        'Error' { Write-Host $line -ForegroundColor Red }
        'Warn'  { Write-Host $line -ForegroundColor Yellow }
        'Step'  { Write-Host $line -ForegroundColor Cyan }
        'Debug' { Write-Verbose $line }
        default { Write-Host $line }
    }
    <#  Global, nicht $script: - eine ueber mehrere Skript-Scopes dot-gesourcte
        Funktion sieht sonst je nach Aufrufweg eine leere Variable. #>
    if (-not $Global:OemLogFile) {
        $Global:OemLogFile = Join-Path $Global:OemLogDir 'oem-setup.log'
    }
    try { Add-Content -LiteralPath $Global:OemLogFile -Value $line -Encoding UTF8 -ErrorAction Stop } catch { }
}

function Test-OemAdmin {
    try {
        $id = [Security.Principal.WindowsIdentity]::GetCurrent()
        return ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch { return $false }
}

function Test-OemSystem {
    try { return [Security.Principal.WindowsIdentity]::GetCurrent().IsSystem } catch { return $false }
}

<#  Benutzer-Registry: laeuft das Skript als SYSTEM, existiert kein sinnvolles HKCU.
    Dann werden das Default-Profil und optional alle vorhandenen Profile eingebunden. #>
function Open-UserHives {
    param([switch]$IncludeExistingProfiles)

    $roots = @()
    $script:MountedHives = @()

    if (-not (Test-OemSystem)) {
        $roots += 'Registry::HKEY_CURRENT_USER'
        if (-not $IncludeExistingProfiles) {
            $script:UserRegRoots = $roots
            return $roots
        }
    }

    $defaultHive = Join-Path $env:SystemDrive 'Users\\Default\\NTUSER.DAT'
    if (Test-Path -LiteralPath $defaultHive) {
        $key = 'OEM_DEFAULTUSER'
        & reg.exe load "HKLM\\$key" "$defaultHive" > $null 2>&1
        if ($LASTEXITCODE -eq 0) {
            $script:MountedHives += $key
            $roots += "Registry::HKEY_LOCAL_MACHINE\\$key"
            Write-Log 'Default-Benutzerprofil (NTUSER.DAT) eingebunden.' -Level Debug
        } else {
            Write-Log 'Default-Benutzerprofil konnte nicht eingebunden werden.' -Level Warn
        }
    }

    if ($IncludeExistingProfiles) {
        $profileList = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList'
        Get-ChildItem -Path $profileList -ErrorAction SilentlyContinue |
            Where-Object { $_.PSChildName -match '^S-1-5-21-' } | ForEach-Object {
                $sid = $_.PSChildName
                $path = (Get-ItemProperty -Path $_.PSPath -Name ProfileImagePath -ErrorAction SilentlyContinue).ProfileImagePath
                if (Test-Path -LiteralPath "Registry::HKEY_USERS\\$sid") {
                    $roots += "Registry::HKEY_USERS\\$sid"
                } elseif ($path -and (Test-Path -LiteralPath (Join-Path $path 'NTUSER.DAT'))) {
                    $key = 'OEM_' + $sid
                    & reg.exe load "HKLM\\$key" (Join-Path $path 'NTUSER.DAT') > $null 2>&1
                    if ($LASTEXITCODE -eq 0) {
                        $script:MountedHives += $key
                        $roots += "Registry::HKEY_LOCAL_MACHINE\\$key"
                    }
                }
            }
    }

    if ($roots.Count -eq 0) { $roots = @('Registry::HKEY_CURRENT_USER') }
    $script:UserRegRoots = $roots
    return $roots
}

function Close-UserHives {
    if (-not $script:MountedHives -or $script:MountedHives.Count -eq 0) { return }
    [gc]::Collect()
    [gc]::WaitForPendingFinalizers()
    foreach ($key in $script:MountedHives) {
        & reg.exe unload "HKLM\\$key" > $null 2>&1
        if ($LASTEXITCODE -ne 0) {
            Start-Sleep -Milliseconds 500
            [gc]::Collect()
            & reg.exe unload "HKLM\\$key" > $null 2>&1
        }
    }
    $script:MountedHives = @()
    $script:UserRegRoots = $null
}

function Get-UserRegRoots {
    if ($script:UserRegRoots) { return $script:UserRegRoots }
    return @('Registry::HKEY_CURRENT_USER')
}

function Set-RegValue {
    param(
        [ValidateSet('Machine','User')][string]$Scope = 'Machine',
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string]$Name,
        [ValidateSet('DWord','QWord','String','ExpandString','MultiString','Binary')][string]$Type = 'DWord',
        $Value
    )
    $roots = if ($Scope -eq 'Machine') { @('Registry::HKEY_LOCAL_MACHINE') } else { Get-UserRegRoots }
    $propName = if ($Name -eq '(Default)') { '(default)' } else { $Name }
    foreach ($root in $roots) {
        $full = $root.TrimEnd('\\') + '\\' + $Path.TrimStart('\\')
        try {
            if (-not (Test-Path -LiteralPath $full)) { New-Item -Path $full -Force -ErrorAction Stop | Out-Null }
            New-ItemProperty -LiteralPath $full -Name $propName -PropertyType $Type -Value $Value -Force -ErrorAction Stop | Out-Null
        } catch {
            Write-Log ('Registry nicht gesetzt: {0} -> {1} ({2})' -f $full, $propName, $_.Exception.Message) -Level Warn
        }
    }
}

function Remove-RegValue {
    param(
        [ValidateSet('Machine','User')][string]$Scope = 'Machine',
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string]$Name
    )
    $roots = if ($Scope -eq 'Machine') { @('Registry::HKEY_LOCAL_MACHINE') } else { Get-UserRegRoots }
    $propName = if ($Name -eq '(Default)') { '(default)' } else { $Name }
    foreach ($root in $roots) {
        $full = $root.TrimEnd('\\') + '\\' + $Path.TrimStart('\\')
        if (-not (Test-Path -LiteralPath $full)) { continue }
        try {
            Remove-ItemProperty -LiteralPath $full -Name $propName -Force -ErrorAction Stop
        } catch [System.Management.Automation.PSArgumentException] {
            # Wert gibt es nicht - nichts zu tun
        } catch {
            Write-Log ('Registry-Wert nicht entfernt: {0} -> {1} ({2})' -f $full, $propName, $_.Exception.Message) -Level Warn
        }
    }
}

function Remove-RegKey {
    param(
        [ValidateSet('Machine','User')][string]$Scope = 'Machine',
        [Parameter(Mandatory)][string]$Path
    )
    $roots = if ($Scope -eq 'Machine') { @('Registry::HKEY_LOCAL_MACHINE') } else { Get-UserRegRoots }
    foreach ($root in $roots) {
        $full = $root.TrimEnd('\\') + '\\' + $Path.TrimStart('\\')
        if (-not (Test-Path -LiteralPath $full)) { continue }
        try {
            Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction Stop
        } catch {
            Write-Log ('Registry-Schluessel nicht entfernt: {0} ({1})' -f $full, $_.Exception.Message) -Level Warn
        }
    }
}

function Invoke-Step {
    param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][scriptblock]$Body)
    Write-Log ('--- ' + $Name) -Level Step
    $sw = [Diagnostics.Stopwatch]::StartNew()
    try {
        # Out-Host: was das Modul nebenbei ausgibt, landet im Transcript, nicht im
        # Rueckgabewert. Sonst gaebe die Funktion ein Array aus Ausgabe und $false
        # zurueck - und ein nicht leeres Array gilt als wahr, die Zusammenfassung
        # meldete OK, obwohl das Modul gescheitert war.
        & $Body | Out-Host
        Write-Log ('{0} abgeschlossen ({1:n1} s)' -f $Name, $sw.Elapsed.TotalSeconds)
        return $true
    } catch {
        Write-Log ('{0} fehlgeschlagen: {1}' -f $Name, $_.Exception.Message) -Level Error
        return $false
    }
}

<#  Fuehrt einen Block mit harter Zeitgrenze aus. Noetig fuer Netzwerk- und
    Dienst-Cmdlets: im specialize-Pass warten sie unter Umstaenden endlos auf
    einen Stack, der noch nicht bereit ist, und blockieren damit das gesamte
    Windows-Setup. Der Block laeuft in einem eigenen Runspace und kennt die
    Funktionen aus dieser Datei NICHT. #>
function Invoke-WithTimeout {
    param(
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][scriptblock]$Body,
        [int]$TimeoutSeconds = 120
    )
    $job = $null
    try {
        $job = Start-Job -ScriptBlock $Body -ErrorAction Stop
    } catch {
        Write-Log ('{0}: Hintergrundauftrag nicht startbar ({1}) - uebersprungen.' -f $Name, $_.Exception.Message) -Level Warn
        return $false
    }
    if (Wait-Job -Job $job -Timeout $TimeoutSeconds) {
        $failed = ($job.State -eq 'Failed')
        $reason = $null
        if ($failed) {
            $reason = $job.ChildJobs[0].JobStateInfo.Reason.Message
            if (-not $reason) { $reason = ($job.ChildJobs[0].Error | Select-Object -First 1) }
        }
        $out = Receive-Job -Job $job -ErrorAction SilentlyContinue 2>&1
        $errs = @($out | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] })
        if ($failed -or $errs.Count -gt 0) {
            $msg = if ($reason) { $reason } elseif ($errs.Count -gt 0) { $errs[0].ToString() } else { 'unbekannter Fehler' }
            Write-Log ('{0}: {1}' -f $Name, $msg) -Level Warn
            Remove-Job -Job $job -Force -ErrorAction SilentlyContinue
            return $false
        }
        if ($out) {
            Write-Log ('{0}: {1}' -f $Name, (($out | Select-Object -First 3) -join ' | ')) -Level Debug
        }
        Remove-Job -Job $job -Force -ErrorAction SilentlyContinue
        return $true
    }
    Write-Log ('{0}: Zeitueberschreitung nach {1} s - abgebrochen.' -f $Name, $TimeoutSeconds) -Level Warn
    Stop-Job -Job $job -ErrorAction SilentlyContinue
    Remove-Job -Job $job -Force -ErrorAction SilentlyContinue
    return $false
}

<#  Direkter TCP-Test statt Test-NetConnection: das Cmdlet stammt aus dem Modul
    NetTCPIP, ist nicht in jeder Umgebung vorhanden und antwortet traege. #>
function Test-OemInternet {
    param([string]$ComputerName = 'www.msftconnecttest.com', [int]$Port = 80, [int]$TimeoutMs = 3000)
    $client = $null
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $async = $client.BeginConnect($ComputerName, $Port, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne($TimeoutMs)) { return $false }
        $client.EndConnect($async)
        return $true
    } catch {
        return $false
    } finally {
        if ($client) { $client.Close() }
    }
}

function Wait-OemNetwork {
    param([int]$TimeoutSeconds = 300)
    if (Test-OemInternet) { return $true }
    Write-Log 'Warte auf Netzwerkverbindung ...'
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ($sw.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
        Start-Sleep -Seconds 5
        if (Test-OemInternet) {
            Write-Log ('Netzwerk verfuegbar nach {0:n0} s.' -f $sw.Elapsed.TotalSeconds)
            return $true
        }
    }
    Write-Log ('Kein Netzwerk innerhalb von {0} s.' -f $TimeoutSeconds) -Level Warn
    return $false
}

<#  Prueft, ob diese winget.exe wirklich startet. Der direkte Aufruf aus
    Program Files\\WindowsApps bricht mit 0xC0000135 (-1073741515) ab, weil die
    MSIX-Abhaengigkeiten nur ueber den App-Execution-Alias aufgeloest werden.
    Ohne diese Pruefung scheitert anschliessend jedes einzelne Paket. #>
function Test-WingetUsable {
    param([Parameter(Mandatory)][string]$Path)
    try {
        $null = & $Path --version 2>&1
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    }
}

function Resolve-Winget {
    $candidates = @()

    $cmd = Get-Command winget.exe -ErrorAction SilentlyContinue
    if ($cmd) { $candidates += $cmd.Source }

    # Unter SYSTEM steht der Alias nicht im PATH - direkt in WindowsApps suchen.
    $base = Join-Path $env:ProgramFiles 'WindowsApps'
    $dirs = Get-ChildItem -Path $base -Directory -Filter 'Microsoft.DesktopAppInstaller_*_x64__8wekyb3d8bbwe' -ErrorAction SilentlyContinue
    if (-not $dirs) {
        $dirs = Get-ChildItem -Path $base -Directory -Filter 'Microsoft.DesktopAppInstaller_*' -ErrorAction SilentlyContinue
    }
    $candidates += $dirs | Sort-Object -Property Name -Descending |
        ForEach-Object { Join-Path $_.FullName 'winget.exe' } |
        Where-Object { Test-Path -LiteralPath $_ }

    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if (Test-WingetUsable -Path $candidate) { return $candidate }
        Write-Log ('winget unter ' + $candidate + ' ist nicht lauffaehig.') -Level Warn
    }

    if ($candidates.Count -gt 0 -and (Test-OemSystem)) {
        Write-Log 'winget wurde gefunden, laesst sich als SYSTEM aber nicht starten.' -Level Error
        Write-Log 'Der App-Execution-Alias existiert nur je Benutzer. Phase 2 muss dafuer im' -Level Error
        Write-Log 'Benutzerkontext laufen: Einstellung "Phase 2 wird gestartet ueber" auf RunOnce' -Level Error
        Write-Log 'stellen oder die autounattend.xml als Ausloeser verwenden (FirstLogonCommands).' -Level Error
    }
    return $null
}

function Install-WingetBootstrap {
    Write-Log 'winget nicht gefunden - versuche App Installer bereitzustellen.' -Level Warn
    $tmp = Join-Path $env:TEMP 'oem-winget'
    New-Item -Path $tmp -ItemType Directory -Force | Out-Null
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $downloads = @(
        @{ Url = 'https://aka.ms/Microsoft.VCLibs.x64.14.00.Desktop.appx'; File = 'VCLibs.appx' },
        @{ Url = 'https://aka.ms/getwinget'; File = 'AppInstaller.msixbundle' }
    )
    foreach ($d in $downloads) {
        $target = Join-Path $tmp $d.File
        try {
            Invoke-WebRequest -Uri $d.Url -OutFile $target -UseBasicParsing -ErrorAction Stop
            Add-AppxProvisionedPackage -Online -PackagePath $target -SkipLicense -ErrorAction Stop | Out-Null
            Write-Log ('Bereitgestellt: ' + $d.File)
        } catch {
            Write-Log ('Bereitstellung fehlgeschlagen ({0}): {1}' -f $d.File, $_.Exception.Message) -Level Warn
        }
    }
    Start-Sleep -Seconds 5
    return (Resolve-Winget)
}

<#  Serialisierung ueber Kontextgrenzen hinweg.
    Der Mutex allein genuegt nicht: erstellt ihn SYSTEM mit Standardrechten,
    bekommt ein Lauf im Benutzerkontext beim Oeffnen "Zugriff verweigert" und
    liefe ungebremst parallel weiter. Deshalb zusaetzlich eine Markierung in der
    Registry, die jeder Kontext lesen kann, mit Prozesskennung gegen Leichen. #>
function New-OemMutex {
    param([Parameter(Mandatory)][string]$Name)
    try {
        $createdNew = $false
        $security = New-Object System.Security.AccessControl.MutexSecurity
        $everyone = New-Object System.Security.Principal.SecurityIdentifier(
            [System.Security.Principal.WellKnownSidType]::WorldSid, $null)
        $rule = New-Object System.Security.AccessControl.MutexAccessRule(
            $everyone,
            [System.Security.AccessControl.MutexRights]::FullControl,
            [System.Security.AccessControl.AccessControlType]::Allow)
        $security.AddAccessRule($rule)
        return (New-Object System.Threading.Mutex($false, $Name, [ref]$createdNew, $security))
    } catch {
        try { return (New-Object System.Threading.Mutex($false, $Name)) } catch { return $null }
    }
}

function Test-OemRunActive {
    param([Parameter(Mandatory)][string]$Key, [Parameter(Mandatory)][string]$Name)
    $val = $null
    try { $val = (Get-ItemProperty -Path $Key -Name $Name -ErrorAction Stop).$Name } catch { return $false }
    if (-not $val) { return $false }
    $otherPid = 0
    if (-not [int]::TryParse(($val -split '\\|')[0], [ref]$otherPid)) { return $false }
    if ($otherPid -eq $PID) { return $false }
    $proc = Get-Process -Id $otherPid -ErrorAction SilentlyContinue
    if (-not $proc) { return $false }
    <#  Nach einem Abbruch mit Neustart bleibt die Markierung stehen, und die
        Prozessnummer kann inzwischen einem ganz anderen Prozess gehoeren. Der
        zaehlt nur, wenn er PowerShell ist und nicht nach der Markierung startete. #>
    if ($proc.ProcessName -notmatch '^(powershell|pwsh)$') { return $false }
    $stamp = [datetime]::MinValue
    if ([datetime]::TryParseExact((($val -split '\\|') + @(''))[1], 'yyyy-MM-dd HH:mm:ss',
            [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$stamp)) {
        try { if ($proc.StartTime -gt $stamp.AddSeconds(5)) { return $false } } catch { }
    }
    return $true
}

function Set-OemRunning {
    param([Parameter(Mandatory)][string]$Key, [Parameter(Mandatory)][string]$Name)
    try {
        if (-not (Test-Path -LiteralPath $Key)) { New-Item -Path $Key -Force | Out-Null }
        $stamp = '{0}|{1}' -f $PID, (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
        New-ItemProperty -Path $Key -Name $Name -PropertyType String -Force -Value $stamp | Out-Null
    } catch { Write-Log ('Laufmarkierung nicht gesetzt: ' + $_.Exception.Message) -Level Warn }
}

function Clear-OemRunning {
    param([Parameter(Mandatory)][string]$Key, [Parameter(Mandatory)][string]$Name)
    try { Remove-ItemProperty -Path $Key -Name $Name -ErrorAction SilentlyContinue } catch { }
}

<#  Baut die Befehlszeile fuer ProcessStartInfo. Windows PowerShell 5.1 kennt
    ArgumentList noch nicht, es gibt nur eine einzige Zeichenkette - und die
    muss nach den Regeln der C-Laufzeit zusammengesetzt sein: Backslashes
    unmittelbar vor einem Anfuehrungszeichen zaehlen doppelt, das
    Anfuehrungszeichen selbst wird mit Backslash entwertet. #>
function ConvertTo-OemArgLine {
    param([string[]]$Arguments)
    $parts = @()
    foreach ($a in $Arguments) {
        if ([string]::IsNullOrEmpty($a)) { continue }
        if ($a -notmatch '[ \\t"]') { $parts += $a; continue }
        $sb = New-Object System.Text.StringBuilder
        [void]$sb.Append('"')
        $slashes = 0
        foreach ($ch in $a.ToCharArray()) {
            if ($ch -eq '\\') { $slashes++; continue }
            if ($ch -eq '"') {
                [void]$sb.Append('\\' * (2 * $slashes + 1))
                [void]$sb.Append('"')
            } else {
                if ($slashes -gt 0) { [void]$sb.Append('\\' * $slashes) }
                [void]$sb.Append($ch)
            }
            $slashes = 0
        }
        if ($slashes -gt 0) { [void]$sb.Append('\\' * (2 * $slashes)) }
        [void]$sb.Append('"')
        $parts += $sb.ToString()
    }
    return ($parts -join ' ')
}

<#  Startet einen Prozess und liefert seinen Exitcode.

    Bewusst ueber ProcessStartInfo statt Start-Process -PassThru: dessen
    Prozessobjekt liefert nach WaitForExit() einen leeren ExitCode, weil
    PowerShell das Handle nicht offen haelt. Das Office Deployment Tool
    wurde dadurch trotz erfolgreicher Installation als Fehler gemeldet.

    Die Ausgabe wird asynchron gelesen. Wer erst wartet und dann liest,
    haengt, sobald das Programm mehr schreibt als in den Puffer passt. #>
function Invoke-OemProcess {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$Arguments = @(),
        [int[]]$SuccessCodes = @(0),
        [int]$TimeoutSeconds = 3600,
        [switch]$CaptureOutput,
        <# fertige Befehlszeile, unveraendert weitergereicht (stille Schalter aus Manifesten) #>
        [string]$ArgumentLine
    )
    $argLine = if ($PSBoundParameters.ContainsKey('ArgumentLine')) { $ArgumentLine } else { ConvertTo-OemArgLine -Arguments $Arguments }
    Write-Log ('Starte: "{0}" {1}' -f $FilePath, $argLine) -Level Debug

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $psi.Arguments = $argLine
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    if ($CaptureOutput) {
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
    }

    $proc = $null
    try {
        $proc = [System.Diagnostics.Process]::Start($psi)
    } catch {
        Write-Log ('Prozess konnte nicht gestartet werden: {0} ({1})' -f $FilePath, $_.Exception.Message) -Level Error
        return [pscustomobject]@{ ExitCode = -1; Success = $false; TimedOut = $false; Output = '' }
    }
    if (-not $proc) {
        Write-Log ('Prozess konnte nicht gestartet werden: ' + $FilePath) -Level Error
        return [pscustomobject]@{ ExitCode = -1; Success = $false; TimedOut = $false; Output = '' }
    }

    $outTask = $null
    $errTask = $null
    if ($CaptureOutput) {
        $outTask = $proc.StandardOutput.ReadToEndAsync()
        $errTask = $proc.StandardError.ReadToEndAsync()
    }
    $readOutput = {
        $text = ''
        foreach ($task in @($outTask, $errTask)) {
            if (-not $task) { continue }
            try {
                if ($task.Wait(5000)) { $text += [string]$task.Result }
            } catch { }
        }
        return ($text -replace '\\s+', ' ').Trim()
    }

    if (-not $proc.WaitForExit($TimeoutSeconds * 1000)) {
        Write-Log ('Zeitueberschreitung nach {0} s - Prozess wird beendet.' -f $TimeoutSeconds) -Level Error
        try { $proc.Kill() } catch { }
        try { $proc.WaitForExit(5000) | Out-Null } catch { }
        $out = & $readOutput
        $proc.Dispose()
        return [pscustomobject]@{ ExitCode = -1; Success = $false; TimedOut = $true; Output = $out }
    }

    $code = $proc.ExitCode
    $out = & $readOutput
    $proc.Dispose()
    $ok = $SuccessCodes -contains $code
    if (-not $ok) { Write-Log ('Exitcode {0} von {1}' -f $code, (Split-Path -Leaf $FilePath)) -Level Warn }
    return [pscustomobject]@{ ExitCode = $code; Success = $ok; TimedOut = $false; Output = $out }
}
`);
  }

  /* ---------- SetupComplete.cmd ---------- */

  function setupComplete(st) {
    const root = st.paths.installRoot.replace(/\\+$/, '');
    const lines = [
      '@echo off',
      'REM ===================================================================',
      'REM  SetupComplete.cmd - erzeugt vom OEM Script Generator',
      'REM  Projekt: ' + st.meta.name,
      'REM  Wird von Windows Setup am Ende der Installation als SYSTEM ausgefuehrt.',
      'REM ===================================================================',
      'setlocal EnableExtensions',
      '',
      'set "OEMROOT=' + root + '"',
      'set "LOGDIR=%OEMROOT%\\Logs"',
      'if not exist "%LOGDIR%" mkdir "%LOGDIR%" >nul 2>&1',
      'set "LOG=%LOGDIR%\\SetupComplete.log"',
      '',
      'echo [%date% %time%] SetupComplete gestartet>> "%LOG%"',
      '',
      'if not exist "%OEMROOT%\\Install.ps1" (',
      '    echo [%date% %time%] FEHLER: %OEMROOT%\\Install.ps1 nicht gefunden.>> "%LOG%"',
      '    goto :cleanup',
      ')',
      '',
      'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%OEMROOT%\\Install.ps1" -Phase Setup >> "%LOG%" 2>&1',
      'echo [%date% %time%] Install.ps1 beendet mit Exitcode %errorlevel%>> "%LOG%"'
    ];

    if (st.custom.cmdEnabled && st.custom.cmd.trim()) {
      lines.push('', 'REM --- Eigene Befehle ------------------------------------------------');
      lines.push('cd /d "%~dp0"');
      st.custom.cmd.split(/\r?\n/).forEach((l) => lines.push(l));
      lines.push('cd /d "%SystemDrive%\\"');
    }

    lines.push('', ':cleanup', 'echo [%date% %time%] SetupComplete beendet>> "%LOG%"');

    if (st.options.selfDelete) {
      lines.push(
        'REM Skriptordner nach Abschluss entfernen (loescht sich selbst)',
        'cd /d "%SystemDrive%\\"',
        '(goto) 2>nul & (if /i "%~dp0"=="%SystemRoot%\\Setup\\Scripts\\" rd /s /q "%SystemRoot%\\Setup\\Scripts")'
      );
    }
    lines.push('exit /b 0', '');
    return toCRLF(lines.join('\n'));
  }

  /* ---------- Install.ps1 ---------- */

  /*  Zielordner unter "Eigene Dateien": Install\Files (vom Modul "Eigene
      Installer" ausgefuehrt), Setup\Scripts (neben SetupComplete.cmd) und
      Install\Office - dort erwartet das Office-Modul die setup.exe des
      Office Deployment Tools. */
  function runsAsInstaller(f) {
    return f.dest !== 'scripts' && f.dest !== 'office';
  }
  function fileDestLabel(f) {
    return f.dest === 'scripts' ? '$OEM$\\$$\\Setup\\Scripts\\' : f.dest === 'office' ? 'Office\\' : 'Files\\';
  }
  function officeSetupBundled(st) {
    return st.files.items.some((f) => f.enabled && f.blob && f.dest === 'office' && /^setup\.exe$/i.test(f.target));
  }

  /* Im Browser eingelesene Office-Quelle (nur bei lokaler Quelle) */
  function officeSourceData(st) {
    const d = st.office.source === 'local' ? st.office.sourceData : null;
    return d && d.files && d.files.length ? d : null;
  }

  /* ---------- Win-ProfileKit-Profile ---------- */

  function activeProfiles(st) {
    return st.profiles && st.profiles.enabled ? (st.profiles.items || []).filter((p) => p.enabled) : [];
  }
  function profilesPhase1(st) {
    return st.profiles && st.profiles.phase1Windows
      ? activeProfiles(st).filter((p) => (p.modules || []).some((m) => /^windows\./i.test(m.id)))
      : [];
  }
  function profileFile(p) {
    return (p.name || 'Profil').replace(/[^\w.-]+/g, '_').replace(/\.pkprofile$/i, '') + '.pkprofile';
  }

  /* ---------- Edge-Profil-Backups (edge-profile-backup) ---------- */

  function activeEdgeBackups(st) {
    return st.edge && st.edge.enabled ? (st.edge.items || []).filter((b) => b.enabled) : [];
  }
  /* Dateiname auf dem Medium: Endung bleibt, Sonderzeichen werden zu _ */
  function edgeBackupFile(b) {
    const n = String(b.name || 'EdgeBackup.zip');
    const ext = /\.7z$/i.test(n) ? '.7z' : '.zip';
    return n.replace(/\.(7z|zip)$/i, '').replace(/[^\w.() -]+/g, '_').trim() + ext;
  }
  function edgeSevenZipName(st) {
    return /^7za\.exe$/i.test(st.edge.exeName || '') ? '7za.exe' : '7zr.exe';
  }
  function edgeTargetProfile(b) {
    return String(b.profile || '').trim() || 'Default';
  }

  function moduleList(st, phase) {
    const mods = [];
    if (st.drivers && st.drivers.enabled && st.drivers.phase === phase &&
        st.drivers.items.some((d) => d.enabled && d.dest !== 'winpe')) mods.push(['Install-Drivers.ps1', 'Treiber']);
    if (st.tweaks.enabled && st.tweaks.phase === phase && (st.tweaks.selected.length || regEntries(st).length)) mods.push(['Set-Tweaks.ps1', 'System-Tweaks']);
    if (phase === 'firstlogon' && hasLateTweaks(st)) mods.push(['Set-Tweaks-Spaet.ps1', 'Tweaks mit Netzwerkbedarf']);
    if (st.bloat.enabled && st.bloat.phase === phase && st.bloat.selected.length) mods.push(['Remove-Bloatware.ps1', 'Bloatware entfernen']);
    if (st.features.enabled && st.features.phase === phase && st.features.selected.length) {
      mods.push(['Install-Features.ps1', 'Windows-Komponenten']);
    }
    if (st.office.enabled && st.office.phase === phase) mods.push(['Install-Office.ps1', 'Microsoft Office (ODT)']);
    if (st.apps.enabled && st.apps.phase === phase && st.apps.items.some((p) => p.enabled)) mods.push(['Install-Apps.ps1', 'Anwendungen']);
    if (st.files.items.some((f) => f.enabled && runsAsInstaller(f) && f.phase === phase && f.run)) {
      mods.push([phase === 'setup' ? 'Install-Files-P1.ps1' : 'Install-Files-P2.ps1', 'Eigene Installer']);
    }
    /*  Win-ProfileKit: Phase 1 schreibt die Windows-Module ins Default-Profil,
        Phase 2 wendet die Profile nach den Installationen auf die Benutzer an. */
    if (phase === 'setup' && profilesPhase1(st).length) mods.push(['Restore-Profile-P1.ps1', 'Windows-Einstellungen aus Profilen']);
    if (phase === 'firstlogon' && activeProfiles(st).length) mods.push(['Restore-Profile.ps1', 'Profile (Win-ProfileKit)']);
    /*  Edge-Backups: immer Phase 2 - erst dann gibt es einen Benutzer. Entweder
        gleich zurueckspielen oder nur eine Verknuepfung fuer spaeter anlegen. */
    if (phase === 'firstlogon' && activeEdgeBackups(st).length) mods.push(['Restore-EdgeBackup.ps1', 'Edge-Profil-Backups']);
    if (st.custom.psEnabled && st.custom.psPhase === phase && st.custom.ps.trim()) mods.push(['Invoke-Custom.ps1', 'Eigene PowerShell-Befehle']);
    /*  Abschlussbereinigung: immer zuletzt in Phase 2 - erst wenn alle
        Installationen und Updates durch sind, lohnt das Aufraeumen. */
    if (phase === 'firstlogon' && cleanupActive(st)) mods.push(['Clear-Disk.ps1', 'Abschlussbereinigung']);
    return mods;
  }

  function cleanupActive(st) {
    return !!(st.cleanup && st.cleanup.enabled && (st.cleanup.selected || []).length);
  }

  /* ---------- Installationsbericht ---------- */

  const REPORT_SCRIPT = `
<#  Installationsbericht: Ergebnisse aller Phasen (ergebnis-*.json), der
    Anwendungen (apps-ergebnis.json), installiertes Office und die
    Konfiguration aus dem Generator - als Markdown im Protokollordner und als
    HTML (dort und auf dem oeffentlichen Desktop). #>
function New-OemReport {
    $esc = { param($t) [System.Net.WebUtility]::HtmlEncode([string]$t) }
    $md = { param($t) ([string]$t).Replace('|', '\\|').Replace([string][char]10, ' ').Replace([string][char]13, '') }
    $sections = New-Object System.Collections.ArrayList

    <# Rechner #>
    $os = $null
    try { $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop } catch { }
    $cv = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion' -ErrorAction SilentlyContinue
    $win = if ($os) { $os.Caption } else { [Environment]::OSVersion.VersionString }
    if ($cv -and $cv.DisplayVersion) { $win += ' ' + $cv.DisplayVersion }
    if ($cv -and $cv.CurrentBuild) { $win += (' (Build {0}.{1})' -f $cv.CurrentBuild, $cv.UBR) }
    $kv = [ordered]@{
        'Computer'      = $env:COMPUTERNAME
        'Windows'       = $win
        'Abgeschlossen' = (Get-Date).ToString('dd.MM.yyyy HH:mm')
        'Projekt'       = $ReportMeta.Projekt
    }
    [void]$sections.Add(@{ Title = ''; Kind = 'kv'; Rows = $kv })

    <# Ablauf je Phase #>
    $rows = New-Object System.Collections.ArrayList
    $ok = 0; $all = 0
    foreach ($ph in @('Setup', 'FirstLogon', 'Manual')) {
        $f = Join-Path $Global:OemLogDir ('ergebnis-' + $ph + '.json')
        if (-not (Test-Path -LiteralPath $f)) { continue }
        try { $r = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json } catch { continue }
        $label = switch ($ph) { 'Setup' { 'Phase 1' } 'FirstLogon' { 'Phase 2' } default { 'Manuell' } }
        foreach ($m in @($r.Module)) {
            if (-not $m) { continue }
            $all++; if ($m.Erfolg) { $ok++ }
            [void]$rows.Add(@($label, $m.Modul, $(if ($m.Erfolg) { 'OK' } else { 'FEHLER' })))
        }
    }
    if ($rows.Count) {
        [void]$sections.Add(@{ Title = 'Ablauf'; Kind = 'table'; Head = @('Phase', 'Schritt', 'Ergebnis'); Rows = $rows
            Text = ('{0} von {1} Schritten erfolgreich.' -f $ok, $all) })
    }

    <# Anwendungen #>
    $af = Join-Path $Global:OemLogDir 'apps-ergebnis.json'
    if (Test-Path -LiteralPath $af) {
        try {
            <#  Erst in eine Variable: in Windows PowerShell 5.1 gibt ConvertFrom-Json
                ein Array als EIN Objekt in die Pipeline - @(...) direkt darum
                ergaebe eine einzige Zeile mit allen Paketen. #>
            $parsed = Get-Content -LiteralPath $af -Raw -Encoding UTF8 | ConvertFrom-Json
            $apps = @($parsed | ForEach-Object { $_ })
            $rows = New-Object System.Collections.ArrayList
            foreach ($a in $apps) {
                if (-not $a) { continue }
                [void]$rows.Add(@($a.Name, $a.Id, $a.Quelle, $a.Version, $(if ($a.Erfolg) { 'OK' } else { 'FEHLER' })))
            }
            $n = @($apps | Where-Object { $_.Erfolg }).Count
            $c = @($apps | Where-Object { $_.Erfolg -and $_.Quelle -eq 'Offline-Cache' }).Count
            [void]$sections.Add(@{ Title = 'Anwendungen'; Kind = 'table'; Head = @('Anwendung', 'Paket-ID', 'Quelle', 'Version', 'Ergebnis'); Rows = $rows
                Text = ('{0} von {1} Paketen installiert, davon {2} aus dem Offline-Cache.' -f $n, $apps.Count, $c) })
        } catch { }
    }

    <# Office #>
    $c2r = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Office\\ClickToRun\\Configuration' -ErrorAction SilentlyContinue
    if ($c2r -and $c2r.ProductReleaseIds) {
        $o = [ordered]@{ 'Produkte' = ($c2r.ProductReleaseIds -replace ',', ', '); 'Version' = $c2r.VersionToReport; 'Architektur' = $c2r.Platform }
        if ($c2r.UpdateChannel) { $o['Kanal'] = $c2r.UpdateChannel }
        [void]$sections.Add(@{ Title = 'Microsoft Office'; Kind = 'kv'; Rows = $o })
    }

    <# Konfiguration aus dem Generator #>
    if (@($ReportConfig | Where-Object { @($_.Eintraege).Count -gt 0 }).Count) { [void]$sections.Add(@{ Title = 'Konfiguration'; Kind = 'heading' }) }
    foreach ($cfg in $ReportConfig) {
        $items = @($cfg.Eintraege)
        if ($items.Count -eq 0) { continue }
        [void]$sections.Add(@{ Title = ('{0} ({1})' -f $cfg.Bereich, $items.Count); Kind = 'list'; Items = $items; Level = 3 })
    }

    [void]$sections.Add(@{ Title = 'Protokolle'; Kind = 'text'; Text = $Global:OemLogDir })

    <# ---- Markdown ---- #>
    $out = New-Object System.Text.StringBuilder
    [void]$out.AppendLine('# OEM-Installation durchgeführt').AppendLine()
    foreach ($s in $sections) {
        if ($s.Title -and $s.Kind -eq 'list') { [void]$out.AppendLine('### ' + $s.Title).AppendLine() }
        elseif ($s.Title) { [void]$out.AppendLine('## ' + $s.Title).AppendLine() }
        switch ($s.Kind) {
            'kv' {
                [void]$out.AppendLine('| | |').AppendLine('|---|---|')
                foreach ($k in $s.Rows.Keys) { [void]$out.AppendLine(('| **{0}** | {1} |' -f (& $md $k), (& $md $s.Rows[$k]))) }
            }
            'table' {
                [void]$out.AppendLine('| ' + (($s.Head | ForEach-Object { & $md $_ }) -join ' | ') + ' |')
                [void]$out.AppendLine('|' + ((1..$s.Head.Count | ForEach-Object { '---' }) -join '|') + '|')
                foreach ($r in $s.Rows) { [void]$out.AppendLine('| ' + (($r | ForEach-Object { & $md $_ }) -join ' | ') + ' |') }
                if ($s.Text) { [void]$out.AppendLine().AppendLine($s.Text) }
            }
            'list' { foreach ($i in $s.Items) { [void]$out.AppendLine('- ' + (& $md $i)) } }
            'text' { [void]$out.AppendLine('\`' + $s.Text + '\`') }
        }
        [void]$out.AppendLine()
    }
    [void]$out.AppendLine('---').AppendLine()
    [void]$out.AppendLine(('Erstellt mit **{0} {1}** von {2} - {3}  ' -f $ReportMeta.Generator, $ReportMeta.Version, $ReportMeta.Autor, $ReportMeta.Url))
    [void]$out.AppendLine(('Skripte erzeugt am {0}. Privates Projekt ohne Gewähr.' -f $ReportMeta.Erzeugt))

    <# ---- HTML ---- #>
    $h = New-Object System.Text.StringBuilder
    [void]$h.Append('<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">')
    [void]$h.Append('<title>OEM-Installation - ' + (& $esc $env:COMPUTERNAME) + '</title><style>')
    [void]$h.Append(':root{--bg:#f6f7f9;--card:#fff;--fg:#1d2330;--mut:#5d6677;--line:#e2e5ea;--acc:#3b6cf6;--ok:#1f8f4e;--err:#c0392b}')
    [void]$h.Append('@media (prefers-color-scheme:dark){:root{--bg:#14171c;--card:#1c2027;--fg:#e6e9ef;--mut:#9aa3b2;--line:#2c323c;--acc:#7c9cff;--ok:#4cc38a;--err:#ff7b6b}}')
    [void]$h.Append('body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 "Segoe UI",system-ui,sans-serif}')
    [void]$h.Append('main{max-width:980px;margin:0 auto;padding:32px 20px}h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 10px}h3{font-size:15px;margin:18px 0 6px}')
    [void]$h.Append('.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 18px}table{border-collapse:collapse;width:100%}')
    [void]$h.Append('th,td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--mut);font-weight:600;font-size:13px}')
    [void]$h.Append('.ok{color:var(--ok);font-weight:600}.err{color:var(--err);font-weight:600}.mut{color:var(--mut)}code{font-family:Consolas,monospace}')
    [void]$h.Append('ul{margin:4px 0 0;padding-left:20px}footer{margin-top:32px;color:var(--mut);font-size:13px}a{color:var(--acc)}</style></head><body><main>')
    [void]$h.Append('<h1>OEM-Installation durchgef&uuml;hrt</h1><p class="mut">' + (& $esc $env:COMPUTERNAME) + '</p>')
    $cell = { param($v) $t = & $esc $v; if ($v -eq 'OK') { '<span class="ok">OK</span>' } elseif ($v -eq 'FEHLER') { '<span class="err">FEHLER</span>' } else { $t } }
    foreach ($s in $sections) {
        if ($s.Title) { [void]$h.Append($(if ($s.Kind -eq 'list') { '<h3>' } else { '<h2>' }) + (& $esc $s.Title) + $(if ($s.Kind -eq 'list') { '</h3>' } else { '</h2>' })) }
        switch ($s.Kind) {
            'kv' {
                [void]$h.Append('<div class="card"><table>')
                foreach ($k in $s.Rows.Keys) { [void]$h.Append('<tr><th style="width:180px">' + (& $esc $k) + '</th><td>' + (& $esc $s.Rows[$k]) + '</td></tr>') }
                [void]$h.Append('</table></div>')
            }
            'table' {
                [void]$h.Append('<div class="card"><table><tr>' + (($s.Head | ForEach-Object { '<th>' + (& $esc $_) + '</th>' }) -join '') + '</tr>')
                foreach ($r in $s.Rows) { [void]$h.Append('<tr>' + (($r | ForEach-Object { '<td>' + (& $cell $_) + '</td>' }) -join '') + '</tr>') }
                [void]$h.Append('</table></div>')
                if ($s.Text) { [void]$h.Append('<p class="mut">' + (& $esc $s.Text) + '</p>') }
            }
            'list' { [void]$h.Append('<ul>' + (($s.Items | ForEach-Object { '<li>' + (& $esc $_) + '</li>' }) -join '') + '</ul>') }
            'text' { [void]$h.Append('<p><code>' + (& $esc $s.Text) + '</code></p>') }
        }
    }
    [void]$h.Append('<footer>Erstellt mit <b>' + (& $esc ($ReportMeta.Generator + ' ' + $ReportMeta.Version)) + '</b> von ' + (& $esc $ReportMeta.Autor))
    [void]$h.Append(' &middot; <a href="' + (& $esc $ReportMeta.Url) + '">' + (& $esc $ReportMeta.Url) + '</a><br>')
    [void]$h.Append('Skripte erzeugt am ' + (& $esc $ReportMeta.Erzeugt) + '. Privates Projekt ohne Gew&auml;hr.</footer></main></body></html>')

    $utf8 = New-Object System.Text.UTF8Encoding $true
    $mdFile = Join-Path $Global:OemLogDir 'Installationsbericht.md'
    $htmlFile = Join-Path $Global:OemLogDir 'Installationsbericht.html'
    [IO.File]::WriteAllText($mdFile, $out.ToString(), $utf8)
    [IO.File]::WriteAllText($htmlFile, $h.ToString(), $utf8)
    Write-Log ('Installationsbericht: ' + $htmlFile)
    $desktop = $null
    if ($env:PUBLIC) {
        $desktop = Join-Path $env:PUBLIC 'Desktop\\OEM-Installationsbericht.html'
        try { Copy-Item -LiteralPath $htmlFile -Destination $desktop -Force -ErrorAction Stop }
        catch { Write-Log ('Bericht nicht auf den Desktop kopiert: ' + $_.Exception.Message) -Level Warn; $desktop = $null }
    }
    return $(if ($desktop) { $desktop } else { $htmlFile })
}
`;

  /*  Was der Generator konfiguriert hat - steht im Bericht unter den
      Ergebnissen. Nur Bereiche, deren Modul tatsaechlich laeuft. */
  function reportConfig(st) {
    const mods = new Set(moduleList(st, 'setup').concat(moduleList(st, 'firstlogon')).map((m) => m[0]));
    const out = [];
    const sec = (name, items) => { if (items.length) out.push([name, items]); };
    if (mods.has('Install-Apps.ps1') && st.apps.method === 'import') {
      sec('Anwendungen (winget import)', st.apps.items.filter((p) => p.enabled && p.id).map((p) => (p.name || p.id) + ' (' + p.id + ')'));
    }
    if (mods.has('Set-Tweaks.ps1')) {
      sec('System-Tweaks', selectedTweaks(st).map((t) => t.label)
        .concat((st.tweaks.regFiles || []).filter((f) => f.enabled).map((f) => 'Registry-Datei ' + f.name)));
    }
    if (mods.has('Remove-Bloatware.ps1')) sec('Entfernte Apps (Bloatware)', Catalog.BLOAT.filter((b) => st.bloat.selected.includes(b.id)).map((b) => b.name));
    if (mods.has('Install-Features.ps1')) sec('Windows-Komponenten', Catalog.FEATURES.filter((f) => st.features.selected.includes(f.id)).map((f) => f.label));
    if (mods.has('Clear-Disk.ps1')) sec('Abschlussbereinigung', Catalog.CLEANUP.filter((c) => st.cleanup.selected.includes(c.id)).map((c) => c.label));
    if (st.drivers && st.drivers.enabled) sec('Treiber', st.drivers.items.filter((d) => d.enabled).map((d) => d.name));
    sec('Eigene Dateien', st.files.items.filter((f) => f.enabled).map((f) => f.target + (f.run ? ' (ausgeführt)' : '')));
    sec('Profile (Win-ProfileKit)', activeProfiles(st).map((p) => profileFile(p) + (p.user ? ' für ' + p.user : '')));
    sec(st.edge && st.edge.mode === 'firstlogon' ? 'Edge-Profil-Backups (zurückgespielt)' : 'Edge-Profil-Backups (Verknüpfung auf dem Desktop)',
      activeEdgeBackups(st).map((b) => edgeBackupFile(b) + ' → ' + edgeTargetProfile(b) +
        (st.edge.mode === 'firstlogon' && b.user ? ' für ' + b.user : '')));
    return out;
  }

  function reportBlock(st) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = pad(now.getDate()) + '.' + pad(now.getMonth() + 1) + '.' + now.getFullYear() + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
    const cfg = reportConfig(st).map(([name, items]) => '    [pscustomobject]@{ Bereich = ' + psq(name) + '; Eintraege = @(' + items.map(psq).join(', ') + ') }');
    return toCRLF(`
$ReportMeta = [ordered]@{
    Projekt   = ${psq(st.meta.name || '-')}
    Generator = 'OEM Script Generator'
    Version   = ${psq(global.APP_VERSION || '')}
    Autor     = 'Dirk Müller'
    Url       = 'https://github.com/dmatrix68-boop/OEM-script-gen'
    Erzeugt   = ${psq(stamp)}
}
$ReportConfig = @(
${cfg.join('\n')}
)
`) + toCRLF(REPORT_SCRIPT);
  }

  function installMain(st) {
    const setupMods = moduleList(st, 'setup');
    const logonMods = moduleList(st, 'firstlogon');
    const needPhase2 = logonMods.length > 0;
    const taskName = 'OEM-Setup-Phase2';
    const root = st.paths.installRoot.replace(/\\+$/, '');

    const fmt = (mods) => mods.length
      ? mods.map((m) => '        @{ Script = ' + psq(m[0]) + '; Title = ' + psq(m[1]) + ' }').join(NL)
      : '';

    let s = banner('Steuerskript - ruft die einzelnen Module phasenabhaengig auf.', st.meta.name);
    s += toCRLF(`
[CmdletBinding()]
param(
    [ValidateSet('Setup','FirstLogon','Manual')]
    [string]$Phase = 'Manual',
    [string[]]$Only,
    [switch]$Force
)

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Definition
. (Join-Path $scriptRoot 'Lib\\OEM-Common.ps1')
Initialize-OemLog -Name ('Install-' + $Phase)
`);

    if (st.options.transcript) {
      s += toCRLF(`
$transcript = Join-Path $Global:OemLogDir ('Transcript-' + $Phase + '.log')
try { Start-Transcript -Path $transcript -Append -Force | Out-Null } catch { }
`);
    }

    s += toCRLF(`
Write-Log ('==================================================================')
Write-Log ('OEM Setup - Projekt ' + ${psq(st.meta.name)})
Write-Log ('Phase       : ' + $Phase)
Write-Log ('Computer    : ' + $env:COMPUTERNAME)
Write-Log ('Kontext     : ' + [Security.Principal.WindowsIdentity]::GetCurrent().Name)
Write-Log ('Administrator: ' + (Test-OemAdmin))
Write-Log ('==================================================================')

<#  Mehrfachausfuehrung verhindern: die Phasen koennen ueber mehrere Ausloeser
    angestossen werden (SetupComplete.cmd, autounattend.xml, geplante Aufgabe).
    Der Mutex serialisiert parallele Starts, die Registry-Markierung verhindert
    die inhaltliche Wiederholung. #>
$markerKey = 'HKLM:\\SOFTWARE\\OEM-Setup'
$markerName = 'Phase_' + $Phase

$runningName = $markerName + '_Running'
$mutex = $null
$hasLock = $false
try {
    $mutex = New-OemMutex -Name 'Global\\OEM-Setup-Install'
    if ($mutex) {
        Write-Log 'Warte auf exklusiven Zugriff ...' -Level Debug
        $hasLock = $mutex.WaitOne([TimeSpan]::FromSeconds(60))
        if (-not $hasLock) { Write-Log 'Ein anderer Lauf haelt die Sperre.' -Level Warn }
    }
} catch [System.Threading.AbandonedMutexException] {
    $hasLock = $true
    Write-Log 'Vorheriger Lauf wurde abgebrochen - uebernehme die Sperre.' -Level Warn
} catch {
    Write-Log ('Sperre nicht verfuegbar: ' + $_.Exception.Message) -Level Warn
}

<#  Zweite Absicherung, falls der Mutex ueber die Kontextgrenze hinweg nicht
    greift: die Laufmarkierung ist fuer SYSTEM und Benutzer gleichermassen lesbar.
    Laeuft dieselbe Phase bereits, ist dieser Lauf ueberfluessig - er weicht,
    statt auf ein Ende zu warten, das Stunden entfernt sein kann. #>
if ((Test-OemRunActive -Key $markerKey -Name $runningName) -and -not $Force) {
    Write-Log ('Phase ' + $Phase + ' laeuft bereits in einem anderen Prozess - dieser Lauf endet hier.') -Level Warn
    if ($hasLock -and $mutex) { $mutex.ReleaseMutex() }
    exit 0
}

if ($Phase -ne 'Manual' -and -not $Force) {
    $done = $null
    try { $done = (Get-ItemProperty -Path $markerKey -Name $markerName -ErrorAction Stop).$markerName } catch { }
    if ($done) {
        Write-Log ('Phase ' + $Phase + ' lief bereits am ' + $done + ' - wird uebersprungen (-Force erzwingt die Wiederholung).') -Level Warn
        if ($hasLock -and $mutex) { $mutex.ReleaseMutex() }
        exit 0
    }
}

Set-OemRunning -Key $markerKey -Name $runningName

<#  Nach "In Ordner exportieren" aus Chrome/Edge: Dateitypen wie .dll, .ini
    oder .cfg darf der Browser nicht in Ordner schreiben. Sie liegen deshalb
    mit der Zusatzendung .oemrename vor und bekommen hier - vor allen Modulen -
    ihren Namen zurueck. Gesucht wird direkt nach *.oemrename, ohne Liste. #>
$fixed = 0; $broken = 0
foreach ($dir in @($scriptRoot, (Join-Path $env:windir 'Setup\\Scripts'))) {
    if (-not (Test-Path -LiteralPath $dir)) { continue }
    $found = @(Get-ChildItem -LiteralPath $dir -Recurse -File -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like '*.oemrename' })
    foreach ($f in $found) {
        $name = $f.Name.Substring(0, $f.Name.Length - '.oemrename'.Length)
        $target = Join-Path $f.DirectoryName $name
        try {
            if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Force -ErrorAction Stop }
            Rename-Item -LiteralPath $f.FullName -NewName $name -ErrorAction Stop
            $fixed++
        } catch {
            $broken++
            Write-Log ('Umbenennen fehlgeschlagen: ' + $f.FullName + ' - ' + $_.Exception.Message) -Level Warn
        }
    }
}
if ($fixed -or $broken) {
    Write-Log ('Dateinamen aus dem Ordner-Export wiederhergestellt: ' + $fixed + ', Fehler: ' + $broken)
}

$setupSteps = @(
${fmt(setupMods)}
)
$logonSteps = @(
${fmt(logonMods)}
)

$steps = switch ($Phase) {
    'Setup'      { $setupSteps }
    'FirstLogon' { $logonSteps }
    default      { @($setupSteps) + @($logonSteps) }
}
if ($Only) { $steps = $steps | Where-Object { $Only -contains $_.Script } }

$results = @()
$runStart = Get-Date
foreach ($step in $steps) {
    if (-not $step) { continue }
    $path = Join-Path $scriptRoot ('Modules\\' + $step.Script)
    if (-not (Test-Path -LiteralPath $path)) {
        Write-Log ('Modul fehlt: ' + $step.Script) -Level Warn
        continue
    }
    $ok = (@(Invoke-Step -Name $step.Title -Body { & $path }) | Select-Object -Last 1) -eq $true
    $results += [pscustomobject]@{ Modul = $step.Title; Erfolg = $ok }
}

Write-Log '--- Zusammenfassung'
foreach ($r in $results) {
    Write-Log ('{0,-32} {1}' -f $r.Modul, $(if ($r.Erfolg) { 'OK' } else { 'FEHLER' }))
}
<# Fuer den Installationsbericht am Ende der letzten Phase #>
try {
    $phaseResult = [ordered]@{ Phase = $Phase; Start = $runStart.ToString('s'); Ende = (Get-Date).ToString('s'); Module = @($results) }
    $phaseResult | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $Global:OemLogDir ('ergebnis-' + $Phase + '.json')) -Encoding UTF8
} catch { Write-Log ('Ergebnis der Phase nicht gespeichert: ' + $_.Exception.Message) -Level Warn }

Clear-OemRunning -Key $markerKey -Name $runningName

try {
    if (-not (Test-Path -LiteralPath $markerKey)) { New-Item -Path $markerKey -Force | Out-Null }
    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    New-ItemProperty -Path $markerKey -Name $markerName -PropertyType String -Force -Value $stamp | Out-Null
    New-ItemProperty -Path $markerKey -Name 'Projekt' -PropertyType String -Force -Value ${psq(st.meta.name)} | Out-Null
} catch {
    Write-Log ('Statusmarkierung nicht gesetzt: ' + $_.Exception.Message) -Level Warn
}
`);

    /* Deckt die autounattend.xml Phase 2 bereits ueber FirstLogonCommands ab, waere
       eine gleichzeitig startende Aufgabe ein zweiter paralleler Lauf. Bei 'both'
       bleibt sie als verzoegerter Rueckfall, bei 'unattend' entfaellt sie ganz. */
    const unattendRunsPhase2 = st.options.trigger !== 'setupcomplete';
    if (needPhase2 && st.options.trigger !== 'unattend') {
      const args = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + root + '\\Install.ps1" -Phase FirstLogon';
      const delay = unattendRunsPhase2
        ? NL + '        $trigger.Delay = \'PT15M\'   # Rueckfall: erst, wenn die Antwortdatei Phase 2 nicht gestartet hat'
        : '';
      if (st.options.phase2Runner === 'task') {
        s += toCRLF(`
if ($Phase -eq 'Setup') {
    Invoke-Step -Name 'Phase 2 einplanen (geplante Aufgabe)' -Body {
        $action    = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ${psq(args)}
        $trigger   = New-ScheduledTaskTrigger -AtLogOn${delay}
        $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
        $settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 3)
        Register-ScheduledTask -TaskName ${psq(taskName)} -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    } | Out-Null
}

if ($Phase -eq 'FirstLogon') {
    Unregister-ScheduledTask -TaskName ${psq(taskName)} -Confirm:$false -ErrorAction SilentlyContinue
}
`);
      } else {
        s += toCRLF(`
if ($Phase -eq 'Setup') {
    Invoke-Step -Name 'Phase 2 einplanen (RunOnce)' -Body {
        $runOnce = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\RunOnce'
        Set-ItemProperty -Path $runOnce -Name 'OEMSetupPhase2' -Value ('powershell.exe ' + ${psq(args)}) -Force
    } | Out-Null
}
`);
      }
    }

    if (st.options.report !== false) {
      const last = needPhase2 ? "$Phase -eq 'FirstLogon' -or $Phase -eq 'Manual'" : "$Phase -eq 'Setup' -or $Phase -eq 'Manual'";
      /*  Startet der Rechner gleich neu (oder endet die Installation in Phase 1,
          vor der ersten Anmeldung), oeffnet sich der Bericht erst bei der
          naechsten Anmeldung - per RunOnce. */
      const restart = st.options.finish === 'reboot' || st.options.finish === 'shutdown';
      s += reportBlock(st) + toCRLF(`
$reportFile = $null
if (${last}) {
    try { $reportFile = New-OemReport } catch { Write-Log ('Installationsbericht nicht erstellt: ' + $_.Exception.Message) -Level Warn }
    if ($reportFile) {
        if (${restart ? '$true' : "$Phase -eq 'Setup'"}) {
            try {
                Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\RunOnce' -Name 'OEM-Installationsbericht' -Value ('explorer.exe "' + $reportFile + '"') -Force
                Write-Log 'Der Installationsbericht oeffnet sich nach dem Neustart bei der naechsten Anmeldung.'
            } catch { Write-Log ('RunOnce fuer den Bericht nicht gesetzt: ' + $_.Exception.Message) -Level Warn }
        } elseif (-not (Test-OemSystem)) {
            <# Im Benutzerkontext gleich anzeigen; als SYSTEM (geplante Aufgabe) liegt er auf dem Desktop. #>
            try { Start-Process -FilePath $reportFile } catch { }
        }
    }
}
`);
    }

    s += toCRLF(`
if ($Phase -eq 'FirstLogon' -or $Phase -eq 'Manual') {
`);
    if (st.options.toastOnFinish) {
      s += toCRLF(`    try {
        $msg = 'Die automatische Einrichtung ist abgeschlossen. Protokolle: ' + $Global:OemLogDir
        if ($reportFile) { $msg += [Environment]::NewLine + 'Bericht: ' + $reportFile }
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.MessageBox]::Show($msg, 'OEM Setup', 'OK', 'Information') | Out-Null
    } catch { }
`);
    }
    if (!st.options.cleanupInstall) {
      s += toCRLF(`    Write-Log 'Installationsordner bleibt erhalten.'
`);
    } else {
      s += toCRLF(`    Write-Log 'Raeume Installationsdateien auf (Protokolle bleiben erhalten).'
    Get-ChildItem -LiteralPath $Global:OemRoot -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -ne 'Logs' } |
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
`);
    }
    if (st.options.finish === 'reboot') {
      s += toCRLF(`    Write-Log 'Neustart in 30 Sekunden.'
    Start-Process shutdown.exe -ArgumentList '/r','/t','30','/c','"OEM Setup abgeschlossen"' -WindowStyle Hidden
`);
    } else if (st.options.finish === 'shutdown') {
      s += toCRLF(`    Write-Log 'Herunterfahren in 30 Sekunden.'
    Start-Process shutdown.exe -ArgumentList '/s','/t','30','/c','"OEM Setup abgeschlossen"' -WindowStyle Hidden
`);
    }
    s += toCRLF(`}

if ($hasLock -and $mutex) {
    try { $mutex.ReleaseMutex() } catch { }
}

Write-Log ('OEM Setup Phase ' + $Phase + ' beendet.')
`);
    if (st.options.transcript) s += toCRLF(`try { Stop-Transcript | Out-Null } catch { }` + '\n');
    s += toCRLF(`exit 0
`);
    return s;
  }

  /* ---------- Modules/Install-Apps.ps1 ---------- */

  function bootstrapHeader(name) {
    return toCRLF(`
if (-not (Get-Command Write-Log -ErrorAction SilentlyContinue)) {
    . (Join-Path (Split-Path -Parent $PSScriptRoot) 'Lib\\OEM-Common.ps1')
    Initialize-OemLog -Name ${psq(name)}
}
`);
  }

  /* ---------- Offline-Cache fuer WinGet-Pakete ---------- */

  /*  Zerlegt die Zusatzargumente eines Pakets; was "winget download" ebenfalls
      versteht (Scope, Architektur, Sprache, Installertyp), geht ins Cache-Skript,
      --override/--custom an die direkte Installation aus dem Cache. */
  function wingetArgOptions(args) {
    const tokens = [];
    const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
    let m;
    while ((m = re.exec(String(args || ''))) !== null) tokens.push(m[1] !== undefined ? m[1].replace(/\\"/g, '"') : m[2]);
    const names = { '--scope': 'scope', '--architecture': 'architecture', '-a': 'architecture', '--locale': 'locale',
      '--installer-type': 'installerType', '--override': 'override', '--custom': 'custom' };
    const o = {};
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const eq = t.indexOf('=');
      const key = eq > 0 && /^--/.test(t) ? t.slice(0, eq) : t;
      const name = names[key.toLowerCase()];
      if (!name) continue;
      if (eq > 0 && key !== t) o[name] = t.slice(eq + 1);
      else if (i + 1 < tokens.length) o[name] = tokens[++i];
    }
    return o;
  }

  /* Cache nur bei Einzelbefehlen - winget import installiert alles selbst. */
  function appCacheActive(st) {
    return !!(st.apps.enabled && st.apps.cache && st.apps.method !== 'import');
  }

  /* WinGet-Pakete, die sich vorab laden lassen (Store-Pakete nicht: winget download braucht dafuer ein Entra-Konto). */
  function cachePackages(st) {
    return st.apps.items
      .filter((p) => p.enabled && p.id && p.manager === 'winget' && !/^msstore$/i.test(p.source || ''))
      .map((p) => {
        const o = wingetArgOptions(p.args);
        return {
          id: p.id,
          version: st.apps.pinVersions && p.version && /^[0-9]/.test(p.version) ? p.version : '',
          scope: (o.scope || (st.apps.machineScope ? 'machine' : '')).toLowerCase(),
          architecture: o.architecture || '', locale: o.locale || '', installerType: o.installerType || ''
        };
      });
  }

  /*  Pakete samt Abhaengigkeiten, die der eingelesene Cache-Ordner fuer dieses
      Projekt liefert - nur offline installierbare. */
  function cacheEntriesFor(st) {
    const data = st.apps.cacheData;
    if (!data || !data.entries) return [];
    const out = [], seen = new Set();
    const visit = (id, depth) => {
      const key = String(id).toLowerCase();
      if (seen.has(key) || depth > 5) return;
      seen.add(key);
      const e = data.entries[key];
      if (!e || !e.installable) return;
      out.push(e);
      (e.deps || []).forEach((d) => visit(d, depth + 1));
    };
    cachePackages(st).forEach((p) => visit(p.id, 0));
    return out;
  }

  const APP_CACHE_SCRIPT = `
<#  Auf dem Vorbereitungsrechner ausfuehren (Windows 10/11 mit winget 1.8 oder neuer),
    nicht auf dem Zielsystem:

        powershell -ExecutionPolicy Bypass -File Update-AppCache.ps1

    Laedt die Setup-Dateien aller WinGet-Pakete des Projekts per "winget download"
    in den Ordner Cache neben diesem Skript (oder nach -Path). Install-Apps.ps1
    installiert sie auf dem Zielsystem ohne Download und faellt nur fuer fehlende
    oder nicht offline installierbare Pakete auf winget online zurueck.

    Erneut ausfuehren = Cache aktualisieren: Pakete, deren Version sich nicht
    geaendert hat, werden nicht neu geladen; neuere Versionen ersetzen die alten,
    Pakete, die nicht mehr im Projekt stehen, werden entfernt (-KeepOthers
    verhindert das). -Force laedt alles neu. -ParseOnly <Manifest.yaml> zeigt nur,
    wie ein von winget abgelegtes Manifest ausgewertet wird. #>
param(
    [string]$Path = '',
    [switch]$Force,
    [switch]$KeepOthers,
    [string]$ParseOnly = ''
)

$ErrorActionPreference = 'Stop'
<# winget schreibt UTF-8 - ohne das erscheinen Umlaute in Meldungen als Zeichensalat #>
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
$here = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
if (-not $Path) { $Path = Join-Path $here 'Cache' }

#__PACKAGES__

<# ---------------- YAML ----------------
    Die Manifeste, die "winget download" ablegt, schreibt yaml-cpp im Blockstil:
    Schluessel/Wert-Paare, eingerueckte Unterobjekte, Listen mit "- ". Mehr als
    das braucht es hier nicht - ein eigenes Modul (powershell-yaml) waere auf dem
    Vorbereitungsrechner eine zusaetzliche Voraussetzung. #>
function Get-YamlIndent([string]$Line) { return ($Line.Length - $Line.TrimStart(' ').Length) }

function Test-YamlItem([string]$Text) { return ($Text -eq '-' -or $Text.StartsWith('- ')) }

function Skip-YamlBlank {
    while ($script:yi -lt $script:yl.Count) {
        $t = $script:yl[$script:yi].Trim()
        if ($t -eq '' -or $t.StartsWith('#') -or $t -eq '---') { $script:yi++ } else { break }
    }
    return ($script:yi -lt $script:yl.Count)
}

$script:YamlKey = '^("(?:[^"\\\\]|\\\\.)*"|''(?:[^'']|'''')*''|[^:#"''\\s][^:]*?)\\s*:(?:\\s+(.*))?$'

function ConvertFrom-YamlScalar([string]$Text) {
    $s = $Text.Trim()
    if ($s.Length -ge 2 -and $s.StartsWith('"')) {
        $m = [regex]::Match($s, '^"((?:[^"\\\\]|\\\\.)*)"')
        if ($m.Success) {
            return [regex]::Replace($m.Groups[1].Value, '\\\\(u[0-9A-Fa-f]{4}|x[0-9A-Fa-f]{2}|.)', [Text.RegularExpressions.MatchEvaluator]{
                param($e)
                $c = $e.Groups[1].Value
                switch -CaseSensitive ($c) {
                    'n' { return [string][char]10 }
                    't' { return [string][char]9 }
                    'r' { return [string][char]13 }
                    '0' { return '' }
                    default {
                        if ($c.Length -gt 1) { return [string][char][Convert]::ToInt32($c.Substring(1), 16) }
                        return $c
                    }
                }
            })
        }
    }
    if ($s.Length -ge 2 -and $s.StartsWith("'")) {
        $m = [regex]::Match($s, "^'((?:[^']|'')*)'")
        if ($m.Success) { return $m.Groups[1].Value.Replace("''", "'") }
    }
    $s = ($s -replace '\\s+#.*$', '').Trim()
    if ($s -eq '~' -or $s -eq 'null') { return $null }
    if ($s -eq '[]') { return ,@() }
    if ($s.StartsWith('[') -and $s.EndsWith(']')) {
        $items = @($s.Substring(1, $s.Length - 2).Split(',') | ForEach-Object { ConvertFrom-YamlScalar $_ } | Where-Object { $null -ne $_ -and $_ -ne '' })
        return ,$items
    }
    if ($s -eq '{}') { return [ordered]@{} }
    return $s
}

function Read-YamlBlock([int]$Indent, [string]$Style) {
    $parts = New-Object System.Collections.ArrayList
    $bi = -1
    while ($script:yi -lt $script:yl.Count) {
        $line = $script:yl[$script:yi]
        if ($line.Trim() -eq '') { [void]$parts.Add(''); $script:yi++; continue }
        $li = Get-YamlIndent $line
        if ($li -le $Indent) { break }
        if ($bi -lt 0) { $bi = $li }
        [void]$parts.Add($line.Substring([Math]::Min($bi, $li)))
        $script:yi++
    }
    $sep = if ($Style -eq '>') { ' ' } else { [string][char]10 }
    return (($parts.ToArray() -join $sep).TrimEnd())
}

function Read-YamlValue([string]$Value, [int]$Indent) {
    $v = $Value.Trim()
    if ($v -eq '' -or $v.StartsWith('#')) {
        if (Skip-YamlBlank) {
            $next = $script:yl[$script:yi]
            $ni = Get-YamlIndent $next
            if ($ni -gt $Indent) { return ,(Read-YamlNode $Indent) }
            if ($ni -eq $Indent -and (Test-YamlItem $next.Trim())) { return ,(Read-YamlSeq $Indent) }
        }
        return $null
    }
    if ($v -match '^[|>][-+0-9]*(\\s+#.*)?$') { return (Read-YamlBlock $Indent $v.Substring(0, 1)) }
    <# Zitierte Werte duerfen ueber mehrere Zeilen laufen #>
    if ($v.StartsWith('"')) {
        while ($v -notmatch '^"(?:[^"\\\\]|\\\\.)*"' -and $script:yi -lt $script:yl.Count) { $v += ' ' + $script:yl[$script:yi].Trim(); $script:yi++ }
    } elseif ($v.StartsWith("'")) {
        while ($v -notmatch "^'(?:[^']|'')*'(?!')" -and $script:yi -lt $script:yl.Count) { $v += ' ' + $script:yl[$script:yi].Trim(); $script:yi++ }
    } else {
        <#  Ungequotete Werte bricht libyaml (winget) nach etwa 80 Zeichen um; die
            Folgezeilen sind tiefer eingerueckt als der Schluessel. Leerzeilen
            dazwischen sind Absatzwechsel. #>
        while ($script:yi -lt $script:yl.Count) {
            $raw = $script:yl[$script:yi]
            if ($raw.Trim() -eq '') {
                $k = $script:yi
                while ($k -lt $script:yl.Count -and $script:yl[$k].Trim() -eq '') { $k++ }
                if ($k -lt $script:yl.Count -and (Get-YamlIndent $script:yl[$k]) -gt $Indent) { $v += [string][char]10; $script:yi = $k; continue }
                break
            }
            if ((Get-YamlIndent $raw) -le $Indent) { break }
            $v += ' ' + $raw.Trim()
            $script:yi++
        }
    }
    return ,(ConvertFrom-YamlScalar $v)
}

function Read-YamlMap([int]$Indent) {
    $map = [ordered]@{}
    while (Skip-YamlBlank) {
        $line = $script:yl[$script:yi]
        if ((Get-YamlIndent $line) -ne $Indent) { break }
        $t = $line.Trim()
        if (Test-YamlItem $t) { break }
        $script:yi++
        $m = [regex]::Match($t, $script:YamlKey)
        if (-not $m.Success) { continue }
        $key = ConvertFrom-YamlScalar $m.Groups[1].Value
        $val = if ($m.Groups[2].Success) { $m.Groups[2].Value } else { '' }
        $map[[string]$key] = Read-YamlValue $val $Indent
    }
    return $map
}

function Read-YamlSeq([int]$Indent) {
    $list = New-Object System.Collections.ArrayList
    while (Skip-YamlBlank) {
        $line = $script:yl[$script:yi]
        $t = $line.Trim()
        if ((Get-YamlIndent $line) -ne $Indent -or -not (Test-YamlItem $t)) { break }
        $rest = if ($t -eq '-') { '' } else { $t.Substring(1).TrimStart() }
        if ($rest -eq '') {
            $script:yi++
            [void]$list.Add((Read-YamlNode $Indent))
            continue
        }
        if ($rest -match $script:YamlKey) {
            <# Objekt als Listeneintrag: die Zeile so umschreiben, als stuende der
               erste Schluessel allein auf seiner Einrueckung. #>
            $ind = $Indent + ($t.Length - $rest.Length)
            $script:yl[$script:yi] = (' ' * $ind) + $rest
            [void]$list.Add((Read-YamlMap $ind))
            continue
        }
        $script:yi++
        [void]$list.Add((Read-YamlValue $rest $Indent))
    }
    return ,$list.ToArray()
}

function Read-YamlNode([int]$Parent) {
    if (-not (Skip-YamlBlank)) { return $null }
    $line = $script:yl[$script:yi]
    $ind = Get-YamlIndent $line
    if ($ind -le $Parent) { return $null }
    if (Test-YamlItem $line.Trim()) { return ,(Read-YamlSeq $ind) }
    return (Read-YamlMap $ind)
}

function ConvertFrom-OemYaml([string[]]$Lines) {
    $script:yl = @($Lines | ForEach-Object { ([string]$_).Replace([string][char]9, '    ').TrimEnd() })
    $script:yi = 0
    return (Read-YamlNode -1)
}

function Get-YamlField($Map, [string]$Name) {
    if ($Map -is [System.Collections.IDictionary] -and $Map.Contains($Name)) { return $Map[$Name] }
    return $null
}

<# ---------------- Manifest auswerten ---------------- #>

<#  Stille Standardschalter, wie winget sie fuer den Installertyp verwendet
    (Manifest-Schalter haben Vorrang). #>
$script:DefaultSilent = @{
    'msi'      = '/quiet /norestart'
    'wix'      = '/quiet /norestart'
    'burn'     = '/quiet /norestart'
    'nullsoft' = '/S'
    'inno'     = '/SP- /VERYSILENT /SUPPRESSMSGBOXES /NORESTART'
}

function ConvertTo-Int32Code($Value) {
    $n = [int64]0
    if (-not [int64]::TryParse(([string]$Value).Trim(), [ref]$n)) { return $null }
    if ($n -gt 2147483647) { $n -= 4294967296 }
    return [int]$n
}

function Get-OemCacheInfo {
    param([Parameter(Mandatory)][string]$Manifest)
    $doc = ConvertFrom-OemYaml (Get-Content -LiteralPath $Manifest -Encoding UTF8)
    $inst = $null
    $list = @(Get-YamlField $doc 'Installers')
    if ($list.Count -gt 0) { $inst = $list[0] }
    if (-not ($inst -is [System.Collections.IDictionary])) { $inst = [ordered]@{} }

    <# Felder koennen am Installer oder auf oberster Ebene stehen #>
    $field = { param($n) $v = Get-YamlField $inst $n; if ($null -eq $v) { $v = Get-YamlField $doc $n }; return $v }

    $type = ([string](& $field 'InstallerType')).ToLowerInvariant()
    $nestedType = ([string](& $field 'NestedInstallerType')).ToLowerInvariant()
    $nestedFile = ''
    $nested = @(& $field 'NestedInstallerFiles')
    if ($nested.Count -gt 0) { $nestedFile = [string](Get-YamlField $nested[0] 'RelativeFilePath') }
    $switches = & $field 'InstallerSwitches'
    $silent = [string](Get-YamlField $switches 'Silent')
    if (-not $silent) { $silent = [string](Get-YamlField $switches 'SilentWithProgress') }
    $custom = [string](Get-YamlField $switches 'Custom')
    $codes = @(@(& $field 'InstallerSuccessCodes') | ForEach-Object { ConvertTo-Int32Code $_ } | Where-Object { $null -ne $_ })
    $deps = @(@(Get-YamlField (& $field 'Dependencies') 'PackageDependencies') |
        ForEach-Object { [string](Get-YamlField $_ 'PackageIdentifier') } | Where-Object { $_ })

    $effective = if ($type -eq 'zip') { $nestedType } else { $type }
    if (-not $silent -and $script:DefaultSilent.ContainsKey($effective)) { $silent = $script:DefaultSilent[$effective] }

    $installable = $true
    $reason = ''
    if ($type -eq 'zip' -and (-not $nestedFile -or -not $nestedType)) {
        $installable = $false; $reason = 'ZIP ohne Angabe des enthaltenen Installers'
    } elseif (@('msi', 'wix', 'burn', 'nullsoft', 'inno', 'exe', 'msix', 'appx') -notcontains $effective) {
        $installable = $false; $reason = ('Installertyp "{0}" laesst sich nicht direkt installieren' -f $effective)
    } elseif ($effective -eq 'exe' -and -not $silent) {
        $installable = $false; $reason = 'EXE-Installer ohne stillen Schalter im Manifest'
    }

    $file = ''
    $dir = Split-Path -Parent $Manifest
    $stem = [IO.Path]::GetFileNameWithoutExtension($Manifest)
    $candidate = @(Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Extension -ne '.yaml' -and $_.Name -ne 'oem-cache.json' -and $_.BaseName -eq $stem })
    if ($candidate.Count -eq 0) {
        $candidate = @(Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Extension -ne '.yaml' -and $_.Name -ne 'oem-cache.json' })
    }
    $sha = ([string](& $field 'InstallerSha256')).ToUpperInvariant()
    if ($candidate.Count -gt 0) {
        $file = $candidate[0].Name
        if ($sha) {
            $actual = (Get-FileHash -LiteralPath $candidate[0].FullName -Algorithm SHA256).Hash
            if ($actual -ne $sha) { $installable = $false; $reason = 'Pruefsumme der Setup-Datei weicht vom Manifest ab' }
        }
    } else {
        $installable = $false; $reason = 'Setup-Datei fehlt'
    }

    return [ordered]@{
        Id            = [string](Get-YamlField $doc 'PackageIdentifier')
        Version       = [string](Get-YamlField $doc 'PackageVersion')
        Name          = [string](Get-YamlField $doc 'PackageName')
        File          = $file
        Manifest      = Split-Path -Leaf $Manifest
        Type          = $type
        EffectiveType = $effective
        NestedFile    = $nestedFile
        Silent        = $silent
        Custom        = $custom
        SuccessCodes  = $codes
        Scope         = ([string](& $field 'Scope')).ToLowerInvariant()
        Architecture  = ([string](& $field 'Architecture')).ToLowerInvariant()
        ProductCode   = [string](& $field 'ProductCode')
        Sha256        = $sha
        Dependencies  = $deps
        Installable   = $installable
        Reason        = $reason
    }
}

function Save-OemJson($Object, [string]$File) {
    $json = $Object | ConvertTo-Json -Depth 6
    [IO.File]::WriteAllText($File, $json, (New-Object System.Text.UTF8Encoding $false))
}

if ($ParseOnly) {
    Get-OemCacheInfo -Manifest (Resolve-Path -LiteralPath $ParseOnly).Path | ConvertTo-Json -Depth 6
    return
}

<# ---------------- winget ---------------- #>

$winget = (Get-Command winget.exe -ErrorAction SilentlyContinue).Source
if (-not $winget) {
    Write-Host 'winget.exe wurde nicht gefunden. Bitte den App Installer aus dem Microsoft Store installieren bzw. aktualisieren.' -ForegroundColor Red
    exit 1
}
$wv = (& $winget --version 2>$null | Out-String).Trim()
$wm = [regex]::Match($wv, '(\\d+)\\.(\\d+)')
if (-not $wm.Success -or ([int]$wm.Groups[1].Value -lt 1) -or ([int]$wm.Groups[1].Value -eq 1 -and [int]$wm.Groups[2].Value -lt 8)) {
    Write-Host ('winget {0} kennt "winget download" noch nicht - mindestens 1.8 noetig (App Installer aktualisieren).' -f $wv) -ForegroundColor Red
    exit 1
}
Write-Host ('winget {0}, Cache: {1}' -f $wv, $Path) -ForegroundColor Cyan

function Invoke-Winget([string[]]$Arguments) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $text = & $winget @Arguments 2>&1 | Out-String
        return [pscustomobject]@{ Code = $LASTEXITCODE; Output = $text }
    } finally { $ErrorActionPreference = $old }
}

<#  Neueste Version laut Quelle. "Version:" heisst in der deutschen und der
    englischen Ausgabe gleich; findet sich nichts, wird geladen und verglichen. #>
function Get-OemLatestVersion([string]$Id) {
    $r = Invoke-Winget @('show', '--id', $Id, '--exact', '--source', 'winget', '--accept-source-agreements', '--disable-interactivity')
    if ($r.Code -ne 0) { return $null }
    $m = [regex]::Match($r.Output, '(?m)^\\s*Version:\\s*(\\S+)')
    if ($m.Success) { return $m.Groups[1].Value }
    return $null
}

function Get-OemCached([string]$Id) {
    $f = Join-Path (Join-Path $Path $Id) 'oem-cache.json'
    if (-not (Test-Path -LiteralPath $f)) { return $null }
    try { return (Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null }
}

function Get-OemRequestKey($Pkg) {
    return (@($Pkg.Version, $Pkg.Scope, $Pkg.Architecture, $Pkg.Locale, $Pkg.InstallerType) -join '|').ToLowerInvariant()
}

New-Item -Path $Path -ItemType Directory -Force | Out-Null
Get-ChildItem -LiteralPath $Path -Directory -Filter '.tmp-*' -ErrorAction SilentlyContinue |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

$queue = New-Object System.Collections.ArrayList
foreach ($p in $Packages) { [void]$queue.Add($p) }
$seen = @{}
$results = New-Object System.Collections.ArrayList
$failed = 0

for ($qi = 0; $qi -lt $queue.Count; $qi++) {
    $pkg = $queue[$qi]
    if ($seen.ContainsKey($pkg.Id.ToLowerInvariant())) { continue }
    $seen[$pkg.Id.ToLowerInvariant()] = $true
    $label = if ($pkg.Dependency) { $pkg.Id + ' (Abhaengigkeit)' } else { $pkg.Id }
    Write-Host ''
    Write-Host ('[{0}] {1}' -f ($qi + 1), $label) -ForegroundColor Cyan

    $key = Get-OemRequestKey $pkg
    $cached = Get-OemCached $pkg.Id
    $target = Join-Path $Path $pkg.Id
    $status = ''

    if ($cached -and -not $Force -and $cached.RequestKey -eq $key -and (Test-Path -LiteralPath (Join-Path $target ([string]$cached.File)))) {
        $want = if ($pkg.Version) { $pkg.Version } else { Get-OemLatestVersion $pkg.Id }
        if ($want -and $want -eq $cached.Version) {
            $status = 'aktuell'
            <#  Vorhandenes Manifest neu auswerten - so wirken Verbesserungen an
                diesem Skript auch ohne neuen Download. #>
            $mf = Join-Path $target ([string]$cached.Manifest)
            if ($cached.Manifest -and (Test-Path -LiteralPath $mf)) {
                $info = Get-OemCacheInfo -Manifest $mf
                if (-not $info.Id) { $info.Id = $pkg.Id }
                if (-not $info.Scope -and $pkg.Scope) { $info.Scope = $pkg.Scope }
                $info.RequestKey = $key
                $info.Updated = [string]$cached.Updated
                $info.Size = [int64](Get-ChildItem -LiteralPath $target -File | Where-Object { $_.Name -ne 'oem-cache.json' } | Measure-Object -Property Length -Sum).Sum
                Save-OemJson $info (Join-Path $target 'oem-cache.json')
                $cached = Get-OemCached $pkg.Id
            }
        }
    }

    if (-not $status) {
        $tmp = Join-Path $Path ('.tmp-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        $wargs = @('download', '--id', $pkg.Id, '--exact', '--source', 'winget', '--download-directory', $tmp,
            '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity', '--skip-dependencies')
        if ($pkg.Version) { $wargs += @('--version', $pkg.Version) }
        if ($pkg.Scope) { $wargs += @('--scope', $pkg.Scope) }
        if ($pkg.Architecture) { $wargs += @('--architecture', $pkg.Architecture) }
        if ($pkg.Locale) { $wargs += @('--locale', $pkg.Locale) }
        if ($pkg.InstallerType) { $wargs += @('--installer-type', $pkg.InstallerType) }
        Write-Host '    lade ...' -ForegroundColor DarkGray
        $r = Invoke-Winget $wargs
        $yaml = @(Get-ChildItem -LiteralPath $tmp -Filter '*.yaml' -File -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($r.Code -ne 0 -or $yaml.Count -eq 0) {
            <# Server des Herstellers antwortet nicht (Zeitlimit u. ae.): ein zweiter Versuch #>
            Write-Host '    zweiter Versuch ...' -ForegroundColor DarkGray
            Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
            Start-Sleep -Seconds 5
            $r = Invoke-Winget $wargs
            $yaml = @(Get-ChildItem -LiteralPath $tmp -Filter '*.yaml' -File -ErrorAction SilentlyContinue | Select-Object -First 1)
        }
        if ($r.Code -ne 0 -or $yaml.Count -eq 0) {
            $hint = ($r.Output -replace '\\s+', ' ').Trim()
            if ($hint.Length -gt 300) { $hint = $hint.Substring($hint.Length - 300) }
            Write-Host ('    FEHLER (Exitcode {0}): {1}' -f $r.Code, $hint) -ForegroundColor Red
            Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
            $status = if ($cached) { 'Fehler - alter Stand bleibt' } else { 'Fehler' }
            $failed++
        } else {
            $info = Get-OemCacheInfo -Manifest $yaml[0].FullName
            if (-not $info.Id) { $info.Id = $pkg.Id }
            if (-not $info.Scope -and $pkg.Scope) { $info.Scope = $pkg.Scope }
            $info.RequestKey = $key
            $info.Updated = (Get-Date).ToString('s')
            $info.Size = [int64](Get-ChildItem -LiteralPath $tmp -File | Measure-Object -Property Length -Sum).Sum
            Save-OemJson $info (Join-Path $tmp 'oem-cache.json')
            if ($cached -and $cached.Sha256 -and $cached.Sha256 -eq $info.Sha256 -and (Test-Path -LiteralPath $target)) {
                Remove-Item -LiteralPath $tmp -Recurse -Force
                Save-OemJson $info (Join-Path $target 'oem-cache.json')
                $status = 'aktuell'
            } else {
                if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
                Rename-Item -LiteralPath $tmp -NewName $pkg.Id
                $status = if ($cached) { 'aktualisiert (vorher ' + $cached.Version + ')' } else { 'neu' }
            }
            $cached = Get-OemCached $pkg.Id
        }
    }

    if ($cached) {
        foreach ($d in @($cached.Dependencies)) {
            if ($d -and -not $seen.ContainsKey(([string]$d).ToLowerInvariant())) {
                [void]$queue.Add([pscustomobject]@{ Id = [string]$d; Version = ''; Scope = ''; Architecture = ''; Locale = ''; InstallerType = ''; Dependency = $true })
            }
        }
        if (-not $cached.Installable) {
            Write-Host ('    nicht offline installierbar: {0} - Install-Apps.ps1 nimmt winget online' -f $cached.Reason) -ForegroundColor Yellow
        }
    }
    $color = if ($status -like 'Fehler*') { 'Red' } elseif ($status -eq 'aktuell') { 'DarkGray' } else { 'Green' }
    Write-Host ('    {0}{1}' -f $status, $(if ($cached) { ', Version ' + $cached.Version } else { '' })) -ForegroundColor $color
    [void]$results.Add([pscustomobject]@{
        Paket   = $pkg.Id
        Version = if ($cached) { $cached.Version } else { '' }
        Status  = $status
        Offline = if ($cached -and $cached.Installable) { 'ja' } elseif ($cached) { 'nein' } else { '' }
        MB      = if ($cached -and $cached.Size) { [math]::Round($cached.Size / 1MB, 1) } else { '' }
    })
}

<# Aufraeumen: Pakete, die nicht mehr im Projekt stehen #>
if (-not $KeepOthers) {
    foreach ($d in @(Get-ChildItem -LiteralPath $Path -Directory -ErrorAction SilentlyContinue)) {
        if ($seen.ContainsKey($d.Name.ToLowerInvariant())) { continue }
        if (-not (Test-Path -LiteralPath (Join-Path $d.FullName 'oem-cache.json'))) { continue }
        Remove-Item -LiteralPath $d.FullName -Recurse -Force
        Write-Host ('Entfernt (nicht mehr im Projekt): ' + $d.Name) -ForegroundColor DarkYellow
    }
}

Write-Host ''
$results | Format-Table -AutoSize | Out-String -Width 200 | Write-Host
$total = (Get-ChildItem -LiteralPath $Path -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
Write-Host ('Cache: {0:n1} MB in {1}' -f ($total / 1MB), $Path) -ForegroundColor Cyan
Write-Host 'Im OEM Script Generator unter Anwendungen "Cache-Ordner einlesen" waehlen - oder den Ordner'
Write-Host 'Cache nach <Installationsordner>\\Apps\\Cache auf das Installationsmedium kopieren.'
if ($failed) { exit 1 }
`;

  function appCacheScript(st) {
    const rows = cachePackages(st).map((p) => '    [pscustomobject]@{ Id = ' + psq(p.id) + '; Version = ' + psq(p.version) +
      '; Scope = ' + psq(p.scope) + '; Architecture = ' + psq(p.architecture) + '; Locale = ' + psq(p.locale) +
      '; InstallerType = ' + psq(p.installerType) + '; Dependency = $false }');
    const list = rows.length ? '$Packages = @(\n' + rows.join('\n') + '\n)' : '$Packages = @()';
    return banner('Laedt die Setup-Dateien der WinGet-Pakete fuer den Offline-Cache (Vorbereitungsrechner).', st.meta.name) +
      toCRLF(APP_CACHE_SCRIPT.replace('#__PACKAGES__', () => list));
  }

  function appCacheReadme(en) {
    return toCRLF((en ? [
      'Offline cache for the WinGet packages',
      '',
      'Run Update-AppCache.ps1 (one folder up) on a Windows PC with winget 1.8 or newer:',
      '    powershell -ExecutionPolicy Bypass -File Update-AppCache.ps1',
      'It downloads the setup files into this folder. Running it again updates the cache',
      '(only newer versions are downloaded). Alternatively load the cache folder in the',
      'OEM Script Generator (Applications - "Load cache folder") before exporting.',
      '',
      'Packages missing here are installed online by winget as before.'
    ] : [
      'Offline-Cache fuer die WinGet-Pakete',
      '',
      'Update-AppCache.ps1 (einen Ordner hoeher) auf einem Windows-Rechner mit winget 1.8',
      'oder neuer ausfuehren:',
      '    powershell -ExecutionPolicy Bypass -File Update-AppCache.ps1',
      'Es laedt die Setup-Dateien in diesen Ordner. Erneut ausfuehren aktualisiert den',
      'Cache (geladen werden nur neuere Versionen). Alternativ den Cache-Ordner im',
      'OEM Script Generator unter Anwendungen einlesen ("Cache-Ordner einlesen") und',
      'dann exportieren.',
      '',
      'Pakete, die hier fehlen, installiert winget wie bisher online.'
    ]).join('\n') + '\n');
  }

  const APP_CACHE_INSTALL = `
<#  Offline-Cache: Update-AppCache.ps1 hat die Setup-Dateien auf dem
    Vorbereitungsrechner per "winget download" unter Apps\\Cache\\<Paket-ID>
    abgelegt, samt oem-cache.json (Installertyp, stille Schalter, Erfolgscodes,
    Abhaengigkeiten). Solche Pakete werden direkt installiert - ohne Download
    und ohne winget, also auch als SYSTEM und ohne Netzwerk. Fehlt ein Paket im
    Cache oder scheitert die Installation, uebernimmt winget online. #>
$CacheRoot = Join-Path $Global:OemRoot 'Apps\\Cache'
$script:CacheDone = @{}

function Get-OemAppCache {
    param([string]$Id)
    $f = Join-Path (Join-Path $CacheRoot $Id) 'oem-cache.json'
    if (-not (Test-Path -LiteralPath $f)) { return $null }
    try {
        $c = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json
    } catch {
        Write-Log ('Cache-Eintrag nicht lesbar: {0} - {1}' -f $f, $_.Exception.Message) -Level Warn
        return $null
    }
    $c | Add-Member -NotePropertyName Dir -NotePropertyValue (Split-Path -Parent $f) -Force
    return $c
}

function Install-OemCached {
    param($Entry, [string]$Override = '', [string]$Custom = '', [int]$Depth = 0)

    <# Abhaengigkeiten zuerst - aus dem Cache, sonst ueber winget #>
    foreach ($dep in @($Entry.Dependencies)) {
        if (-not $dep) { continue }
        $depKey = ([string]$dep).ToLowerInvariant()
        if ($script:CacheDone.ContainsKey($depKey)) { continue }
        $script:CacheDone[$depKey] = $true
        $d = Get-OemAppCache -Id $dep
        if ($d -and $d.Installable -and $Depth -lt 5) {
            Write-Log ('Abhaengigkeit aus dem Cache: {0} {1}' -f $dep, $d.Version)
            if (-not (Install-OemCached -Entry $d -Depth ($Depth + 1))) { Write-Log ('Abhaengigkeit {0} nicht installiert.' -f $dep) -Level Warn }
        } elseif ($winget -and $netOk) {
            Write-Log ('Abhaengigkeit ueber winget: ' + $dep)
            $null = & $winget install --id $dep --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity 2>&1
        } else {
            Write-Log ('Abhaengigkeit {0} fehlt im Cache und ist ohne winget/Netzwerk nicht erreichbar.' -f $dep) -Level Warn
        }
    }

    $file = Join-Path $Entry.Dir ([string]$Entry.File)
    if (-not $Entry.File -or -not (Test-Path -LiteralPath $file)) {
        Write-Log ('Setup-Datei fehlt im Cache: ' + $file) -Level Warn
        return $false
    }
    $type = [string]$Entry.EffectiveType
    $work = $null
    try {
        if ($Entry.Type -eq 'zip') {
            $work = Join-Path $env:TEMP ('oem-cache-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
            Expand-Archive -LiteralPath $file -DestinationPath $work -Force
            $file = Join-Path $work ([string]$Entry.NestedFile)
            if (-not (Test-Path -LiteralPath $file)) {
                Write-Log ('Im ZIP fehlt ' + $Entry.NestedFile) -Level Warn
                return $false
            }
        }

        if ($type -eq 'msix' -or $type -eq 'appx') {
            try {
                if (Test-OemAdmin) { Add-AppxProvisionedPackage -Online -PackagePath $file -SkipLicense -ErrorAction Stop | Out-Null }
                else { Add-AppxPackage -Path $file -ErrorAction Stop }
                return $true
            } catch {
                Write-Log ('{0}: {1}' -f $Entry.Id, $_.Exception.Message) -Level Warn
                return $false
            }
        }

        $switches = if ($Override) { $Override } else { (@([string]$Entry.Silent, [string]$Entry.Custom, $Custom) | Where-Object { $_ }) -join ' ' }
        $codes = @(0, 3010, 1641) + @(@($Entry.SuccessCodes) | Where-Object { $null -ne $_ } | ForEach-Object { [int]$_ })
        if ($type -eq 'msi' -or $type -eq 'wix') {
            $exe = Join-Path $env:SystemRoot 'System32\\msiexec.exe'
            $line = '/i "' + $file + '" ' + $switches
            if ($Entry.Scope -eq 'machine' -and $line -notmatch 'ALLUSERS') { $line += ' ALLUSERS=1' }
        } else {
            $exe = $file
            $line = $switches
        }
        $res = Invoke-OemProcess -FilePath $exe -ArgumentLine $line -SuccessCodes $codes -TimeoutSeconds $PackageTimeout -CaptureOutput
        if ($res.TimedOut) { Write-Log ('{0} hat das Zeitlimit von {1} s ueberschritten.' -f $Entry.Id, $PackageTimeout) -Level Warn }
        return [bool]$res.Success
    } catch {
        Write-Log ('{0}: {1}' -f $Entry.Id, $_.Exception.Message) -Level Warn
        return $false
    } finally {
        if ($work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
    }
}
`;

  function appsModule(st) {
    const opts = st.apps;
    const pkgs = opts.items.filter((p) => p.enabled && p.id);
    const managers = Array.from(new Set(pkgs.map((p) => p.manager)));
    const useCache = appCacheActive(st);
    const cacheIds = useCache ? cachePackages(st).map((p) => p.id) : [];

    let s = banner('Installiert die Anwendungen ueber die jeweiligen Paketmanager.', st.meta.name);
    s += bootstrapHeader('Install-Apps');

    s += toCRLF(`
<#  Erfolgscodes laut winget-cli/src/AppInstallerSharedLib/Public/AppInstallerErrors.h:
    0 Installation ok, 3010/1641 Neustart noetig bzw. eingeleitet,
    0x8A150061 Paket bereits installiert, 0x8A15002B kein Upgrade anwendbar.
    0x8A150014 (kein Paket gefunden) gehoert ausdruecklich NICHT hierher - sonst
    gilt eine falsch geschriebene Paket-ID als erfolgreich installiert. #>
$SuccessCodes   = @(0, 3010, 1641, -1978335135, -1978335189)
$MaxRetries     = ${opts.retries}
$PackageTimeout = ${Math.max(60, (opts.packageTimeoutMin || 15) * 60)}   # Sekunden je Paket
$netOk          = $true
`);

    if (useCache) {
      s += toCRLF(APP_CACHE_INSTALL);
      s += toCRLF(`
$CacheIds   = @(${cacheIds.map(psq).join(', ')})
$cacheReady = @($CacheIds | Where-Object { $c = Get-OemAppCache -Id $_; $c -and $c.Installable }).Count
$fromCache  = 0
if ($cacheReady) { Write-Log ('Offline-Cache: {0} von {1} WinGet-Paketen vorhanden.' -f $cacheReady, $CacheIds.Count) }
else { Write-Log ('Offline-Cache leer oder nicht mitgeliefert: ' + $CacheRoot) -Level Warn }
`);
      if (opts.waitNetwork) s += toCRLF(`
<# Liegt alles im Cache, genuegt ein kurzer Blick aufs Netzwerk. #>
$OnlineOnly = ${pkgs.length - cacheIds.length}   # Pakete, die nur online gehen (andere Paketmanager, Store)
$allCached = ($cacheReady -eq $CacheIds.Count -and $OnlineOnly -eq 0)
$netOk = Wait-OemNetwork -TimeoutSeconds $(if ($allCached) { 30 } else { 600 })
if (-not $netOk) {
    if (-not $cacheReady) {
        Write-Log 'Ohne Netzwerk koennen keine Pakete installiert werden.' -Level Error
        return
    }
    Write-Log ('Kein Netzwerk - installiert werden nur die {0} Pakete aus dem Cache.' -f $cacheReady) -Level Warn
}
`);
    } else if (opts.waitNetwork) s += toCRLF(`
if (-not (Wait-OemNetwork -TimeoutSeconds 600)) {
    Write-Log 'Ohne Netzwerk koennen keine Pakete installiert werden.' -Level Error
    return
}
`);

    if (managers.includes('winget')) {
      s += toCRLF(`
$winget = Resolve-Winget
`);
      if (opts.bootstrap) s += toCRLF(`if (-not $winget -and $netOk) { $winget = Install-WingetBootstrap }
`);
      s += toCRLF(`if (-not $winget) {
    Write-Log 'winget.exe wurde nicht gefunden - WinGet-Pakete werden uebersprungen.' -Level Error
} else {
    Write-Log ('winget: ' + $winget)
}
`);
      if (opts.sourceUpdate) s += toCRLF(`
if ($winget -and $netOk) {
    try { & $winget source update --disable-interactivity | Out-Null } catch { Write-Log 'winget source update fehlgeschlagen.' -Level Warn }
}
`);
    }

    if (managers.includes('chocolatey')) {
      s += toCRLF(`
if (-not (Get-Command choco.exe -ErrorAction SilentlyContinue)) {
    Write-Log 'Chocolatey wird installiert ...'
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Set-ExecutionPolicy Bypass -Scope Process -Force
        Invoke-Expression ((New-Object Net.WebClient).DownloadString('https://community.chocolatey.org/install.ps1'))
        $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
    } catch { Write-Log ('Chocolatey-Installation fehlgeschlagen: ' + $_.Exception.Message) -Level Error }
}
`);
    }

    if (opts.method === 'import' && managers.includes('winget')) {
      s += toCRLF(`
$importFile = Join-Path $Global:OemRoot 'Apps\\packages.json'
if ($winget -and (Test-Path -LiteralPath $importFile)) {
    Write-Log 'Starte winget import ...'
    & $winget import --import-file "$importFile" --accept-package-agreements --accept-source-agreements --disable-interactivity --ignore-unavailable
    Write-Log ('winget import beendet mit Exitcode ' + $LASTEXITCODE)
}
`);
    }

    /* Einzelbefehle */
    const rows = pkgs
      .filter((p) => !(opts.method === 'import' && p.manager === 'winget'))
      .map((p) => {
        const mgr = Catalog.MANAGERS[p.manager] || Catalog.MANAGERS.winget;
        const argStr = mgr.install(p, opts);
        const argArr = argStr.match(/"[^"]*"|\S+/g) || [];
        let extra = '';
        if (useCache && p.manager === 'winget') {
          const o = wingetArgOptions(p.args);
          extra = '; Override = ' + psq(o.override || '') + '; Custom = ' + psq(o.custom || '');
        }
        return '    [pscustomobject]@{ Name = ' + psq(p.name || p.id) + '; Id = ' + psq(p.id) +
          '; Manager = ' + psq(p.manager) + '; Arguments = @(' + argArr.map((a) => psq(a.replace(/^"|"$/g, ''))).join(', ') + ')' + extra + ' }';
      });

    if (rows.length) {
      s += toCRLF(`
$packages = @(
${rows.join(NL)}
)

function Get-WingetFehlertext {
    param([int]$Code)
    switch ($Code) {
        -1978335215 { 'Pruefsumme des Installers weicht vom Manifest ab - der Hersteller hat die Datei ausgetauscht. Mit --ignore-security-hash als Zusatzargument liesse sich die Pruefung uebergehen.' }
        -1978335212 { 'Kein passendes Paket gefunden - Paket-ID und Quelle pruefen.' }
        -1978335189 { 'Kein Upgrade anwendbar.' }
        -1978335135 { 'Paket ist bereits installiert.' }
        default      { '' }
    }
}

Write-Log ('Zu installierende Pakete: ' + $packages.Count)
$failed = @()
$appResults = @{}
$index  = 0

foreach ($pkg in $packages) {
    $index++
${useCache ? `    if ($pkg.Manager -eq 'winget') {
        $cache = Get-OemAppCache -Id $pkg.Id
        if ($cache -and -not $cache.Installable) {
            Write-Log ('{0}: im Cache, aber nicht offline installierbar ({1}).' -f $pkg.Name, $cache.Reason) -Level Warn
        } elseif ($cache) {
            Write-Log ('[{0}/{1}] {2} ({3}) aus dem Cache, Version {4}' -f $index, $packages.Count, $pkg.Name, $pkg.Id, $cache.Version) -Level Step
            $script:CacheDone[$pkg.Id.ToLowerInvariant()] = $true
            if (Install-OemCached -Entry $cache -Override $pkg.Override -Custom $pkg.Custom) {
                Write-Log ('OK (Cache): ' + $pkg.Name)
                $appResults[$pkg.Id] = @{ Quelle = 'Offline-Cache'; Version = [string]$cache.Version }
                $fromCache++
                continue
            }
            Write-Log ('{0}: Installation aus dem Cache fehlgeschlagen - versuche winget online.' -f $pkg.Name) -Level Warn
        }
    }
    if (-not $netOk) {
        Write-Log ('{0}: kein Netzwerk und nicht im Cache - uebersprungen.' -f $pkg.Name) -Level Error
        $failed += $pkg.Name
        continue
    }
` : ''}    $exe = switch ($pkg.Manager) {
        'winget'     { $winget }
        'chocolatey' { 'choco.exe' }
        'scoop'      { 'scoop.cmd' }
        'npm'        { 'npm.cmd' }
        'pip'        { 'pip.exe' }
        'cargo'      { 'cargo.exe' }
        'dotnet'     { 'dotnet.exe' }
        default      { $null }
    }
    if (-not $exe) {
        Write-Log ('Kein Paketmanager fuer {0} ({1}) - uebersprungen.' -f $pkg.Name, $pkg.Manager) -Level Warn
        $failed += $pkg.Name
        continue
    }

    Write-Log ('[{0}/{1}] {2} ({3})' -f $index, $packages.Count, $pkg.Name, $pkg.Id) -Level Step
    $ok = $false
    $timedOut = $false
    for ($try = 0; $try -le $MaxRetries -and -not $ok -and -not $timedOut; $try++) {
        if ($try -gt 0) {
            Write-Log ('Wiederholung {0} fuer {1}' -f $try, $pkg.Name) -Level Warn
            Start-Sleep -Seconds (5 * $try)
        }
        try {
            <#  Direkter Aufruf statt Start-Process: winget.exe ist ein
                App-Execution-Alias, der den eigentlichen Vorgang anstoesst und
                sich sofort beendet. Start-Process wartet dann nur auf diesen
                Stub, liefert einen leeren Exitcode und meldet ein laufendes
                Paket als gescheitert. Der Aufruf im Hintergrundauftrag behaelt
                $LASTEXITCODE und bekommt trotzdem eine Zeitgrenze. #>
            $jobExe  = $exe
            $jobArgs = $pkg.Arguments
            $started = Get-Date
            $job = Start-Job -ScriptBlock {
                $e = $using:jobExe
                $a = @($using:jobArgs)
                $text = & $e @a 2>&1 | Out-String
                [pscustomobject]@{ Code = $LASTEXITCODE; Output = $text }
            }

            if (Wait-Job -Job $job -Timeout $PackageTimeout) {
                $r = Receive-Job -Job $job -ErrorAction SilentlyContinue
                Remove-Job -Job $job -Force -ErrorAction SilentlyContinue
                $code = 0
                if ($null -ne $r -and $null -ne $r.Code) { $code = [int]$r.Code }
                $ok = $SuccessCodes -contains $code
                if (-not $ok) {
                    $klartext = Get-WingetFehlertext -Code $code
                    if ($klartext) { Write-Log ('{0}: {1}' -f $pkg.Name, $klartext) -Level Warn }
                    $hint = ''
                    if ($r) { $hint = ($r.Output -replace '\\s+', ' ').Trim() }
                    if ($hint.Length -gt 300) { $hint = $hint.Substring(0, 300) }
                    Write-Log ('Exitcode {0}: {1}' -f $code, $hint) -Level Warn
                }
            } else {
                $timedOut = $true
                Stop-Job -Job $job -ErrorAction SilentlyContinue
                Remove-Job -Job $job -Force -ErrorAction SilentlyContinue
                Write-Log ('{0} hat das Zeitlimit von {1} s ueberschritten und wurde abgebrochen.' -f $pkg.Name, $PackageTimeout) -Level Error
                $procName = [IO.Path]::GetFileNameWithoutExtension($exe)
                Get-Process -Name $procName -ErrorAction SilentlyContinue |
                    Where-Object { $_.StartTime -ge $started } |
                    Stop-Process -Force -ErrorAction SilentlyContinue
            }
        } catch {
            Write-Log ('Fehler bei {0}: {1}' -f $pkg.Name, $_.Exception.Message) -Level Warn
        }
    }
    if ($ok) {
        Write-Log ('OK: ' + $pkg.Name)
        $appResults[$pkg.Id] = @{ Quelle = ($pkg.Manager + ' (online)'); Version = '' }
    } else {
        Write-Log ('FEHLGESCHLAGEN: ' + $pkg.Name) -Level Error
        $failed += $pkg.Name + $(if ($timedOut) { ' (Zeitlimit)' } else { '' })
    }
}

${useCache ? `if ($fromCache) { Write-Log ('Aus dem Offline-Cache installiert: {0} Pakete.' -f $fromCache) }
` : ''}<# Ergebnis je Paket fuer den Installationsbericht #>
try {
    $appReport = @(foreach ($p in $packages) {
        $r = $appResults[$p.Id]
        [pscustomobject]@{ Name = $p.Name; Id = $p.Id; Manager = $p.Manager
            Quelle = $(if ($r) { $r.Quelle } else { '' }); Version = $(if ($r) { $r.Version } else { '' }); Erfolg = [bool]$r }
    })
    ConvertTo-Json -InputObject $appReport -Depth 3 | Set-Content -LiteralPath (Join-Path $Global:OemLogDir 'apps-ergebnis.json') -Encoding UTF8
} catch { Write-Log ('apps-ergebnis.json nicht geschrieben: ' + $_.Exception.Message) -Level Warn }

if ($failed.Count -gt 0) {
    Write-Log ('Nicht installiert: ' + ($failed -join ', ')) -Level Error
    $failed | Set-Content -LiteralPath (Join-Path $Global:OemLogDir 'apps-fehlgeschlagen.txt') -Encoding UTF8
    # Weiterreichen, sonst stuende in der Zusammenfassung trotzdem OK.
    throw ('{0} von {1} Paketen nicht installiert' -f $failed.Count, $packages.Count)
} else {
    Write-Log 'Alle Pakete erfolgreich verarbeitet.'
}
`);
    }
    return s;
  }

  /* ---------- Modules/Install-Office.ps1 ---------- */

  function officeModule(st) {
    let s = banner('Installiert Microsoft Office ueber das Office Deployment Tool.', st.meta.name);
    s += bootstrapHeader('Install-Office');
    s += toCRLF(`
$officeDir = Join-Path $Global:OemRoot 'Office'
$setupExe  = Join-Path $officeDir 'setup.exe'
$configXml = Join-Path $officeDir 'Configuration.xml'

<#  Haeufiger Ablagefehler: die setup.exe des Office Deployment Tools landet
    unter Files\\ oder direkt im Installationsordner statt in Office\\. #>
if (-not (Test-Path -LiteralPath $setupExe)) {
    $alt = @(
        (Join-Path $Global:OemRoot 'Files\\setup.exe'),
        (Join-Path $Global:OemRoot 'Files\\Setup.exe'),
        (Join-Path $Global:OemRoot 'setup.exe')
    ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if ($alt) {
        Write-Log ('setup.exe liegt nicht in Office\\, verwende stattdessen: ' + $alt) -Level Warn
        $setupExe = $alt
    }
}
if ((-not (Test-Path -LiteralPath $setupExe)) -and
    (Test-Path -LiteralPath (Join-Path $officeDir 'HIER-setup.exe-ABLEGEN.txt'))) {
    Write-Log 'Nur die Platzhalterdatei liegt im Office-Ordner - die setup.exe des Deployment Tools fehlt.' -Level Warn
}

if (-not (Test-Path -LiteralPath $configXml)) {
    Write-Log 'Configuration.xml fehlt - Office wird uebersprungen.' -Level Error
    return
}
`);
    if (st.office.setupSource === 'download') {
      s += toCRLF(`
if (-not (Test-Path -LiteralPath $setupExe)) {
    if (-not (Wait-OemNetwork -TimeoutSeconds 600)) { Write-Log 'Kein Netzwerk fuer ODT-Download.' -Level Error; return }
    Write-Log 'Lade Office Deployment Tool ...'
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        New-Item -Path $officeDir -ItemType Directory -Force | Out-Null
        Invoke-WebRequest -Uri ${psq(st.office.odtUrl)} -OutFile $setupExe -UseBasicParsing -ErrorAction Stop
    } catch {
        Write-Log ('Download fehlgeschlagen: ' + $_.Exception.Message) -Level Error
        return
    }
}
`);
    }
    s += toCRLF(`
if (-not (Test-Path -LiteralPath $setupExe)) {
    Write-Log ('setup.exe (ODT) fehlt unter ' + $setupExe) -Level Error
    return
}

<#  Das Office Deployment Tool laedt die Installationsdateien von Microsoft,
    sofern die Antwortdatei nicht per SourcePath auf eine lokale Quelle zeigt.
    In Phase 1 (specialize) steht noch kein Netzwerk zur Verfuegung. #>
$needsNetwork = $true
$configToUse = $configXml
try {
    [xml]$odtConfig = Get-Content -LiteralPath $configXml -Raw -ErrorAction Stop
    $sourcePath = $odtConfig.Configuration.Add.SourcePath
    if ($sourcePath) {
        <#  ODT erwartet unter SourcePath die Struktur Office\\Data\\<Version>.
            Ein leerer Ordner - etwa weil die Quelle nicht mitkopiert wurde -
            laesst die Installation scheitern, statt online auszuweichen. #>
        if (Test-Path -LiteralPath (Join-Path $sourcePath 'Office\\Data')) {
            $needsNetwork = $false
            Write-Log ('Lokale Office-Quelle: ' + $sourcePath)
        } else {
            Write-Log ('SourcePath verweist auf ' + $sourcePath + ', dort fehlt aber Office\\Data.') -Level Warn
            Write-Log 'Die Quelle wurde offenbar nicht mitgeliefert - es wird online installiert.' -Level Warn
            $odtConfig.Configuration.Add.RemoveAttribute('SourcePath')
            $tempDir = $env:TEMP
            if (-not $tempDir) { $tempDir = $officeDir }
            $configToUse = Join-Path $tempDir ('odt-online-' + [guid]::NewGuid().ToString('N') + '.xml')
            $odtConfig.Save($configToUse)
        }
    }
} catch {
    Write-Log ('Configuration.xml nicht auswertbar: ' + $_.Exception.Message) -Level Warn
}

if ($needsNetwork -and -not (Wait-OemNetwork -TimeoutSeconds 600)) {
    Write-Log 'Ohne Netzwerk kann das Office Deployment Tool die Installationsdateien nicht laden.' -Level Error
    Write-Log 'Office-Modul in Phase 2 ausfuehren oder in der Configuration.xml SourcePath setzen.' -Level Error
    return
}
`);
    if (st.office.checkInstalled) {
      s += toCRLF(`
$installed = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Office\\ClickToRun\\Configuration' -ErrorAction SilentlyContinue
if ($installed -and $installed.ProductReleaseIds) {
    Write-Log ('Office ist bereits vorhanden: ' + $installed.ProductReleaseIds)
    return
}
`);
    }
    s += toCRLF(`
Write-Log 'Starte Office-Installation (kann einige Minuten dauern) ...'
$res = Invoke-OemProcess -FilePath $setupExe -Arguments @('/configure', $configToUse) -SuccessCodes @(0, 3010, 1641) -TimeoutSeconds 7200 -CaptureOutput
if ($configToUse -ne $configXml) { Remove-Item -LiteralPath $configToUse -Force -ErrorAction SilentlyContinue }
<#  Der Exitcode allein genuegt nicht: das Deployment Tool liefert auch dann
    gelegentlich etwas anderes als 0, wenn Office danach vorhanden ist. Also
    gegenpruefen, was tatsaechlich auf der Platte steht. #>
$nachher = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Office\\ClickToRun\\Configuration' -ErrorAction SilentlyContinue
if ($res.Success) {
    Write-Log 'Office-Installation abgeschlossen.'
    if ($nachher -and $nachher.ProductReleaseIds) { Write-Log ('Installiert: ' + $nachher.ProductReleaseIds) }
} elseif ($nachher -and $nachher.ProductReleaseIds) {
    Write-Log ('Exitcode {0}, aber Office ist vorhanden: {1}' -f $res.ExitCode, $nachher.ProductReleaseIds) -Level Warn
} else {
    if ($res.Output) {
        $hint = $res.Output
        if ($hint.Length -gt 400) { $hint = $hint.Substring(0, 400) }
        Write-Log ('Meldung des Deployment Tools: ' + $hint) -Level Error
    }
    Write-Log 'Protokolle des Deployment Tools liegen unter %TEMP% und %WINDIR%\\Temp.' -Level Error
    throw ('Office-Installation fehlgeschlagen (Exitcode {0})' -f $res.ExitCode)
}
`);
    return s;
  }

  /* ---------- Lokale Office-Quelle ---------- */

  /* Zielpfad der mitgelieferten Quelle auf dem installierten System. ODT erwartet
     darunter Office\Data\..., deshalb zeigt SourcePath auf den Ordner darueber. */
  function officeLocalPath(st) {
    const root = st.paths.installRoot.replace(/\\+$/, '');
    const folder = (st.office.localFolder || 'Quelle').replace(/^[\\/]+|[\\/]+$/g, '');
    return root + '\\Office\\' + folder;
  }

  /* Setzt SourcePath im <Add>-Element, ohne die uebrige Datei anzutasten. */
  function withSourcePath(xml, path) {
    if (/<Add\b[^>]*\bSourcePath\s*=/i.test(xml)) {
      return xml.replace(/(<Add\b[^>]*\bSourcePath\s*=\s*")[^"]*(")/i, '$1' + path + '$2');
    }
    return xml.replace(/<Add\b/i, '<Add SourcePath="' + path + '"');
  }

  function officeSourceReadme(st) {
    const local = officeLocalPath(st);
    const folder = (st.office.localFolder || 'Quelle').replace(/^[\\/]+|[\\/]+$/g, '');
    return toCRLF([
      '===================================================================',
      ' Hier gehoert die Office-Installationsquelle hin',
      '===================================================================',
      '',
      'Die Configuration.xml verweist per SourcePath auf diesen Ordner:',
      '    ' + local,
      '',
      'Das Office Deployment Tool erwartet darunter die Struktur',
      '    ' + folder + '\\Office\\Data\\<Version>\\...',
      '',
      'SO ERZEUGEN SIE DIE QUELLE',
      '--------------------------',
      'Entweder im OEM Script Generator unter Office "Office-Quelle aktualisieren"',
      'waehlen, das Skript ausfuehren, den Ordner Office-Quelle einlesen und neu',
      'exportieren - oder hier im Paket:',
      '',
      '1. Im Ordner Office\\ eine PowerShell oeffnen und das beiliegende Skript',
      '   starten:',
      '',
      '       powershell -ExecutionPolicy Bypass -File Download-Quelle.ps1',
      '',
      '   Es laedt das Office Deployment Tool (setup.exe) und genau die Produkte',
      '   und Sprachen, die in der Configuration.xml stehen - je nach Auswahl',
      '   mehrere Gigabyte - und entfernt diese Hinweisdatei.',
      '2. Erneut ausgefuehrt aktualisiert es die Quelle und entfernt alte Versionen.',
      '3. Den gefuellten Ordner ' + folder + '\\ mit auf das Installationsmedium kopieren.',
      '',
      'HINWEIS',
      '-------',
      'Ohne gefuellte Quelle faellt Install-Office.ps1 auf die Online-Installation',
      'zurueck und braucht dann eine Netzwerkverbindung. In Phase 1 (specialize)',
      'besteht noch keine - dort funktioniert nur die lokale Quelle.',
      ''
    ].join('\n'));
  }

  /*  Download-Quelle.ps1: laedt Deployment Tool und Office-Quelle auf dem
      Vorbereitungsrechner - im Paket nach Office\\<Ordner>, einzeln
      gespeichert ("Office-Quelle aktualisieren") nach Office-Quelle neben dem
      Skript. Erneut ausgefuehrt aktualisiert es die Quelle. */
  const OFFICE_SOURCE_SCRIPT = `
<#  Laedt die Office-Installationsdateien fuer die Offline-Installation - auf
    dem Vorbereitungsrechner ausfuehren, nicht auf dem Zielsystem:

        powershell -ExecutionPolicy Bypass -File Download-Quelle.ps1

    Zwei Arten des Aufrufs:
    - im Paket (Install\\Office\\Download-Quelle.ps1): Configuration.xml liegt
      daneben, die Quelle kommt nach Office\\<Ordner> - genau dorthin zeigt
      SourcePath auf dem Zielsystem; setup.exe liegt in Office\\.
    - einzeln gespeichert ("Office-Quelle aktualisieren" im Generator): alles
      landet im Ordner Office-Quelle neben dem Skript, samt setup.exe. Diesen
      Ordner danach im Generator einlesen.

    Das Office Deployment Tool (setup.exe) wird jedes Mal frisch geladen.
    Erneut ausfuehren = Quelle aktualisieren: das Deployment Tool laedt nur,
    was fehlt; ist eine neuere Office-Version erschienen, wird die alte danach
    entfernt (-KeepOld behaelt sie). -Path legt den Zielordner fest. #>
param(
    [string]$Path = '',
    [switch]$KeepOld
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
$here = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }

#__SETTINGS__

$packageConfig = Join-Path $here 'Configuration.xml'
$inPackage = Test-Path -LiteralPath $packageConfig
if (-not $Path) { $Path = if ($inPackage) { Join-Path $here $SourceFolder } else { Join-Path $here 'Office-Quelle' } }
$setup = if ($inPackage) { Join-Path $here 'setup.exe' } else { Join-Path $Path 'setup.exe' }
New-Item -Path $Path -ItemType Directory -Force | Out-Null
$Path = (Resolve-Path -LiteralPath $Path).Path

[xml]$cfg = if ($inPackage) { Get-Content -LiteralPath $packageConfig -Raw -Encoding UTF8 } else { $EmbeddedConfig }
$add = $cfg.SelectSingleNode('/Configuration/Add')
if (-not $add) {
    Write-Host 'Die Configuration.xml enthaelt kein <Add>-Element.' -ForegroundColor Red
    exit 1
}
$products = @($add.SelectNodes('Product') | ForEach-Object { $_.GetAttribute('ID') } | Where-Object { $_ })
$languages = @($add.SelectNodes('Product/Language') | ForEach-Object { $_.GetAttribute('ID') } | Where-Object { $_ } | Sort-Object -Unique)
Write-Host ('Produkte: {0}' -f ($products -join ', ')) -ForegroundColor Cyan
Write-Host ('Sprachen: {0}, {1} Bit, Kanal {2}' -f ($languages -join ', '), $add.GetAttribute('OfficeClientEdition'), $add.GetAttribute('Channel')) -ForegroundColor Cyan
if (@($languages | Where-Object { $_ -match '^Match' }).Count) {
    Write-Host ('Hinweis: {0} - beim Herunterladen kennt das Deployment Tool die Sprache des Zielsystems nicht.' -f (($languages | Where-Object { $_ -match '^Match' }) -join ', ')) -ForegroundColor Yellow
    Write-Host '         Fuer eine vollstaendige Offline-Quelle feste Sprachen (z. B. de-de) in die Configuration.xml schreiben.' -ForegroundColor Yellow
}

<# ---------- Office Deployment Tool ---------- #>
Write-Host ''
Write-Host 'Office Deployment Tool laden ...' -ForegroundColor Cyan
$fresh = $setup + '.neu'
try {
    Invoke-WebRequest -Uri $OdtUrl -OutFile $fresh -UseBasicParsing -ErrorAction Stop
    Move-Item -LiteralPath $fresh -Destination $setup -Force
    Write-Host ('    ' + $setup) -ForegroundColor DarkGray
} catch {
    Remove-Item -LiteralPath $fresh -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $setup) {
        Write-Host ('    Download fehlgeschlagen ({0}) - verwende die vorhandene setup.exe.' -f $_.Exception.Message) -ForegroundColor Yellow
    } else {
        Write-Host ('    Download fehlgeschlagen: {0}' -f $_.Exception.Message) -ForegroundColor Red
        Write-Host ('    setup.exe von https://www.microsoft.com/download/details.aspx?id=49117 nach {0} legen und erneut starten.' -f $setup)
        exit 1
    }
}

<# ---------- Office herunterladen ---------- #>
$data = Join-Path $Path 'Office\\Data'
function Get-OfficeVersions {
    if (-not (Test-Path -LiteralPath $data)) { return @() }
    return @(Get-ChildItem -LiteralPath $data -Directory | Where-Object { $_.Name -match '^\\d+(\\.\\d+){3}$' } |
        Sort-Object { [version]$_.Name } -Descending | ForEach-Object { $_.Name })
}
$before = @(Get-OfficeVersions)

<#  Ohne wirksamen SourcePath legt das Deployment Tool die Dateien neben
    setup.exe ab - im Paket also unter Office\\Office statt Office\\<Ordner>.
    Liegt so eine Quelle von einem frueheren Lauf vor, wird sie uebernommen
    statt neu geladen. #>
$setupDir = Split-Path -Parent $setup
$stray = Join-Path $setupDir 'Office'
if ($setupDir -ne $Path -and $before.Count -eq 0 -and (Test-Path -LiteralPath (Join-Path $stray 'Data'))) {
    Write-Host ('Uebernehme vorhandene Quelle aus {0} nach {1} ...' -f $stray, $Path) -ForegroundColor Yellow
    Move-Item -LiteralPath $stray -Destination (Join-Path $Path 'Office')
    $before = @(Get-OfficeVersions)
}

<#  Fuer den Download muss SourcePath auf den Zielordner hier zeigen, auf dem
    Zielsystem dagegen auf dessen dortigen Pfad. Deshalb eine Arbeitskopie. #>
$add.SetAttribute('SourcePath', $Path)
$work = Join-Path ([IO.Path]::GetTempPath()) ('odt-download-' + [guid]::NewGuid().ToString('N') + '.xml')
$cfg.Save($work)

Write-Host ''
Write-Host ('Lade Office nach {0} ...' -f $Path) -ForegroundColor Cyan
Write-Host 'Das dauert je nach Auswahl und Leitung eine Weile (mehrere GB beim ersten Mal).' -ForegroundColor DarkGray
<#  Das Deployment Tool aus dem Zielordner starten: Uebernimmt es SourcePath
    nicht (beobachtet bei Pfaden wie ...\\$OEM$\\$1\\...), landen die Dateien
    trotzdem dort statt neben der setup.exe im Paket.
    ProcessStartInfo statt Start-Process -PassThru: dessen ExitCode bleibt
    nach dem Warten mitunter leer. #>
$runSetup = Join-Path $Path 'setup.exe'
$copied = $false
if ($runSetup -ne $setup) { Copy-Item -LiteralPath $setup -Destination $runSetup -Force; $copied = $true }
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $runSetup
$psi.WorkingDirectory = $Path
$psi.Arguments = '/download "' + $work + '"'
$psi.UseShellExecute = $false
try {
    $proc = [System.Diagnostics.Process]::Start($psi)
    $proc.WaitForExit()
    $code = $proc.ExitCode
} finally {
    Remove-Item -LiteralPath $work -Force -ErrorAction SilentlyContinue
    if ($copied) { Remove-Item -LiteralPath $runSetup -Force -ErrorAction SilentlyContinue }
}
if ($code -ne 0) {
    Write-Host ('Download fehlgeschlagen, Exitcode {0}. Protokolle des Deployment Tools: %TEMP%' -f $code) -ForegroundColor Red
    exit $code
}

$after = @(Get-OfficeVersions)
if ($after.Count -eq 0) {
    Write-Host 'Der Download meldete Erfolg, aber Office\\Data fehlt.' -ForegroundColor Red
    exit 1
}
$newest = $after[0]
if (-not $KeepOld) {
    foreach ($old in @($after | Select-Object -Skip 1)) {
        Remove-Item -LiteralPath (Join-Path $data $old) -Recurse -Force
        Write-Host ('Alte Version entfernt: ' + $old) -ForegroundColor DarkYellow
    }
}
$status = if ($before -contains $newest) { 'aktuell' } elseif ($before.Count) { 'aktualisiert (vorher ' + $before[0] + ')' } else { 'neu' }

$size = [int64](Get-ChildItem -LiteralPath $Path -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
$info = [ordered]@{
    Version   = $newest
    Channel   = $add.GetAttribute('Channel')
    Edition   = $add.GetAttribute('OfficeClientEdition')
    Products  = $products
    Languages = $languages
    Updated   = (Get-Date).ToString('s')
    Size      = $size
}
[IO.File]::WriteAllText((Join-Path $Path 'oem-office.json'), ($info | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding $false))

$placeholder = Join-Path $Path 'HIER-OFFICE-QUELLE-ABLEGEN.txt'
if (Test-Path -LiteralPath $placeholder) { Remove-Item -LiteralPath $placeholder -Force }

Write-Host ''
Write-Host ('Office {0}: {1} - Quelle belegt {2:n1} GB.' -f $newest, $status, ($size / 1GB)) -ForegroundColor Green
if ($inPackage) {
    Write-Host 'Die Quelle liegt an der richtigen Stelle im Paket.'
} else {
    Write-Host ('Im OEM Script Generator unter Office "Office-Quelle einlesen" waehlen und den Ordner {0} angeben.' -f $Path)
}
`;

  function officeDownloadScript(st) {
    const folder = (st.office.localFolder || 'Quelle').replace(/^[\\/]+|[\\/]+$/g, '');
    const xml = String(st.office.xml || '').trim().replace(/^'@/gm, " '@");
    const settings = '$SourceFolder = ' + psq(folder) + '\n$OdtUrl = ' + psq(st.office.odtUrl || 'https://officecdn.microsoft.com/pr/wsus/setup.exe') +
      "\n$EmbeddedConfig = @'\n" + xml + "\n'@";
    return banner('Laedt die Office-Installationsdateien fuer die Offline-Installation (Vorbereitungsrechner).', st.meta.name) +
      toCRLF(OFFICE_SOURCE_SCRIPT.replace('#__SETTINGS__', () => settings));
  }

  /* ---------- Modules/Set-Tweaks.ps1 ---------- */

  /* mode 'main': Registry-Werte und unkritische PowerShell-Teile in der gewaehlten Phase.
     mode 'late': nur die aufgeschobenen PowerShell-Teile, immer in Phase 2.
     Aufgeschoben wird, was es im specialize-Pass noch nicht gibt: einen
     initialisierten Netzwerk- oder Dienststack (solche Cmdlets blockieren dort
     und halten das Setup an) oder ein angelegtes Benutzerkonto. */
  /*  Gewaehlte Tweaks in Katalogreihenfolge. Von einer Gruppe (Varianten
      desselben Werts) bleibt nur die zuletzt gewaehlte - die Oberflaeche
      verhindert Doppelungen, eine Projektdatei von Hand nicht. */
  function selectedTweaks(st) {
    const order = st.tweaks.selected;
    return Catalog.TWEAKS.filter((t) => order.includes(t.id) && !(t.group && Catalog.TWEAKS.some((o) =>
      o.group === t.group && o.id !== t.id && order.lastIndexOf(o.id) > order.lastIndexOf(t.id))));
  }

  function tweaksModule(st, mode) {
    const sel = selectedTweaks(st);
    const deferring = st.tweaks.phase === 'setup';
    const late = mode === 'late';

    const list = late ? sel.filter((t) => t.deferPs && t.ps) : sel;
    const title = late
      ? 'Holt die Einstellungen nach, die in Phase 1 noch nicht moeglich waren.'
      : 'Setzt die ausgewaehlten System- und Benutzereinstellungen.';

    let s = banner(title, st.meta.name);
    s += bootstrapHeader(late ? 'Set-Tweaks-Spaet' : 'Set-Tweaks');

    const regs = late ? [] : regEntries(st);
    const needsUser = !late && (sel.some((t) => (t.reg || []).some((r) => r.scope === 'user')) ||
      regs.some((e) => e.scope === 'user'));
    if (needsUser) {
      s += toCRLF(`
$roots = Open-UserHives${st.tweaks.allUsers ? ' -IncludeExistingProfiles' : ''}
Write-Log ('Benutzer-Registry-Ziele: ' + ($roots -join ', '))

try {
`);
    }

    const pad = needsUser ? '    ' : '';
    const cats = [];
    list.forEach((t) => { if (!cats.includes(t.cat)) cats.push(t.cat); });

    for (const cat of cats) {
      s += NL + pad + '# ---------- ' + cat + ' ----------' + NL;
      for (const t of list.filter((x) => x.cat === cat)) {
        /* In 'main' wird der aufgeschobene ps-Teil weggelassen, wenn ein spaetes
           Modul erzeugt wird; sonst laeuft er hier - aber mit Zeitgrenze. */
        const psHere = t.ps && (late || !(t.deferPs && deferring));
        if (!psHere && !(t.reg || []).length) continue;

        s += pad + 'Write-Log ' + psq(t.label + (late ? ' (nachgeholt)' : '')) + NL;

        if (!late) {
          for (const r of (t.reg || [])) {
            s += pad + 'Set-RegValue -Scope ' + (r.scope === 'user' ? 'User' : 'Machine') +
              ' -Path ' + psq(r.path) + ' -Name ' + psq(r.name) +
              ' -Type ' + r.type + ' -Value ' + (typeof r.value === 'number' ? r.value : psq(r.value)) + NL;
          }
        }

        if (psHere) {
          const body = toCRLF(t.ps).split(NL);
          if (t.deferPs) {
            /* Eigener Runspace: der Block darf keine Funktionen aus OEM-Common.ps1 verwenden. */
            s += pad + 'Invoke-WithTimeout -Name ' + psq(t.label) +
              ' -TimeoutSeconds ' + (t.timeout || 120) + ' -Body {' + NL;
            s += body.map((l) => pad + '    ' + l).join(NL) + NL;
            s += pad + '} | Out-Null' + NL;
          } else {
            s += pad + 'try {' + NL;
            s += body.map((l) => pad + '    ' + l).join(NL) + NL;
            s += pad + '} catch { Write-Log (' + psq(t.label + ' fehlgeschlagen: ') + ' + $_.Exception.Message) -Level Warn }' + NL;
          }
        }
      }
    }

    /*  perUser-Tweaks: Windows setzt diese Werte bei der ersten Anmeldung selbst
        neu. Ein Einmal-Skript je Benutzer (RunOnce im Default-Profil) setzt sie
        danach erneut und startet den Explorer neu. Das Skript liegt unter
        ProgramData, damit es das Aufraeumen von Install-Ordner und
        Setup\\Scripts uebersteht. */
    const perUser = late ? [] : list.filter((t) => t.perUser && (t.reg || []).some((r) => r.scope === 'user'));
    if (perUser.length) {
      const body = [];
      for (const t of perUser) {
        body.push('# ' + t.label);
        for (const r of t.reg.filter((x) => x.scope === 'user')) {
          const key = 'Registry::HKEY_CURRENT_USER\\' + r.path;
          body.push('if (-not (Test-Path -LiteralPath ' + psq(key) + ')) { New-Item -Path ' + psq(key) + ' -Force | Out-Null }');
          body.push('Set-ItemProperty -LiteralPath ' + psq(key) + ' -Name ' + psq(r.name) + ' -Type ' + r.type +
            ' -Value ' + (typeof r.value === 'number' ? r.value : psq(r.value)));
        }
      }
      body.push('# Explorer neu starten, damit die Taskleiste die Werte uebernimmt');
      body.push("Get-Process -Name 'explorer' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq (Get-Process -Id $PID).SessionId } | Stop-Process -Force");
      const block = [
        '# ---------- Einstellungen bei der ersten Anmeldung jedes Benutzers ----------',
        "Write-Log ('Einmal-Skript je Benutzer: " + perUser.map((t) => t.label.replace(/'/g, "''")).join(', ') + "')",
        '$userOnceDir = Join-Path $env:ProgramData \'OEM-Setup\'',
        'New-Item -Path $userOnceDir -ItemType Directory -Force | Out-Null',
        '$userOnce = Join-Path $userOnceDir \'UserOnce.ps1\'',
        "Set-Content -LiteralPath $userOnce -Encoding UTF8 -Value @'",
        body.join(NL),
        "'@",
        "Set-RegValue -Scope User -Path 'Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' -Name 'OEM-UserOnce' -Type String -Value ('powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + $userOnce + '\"')"
      ];
      /* Inhalt und Ende des Here-Strings ('@) muessen am Zeilenanfang stehen */
      s += NL + block.map((l, i) => (i === 6 || i === 7 ? l : pad + l)).join(NL) + NL;
    }

    /* Importierte .reg-Dateien: in Dateireihenfolge, Loeschungen zuerst wie bei regedit */
    for (const f of (late ? [] : (st.tweaks.regFiles || []).filter((x) => x.enabled))) {
      const items = f.entries.filter((e) => e.enabled);
      if (!items.length) continue;
      s += NL + pad + '# ---------- Registry-Datei: ' + f.name.replace(/[\r\n]/g, ' ') + ' ----------' + NL;
      s += pad + 'Write-Log ' + psq('Registry-Datei ' + f.name + ' (' + items.length + ' Eintraege)') + NL;
      for (const e of items) s += pad + regLine(e) + NL;
    }

    if (needsUser) {
      s += toCRLF(`
} finally {
    Close-UserHives
}
`);
    }
    s += toCRLF(`
Write-Log '${late ? 'Nachgeholte Einstellungen abgeschlossen.' : 'Tweaks angewendet.'}'
`);
    return s;
  }

  /* Aktive Eintraege aller importierten .reg-Dateien */
  function regEntries(st) {
    return (st.tweaks.regFiles || []).filter((f) => f.enabled)
      .reduce((a, f) => a.concat(f.entries.filter((e) => e.enabled)), []);
  }

  /*  Ein Eintrag als PowerShell-Zeile. DWord/QWord vorzeichenbehaftet:
      New-ItemProperty erwartet Int32/Int64, 0xFFFFFFFF als 4294967295
      scheitert mit "Der Wert war zu gross". */
  function regValueLiteral(e) {
    switch (e.type) {
      case 'DWord': return String(e.value > 0x7FFFFFFF ? e.value - 0x100000000 : e.value);
      case 'QWord': {
        let v = BigInt(e.value);
        if (v > 0x7FFFFFFFFFFFFFFFn) v -= 0x10000000000000000n;
        return "([int64]'" + v.toString() + "')";
      }
      case 'MultiString': return '([string[]]@(' + e.value.map(psq).join(', ') + '))';
      case 'Binary': return '([byte[]]@(' + e.value.map((b) => '0x' + b.toString(16).padStart(2, '0')).join(',') + '))';
      default: return psq(e.value);
    }
  }
  function regLine(e) {
    const scope = ' -Scope ' + (e.scope === 'user' ? 'User' : 'Machine') + ' -Path ' + psq(e.path);
    if (e.op === 'delkey') return 'Remove-RegKey' + scope;
    if (e.op === 'delvalue') return 'Remove-RegValue' + scope + ' -Name ' + psq(e.name);
    return 'Set-RegValue' + scope + ' -Name ' + psq(e.name) + ' -Type ' + e.type + ' -Value ' + regValueLiteral(e);
  }

  /* Gibt es aufgeschobene PowerShell-Teile, die ein eigenes Phase-2-Modul brauchen? */
  function hasLateTweaks(st) {
    return st.tweaks.enabled && st.tweaks.phase === 'setup' &&
      Catalog.TWEAKS.some((t) => st.tweaks.selected.includes(t.id) && t.deferPs && t.ps);
  }

  /* ---------- Modules/Remove-Bloatware.ps1 ---------- */

  function bloatModule(st) {
    let s = banner('Entfernt vorinstallierte Store-Apps (AppX).', st.meta.name);
    s += bootstrapHeader('Remove-Bloatware');
    s += toCRLF(`
$apps = @(
${psArray(st.bloat.selected, 4)}
)

Write-Log ('Zu entfernende Pakete: ' + $apps.Count)
foreach ($app in $apps) {
    try {
        $installed = Get-AppxPackage -AllUsers -Name $app -ErrorAction SilentlyContinue
        if ($installed) {
            $installed | Remove-AppxPackage -AllUsers -ErrorAction SilentlyContinue
            Write-Log ('Entfernt: ' + $app)
        }
    } catch { Write-Log ('Entfernen fehlgeschlagen: {0} ({1})' -f $app, $_.Exception.Message) -Level Warn }
`);
    if (st.bloat.provisioned) {
      s += toCRLF(`
    try {
        Get-AppxProvisionedPackage -Online -ErrorAction SilentlyContinue |
            Where-Object { $_.DisplayName -eq $app } |
            ForEach-Object {
                Remove-AppxProvisionedPackage -Online -PackageName $_.PackageName -ErrorAction SilentlyContinue | Out-Null
                Write-Log ('Provisioning entfernt: ' + $app)
            }
    } catch { Write-Log ('Provisioning nicht entfernt: ' + $app) -Level Warn }
`);
    }
    s += toCRLF(`}

Write-Log 'Bloatware-Bereinigung abgeschlossen.'
`);
    return s;
  }

  /* ---------- Modules/Clear-Disk.ps1 ---------- */

  /*  Abschlussbereinigung mit der Windows-eigenen Datentraegerbereinigung:
      StateFlagsNNNN = 2 markiert einen Handler fuer "cleanmgr /sagerun:NNNN".
      Die Markierungen werden vorher fuer alle Handler entfernt (Reste eines
      frueheren Laufs) und danach wieder, damit kein spaeteres
      "cleanmgr /sagerun" mit derselben Nummer unbemerkt mitraeumt. */
  function cleanupModule(st) {
    const sel = Catalog.CLEANUP.filter((c) => st.cleanup.selected.includes(c.id));
    const timeout = Math.max(60, (st.cleanup.timeoutMin || 30) * 60);
    let s = banner('Raeumt am Ende mit der Windows-Datentraegerbereinigung auf.', st.meta.name);
    s += bootstrapHeader('Clear-Disk');
    s += toCRLF(`
$handlers = @(
${psArray(sel.map((c) => c.id), 4)}
)
$timeout = ${timeout}
$run = 42
$flag = 'StateFlags{0:D4}' -f $run
$root = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VolumeCaches'
$cleanmgr = Join-Path $env:windir 'System32\\cleanmgr.exe'
if (-not (Test-Path -LiteralPath $cleanmgr)) { throw 'cleanmgr.exe ist nicht vorhanden.' }

$drive = New-Object System.IO.DriveInfo ($env:SystemDrive)
$before = $drive.AvailableFreeSpace

# Alte Markierungen entfernen, dann die gewaehlten Handler markieren
Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-ItemProperty -LiteralPath $_.PSPath -Name $flag -ErrorAction SilentlyContinue
}
$marked = 0
foreach ($h in $handlers) {
    $key = Join-Path $root $h
    if (-not (Test-Path -LiteralPath $key)) {
        Write-Log ('Nicht vorhanden auf diesem System: ' + $h)
        continue
    }
    try {
        New-ItemProperty -LiteralPath $key -Name $flag -PropertyType DWord -Value 2 -Force -ErrorAction Stop | Out-Null
        $marked++
    } catch { Write-Log ('Nicht markiert: {0} ({1})' -f $h, $_.Exception.Message) -Level Warn }
}
Write-Log ('Bereinigung: {0} von {1} Bereichen, freier Speicher vorher {2:n2} GB' -f $marked, $handlers.Count, ($before / 1GB))

$timedOut = $false
try {
    if ($marked -gt 0) {
        $p = Start-Process -FilePath $cleanmgr -ArgumentList ('/sagerun:' + $run) -WindowStyle Hidden -PassThru -ErrorAction Stop
        if (-not $p.WaitForExit($timeout * 1000)) {
            $timedOut = $true
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        }
    }
} finally {
    Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue | ForEach-Object {
        Remove-ItemProperty -LiteralPath $_.PSPath -Name $flag -ErrorAction SilentlyContinue
    }
}

# DriveInfo fragt den freien Platz bei jedem Zugriff neu ab
$freed = $drive.AvailableFreeSpace - $before
Write-Log ('Freier Speicher nachher {0:n2} GB, gewonnen {1:n2} GB' -f ($drive.AvailableFreeSpace / 1GB), ([math]::Max(0, $freed) / 1GB))
if ($timedOut) { throw ('Datentraegerbereinigung nach {0} Minuten abgebrochen.' -f [int]($timeout / 60)) }
Write-Log 'Abschlussbereinigung abgeschlossen.'
`);
    return s;
  }

  /* ---------- Modules/Install-Features.ps1 ---------- */

  /*  Windows-Komponenten zuschalten. Laeuft bewusst ueber Invoke-WithTimeout:
      DISM-Aufrufe koennen haengen, und in Phase 1 wuerde das das gesamte
      Windows-Setup anhalten. Der Block kennt dort die Funktionen aus
      OEM-Common.ps1 nicht, darf also nur native Cmdlets verwenden. */
  function featuresModule(st) {
    const sel = Catalog.FEATURES.filter((f) => st.features.selected.includes(f.id));
    const timeout = Math.max(60, (st.features.timeoutMin || 20) * 60);

    const row = (f) => '    [pscustomobject]@{ ' + [
      'Id = ' + psq(f.id),
      'Kind = ' + psq(f.kind),
      'Label = ' + psq(f.label),
      'Pro = $' + (f.pro ? 'true' : 'false'),
      'Vt = $' + (f.vt ? 'true' : 'false'),
      'Reboot = $' + (f.reboot ? 'true' : 'false'),
      'Payload = $' + (f.payload ? 'true' : 'false'),
      'Net = $' + (f.net ? 'true' : 'false'),
      'Post = ' + (f.post ? psq(f.post) : "''")
    ].join('; ') + ' }';

    let s = banner('Schaltet Windows-Komponenten zu (optionale Features und Features on Demand).', st.meta.name);
    s += bootstrapHeader('Install-Features');
    s += toCRLF(`
$items = @(
${sel.map(row).join(NL)}
)

$timeout = ${timeout}
$restartNeeded = $false
$ok = 0
$skip = 0
$fail = 0

# Edition: auf Home fehlen Sandbox, Hyper-V und die Containerfeatures ganz.
$edition = ''
try {
    $edition = (Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion' -Name EditionID -ErrorAction Stop).EditionID
} catch { }
$isHome = ($edition -match '^Core')

<#  Virtualisierung. Ohne sie bleibt der Neustart nach Hyper-V, Sandbox,
    VM-Plattform oder Hypervisor-Plattform haengen - diese Komponenten werden
    dann uebersprungen.
    1. Die VT-Merkmale von Win32_Processor (VT-x/AMD-V, Firmware-Schalter,
       SLAT) gelten fuer den Prozessor, den dieses Windows sieht: auf echter
       Hardware den physischen, in einer VM den virtuellen. Eine VM mit
       verschachtelter Virtualisierung meldet sie deshalb ebenfalls.
    2. Laeuft der Windows-eigene Hypervisor (VBS oder Hyper-V schon aktiv),
       stehen diese Merkmale auf False, obwohl VT vorhanden ist - er setzt
       sie ja voraus.
    3. Sonst gilt Virtualisierung als nicht verfuegbar; das betrifft auch
       eine VM ohne verschachtelte Virtualisierung.
    Die Rohwerte landen im Protokoll, damit sich eine Fehlentscheidung
    nachvollziehen laesst. #>
$vtReady = $false
$vtReason = 'unbekannt'
try {
    $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop
    $cpu = Get-CimInstance -ClassName Win32_Processor -ErrorAction Stop | Select-Object -First 1
    $vbs = 0
    try {
        $vbs = [int](Get-CimInstance -Namespace 'root\\Microsoft\\Windows\\DeviceGuard' -ClassName Win32_DeviceGuard -ErrorAction Stop).VirtualizationBasedSecurityStatus
    } catch { }
    $hv = $null
    try {
        $hv = (Get-WindowsOptionalFeature -Online -FeatureName 'Microsoft-Hyper-V-Hypervisor' -ErrorAction Stop).State
    } catch { }
    Write-Log ('VT-Rohwerte: HypervisorPresent={0}, VMMonitorModeExtensions={1}, VirtualizationFirmwareEnabled={2}, SLAT={3}, VBS-Status={4}, Hyper-V-Hypervisor={5}, System={6} {7}' -f
        $cs.HypervisorPresent, $cpu.VMMonitorModeExtensions, $cpu.VirtualizationFirmwareEnabled,
        $cpu.SecondLevelAddressTranslationExtensions, $vbs, $(if ($hv) { $hv } else { '-' }), $cs.Manufacturer, $cs.Model) -Level Debug

    $inVm = [bool]$cs.HypervisorPresent
    if ($cpu.VMMonitorModeExtensions -and $cpu.VirtualizationFirmwareEnabled -and $cpu.SecondLevelAddressTranslationExtensions) {
        $vtReady = $true
        $vtReason = $(if ($inVm) { 'verschachtelte Virtualisierung' } else { 'im BIOS/UEFI eingeschaltet' })
    } elseif ($vbs -eq 2 -or $hv -eq 'Enabled') {
        $vtReady = $true
        $vtReason = 'Windows-Hypervisor laeuft'
    } elseif ($inVm) {
        $vtReason = ('VM ohne verschachtelte Virtualisierung ({0} {1})' -f $cs.Manufacturer, $cs.Model)
    } elseif (-not $cpu.VMMonitorModeExtensions) {
        $vtReason = 'Prozessor ohne VT-x/AMD-V'
    } elseif (-not $cpu.VirtualizationFirmwareEnabled) {
        $vtReason = 'im BIOS/UEFI abgeschaltet'
    } else {
        $vtReason = 'Prozessor ohne SLAT'
    }
} catch {
    $vtReason = 'Pruefung fehlgeschlagen: ' + $_.Exception.Message
}

Write-Log ('Edition: ' + $(if ($edition) { $edition } else { 'unbekannt' }) +
    ', Virtualisierung: ' + $(if ($vtReady) { 'verfuegbar' } else { 'nicht verfuegbar' }) + ' (' + $vtReason + ')' +
    ', Komponenten: ' + $items.Count)
`);

    /* Quelle fuer .NET 3.5 nur erzeugen, wenn sie gebraucht wird. */
    if (sel.some((f) => f.payload)) {
      s += toCRLF(`
<#  .NET 3.5 liegt nicht im installierten Image. Die Dateien stehen unter
    sources\\sxs auf dem Installationsmedium - der Laufwerksbuchstabe wechselt,
    also wird danach gesucht. Ohne Fund bleibt Windows Update als Quelle. #>
$sxs = $null
foreach ($drive in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) {
    if (-not $drive.Root) { continue }
    $candidate = Join-Path $drive.Root 'sources\\sxs'
    try {
        if (Test-Path -LiteralPath $candidate) { $sxs = $candidate; break }
    } catch { }
}
if ($sxs) { Write-Log ('Quelle fuer .NET 3.5 gefunden: ' + $sxs) }
else { Write-Log 'Keine lokale Quelle fuer .NET 3.5 gefunden - Bezug ueber Windows Update.' -Level Warn }
`);
    } else {
      s += toCRLF(`
$sxs = $null
`);
    }

    /* Netzwerkpruefung nur, wenn Features on Demand dabei sind. */
    if (sel.some((f) => f.net)) {
      s += toCRLF(`
# Features on Demand laedt Windows Update nach; ohne Netz ist das zwecklos.
$online = Test-OemInternet
if (-not $online) {
    Write-Log 'Keine Internetverbindung - nachzuladende Komponenten werden uebersprungen.' -Level Warn
}
`);
    } else {
      s += toCRLF(`
$online = $true
`);
    }

    s += toCRLF(`
foreach ($item in $items) {
    if ($item.Pro -and $isHome) {
        Write-Log ('Uebersprungen (in dieser Edition nicht enthalten): ' + $item.Label) -Level Warn
        $skip++
        continue
    }
    if ($item.Net -and -not $online) {
        Write-Log ('Uebersprungen (kein Netzwerk): ' + $item.Label) -Level Warn
        $skip++
        continue
    }
    # Schon vorhanden? Dann gar nicht erst anfassen.
    $state = $null
    try {
        if ($item.Kind -eq 'feature') {
            $state = (Get-WindowsOptionalFeature -Online -FeatureName $item.Id -ErrorAction Stop).State
            if ($state -eq 'Enabled') {
                Write-Log ('Bereits aktiv: ' + $item.Label)
                $skip++
                continue
            }
        } else {
            $state = (Get-WindowsCapability -Online -Name $item.Id -ErrorAction Stop).State
            if ($state -eq 'Installed') {
                Write-Log ('Bereits vorhanden: ' + $item.Label)
                $skip++
                continue
            }
        }
    } catch {
        Write-Log ('Nicht verfuegbar: {0} ({1})' -f $item.Label, $_.Exception.Message) -Level Warn
        $fail++
        continue
    }

    # Erst nach der Statuspruefung: ein schon aktives Feature bleibt unangetastet.
    if ($item.Vt -and -not $vtReady) {
        Write-Log ('Uebersprungen (Virtualisierung nicht verfuegbar: {0}): {1} - zugeschaltet bliebe der Neustart haengen.' -f $vtReason, $item.Label) -Level Warn
        $skip++
        continue
    }

    Write-Log ('Schalte zu: {0} [{1}]' -f $item.Label, $item.Id)
    $id = $item.Id
    $useSxs = ($item.Payload -and $sxs)
    $source = $sxs
    # -NoRestart laesst DISM eine Neustart-Warnung ausgeben. Die stimmt hier nicht:
    # den Neustart regelt Einstellungen -> Abschluss, vermerkt wird er unten.
    $body = if ($item.Kind -eq 'feature') {
        if ($useSxs) {
            [scriptblock]::Create("Enable-WindowsOptionalFeature -Online -FeatureName '$id' -All -NoRestart -LimitAccess -Source '$source' -WarningAction SilentlyContinue -ErrorAction Stop | Out-Null")
        } else {
            [scriptblock]::Create("Enable-WindowsOptionalFeature -Online -FeatureName '$id' -All -NoRestart -WarningAction SilentlyContinue -ErrorAction Stop | Out-Null")
        }
    } else {
        [scriptblock]::Create("Add-WindowsCapability -Online -Name '$id' -WarningAction SilentlyContinue -ErrorAction Stop | Out-Null")
    }

    if (Invoke-WithTimeout -Name $item.Label -Body $body -TimeoutSeconds $timeout) {
        $ok++
        if ($item.Reboot) { $restartNeeded = $true }
        Write-Log ('Zugeschaltet: ' + $item.Label)
        if ($item.Post) {
            try {
                Invoke-Expression $item.Post
                Write-Log ('Nachbereitet: ' + $item.Label)
            } catch {
                Write-Log ('Nachbereitung fehlgeschlagen: {0} ({1})' -f $item.Label, $_.Exception.Message) -Level Warn
            }
        }
    } else {
        $fail++
    }
}

Write-Log ('Komponenten: {0} zugeschaltet, {1} uebersprungen, {2} fehlgeschlagen.' -f $ok, $skip, $fail)
if ($restartNeeded) {
    Write-Log 'Mindestens eine Komponente wird erst nach einem Neustart nutzbar.' -Level Warn
    $key = 'HKLM:\\SOFTWARE\\OEM-Setup'
    try {
        if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force -ErrorAction Stop | Out-Null }
        New-ItemProperty -LiteralPath $key -Name 'RestartNeeded' -PropertyType DWord -Value 1 -Force -ErrorAction Stop | Out-Null
    } catch { Write-Log ('Markierung nicht gesetzt: ' + $_.Exception.Message) -Level Warn }
}
`);
    return s;
  }

  /* ---------- Modules/Install-Drivers.ps1 ---------- */

  /*  Treiber ueber pnputil einspielen. Jedes Paket liegt in einem eigenen
      Unterordner von Install\Drivers; pnputil durchsucht ihn mit /subdirs
      nach INF-Dateien und installiert sie auf passende Geraete.
      Ein Modellfilter beschraenkt ein Paket auf bestimmte Geraete, damit ein
      Medium mehrere Modelle bedienen kann. Verglichen wird mit -like gegen
      Modell, Hersteller + Modell, SKU und - fuer Lenovo, wo das Modell als
      Maschinentyp im Feld Model steht - Win32_ComputerSystemProduct.Version.
      Ein Muster ohne * oder ? gilt als Teilstring. */
  function driverPatterns(models) {
    return String(models || '').split(/[;,\n]/).map((m) => m.trim()).filter(Boolean)
      .map((m) => (/[*?]/.test(m) ? m : '*' + m + '*'));
  }

  function driverFolder(name) {
    return String(name || 'Treiber').replace(/[\\/:*?"<>|]+/g, '_').replace(/^[\s.]+|[\s.]+$/g, '') || 'Treiber';
  }

  function driversModule(st, phase) {
    const items = st.drivers.items.filter((d) => d.enabled && d.dest !== 'winpe');
    const timeout = Math.max(60, (st.drivers.timeoutMin || 10) * 60);
    const row = (d) => '    [pscustomobject]@{ Name = ' + psq(driverFolder(d.name)) + '; Models = @(' +
      driverPatterns(d.models).map(psq).join(', ') + ') }';

    let s = banner('Spielt Treiber ueber pnputil ein.', st.meta.name);
    s += bootstrapHeader('Install-Drivers');
    s += toCRLF(`
$driverRoot = Join-Path $Global:OemRoot 'Drivers'
$timeout = ${timeout}
$items = @(
${items.map(row).join(NL)}
)

# 64-Bit-pnputil, auch wenn dieses Skript in einer 32-Bit-PowerShell laeuft.
$pnputil = Join-Path $env:SystemRoot 'Sysnative\\pnputil.exe'
if (-not (Test-Path -LiteralPath $pnputil)) { $pnputil = Join-Path $env:SystemRoot 'System32\\pnputil.exe' }

# Kennungen dieses Geraets fuer den Modellfilter.
$ids = @()
try {
    $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop
    $ids += $cs.Model
    $ids += ('{0} {1}' -f $cs.Manufacturer, $cs.Model)
    $ids += $cs.SystemSKUNumber
} catch { }
try {
    $csp = Get-CimInstance -ClassName Win32_ComputerSystemProduct -ErrorAction Stop
    $ids += $csp.Version
    $ids += $csp.Name
} catch { }
$ids = @($ids | Where-Object { $_ -and ([string]$_).Trim() } | ForEach-Object { ([string]$_).Trim() } | Select-Object -Unique)
Write-Log ('Geraet: ' + $(if ($ids.Count) { $ids -join ' | ' } else { 'unbekannt' }) + ', Treiberpakete: ' + $items.Count)

$ok = 0
$skip = 0
$fehler = @()
$restartNeeded = $false

foreach ($item in $items) {
    if ($item.Models.Count -gt 0) {
        $hit = $false
        foreach ($pattern in $item.Models) {
            foreach ($id in $ids) { if ($id -like $pattern) { $hit = $true } }
        }
        if (-not $hit) {
            Write-Log ('Uebersprungen (anderes Modell, Filter {0}): {1}' -f ($item.Models -join '; '), $item.Name)
            $skip++
            continue
        }
    }

    $dir = Join-Path $driverRoot $item.Name
    if (-not (Test-Path -LiteralPath $dir)) {
        Write-Log ('Treiberordner fehlt: ' + $dir) -Level Error
        $fehler += $item.Name
        continue
    }
    $infs = @(Get-ChildItem -LiteralPath $dir -Filter '*.inf' -Recurse -File -ErrorAction SilentlyContinue)
    if ($infs.Count -eq 0) {
        Write-Log ('Keine INF-Datei in {0} - Treiber dort ablegen oder Paket entfernen.' -f $dir) -Level Warn
        $skip++
        continue
    }

    Write-Log ('Treiberpaket {0}: {1} INF-Datei(en)' -f $item.Name, $infs.Count) -Level Step
    <#  pnputil-Exitcodes: 0 ok, 3010 ok mit Neustart. 259 (ERROR_NO_MORE_ITEMS)
        heisst: Paket im Treiberspeicher, aber kein Geraet hat es uebernommen -
        kein passendes Geraet oder schon ein besserer Treiber vorhanden. #>
    $res = Invoke-OemProcess -FilePath $pnputil -Arguments @('/add-driver', (Join-Path $dir '*.inf'), '/subdirs', '/install') -SuccessCodes @(0, 3010, 259) -TimeoutSeconds $timeout -CaptureOutput
    if ($res.Output) { Write-Log ('pnputil: ' + $res.Output) -Level Debug }
    if ($res.Success) {
        $ok++
        switch ($res.ExitCode) {
            3010 { $restartNeeded = $true; Write-Log ('Eingespielt (Neustart noetig): ' + $item.Name) }
            259 { Write-Log ('Im Treiberspeicher, aber von keinem Geraet uebernommen: ' + $item.Name) }
            default { Write-Log ('Eingespielt: ' + $item.Name) }
        }
    } else {
        $grund = $(if ($res.TimedOut) { 'Zeitueberschreitung' } else { 'Exitcode ' + $res.ExitCode })
        Write-Log ('Fehlgeschlagen ({0}): {1}' -f $grund, $item.Name) -Level Error
        $fehler += $item.Name
    }
}

Write-Log ('Treiber: {0} eingespielt, {1} uebersprungen, {2} fehlgeschlagen.' -f $ok, $skip, $fehler.Count)
if ($restartNeeded) {
    $key = 'HKLM:\\SOFTWARE\\OEM-Setup'
    try {
        if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force -ErrorAction Stop | Out-Null }
        New-ItemProperty -LiteralPath $key -Name 'RestartNeeded' -PropertyType DWord -Value 1 -Force -ErrorAction Stop | Out-Null
    } catch { }
}

# Weiterreichen, sonst stuende in der Zusammenfassung trotzdem OK.
if ($fehler.Count -gt 0) { throw ('Nicht eingespielt: ' + ($fehler -join ', ')) }
`);
    return s;
  }

  function driverPlaceholder(dest, en) {
    const lines = en ? [
      'Put the driver files for this package here (INF, SYS, CAT ... - unpacked,',
      'not as an EXE installer). Subfolders are allowed.',
      '',
      dest === 'winpe'
        ? 'Windows Setup reads $WinPEDriver$ on its own and loads the drivers before the installation.'
        : 'Install-Drivers.ps1 installs every INF in here with pnputil /add-driver ... /subdirs /install.',
      'This note can be deleted.'
    ] : [
      'Hier die Treiberdateien dieses Pakets ablegen (INF, SYS, CAT ... - entpackt,',
      'nicht als EXE-Installer). Unterordner sind erlaubt.',
      '',
      dest === 'winpe'
        ? 'Windows Setup liest $WinPEDriver$ selbst ein und laedt die Treiber schon vor der Installation.'
        : 'Install-Drivers.ps1 spielt jede INF hier mit pnputil /add-driver ... /subdirs /install ein.',
      'Diese Hinweisdatei kann geloescht werden.'
    ];
    return toCRLF(lines.join('\n') + '\n');
  }

  /*  Treiberpakete koennen tausende Dateien enthalten. Fuer Strukturbaum,
      Vorschau und LIESMICH wird jedes Paket deshalb zu einer Zeile verdichtet. */
  function collapseDriverFiles(files, en) {
    const out = [];
    const seen = new Map();
    files.forEach((f) => {
      if (!f.pkg) { out.push({ path: f.path, file: f }); return; }
      let e = seen.get(f.pkg);
      if (!e) {
        e = { path: '', pkg: f.pkg, files: [] };
        seen.set(f.pkg, e);
        out.push(e);
      }
      e.files.push(f);
    });
    seen.forEach((e) => {
      const n = e.files.length;
      e.path = e.pkg + '/… (' + n + (en ? (n === 1 ? ' file' : ' files') : (n === 1 ? ' Datei' : ' Dateien')) + ')';
    });
    return out;
  }

  /* ---------- Modules/Install-Files.ps1 ---------- */

  function filesModule(st, phase) {
    const items = st.files.items.filter((f) => f.enabled && runsAsInstaller(f) && f.run && f.phase === phase);
    let s = banner('Fuehrt mitgelieferte Setup-Dateien aus.', st.meta.name);
    s += bootstrapHeader('Install-Files');
    s += toCRLF(`
$fileDir = Join-Path $Global:OemRoot 'Files'
$fehler = @()
$items = @(
${items.map((f) => '    [pscustomobject]@{ Name = ' + psq(f.name) + '; Path = ' + psq(f.target) + '; Args = ' + psq(f.run) + ' }').join(NL)}
)

foreach ($item in $items) {
    $full = Join-Path $fileDir $item.Path
    if (-not (Test-Path -LiteralPath $full)) {
        Write-Log ('Datei fehlt: ' + $full) -Level Warn
        continue
    }
    Write-Log ('Installiere ' + $item.Name) -Level Step
    try {
        if ([IO.Path]::GetExtension($full).ToLower() -eq '.msi') {
            $argList = @('/i', ('"' + $full + '"')) + ($item.Args -split ' +' | Where-Object { $_ })
            $res = Invoke-OemProcess -FilePath 'msiexec.exe' -Arguments $argList -SuccessCodes @(0, 3010, 1641)
        } else {
            $argList = @($item.Args -split ' +' | Where-Object { $_ })
            $res = Invoke-OemProcess -FilePath $full -Arguments $argList -SuccessCodes @(0, 3010, 1641)
        }
        if ($res.Success) {
            Write-Log ('OK: ' + $item.Name)
        } else {
            Write-Log ('Exitcode {0}: {1}' -f $res.ExitCode, $item.Name) -Level Error
            $fehler += $item.Name
        }
    } catch {
        Write-Log ('Fehler bei {0}: {1}' -f $item.Name, $_.Exception.Message) -Level Error
        $fehler += $item.Name
    }
}

# Weiterreichen, sonst stuende in der Zusammenfassung trotzdem OK.
if ($fehler.Count -gt 0) { throw ('Nicht ausgefuehrt: ' + ($fehler -join ', ')) }
`);
    return s;
  }

  /* ---------- Modules/Restore-Profile(-P1).ps1 (Win-ProfileKit) ---------- */

  /*  Phase 1 (SYSTEM): Windows-Module der Profile ins Default-Profil - wie die
      Tweaks; jeder spaeter angelegte Benutzer erbt sie.
      Phase 2: Profile nach den Installationen anwenden. Ohne Zielbenutzer gilt das
      Profil fuer den angemeldeten Benutzer; laeuft Phase 2 als SYSTEM (geplante
      Aufgabe), wird dieser ueber Win32_ComputerSystem ermittelt. Mit Zielbenutzer
      wendet profilekit.exe das Profil offline auf dessen Hive an und erzeugt das
      Profil selbst, falls sich das Konto noch nie angemeldet hat (Adminrechte).
      Exitcodes von profilekit.exe: 0 OK, 2 Teilerfolg (Warnungen), sonst Fehler. */
  function profileModule(st, phase) {
    const items = phase === 'setup' ? profilesPhase1(st) : activeProfiles(st);
    const lang = uiLang() === 'en' ? 'en' : 'de';
    let s = banner(phase === 'setup'
      ? 'Schreibt die Windows-Einstellungen der Win-ProfileKit-Profile ins Default-Profil.'
      : 'Wendet Win-ProfileKit-Profile auf die Benutzer an.', st.meta.name);
    s += bootstrapHeader(phase === 'setup' ? 'Restore-Profile-P1' : 'Restore-Profile');
    s += toCRLF(`
$pkRoot = Join-Path $Global:OemRoot 'ProfileKit'
$exe = Join-Path $pkRoot 'profilekit.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw ('profilekit.exe fehlt: ' + $exe) }

$profiles = @(
${items.map((p) => '    [pscustomobject]@{ Name = ' + psq(p.name || profileFile(p)) + '; File = ' + psq(profileFile(p)) + '; User = ' + psq(phase === 'setup' ? '' : (p.user || '').trim()) + ' }').join(NL)}
)

function Invoke-ProfileKit {
    param([string[]]$Arguments)
    Write-Log ('profilekit ' + ($Arguments -join ' ')) -Level Debug
    <# profilekit.exe schreibt UTF-8 - sonst steht im Protokoll Zeichensalat statt Umlauten #>
    $oldEnc = $null
    try { $oldEnc = [Console]::OutputEncoding; [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
    try {
        $out = & $exe @Arguments 2>&1
        $code = $LASTEXITCODE
    } finally {
        if ($oldEnc) { try { [Console]::OutputEncoding = $oldEnc } catch { } }
    }
    foreach ($line in @($out)) {
        $text = [string]$line
        if ($text.Trim()) { Write-Log ('  ' + $text) }
    }
    return $code
}

$fehler = @()
`);
    if (phase === 'setup') {
      s += toCRLF(`
foreach ($p in $profiles) {
    $file = Join-Path $pkRoot ('Profiles\\' + $p.File)
    if (-not (Test-Path -LiteralPath $file)) { Write-Log ('Profil fehlt: ' + $file) -Level Warn; $fehler += $p.Name; continue }
    Write-Log ('Windows-Einstellungen aus ' + $p.Name + ' ins Default-Profil') -Level Step
    $code = Invoke-ProfileKit @('apply', '--profile', $file, '--default-user', '--only', 'windows.*', '--no-backup', '--lang', ${psq(lang)})
    if ($code -eq 0) { Write-Log ('OK: ' + $p.Name) }
    elseif ($code -eq 2) { Write-Log ('Mit Warnungen: ' + $p.Name) -Level Warn }
    else { Write-Log ('Exitcode {0}: {1}' -f $code, $p.Name) -Level Error; $fehler += $p.Name }
}
`);
    } else {
      s += toCRLF(`
$isSystem = Test-OemSystem
$me = [Environment]::UserName

function Get-OemInteractiveUser {
    try {
        $u = (Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop).UserName
        if ($u) { return ($u -split '\\\\')[-1] }
    } catch { }
    return $null
}

foreach ($p in $profiles) {
    $file = Join-Path $pkRoot ('Profiles\\' + $p.File)
    if (-not (Test-Path -LiteralPath $file)) { Write-Log ('Profil fehlt: ' + $file) -Level Warn; $fehler += $p.Name; continue }

    $user = [string]$p.User
    if (-not $user -and $isSystem) {
        $user = Get-OemInteractiveUser
        if (-not $user) { Write-Log ('Kein angemeldeter Benutzer fuer ' + $p.Name + ' gefunden.') -Level Warn; $fehler += $p.Name; continue }
    }
    if (-not $user -or (-not $isSystem -and $user -ieq $me)) {
        $target = @('--current-user')
        $label = $me
    } else {
        if (-not (Test-OemAdmin)) { Write-Log ('Fuer ' + $user + ' sind Administratorrechte noetig - uebersprungen.') -Level Warn; $fehler += $p.Name; continue }
        $target = @('--user', $user)
        $label = $user
    }

    Write-Log ('Profil ' + $p.Name + ' -> ' + $label) -Level Step
    $code = Invoke-ProfileKit (@('apply', '--profile', $file) + $target + @('--no-backup', '--lang', ${psq(lang)}))
    if ($code -eq 0) { Write-Log ('OK: ' + $p.Name) }
    elseif ($code -eq 2) { Write-Log ('Mit Warnungen: ' + $p.Name + ' (Details oben)') -Level Warn }
    else { Write-Log ('Exitcode {0}: {1}' -f $code, $p.Name) -Level Error; $fehler += $p.Name }
}
`);
    }
    s += toCRLF(`
# Weiterreichen, sonst stuende in der Zusammenfassung trotzdem OK.
if ($fehler.Count -gt 0) { throw ('Nicht angewendet: ' + ($fehler -join ', ')) }
`);
    return s;
  }

  /* ---------- EdgeBackup/Restore-EdgeProfile.ps1 ---------- */

  /*  Eigenstaendiges Skript (ohne OEM-Common.ps1) nach dem Vorbild von
      Restore-EdgeProfile.ps1 aus github.com/dmatrix68-boop/edge-profile-backup.
      Das Modul ruft es mit -Force -NoPause auf; per Verknuepfung laeuft es im
      Dialog (Auswahl, Rueckfragen, Pause am Ende). Fehler: im Dialog Meldung
      und Exitcode 1, mit -NoPause eine Ausnahme fuer den Aufrufer.
      Alle nativen Aufrufe mit ErrorActionPreference Continue - in Windows
      PowerShell 5.1 wuerde Text auf stderr sonst bei Stop zur Ausnahme. */
  const EDGE_RESTORE_SCRIPT = `
[CmdletBinding()]
param(
    [string]$Archive,
    [Alias('Profile')][string]$ProfileName,
    [string]$LocalAppData = $env:LOCALAPPDATA,
    [string]$SevenZipPath,
    [switch]$SkipExtensionPackages,
    [switch]$Force,
    [switch]$NoPause
)

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot

function Write-Msg {
    param([string]$Text, [string]$Level = 'INFO')
    $color = switch ($Level) { 'WARN' { 'Yellow' } 'FEHLER' { 'Red' } 'OK' { 'Green' } default { 'Gray' } }
    Write-Host ('[{0}] {1,-6} {2}' -f (Get-Date -Format 'HH:mm:ss'), $Level, $Text) -ForegroundColor $color
}

function Invoke-Native {
    param([string]$File, [string[]]$Arguments)
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $File @Arguments 2>&1 | Out-Null
        return $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $old
    }
}

<#  7-Zip: -SevenZipPath, sonst ein mitgeliefertes 7za.exe/7zr.exe neben diesem
    Skript (eigenstaendig, ohne Installation), sonst ein installiertes 7-Zip. #>
function Get-SevenZip {
    if ($SevenZipPath) {
        if (Test-Path -LiteralPath $SevenZipPath) { return $SevenZipPath }
        throw ('7-Zip nicht gefunden: ' + $SevenZipPath)
    }
    foreach ($n in @('7za.exe', '7zr.exe', '7z.exe')) {
        $p = Join-Path $here $n
        if (Test-Path -LiteralPath $p) { return $p }
    }
    foreach ($c in @('7z.exe', '7z')) {
        $cmd = Get-Command $c -ErrorAction SilentlyContinue
        if ($cmd) { return $cmd.Source }
    }
    foreach ($p in @(
        (Join-Path $env:ProgramFiles '7-Zip\\7z.exe'),
        (Join-Path \${env:ProgramFiles(x86)} '7-Zip\\7z.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\\7-Zip\\7z.exe')
    )) {
        if ($p -and (Test-Path -LiteralPath $p)) { return $p }
    }
    return $null
}

function Copy-Tree {
    param([string]$From, [string]$To)
    $rc = Invoke-Native (Join-Path $env:SystemRoot 'System32\\robocopy.exe') @($From, $To, '/E', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
    if ($rc -ge 8) { Write-Msg ('robocopy-Fehler {0}: {1}' -f $rc, $From) 'WARN' }
}

function Restore-EdgeBackup {
    <# --- Backup bestimmen: Parameter, backups.json oder alle Archive hier --- #>
    $list = @()
    if ($Archive) {
        $list = @([pscustomobject]@{ File = $Archive; Profile = $ProfileName; Label = (Split-Path -Leaf $Archive) })
    } else {
        $index = Join-Path $here 'backups.json'
        if (Test-Path -LiteralPath $index) {
            <# Erst in eine Variable: in 5.1 kaeme ein Array sonst als EIN Objekt #>
            $parsed = Get-Content -LiteralPath $index -Raw -Encoding UTF8 | ConvertFrom-Json
            $list = @($parsed | ForEach-Object { $_ })
            foreach ($e in $list) {
                if (-not [IO.Path]::IsPathRooted([string]$e.File)) { $e.File = Join-Path $here ([string]$e.File) }
            }
        } else {
            $list = @(Get-ChildItem -LiteralPath $here -File |
                Where-Object { $_.Extension -in '.zip', '.7z' } |
                Sort-Object LastWriteTime -Descending |
                ForEach-Object { [pscustomobject]@{ File = $_.FullName; Profile = ''; Label = $_.Name } })
        }
    }
    $list = @($list | Where-Object { $_ -and (Test-Path -LiteralPath ([string]$_.File)) })
    if ($list.Count -eq 0) { throw 'Kein Edge-Backup (.zip/.7z) gefunden.' }

    $pick = $list[0]
    if ($list.Count -gt 1) {
        if ($Force) { throw 'Mehrere Backups vorhanden - eines mit -Archive angeben.' }
        Write-Host ''
        for ($i = 0; $i -lt $list.Count; $i++) { Write-Host ('  [{0}] {1}' -f ($i + 1), $list[$i].Label) }
        $answer = Read-Host '  Welches Backup zurueckspielen? (Nummer)'
        $n = 0
        if (-not [int]::TryParse([string]$answer, [ref]$n) -or $n -lt 1 -or $n -gt $list.Count) { throw 'Abgebrochen.' }
        $pick = $list[$n - 1]
    }
    $file = [string]$pick.File
    $target = if ($ProfileName) { $ProfileName } elseif ($pick.Profile) { [string]$pick.Profile } else { 'Default' }
    Write-Msg ('Backup      : ' + $file)

    <# --- Zielprofil --- #>
    if (-not $LocalAppData) { throw 'LOCALAPPDATA ist unbekannt.' }
    $profilePath = Join-Path (Join-Path $LocalAppData 'Microsoft\\Edge\\User Data') $target
    Write-Msg ('Zielprofil  : ' + $profilePath)
    if (-not (Test-Path -LiteralPath $profilePath)) {
        if (-not $Force) {
            throw ('Zielprofil nicht gefunden: ' + $profilePath + ' - Edge einmal starten und im Konto anmelden, dann erneut versuchen.')
        }
        New-Item -ItemType Directory -Path $profilePath -Force | Out-Null
        Write-Msg 'Profilordner angelegt - Edge hat das Profil noch nicht benutzt.'
    }

    if (-not $Force) {
        Write-Host ''
        Write-Host '  Extension-Einstellungen, Tabs und Sitzung werden in dieses Profil geschrieben;' -ForegroundColor Yellow
        Write-Host '  gleichnamige Dateien werden ueberschrieben (vorher wird eine Sicherheitskopie angelegt).' -ForegroundColor Yellow
        Write-Host '  Voraussetzung: im Edge-Konto angemeldet und die Erweiterungen sind schon installiert.' -ForegroundColor Yellow
        $answer = Read-Host '  Fortfahren? (j/N)'
        if (@('j', 'J', 'y', 'Y') -notcontains $answer) { Write-Msg 'Abgebrochen.'; return }
    }

    <# --- Edge muss geschlossen sein --- #>
    $edge = @(Get-Process -Name 'msedge' -ErrorAction SilentlyContinue)
    if ($edge.Count -gt 0) {
        if (-not $Force) {
            $answer = Read-Host '  Edge laeuft und wird jetzt beendet. Fortfahren? (j/N)'
            if (@('j', 'J', 'y', 'Y') -notcontains $answer) { Write-Msg 'Abgebrochen.'; return }
        }
        Write-Msg 'Beende Edge ...' 'WARN'
        $edge | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 3
    }

    <# --- Entpacken --- #>
    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $work = Join-Path ([IO.Path]::GetTempPath()) ('EdgeRestore_' + $stamp)
    New-Item -ItemType Directory -Path $work -Force | Out-Null
    try {
        if ([IO.Path]::GetExtension($file) -ieq '.7z') {
            $sevenZip = Get-SevenZip
            $rc = -1
            if ($sevenZip) {
                Write-Msg ('7-Zip       : ' + $sevenZip)
                $rc = Invoke-Native $sevenZip @('x', '-y', ('-o' + $work), '--', $file)
            } else {
                <# Ohne 7-Zip: tar.exe aus Windows - neuere Builds lesen auch .7z #>
                $tar = Join-Path $env:SystemRoot 'System32\\tar.exe'
                if (Test-Path -LiteralPath $tar) { $rc = Invoke-Native $tar @('-xf', $file, '-C', $work) }
            }
            if ($rc -ne 0) {
                throw ('Das .7z-Archiv liess sich nicht entpacken (Code ' + $rc + '). 7-Zip installieren (winget install 7zip.7zip), 7zr.exe neben dieses Skript legen oder -SevenZipPath angeben.')
            }
        } else {
            Expand-Archive -LiteralPath $file -DestinationPath $work -Force
        }

        $manifest = $null
        $manifestFile = Join-Path $work 'backup-manifest.json'
        if (Test-Path -LiteralPath $manifestFile) {
            try { $manifest = Get-Content -LiteralPath $manifestFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $manifest = $null }
        }
        $src = $null
        if ($manifest -and $manifest.Profile) {
            $candidate = Join-Path $work ([string]$manifest.Profile)
            if (Test-Path -LiteralPath $candidate) { $src = $candidate }
        }
        if (-not $src) { $src = @(Get-ChildItem -LiteralPath $work -Directory | Select-Object -ExpandProperty FullName)[0] }
        if (-not $src) { throw 'Im Archiv sind keine Profildaten.' }
        if ($manifest) {
            Write-Msg ('Gesichert   : {0}\\{1}, Profil {2}, Edge {3}, {4}' -f $manifest.Computer, $manifest.User, $manifest.Profile, $manifest.EdgeVersion, $manifest.CreatedUtc)
        }

        <# --- Sicherheitskopie und Zurueckspielen --- #>
        $safety = Join-Path ([IO.Path]::GetTempPath()) ('EdgeRestore_Safety_' + $stamp)
        New-Item -ItemType Directory -Path $safety -Force | Out-Null
        $count = 0
        foreach ($item in @(Get-ChildItem -LiteralPath $src -Force)) {
            <#  Extension-Pakete in ein Profil, in dem die Erweiterungen noch nicht
                installiert sind: Edge loescht sie beim naechsten Start wieder (nicht
                registriert). Die Synchronisierung laedt sie neu; Einstellungen und
                Daten (Local Extension Settings, IndexedDB ...) bleiben erhalten. #>
            if ($SkipExtensionPackages -and $item.PSIsContainer -and $item.Name -ieq 'Extensions') {
                Write-Msg 'uebersprungen: Extensions (Pakete kommen ueber die Konto-Synchronisierung)'
                continue
            }
            $dest = Join-Path $profilePath $item.Name
            if (Test-Path -LiteralPath $dest) {
                $keep = Join-Path $safety $item.Name
                if ($item.PSIsContainer) { Copy-Tree $dest $keep }
                else { Copy-Item -LiteralPath $dest -Destination $keep -Force -ErrorAction SilentlyContinue }
            }
            if ($item.PSIsContainer) { Copy-Tree $item.FullName $dest }
            else { Copy-Item -LiteralPath $item.FullName -Destination $dest -Force }
            Write-Msg ('wiederhergestellt: ' + $item.Name)
            $count++
        }
        if ($count -eq 0) { throw 'Das Backup enthaelt keine Dateien.' }
        Write-Msg ('Sicherheitskopie des vorherigen Zustands: ' + $safety)
    } finally {
        Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    }

    Write-Msg 'Wiederherstellung abgeschlossen.' 'OK'
    if (-not $Force) {
        Write-Host ''
        Write-Host '  Edge jetzt starten. Kommen die Tabs nicht von selbst: Einstellungen > Start, Startseite und neue' -ForegroundColor Green
        Write-Host '  Registerkarten > "Registerkarten aus der vorherigen Sitzung oeffnen", dann Edge neu starten.' -ForegroundColor Green
    }
}

$code = 0
try {
    Restore-EdgeBackup
} catch {
    if ($NoPause) { throw }
    Write-Msg $_.Exception.Message 'FEHLER'
    $code = 1
}
if (-not $NoPause) {
    Write-Host ''
    Read-Host 'Enter zum Schliessen' | Out-Null
}
exit $code
`;

  function edgeRestoreScript(st) {
    return banner('Spielt ein Edge-Profil-Backup (edge-profile-backup) in ein Edge-Profil zurueck.', st.meta.name) +
      toCRLF(EDGE_RESTORE_SCRIPT);
  }

  /* backups.json neben dem Skript: Auswahl im Dialog und Zielprofil je Backup */
  function edgeIndexJson(st) {
    return toCRLF(JSON.stringify(activeEdgeBackups(st).map((b) => ({
      File: edgeBackupFile(b), Profile: edgeTargetProfile(b),
      Label: edgeBackupFile(b) + (b.info && b.info.created ? ' (' + b.info.created + ')' : '') + ' -> ' + edgeTargetProfile(b)
    })), null, 2) + '\n');
  }

  /* ---------- Modules/Restore-EdgeBackup.ps1 ---------- */

  /*  Phase 2. Modus 'shortcut' (Voreinstellung, wie im edge-profile-backup
      vorgesehen): Backups und Skript nach ProgramData kopieren - das uebersteht
      das Aufraeumen des Install-Ordners - und eine Verknuepfung auf dem
      oeffentlichen Desktop anlegen. Der Benutzer spielt das Backup zurueck,
      sobald er im Edge-Konto angemeldet ist und die Synchronisierung die
      Erweiterungen installiert hat (die Einstellungen liegen je Extension-ID).
      Modus 'firstlogon': sofort zurueckspielen, vor dem ersten Start von Edge;
      Zielbenutzer wie bei Win-ProfileKit (leer = angemeldeter Benutzer). */
  function edgeModule(st) {
    const items = activeEdgeBackups(st);
    const en = uiLang() === 'en';
    let s = banner(st.edge.mode === 'firstlogon'
      ? 'Spielt Edge-Profil-Backups in die Edge-Profile der Benutzer zurueck.'
      : 'Legt Edge-Profil-Backups und eine Verknuepfung zum Zurueckspielen auf dem Desktop ab.', st.meta.name);
    s += bootstrapHeader('Restore-EdgeBackup');
    s += toCRLF(`
$ebRoot = Join-Path $Global:OemRoot 'EdgeBackup'
$helper = Join-Path $ebRoot 'Restore-EdgeProfile.ps1'
if (-not (Test-Path -LiteralPath $helper)) { throw ('Restore-EdgeProfile.ps1 fehlt: ' + $helper) }

$backups = @(
${items.map((b) => '    [pscustomobject]@{ File = ' + psq(edgeBackupFile(b)) + '; Profile = ' + psq(edgeTargetProfile(b)) +
  '; User = ' + psq((b.user || '').trim()) + ' }').join(NL)}
)

$fehler = @()
`);
    if (st.edge.mode === 'firstlogon') {
      s += toCRLF(`
$isSystem = Test-OemSystem
$me = [Environment]::UserName

function Get-OemInteractiveUser {
    try {
        $u = (Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop).UserName
        if ($u) { return ($u -split '\\\\')[-1] }
    } catch { }
    return $null
}

<# AppData\\Local eines Kontos ueber die SID und die ProfileList #>
function Get-OemLocalAppData([string]$User) {
    if (-not $isSystem -and $User -ieq $me) { return $env:LOCALAPPDATA }
    try {
        $sid = (New-Object System.Security.Principal.NTAccount($User)).Translate([System.Security.Principal.SecurityIdentifier]).Value
    } catch { return $null }
    $key = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList\\' + $sid
    $img = (Get-ItemProperty -LiteralPath $key -Name ProfileImagePath -ErrorAction SilentlyContinue).ProfileImagePath
    if (-not $img) { return $null }
    $dir = [Environment]::ExpandEnvironmentVariables($img)
    if (-not (Test-Path -LiteralPath $dir)) { return $null }
    return (Join-Path $dir 'AppData\\Local')
}

foreach ($b in $backups) {
    $file = Join-Path $ebRoot $b.File
    if (-not (Test-Path -LiteralPath $file)) { Write-Log ('Backup fehlt: ' + $file) -Level Warn; $fehler += $b.File; continue }

    $user = [string]$b.User
    if (-not $user) { $user = if ($isSystem) { Get-OemInteractiveUser } else { $me } }
    if (-not $user) { Write-Log ('Kein angemeldeter Benutzer fuer ' + $b.File + ' gefunden.') -Level Warn; $fehler += $b.File; continue }
    if (-not $isSystem -and $user -ine $me -and -not (Test-OemAdmin)) {
        Write-Log ('Fuer ' + $user + ' sind Administratorrechte noetig - uebersprungen.') -Level Warn; $fehler += $b.File; continue
    }
    $lad = Get-OemLocalAppData $user
    if (-not $lad) {
        Write-Log ('Benutzerprofil von ' + $user + ' gibt es noch nicht - das Konto muss sich vorher einmal anmelden.') -Level Warn
        $fehler += $b.File; continue
    }

    Write-Log ('Edge-Backup ' + $b.File + ' -> ' + $user + ' (Profil ' + $b.Profile + ')') -Level Step
    try {
        <# Vor der Synchronisierung sind die Erweiterungen nicht installiert - ihre Pakete loescht Edge beim Start #>
        $out = & $helper -Archive $file -ProfileName $b.Profile -LocalAppData $lad -SkipExtensionPackages -Force -NoPause *>&1
        foreach ($line in @($out)) {
            $text = [string]$line
            if ($text.Trim()) { Write-Log ('  ' + $text) }
        }
        Write-Log ('OK: ' + $b.File)
    } catch {
        Write-Log ('Fehlgeschlagen: ' + $b.File + ' - ' + $_.Exception.Message) -Level Error
        $fehler += $b.File
    }
}
`);
    } else {
      s += toCRLF(`
<# Nach ProgramData: der Install-Ordner wird am Ende ggf. geloescht #>
$dest = Join-Path $env:ProgramData 'OEM-Setup\\EdgeBackup'
New-Item -ItemType Directory -Path $dest -Force | Out-Null
foreach ($name in @('Restore-EdgeProfile.ps1', 'backups.json', '7za.exe', '7zr.exe')) {
    $from = Join-Path $ebRoot $name
    if (Test-Path -LiteralPath $from) { Copy-Item -LiteralPath $from -Destination $dest -Force }
}
foreach ($b in $backups) {
    $file = Join-Path $ebRoot $b.File
    if (-not (Test-Path -LiteralPath $file)) { Write-Log ('Backup fehlt: ' + $file) -Level Warn; $fehler += $b.File; continue }
    Copy-Item -LiteralPath $file -Destination $dest -Force
    Write-Log ('Abgelegt: ' + (Join-Path $dest $b.File))
}

if ($fehler.Count -lt $backups.Count) {
    $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
    if (-not $desktop) { $desktop = Join-Path $env:PUBLIC 'Desktop' }
    $lnkFile = Join-Path $desktop ${psq(en ? 'Restore Edge profile.lnk' : 'Edge-Profil wiederherstellen.lnk')}
    $script = Join-Path $dest 'Restore-EdgeProfile.ps1'
    $edgeExe = @(
        (Join-Path \${env:ProgramFiles(x86)} 'Microsoft\\Edge\\Application\\msedge.exe'),
        (Join-Path $env:ProgramFiles 'Microsoft\\Edge\\Application\\msedge.exe')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
    try {
        $shell = New-Object -ComObject WScript.Shell
        $lnk = $shell.CreateShortcut($lnkFile)
        $lnk.TargetPath = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
        $lnk.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $script + '"'
        $lnk.WorkingDirectory = $dest
        if ($edgeExe) { $lnk.IconLocation = $edgeExe + ',0' }
        $lnk.Description = ${psq(en ? 'Restores extension settings and tabs from the Edge profile backup' : 'Extension-Einstellungen und Tabs aus dem Edge-Profil-Backup zurueckspielen')}
        $lnk.Save()
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
        Write-Log ('Verknuepfung angelegt: ' + $lnkFile)
    } catch {
        Write-Log ('Verknuepfung nicht angelegt: ' + $_.Exception.Message) -Level Warn
        $fehler += 'Verknuepfung'
    }
}
`);
    }
    s += toCRLF(`
# Weiterreichen, sonst stuende in der Zusammenfassung trotzdem OK.
if ($fehler.Count -gt 0) { throw ('Nicht ausgefuehrt: ' + ($fehler -join ', ')) }
`);
    return s;
  }

  /* ---------- Modules/Invoke-Custom.ps1 ---------- */

  function customModule(st) {
    let s = banner('Eigene PowerShell-Befehle.', st.meta.name);
    s += bootstrapHeader('Invoke-Custom');
    s += NL + toCRLF(st.custom.ps.trim()) + NL;
    return s;
  }

  /* ---------- autounattend.xml (Ausloeser unabhaengig von SetupComplete.cmd) ---------- */

  function unattendCommands(st) {
    const root = st.paths.installRoot.replace(/\\+$/, '');
    const ps = (phase) => 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
      root + '\\Install.ps1" -Phase ' + phase;
    return {
      setup: moduleList(st, 'setup').length ? ps('Setup') : null,
      logon: moduleList(st, 'firstlogon').length ? ps('FirstLogon') : null
    };
  }

  function unattendBlocks(st, indent) {
    const pad = ' '.repeat(indent);
    const cmd = unattendCommands(st);
    const out = [];

    /*  Ohne <UseConfigurationSet>true</UseConfigurationSet> hat Windows Setup
        $OEM$ auf einem aktuellen Windows 11 (Build 26300) nicht kopiert - weder
        aus sources\ noch aus dem Wurzelverzeichnis. Mit true sucht Setup den
        Konfigurationssatz neben der Antwortdatei, also im Wurzelverzeichnis. */
    if (st.options.configSet !== false) {
      out.push([
        '<settings pass="windowsPE">',
        '  <component name="Microsoft-Windows-Setup" processorArchitecture="amd64"',
        '             publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS">',
        '    <UseConfigurationSet>true</UseConfigurationSet>',
        '  </component>',
        '</settings>'
      ].map((l) => pad + l).join('\n'));
    }

    if (cmd.setup) {
      out.push([
        '<settings pass="specialize">',
        '  <component name="Microsoft-Windows-Deployment" processorArchitecture="amd64"',
        '             publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS"',
        '             xmlns:wcm="http://schemas.microsoft.com/WMIConfig/2002/State">',
        '    <RunSynchronous>',
        '      <RunSynchronousCommand wcm:action="add">',
        '        <Order>1</Order>',
        '        <Description>OEM Setup Phase 1</Description>',
        '        <Path>' + xmlEsc(cmd.setup) + '</Path>',
        '      </RunSynchronousCommand>',
        '    </RunSynchronous>',
        '  </component>',
        '</settings>'
      ].map((l) => pad + l).join('\n'));
    }

    if (cmd.logon) {
      out.push([
        '<settings pass="oobeSystem">',
        '  <component name="Microsoft-Windows-Shell-Setup" processorArchitecture="amd64"',
        '             publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS"',
        '             xmlns:wcm="http://schemas.microsoft.com/WMIConfig/2002/State">',
        '    <FirstLogonCommands>',
        '      <SynchronousCommand wcm:action="add">',
        '        <Order>1</Order>',
        '        <Description>OEM Setup Phase 2</Description>',
        '        <CommandLine>' + xmlEsc(cmd.logon) + '</CommandLine>',
        '        <RequiresUserInput>false</RequiresUserInput>',
        '      </SynchronousCommand>',
        '    </FirstLogonCommands>',
        '  </component>',
        '</settings>'
      ].map((l) => pad + l).join('\n'));
    }
    return out;
  }

  function xmlEsc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function unattendXml(st) {
    const blocks = unattendBlocks(st, 2);
    return toCRLF([
      '<?xml version="1.0" encoding="utf-8"?>',
      '<!--',
      '    autounattend.xml - erzeugt vom OEM Script Generator, Projekt ' + st.meta.name,
      '',
      '    Diese Datei startet ausschliesslich die Installationsskripte. Sie',
      '    automatisiert das Setup NICHT (keine Partitionierung, kein Ueberspringen',
      '    von OOBE) und kann deshalb gefahrlos zusaetzlich verwendet werden.',
      '',
      '    Ablage: im Wurzelverzeichnis des Installationsmediums als autounattend.xml',
      '',
      '    Hintergrund: Windows Setup fuehrt SetupComplete.cmd NICHT aus, wenn die',
      '    Installation einen Produktschluessel aus dem OEM-Kanal verwendet - etwa den',
      '    im BIOS/UEFI hinterlegten Schluessel eines Markengeraets. Betroffen sind',
      '    Home und Pro; Enterprise und Server sind ausgenommen. Die hier verwendeten',
      '    Ausloeser (specialize und FirstLogonCommands) sind davon unabhaengig.',
      '-->',
      '<unattend xmlns="urn:schemas-microsoft-com:unattend">',
      blocks.join('\n'),
      '</unattend>'
    ].join('\n') + '\n');
  }

  function unattendSnippet(st) {
    return toCRLF([
      'Zum Einfuegen in eine bereits vorhandene autounattend.xml.',
      '',
      'Die folgenden <settings>-Bloecke direkt unterhalb von <unattend ...> einfuegen.',
      'Existiert der jeweilige Pass bereits, nur den <component>-Teil uebernehmen bzw.',
      'die Befehle mit fortlaufender <Order> in den vorhandenen Block ergaenzen.',
      '',
      '--------------------------------------------------------------------------',
      ''
    ].join('\n') + unattendBlocks(st, 0).join('\n\n') + '\n');
  }

  /* ---------- Diagnose.ps1 ---------- */

  function diagnoseScript(st) {
    const root = st.paths.installRoot.replace(/\\+$/, '');
    return banner('Prueft nach der Installation, warum die Skripte nicht gelaufen sind.', st.meta.name) + toCRLF(`
[CmdletBinding()]
param(
    # Sammelt alle relevanten Protokolle in einem kleinen ZIP zum Weitergeben
    [switch]$Export,
    # Abweichender Installationsordner, falls die Dateien nicht am erwarteten Ort liegen
    # (nicht $Root nennen - PowerShell unterscheidet $Root und $root nicht)
    [string]$InstallRoot
)

$ErrorActionPreference = 'SilentlyContinue'

function Show-Head { param([string]$Text) Write-Host ''; Write-Host ('=== ' + $Text) -ForegroundColor Cyan }
function Join-OemPath {
    # providerunabhaengig: scheitert nicht, wenn das Laufwerk nicht existiert
    param([string]$Base, [string]$Leaf)
    return [IO.Path]::Combine($Base, $Leaf)
}

function Show-Item {
    param([string]$Label, $Ok, [string]$Info)
    $Ok = [bool]$Ok
    $mark = if ($Ok) { '[ ok ]' } else { '[fehlt]' }
    $color = if ($Ok) { 'Green' } else { 'Red' }
    Write-Host ($mark.PadRight(8)) -ForegroundColor $color -NoNewline
    Write-Host ($Label.PadRight(46)) -NoNewline
    Write-Host $Info -ForegroundColor DarkGray
}

<#  Reihenfolge: ausdruecklich uebergeben, sonst der konfigurierte Ordner,
    sonst der Ordner, in dem dieses Skript tatsaechlich liegt. Letzteres greift,
    wenn das Paket von einem anderen Laufwerk aus gestartet wird. #>
$root = ${psq(root)}
if ($InstallRoot) {
    $root = $InstallRoot
} elseif (-not (Test-Path -LiteralPath $root) -and $PSScriptRoot -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'Install.ps1'))) {
    $root = $PSScriptRoot
}
Write-Host ('OEM Setup - Diagnose   (' + (Get-Date -Format 'yyyy-MM-dd HH:mm') + ')') -ForegroundColor White
Write-Host ('Installationsordner: ' + $root) -ForegroundColor DarkGray

Show-Head 'Dateien auf dem Zielsystem'
Show-Item 'Installationsordner' (Test-Path $root) $root
Show-Item 'Install.ps1' (Test-Path (Join-OemPath $root 'Install.ps1')) (Join-OemPath $root 'Install.ps1')
$modCount = @(Get-ChildItem (Join-OemPath $root 'Modules') -Filter *.ps1 -ErrorAction SilentlyContinue).Count
Show-Item 'Modules-Ordner' (Test-Path (Join-OemPath $root 'Modules')) ("$modCount Module")
$left = @(Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '*.oemrename' }).Count
if ($left) {
    Show-Item 'Namen aus Ordner-Export' $false "$left Dateien noch *.oemrename - Install.ps1 lief noch nicht oder konnte nicht umbenennen"
}
$sc = Join-OemPath $env:SystemRoot 'Setup\\Scripts\\SetupComplete.cmd'
Show-Item 'SetupComplete.cmd' (Test-Path $sc) $sc
if (-not (Test-Path $sc)) {
    Write-Host '         Hinweis: die Datei loescht sich nach erfolgreichem Lauf selbst,' -ForegroundColor DarkGray
    Write-Host '         sofern diese Option aktiv war.' -ForegroundColor DarkGray
}

Show-Head 'Ausfuehrungsstatus (Registry-Marker)'
$marker = Get-ItemProperty 'HKLM:\\SOFTWARE\\OEM-Setup' -ErrorAction SilentlyContinue
if ($marker) {
    foreach ($n in @('Phase_Setup','Phase_FirstLogon','Phase_Manual','Projekt')) {
        if ($marker.PSObject.Properties.Name -contains $n) {
            Show-Item $n $true $marker.$n
        } else {
            Show-Item $n $false 'nie gelaufen'
        }
    }
} else {
    Write-Host '  Kein Marker vorhanden - Install.ps1 wurde noch nie ausgefuehrt.' -ForegroundColor Yellow
}

Show-Head 'Protokolle'
$logDir = Join-OemPath $root 'Logs'
if (Test-Path $logDir) {
    Get-ChildItem $logDir -File | Sort-Object LastWriteTime -Descending |
        ForEach-Object { Write-Host ('  {0,-34} {1,9:n0} Bytes   {2}' -f $_.Name, $_.Length, $_.LastWriteTime) }
} else {
    Write-Host '  Kein Logverzeichnis - es lief nichts.' -ForegroundColor Yellow
}

Show-Head 'Phase 2 (geplante Aufgabe / RunOnce)'
$task = Get-ScheduledTask -TaskName 'OEM-Setup-Phase2' -ErrorAction SilentlyContinue
if ($task) {
    $info = Get-ScheduledTaskInfo -TaskName 'OEM-Setup-Phase2' -ErrorAction SilentlyContinue
    Show-Item 'Geplante Aufgabe' $true ($task.State.ToString() + ', letzter Lauf: ' + $info.LastRunTime + ', Ergebnis: ' + $info.LastTaskResult)
} else {
    Show-Item 'Geplante Aufgabe' $false 'nicht registriert'
}
$ro = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\RunOnce' -Name 'OEMSetupPhase2' -ErrorAction SilentlyContinue
Show-Item 'RunOnce-Eintrag' ($null -ne $ro) $(if ($ro) { $ro.OEMSetupPhase2 } else { 'nicht vorhanden (nach dem Lauf normal)' })

Show-Head 'Wurde SetupComplete.cmd von Windows Setup blockiert?'
$panther = @(
    (Join-OemPath $env:SystemRoot 'Panther\\setupact.log'),
    (Join-OemPath $env:SystemRoot 'Panther\\UnattendGC\\setupact.log'),
    (Join-OemPath $env:SystemRoot 'Panther\\NewOS\\setupact.log'),
    (Join-OemPath $env:SystemDrive '$WINDOWS.~BT\\Sources\\Panther\\setupact.log'),
    (Join-OemPath $env:SystemDrive '$WINDOWS.~BT\\Sources\\Rollback\\setupact.log')
) | Where-Object { $_ }
$hits = @()
foreach ($log in $panther) {
    if (Test-Path $log) {
        $hits += Select-String -Path $log -Pattern 'SetupComplete' -SimpleMatch -ErrorAction SilentlyContinue
    }
}
if ($hits.Count -eq 0) {
    Write-Host '  Keine Eintraege zu SetupComplete in den Setup-Protokollen gefunden.' -ForegroundColor Yellow
} else {
    $hits | Select-Object -Last 12 | ForEach-Object { Write-Host ('  ' + $_.Line.Trim()) -ForegroundColor DarkGray }
    if ($hits | Where-Object { $_.Line -match 'will not run SetupComplete' }) {
        Write-Host ''
        Write-Host '  >>> Windows Setup hat SetupComplete.cmd bewusst uebersprungen.' -ForegroundColor Red
        Write-Host '      Ursache: Produktschluessel aus dem OEM-Kanal bei einer Client-Edition.' -ForegroundColor Red
        Write-Host '      Loesung: die mitgelieferte autounattend.xml als Ausloeser verwenden.' -ForegroundColor Yellow
    }
}

Show-Head 'Konfigurationssatz / $OEM$'
$panth = Join-OemPath $env:SystemRoot 'Panther\\unattend.xml'
if (Test-Path $panth) {
    $ua = Get-Content $panth -Raw
    $ucs = $ua -match '<UseConfigurationSet>\\s*true\\s*</UseConfigurationSet>'
    Show-Item 'Antwortdatei verwendet' $true $panth
    $build = [int](Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion' -ErrorAction SilentlyContinue).CurrentBuildNumber
    if ($build -ge 26100) {
        Show-Item 'UseConfigurationSet = true' $ucs $(if ($ucs) { '$OEM$ gehoert ins WURZELVERZEICHNIS des Mediums' } else { ('Build {0} (ab 24H2): ohne true kopiert Setup $OEM$ gar nicht - im Generator Zielsystem ''24H2 und neuer'' waehlen' -f $build) })
    } else {
        Show-Item 'UseConfigurationSet' $true $(if ($ucs) { ('true - Build {0} (bis 23H2): Setup kopiert das Medium nach ConfigSetRoot' -f $build) } else { ('false - Build {0} (bis 23H2): $OEM$ gehoert nach sources\\' -f $build) })
    }
} else {
    Write-Host '  C:\\Windows\\Panther\\unattend.xml nicht vorhanden.' -ForegroundColor DarkGray
    Write-Host '  (Manche Antwortdateien loeschen sie am Ende selbst.)' -ForegroundColor DarkGray
}
<#  Bis 23H2 kopiert Setup mit UseConfigurationSet=true alles, was neben der
    Antwortdatei liegt - bei Ventoy die ganze Datenpartition. #>
$csr = Join-OemPath $env:SystemRoot 'ConfigSetRoot'
if (Test-Path -LiteralPath $csr) {
    $csrSize = (Get-ChildItem -LiteralPath $csr -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
    $csrGb = [math]::Round(($csrSize / 1GB), 2)
    Show-Item 'Kein ConfigSetRoot' ($csrSize -lt 100MB) ('{0} belegt {1} GB - Kopie des Mediums (UseConfigurationSet=true bis 23H2). Kann geloescht werden; im Generator Zielsystem ''bis 23H2'' waehlen' -f $csr, $csrGb)
}
$oemHits = @()
foreach ($log in $panther) {
    if (Test-Path $log) { $oemHits += Select-String -Path $log -Pattern 'OEM\\$|configuration set' -ErrorAction SilentlyContinue }
}
if ($oemHits.Count -gt 0) {
    $oemHits | Select-Object -Last 6 | ForEach-Object { Write-Host ('  ' + $_.Line.Trim()) -ForegroundColor DarkGray }
}

Show-Head 'Lizenzkanal (entscheidet ueber die Sperre)'
Write-Host ('  Edition: ' + (Get-CimInstance Win32_OperatingSystem).Caption)
Get-CimInstance SoftwareLicensingProduct -Filter "PartialProductKey IS NOT NULL" -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'Windows*' } |
    ForEach-Object {
        $channel = $_.ProductKeyChannel
        if (-not $channel) { $channel = $_.Description }
        Write-Host ('  Kanal  : ' + $channel)
        if ($channel -match 'OEM') {
            Write-Host '  >>> OEM-Kanal erkannt: SetupComplete.cmd wird bei Home/Pro nicht ausgefuehrt.' -ForegroundColor Red
        }
    }

Show-Head 'Art der Installation'
$bt = Join-OemPath $env:SystemDrive '$WINDOWS.~BT'
if (Test-Path $bt) {
    Write-Host '  $WINDOWS.~BT ist vorhanden - Arbeitsbereich der Setup-Downlevel-Phase.' -ForegroundColor Yellow
    Write-Host '  Der Ordner kann von einem frueheren Setup-Lauf stammen, entsteht aber' -ForegroundColor DarkGray
    Write-Host '  typischerweise, wenn setup.exe aus einem laufenden Windows gestartet wird.' -ForegroundColor DarkGray
    Write-Host '  Pruefen Sie das: wurde diese Installation aus Windows heraus gestartet,' -ForegroundColor Yellow
    Write-Host '  wertet Setup weder $OEM$ noch eine autounattend.xml auf dem Medium aus -' -ForegroundColor Yellow
    Write-Host '  dann muss vom Medium gebootet werden.' -ForegroundColor Yellow
} else {
    Show-Item 'Kein $WINDOWS.~BT vorhanden' $true 'spricht fuer eine Installation vom gebooteten Medium'
}

if ($Export) {
    Show-Head 'Export'
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $tmp = Join-OemPath $env:TEMP ('OEM-Diagnose-' + $stamp)
    New-Item -Path $tmp -ItemType Directory -Force | Out-Null

    # eigene Protokolle vollstaendig
    if (Test-Path $logDir) { Copy-Item -Path (Join-OemPath $logDir '*') -Destination $tmp -Recurse -Force }

    # Setup-Protokolle: nur die relevanten Zeilen und das Ende, sonst wird es zu gross
    $i = 0
    foreach ($log in $panther) {
        if (-not (Test-Path $log)) { continue }
        $i++
        # Nur ein kurzer, garantiert relativer Dateiname - der Pfad selbst taugt nicht dafuer
        $parent = [IO.Path]::GetFileName([IO.Path]::GetDirectoryName($log))
        $tag = '{0:00}_{1}' -f $i, ($parent -replace '[^A-Za-z0-9.~-]', '_')
        Select-String -Path $log -Pattern 'SetupComplete|OEM\\$|configuration set|unattend|FirstLogon|RunSynchronous' -ErrorAction SilentlyContinue |
            ForEach-Object { $_.Line.Trim() } |
            Set-Content -LiteralPath (Join-OemPath $tmp ('TREFFER_' + $tag + '.txt')) -Encoding UTF8
        Get-Content -LiteralPath $log -Tail 3000 -ErrorAction SilentlyContinue |
            Set-Content -LiteralPath (Join-OemPath $tmp ('ENDE_' + $tag + '.txt')) -Encoding UTF8
        Add-Content -LiteralPath (Join-OemPath $tmp 'Quellen.txt') -Value ($tag + ' = ' + $log) -Encoding UTF8
    }

    # Systemzustand
    $state = @()
    $state += 'Edition : ' + (Get-CimInstance Win32_OperatingSystem).Caption
    $state += 'Build   : ' + (Get-CimInstance Win32_OperatingSystem).BuildNumber
    $state += 'Marker  : ' + (( Get-ItemProperty 'HKLM:\\SOFTWARE\\OEM-Setup' -ErrorAction SilentlyContinue |
        Format-List | Out-String ).Trim())
    $state += 'Aufgabe : ' + ((Get-ScheduledTask -TaskName 'OEM-Setup-Phase2' -ErrorAction SilentlyContinue |
        Select-Object TaskName, State | Format-List | Out-String).Trim())
    $state += 'Lizenz  : ' + ((Get-CimInstance SoftwareLicensingProduct -Filter "PartialProductKey IS NOT NULL" -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like 'Windows*' } |
        Select-Object Name, Description, ProductKeyChannel, LicenseStatus | Format-List | Out-String).Trim())
    $state += 'BT-Ordner vorhanden: ' + (Test-Path $bt)
    $state | Set-Content -LiteralPath (Join-OemPath $tmp 'Systemzustand.txt') -Encoding UTF8

    $zip = Join-OemPath $logDir ('OEM-Diagnose-' + $stamp + '.zip')
    if (-not (Test-Path $logDir)) { New-Item -Path $logDir -ItemType Directory -Force | Out-Null }
    Compress-Archive -Path (Join-OemPath $tmp '*') -DestinationPath $zip -Force
    Remove-Item -LiteralPath $tmp -Recurse -Force
    $size = [math]::Round((Get-Item $zip).Length / 1KB)
    Write-Host ('  Erstellt: ' + $zip + '  (' + $size + ' KB)') -ForegroundColor Green
    Write-Host '  Diese Datei ist klein genug zum Weitergeben.' -ForegroundColor DarkGray
}

Show-Head 'Naechster Schritt'
Write-Host ('  Manuell nachholen:  powershell -ExecutionPolicy Bypass -File "' + (Join-OemPath $root 'Install.ps1') + '" -Phase Manual -Force')
Write-Host ('  Nur Phase 1:        powershell -ExecutionPolicy Bypass -File "' + (Join-OemPath $root 'Install.ps1') + '" -Phase Setup -Force')
if (-not $Export) {
    Write-Host ('  Protokolle packen:  powershell -ExecutionPolicy Bypass -File "' + (Join-OemPath $root 'Diagnose.ps1') + '" -Export')
}
Write-Host ''
`);
  }

  /* ---------- Paketlisten ---------- */

  function wingetImportJson(st) {
    const pkgs = st.apps.items.filter((p) => p.enabled && p.manager === 'winget' && p.id);
    const isStore = (p) => /^msstore$/i.test(p.source || '');
    const entry = (p) => {
      const e = { PackageIdentifier: p.id };
      if (st.apps.pinVersions && p.version && /^[0-9]/.test(p.version) && !isStore(p)) e.Version = p.version;
      return e;
    };
    const sources = [{
      Packages: pkgs.filter((p) => !isStore(p)).map(entry),
      SourceDetails: {
        Argument: 'https://cdn.winget.microsoft.com/cache',
        Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe',
        Name: 'winget',
        Type: 'Microsoft.PreIndexed.Package'
      }
    }];
    /* Store-Produkt-IDs gibt es nur in der msstore-Quelle (ohne Versionen). */
    const store = pkgs.filter(isStore);
    if (store.length) {
      sources.push({
        Packages: store.map(entry),
        SourceDetails: {
          Argument: 'https://storeedgefd.dsx.mp.microsoft.com/v9.0',
          Identifier: 'StoreEdgeFD',
          Name: 'msstore',
          Type: 'Microsoft.Rest'
        }
      });
    }
    const obj = {
      '$schema': 'https://aka.ms/winget-packages.schema.2.0.json',
      CreationDate: new Date().toISOString(),
      Sources: sources.length > 1 && !sources[0].Packages.length ? sources.slice(1) : sources,
      WinGetVersion: '1.9.0'
    };
    return JSON.stringify(obj, null, 2);
  }

  function ubundleJson(st) {
    return JSON.stringify({
      export_version: 3,
      packages: st.apps.items.filter((p) => p.enabled && p.id).map((p) => ({
        Id: p.id,
        Name: p.name || p.id,
        Version: p.version || '',
        Source: p.source || (p.manager === 'winget' ? 'winget' : p.manager),
        ManagerName: p.manager === 'winget' ? 'Winget' : p.manager
      })),
      incompatible_packages_info: 'Erzeugt vom OEM Script Generator.',
      incompatible_packages: []
    }, null, 2);
  }

  function appsCsv(st) {
    const head = 'Aktiv;Name;Id;Manager;Version;Quelle;Zusatzargumente';
    const rows = st.apps.items.map((p) => [
      p.enabled ? 'ja' : 'nein', p.name, p.id, p.manager, p.version, p.source, p.args
    ].map((v) => String(v || '').replace(/;/g, ',')).join(';'));
    return toCRLF([head].concat(rows).join('\n'));
  }

  /* ---------- LIESMICH ---------- */

  function readme(st, files) {
    const zipRoot = st.paths.zipRoot === 'oem' ? '$OEM$'
      : st.paths.zipRoot === 'both' ? 'sources\\$OEM$ UND $OEM$' : 'sources\\$OEM$';
    const setupMods = moduleList(st, 'setup').map((m) => m[1]);
    const logonMods = moduleList(st, 'firstlogon').map((m) => m[1]);
    const lines = [
      '===================================================================',
      ' OEM Script Generator - Projekt: ' + st.meta.name,
      ' Erzeugt am ' + new Date().toLocaleString('de-DE'),
      '===================================================================',
      '',
      'VERWENDUNG',
      '----------',
      '1. Windows-11-ISO entpacken bzw. USB-Stick mit dem Installationsmedium erstellen.',
      (st.options.trigger !== 'setupcomplete'
        ? '2. autounattend.xml aus diesem Archiv in das WURZELVERZEICHNIS des Mediums legen\n' +
          '   (neben sources\\ und boot\\). Existiert dort bereits eine autounattend.xml,\n' +
          '   die Bloecke aus autounattend-Einfuegen.txt in die vorhandene Datei uebernehmen.\n' +
          '2b. Den Ordner "' + zipRoot + '" ebenfalls in das Wurzelverzeichnis kopieren,'
        : '2. Den Ordner "' + zipRoot + '" aus diesem Archiv in das Wurzelverzeichnis des'),
      '   Mediums kopieren, so dass folgender Pfad existiert:',
      '      <Medium>\\sources\\$OEM$\\$$\\Setup\\Scripts\\SetupComplete.cmd',
      '      <Medium>\\sources\\$OEM$\\$1\\' + relFromRoot(st.paths.installRoot) + '\\Install.ps1',
      '3. Fehlende Binaerdateien ergaenzen (siehe Abschnitt "Noch zu ergaenzen").',
      '4. Installation wie gewohnt starten. Windows kopiert $1 nach ' +
      st.paths.installRoot.replace(/\\+$/, '') + ' und $$ nach %WINDIR%.',
      '',
      'WO GEHOERT $OEM$ HIN?',
      '---------------------',
      'Das haengt von der Antwortdatei ab:',
      '',
      ' * mit <UseConfigurationSet>true</UseConfigurationSet> in der autounattend.xml',
      '   (Zielsystem "Windows 11 24H2 und neuer"):',
      '     Setup sucht den Konfigurationssatz NEBEN der Antwortdatei, also',
      '     <Medium>\\$OEM$\\...   (Wurzelverzeichnis, nicht sources\\)',
      '   Bis 23H2 kopiert Setup damit zusaetzlich alles neben der Antwortdatei',
      '   nach C:\\Windows\\ConfigSetRoot - das ganze Medium, bei Ventoy die ganze',
      '   Datenpartition.',
      ' * ohne autounattend.xml:',
      '     <Medium>\\sources\\$OEM$\\...',
      ' * mit autounattend.xml und UseConfigurationSet = false',
      '   (Zielsystem "Windows 10 / Windows 11 bis 23H2"):',
      '     <Medium>\\sources\\$OEM$\\...',
      '   Ab 24H2 kopiert Setup $OEM$ damit GAR NICHT - auch nicht aus sources\\.',
      '',
      'Wer beides bestueckt, ist auf der sicheren Seite - Setup wertet nur den',
      'passenden Ort aus, der andere Ordner wird ignoriert. Genau dafuer gibt es im',
      'Generator die ZIP-Wurzel-Einstellung "beide Orte".',
      '',
      'In jedem Fall gilt: $OEM$ wird nur ausgewertet, wenn die Installation von',
      'diesem Medium gestartet wird.',
      '',
      'AUSLOESER',
      '---------',
      (st.options.trigger === 'setupcomplete'
        ? 'Nur SetupComplete.cmd.'
        : st.options.trigger === 'unattend'
          ? 'Nur autounattend.xml (specialize und FirstLogonCommands).'
          : 'SetupComplete.cmd UND autounattend.xml - doppelt abgesichert.'),
      '',
      'Wichtig: Windows Setup fuehrt SetupComplete.cmd NICHT aus, wenn die Installation',
      'einen Produktschluessel aus dem OEM-Kanal verwendet - zum Beispiel den im',
      'BIOS/UEFI hinterlegten Schluessel eines Markengeraets. Betroffen sind die',
      'Client-Editionen (Home, Pro); Enterprise und Windows Server sind ausgenommen.',
      'Auf solchen Geraeten laeuft nur die autounattend.xml zuverlaessig.',
      '',
      'Mehrfachausfuehrung ist unschaedlich: Install.ps1 vermerkt jede abgeschlossene',
      'Phase unter HKLM\\SOFTWARE\\OEM-Setup und ueberspringt sie beim naechsten Aufruf.',
      'Mit -Force laesst sich eine Phase erneut ausfuehren.',
      '',
      'ABLAUF',
      '------',
      'Phase 1 (' + (st.options.trigger === 'unattend' ? 'autounattend.xml, specialize-Pass' : 'SetupComplete.cmd') + ', Kontext SYSTEM, vor der ersten Anmeldung):',
      setupMods.length ? setupMods.map((m) => '   - ' + m).join('\n') : '   - keine Module',
      '',
      'Phase 2 (' + (st.options.phase2Runner === 'task' ? 'geplante Aufgabe als SYSTEM' : 'RunOnce im Benutzerkontext') + ', nach der ersten Anmeldung):',
      logonMods.length ? logonMods.map((m) => '   - ' + m).join('\n') : '   - keine Module',
      '',
      'Protokolle: ' + st.paths.installRoot.replace(/\\+$/, '') + '\\Logs',
      '',
      'FEHLERSUCHE',
      '-----------',
      'Auf dem installierten System in einer administrativen PowerShell:',
      '   powershell -ExecutionPolicy Bypass -File ' + st.paths.installRoot + '\\Diagnose.ps1',
      'Das Skript prueft die Dateien, den Ausfuehrungsstatus, die geplante Aufgabe und',
      'wertet die Windows-Setup-Protokolle aus - inklusive der Frage, ob Setup die',
      'Ausfuehrung von SetupComplete.cmd wegen des OEM-Lizenzkanals verweigert hat.',
      '',
      'MANUELLER TEST',
      '--------------',
      'Auf einem Testsystem in einer administrativen PowerShell:',
      '   powershell -ExecutionPolicy Bypass -File ' + st.paths.installRoot + '\\Install.ps1 -Phase Manual',
      'Einzelnes Modul:',
      '   powershell -ExecutionPolicy Bypass -File ' + st.paths.installRoot + '\\Install.ps1 -Phase Manual -Only Set-Tweaks.ps1',
      'Bereits gelaufene Phase wiederholen:  ... -Phase Setup -Force',
      '',
      'NOCH ZU ERGAENZEN',
      '-----------------'
    ];

    const todo = [];
    if (st.office.enabled && st.office.setupSource === 'bundled' && !officeSetupBundled(st)) {
      todo.push('setup.exe des Office Deployment Tools nach ' + zipRoot + '\\$1\\' +
        relFromRoot(st.paths.installRoot) + '\\Office\\setup.exe kopieren.');
    }
    if (st.office.enabled && st.office.source === 'local') {
      const folder = (st.office.localFolder || 'Quelle').replace(/^[\\/]+|[\\/]+$/g, '');
      todo.push('Office-Installationsquelle erzeugen und nach Office\\' + folder +
        '\\ kopieren - dazu Office\\Download-Quelle.ps1 auf dem Vorbereitungsrechner ausfuehren ' +
        '(mehrere Gigabyte). Ohne sie weicht die Installation auf den Online-Bezug aus.');
    }
    st.files.items.filter((f) => f.enabled && !f.blobPresent).forEach((f) => {
      todo.push('Datei "' + f.name + '" fehlt im Archiv und muss manuell nach ' +
        fileDestLabel(f) + f.target + ' kopiert werden.');
    });
    if (st.drivers && st.drivers.enabled) {
      st.drivers.items.filter((d) => d.enabled && !(d.files || []).some((f) => f.blob)).forEach((d) => {
        todo.push('Treiberordner "' + driverFolder(d.name) + '" ist leer - Treiberdateien nach ' +
          (d.dest === 'winpe' ? '<Medium>\\$WinPEDriver$\\' : 'Install\\Drivers\\') + driverFolder(d.name) + '\\ kopieren.');
      });
    }
    if (st.drivers && st.drivers.enabled && st.drivers.items.some((d) => d.enabled && d.dest === 'winpe')) {
      todo.push('Den Ordner $WinPEDriver$ in das WURZELVERZEICHNIS des Mediums kopieren (neben sources\\).');
    }
    if (!todo.length) todo.push('Nichts - das Archiv ist vollstaendig.');
    lines.push(todo.map((t) => ' * ' + t).join('\n'));

    lines.push('', 'ENTHALTENE DATEIEN', '------------------');
    collapseDriverFiles(files, false).forEach((f) => lines.push(' ' + f.path));
    lines.push('');
    return toCRLF(lines.join('\n'));
  }


  /* ---------- README (englische Fassung) ---------- */

  function readmeEn(st, files) {
    const zipRoot = st.paths.zipRoot === 'oem' ? '$OEM$'
      : st.paths.zipRoot === 'both' ? 'sources\\$OEM$ AND $OEM$' : 'sources\\$OEM$';
    /* Die Modultitel stehen im i18n-Woerterbuch; readmeEn laeuft nur mit geladenem Modul. */
    const modEn = (m) => (global.I18n ? global.I18n.term(m) : m);
    const setupMods = moduleList(st, 'setup').map((m) => modEn(m[1]));
    const logonMods = moduleList(st, 'firstlogon').map((m) => modEn(m[1]));
    const lines = [
      '===================================================================',
      ' OEM Script Generator - project: ' + st.meta.name,
      ' Created on ' + new Date().toLocaleString('en-GB'),
      '===================================================================',
      '',
      'HOW TO USE',
      '----------',
      '1. Extract the Windows 11 ISO or create a USB stick with the installation media.',
      (st.options.trigger !== 'setupcomplete'
        ? '2. Copy autounattend.xml from this archive into the ROOT DIRECTORY of the media\n' +
          '   (next to sources\\ and boot\\). If an autounattend.xml already exists there,\n' +
          '   merge the blocks from autounattend-Einfuegen.txt into that existing file.\n' +
          '2b. Copy the folder "' + zipRoot + '" into the root directory of the'
        : '2. Copy the folder "' + zipRoot + '" from this archive into the root directory of the'),
      '   media as well, so that the following path exists:',
      '      <media>\\sources\\$OEM$\\$$\\Setup\\Scripts\\SetupComplete.cmd',
      '      <media>\\sources\\$OEM$\\$1\\' + relFromRoot(st.paths.installRoot) + '\\Install.ps1',
      '3. Add the missing binaries (see section "STILL TO BE ADDED").',
      '4. Start the installation as usual. Windows copies $1 to ' +
      st.paths.installRoot.replace(/\\+$/, '') + ' and $$ to %WINDIR%.',
      '',
      'WHERE DOES $OEM$ BELONG?',
      '------------------------',
      'That depends on the answer file:',
      '',
      ' * with <UseConfigurationSet>true</UseConfigurationSet> in autounattend.xml',
      '   (target system "Windows 11 24H2 and later"):',
      '     Setup looks for the configuration set NEXT TO the answer file, i.e.',
      '     <media>\\$OEM$\\...   (root directory, not sources\\)',
      '   Up to 23H2 Setup additionally copies everything next to the answer file',
      '   to C:\\Windows\\ConfigSetRoot - the whole medium, with Ventoy the whole',
      '   data partition.',
      ' * without autounattend.xml:',
      '     <media>\\sources\\$OEM$\\...',
      ' * with autounattend.xml and UseConfigurationSet = false',
      '   (target system "Windows 10 / Windows 11 up to 23H2"):',
      '     <media>\\sources\\$OEM$\\...',
      '   From 24H2 on Setup does NOT copy $OEM$ AT ALL - not from sources\\ either.',
      '',
      'Populating both locations is the safe bet - Setup only evaluates the matching',
      'one and ignores the other folder. That is exactly what the generator offers as',
      'the ZIP root setting "both locations".',
      '',
      'Either way: $OEM$ is only evaluated when the installation is started from this',
      'medium.',
      '',
      'TRIGGER',
      '-------',
      (st.options.trigger === 'setupcomplete'
        ? 'SetupComplete.cmd only.'
        : st.options.trigger === 'unattend'
          ? 'autounattend.xml only (specialize and FirstLogonCommands).'
          : 'SetupComplete.cmd AND autounattend.xml - belt and braces.'),
      '',
      'Important: Windows Setup does NOT run SetupComplete.cmd when the installation',
      'uses a product key from the OEM channel - for instance the key stored in the',
      'BIOS/UEFI of a branded device. This affects the client editions (Home, Pro);',
      'Enterprise and Windows Server are exempt. On such devices only autounattend.xml',
      'runs reliably.',
      '',
      'Running more than once does no harm: Install.ps1 records every completed phase',
      'under HKLM\\SOFTWARE\\OEM-Setup and skips it on the next call. Use -Force to run',
      'a phase again.',
      '',
      'SEQUENCE',
      '--------',
      'Phase 1 (' + (st.options.trigger === 'unattend' ? 'autounattend.xml, specialize pass' : 'SetupComplete.cmd') + ', SYSTEM context, before the first logon):',
      setupMods.length ? setupMods.map((m) => '   - ' + m).join('\n') : '   - no modules',
      '',
      'Phase 2 (' + (st.options.phase2Runner === 'task' ? 'scheduled task as SYSTEM' : 'RunOnce in the user context') + ', after the first logon):',
      logonMods.length ? logonMods.map((m) => '   - ' + m).join('\n') : '   - no modules',
      '',
      'Logs: ' + st.paths.installRoot.replace(/\\+$/, '') + '\\Logs',
      '',
      'TROUBLESHOOTING',
      '---------------',
      'On the installed system, in an elevated PowerShell:',
      '   powershell -ExecutionPolicy Bypass -File ' + st.paths.installRoot + '\\Diagnose.ps1',
      'The script checks the files, the execution state and the scheduled task, and',
      'evaluates the Windows Setup logs - including the question of whether Setup',
      'refused to run SetupComplete.cmd because of the OEM licence channel.',
      '',
      'MANUAL TEST',
      '-----------',
      'On a test system, in an elevated PowerShell:',
      '   powershell -ExecutionPolicy Bypass -File ' + st.paths.installRoot + '\\Install.ps1 -Phase Manual',
      'A single module:',
      '   powershell -ExecutionPolicy Bypass -File ' + st.paths.installRoot + '\\Install.ps1 -Phase Manual -Only Set-Tweaks.ps1',
      'Repeat a phase that already ran:  ... -Phase Setup -Force',
      '',
      'STILL TO BE ADDED',
      '-----------------'
    ];

    const todo = [];
    if (st.office.enabled && st.office.setupSource === 'bundled' && !officeSetupBundled(st)) {
      todo.push('Copy setup.exe of the Office Deployment Tool to ' + zipRoot + '\\$1\\' +
        relFromRoot(st.paths.installRoot) + '\\Office\\setup.exe.');
    }
    if (st.office.enabled && st.office.source === 'local') {
      const folder = (st.office.localFolder || 'Quelle').replace(/^[\\/]+|[\\/]+$/g, '');
      todo.push('Create the Office installation source and copy it to Office\\' + folder +
        '\\ - run Office\\Download-Quelle.ps1 on the staging machine to do so ' +
        '(several gigabytes). Without it the installation falls back to the online source.');
    }
    st.files.items.filter((f) => f.enabled && !f.blobPresent).forEach((f) => {
      todo.push('File "' + f.name + '" is missing from the archive and has to be copied to ' +
        fileDestLabel(f) + f.target + ' by hand.');
    });
    if (st.drivers && st.drivers.enabled) {
      st.drivers.items.filter((d) => d.enabled && !(d.files || []).some((f) => f.blob)).forEach((d) => {
        todo.push('Driver folder "' + driverFolder(d.name) + '" is empty - copy the driver files to ' +
          (d.dest === 'winpe' ? '<medium>\\$WinPEDriver$\\' : 'Install\\Drivers\\') + driverFolder(d.name) + '\\.');
      });
    }
    if (st.drivers && st.drivers.enabled && st.drivers.items.some((d) => d.enabled && d.dest === 'winpe')) {
      todo.push('Copy the $WinPEDriver$ folder to the ROOT of the medium (next to sources\\).');
    }
    if (!todo.length) todo.push('Nothing - the archive is complete.');
    lines.push(todo.map((t) => ' * ' + t).join('\n'));

    lines.push('', 'FILES INCLUDED', '--------------');
    collapseDriverFiles(files, true).forEach((f) => lines.push(' ' + f.path));
    lines.push('');
    return toCRLF(lines.join('\n'));
  }

  /* Sprache der Oberflaeche; ohne i18n-Modul bleibt es deutsch. */
  function uiLang() {
    return (global.I18n && global.I18n.lang === 'en') ? 'en' : 'de';
  }

  /* ---------- Gesamtaufbau ---------- */

  function build(st) {
    const rel = relFromRoot(st.paths.installRoot);
    const base = st.paths.zipRoot === 'oem' ? '$OEM$' : 'sources/$OEM$';
    const mirror = st.paths.zipRoot === 'both' ? '$OEM$' : null;
    const inst = base + '/$1/' + rel;
    const files = [];
    const add = (path, data, binary) => {
      if (!binary && /\.ps1$/i.test(path) && data.charCodeAt(0) !== 0xFEFF) data = '\uFEFF' + data;
      files.push({ path, data, binary: !!binary });
    };

    const trigger = st.options.trigger || 'both';
    if (trigger !== 'unattend') add(base + '/$$/Setup/Scripts/SetupComplete.cmd', setupComplete(st));
    if (trigger !== 'setupcomplete') {
      const imported = st.unattend && st.unattend.xml;
      const designer = st.answer && st.answer.enabled && global.UG;
      if (designer) {
        /* Antwortdatei-Designer (js/ug): erzeugen, dann wie eine importierte Datei ergaenzen */
        try {
          const cfg = Object.assign({}, st.answer, { useConfigurationSet: st.options.configSet !== false });
          const xml = global.UG.serialize(global.UG.generate(cfg));
          /* Im pe.cmd-Modus kopiert das Skript $OEM$ selbst (robocopy aus dem
             Wurzelverzeichnis) - UseConfigurationSet bleibt dann unangetastet. */
          const peActive = st.answer.pe && st.answer.pe.mode && st.answer.pe.mode !== 'default';
          const res = Importers.patchUnattend(xml, unattendCommands(st), { configSet: peActive ? undefined : st.options.configSet !== false });
          add('autounattend.xml', res.xml);
        } catch (e) {
          add('autounattend-FEHLER.txt', toCRLF(
            'Der Antwortdatei-Designer konnte keine autounattend.xml erzeugen:\n' + e.message +
            '\n\nBitte die Eingaben auf der Seite "Antwortdatei" pruefen.\n'));
        }
      } else if (imported) {
        try {
          const res = Importers.patchUnattend(imported, unattendCommands(st), { configSet: st.options.configSet !== false });
          add('autounattend.xml', res.xml);
        } catch (e) {
          add('autounattend-FEHLER.txt', toCRLF(
            'Die importierte autounattend.xml konnte nicht ergaenzt werden:\n' + e.message +
            '\n\nBitte die Bloecke aus autounattend-Einfuegen.txt von Hand uebernehmen.\n'));
        }
      } else {
        add('autounattend.xml', unattendXml(st));
      }
      add('autounattend-Einfuegen.txt', unattendSnippet(st));
    }
    add(inst + '/Install.ps1', installMain(st));
    add(inst + '/Lib/OEM-Common.ps1', libCommon(st));
    add(inst + '/Diagnose.ps1', diagnoseScript(st));

    const setupMods = moduleList(st, 'setup').map((m) => m[0]);
    const logonMods = moduleList(st, 'firstlogon').map((m) => m[0]);
    const all = new Set(setupMods.concat(logonMods));

    if (all.has('Install-Drivers.ps1')) add(inst + '/Modules/Install-Drivers.ps1', driversModule(st));
    if (all.has('Set-Tweaks.ps1')) add(inst + '/Modules/Set-Tweaks.ps1', tweaksModule(st, 'main'));
    if (all.has('Set-Tweaks-Spaet.ps1')) add(inst + '/Modules/Set-Tweaks-Spaet.ps1', tweaksModule(st, 'late'));
    if (all.has('Remove-Bloatware.ps1')) add(inst + '/Modules/Remove-Bloatware.ps1', bloatModule(st));
    if (all.has('Install-Features.ps1')) add(inst + '/Modules/Install-Features.ps1', featuresModule(st));
    if (all.has('Install-Office.ps1')) add(inst + '/Modules/Install-Office.ps1', officeModule(st));
    if (all.has('Install-Apps.ps1')) add(inst + '/Modules/Install-Apps.ps1', appsModule(st));
    if (all.has('Install-Files-P1.ps1')) add(inst + '/Modules/Install-Files-P1.ps1', filesModule(st, 'setup'));
    if (all.has('Install-Files-P2.ps1')) add(inst + '/Modules/Install-Files-P2.ps1', filesModule(st, 'firstlogon'));
    if (all.has('Invoke-Custom.ps1')) add(inst + '/Modules/Invoke-Custom.ps1', customModule(st));
    if (all.has('Restore-Profile-P1.ps1')) add(inst + '/Modules/Restore-Profile-P1.ps1', profileModule(st, 'setup'));
    if (all.has('Restore-Profile.ps1')) add(inst + '/Modules/Restore-Profile.ps1', profileModule(st, 'firstlogon'));
    if (all.has('Restore-EdgeBackup.ps1')) add(inst + '/Modules/Restore-EdgeBackup.ps1', edgeModule(st));
    if (all.has('Clear-Disk.ps1')) add(inst + '/Modules/Clear-Disk.ps1', cleanupModule(st));

    /*  Edge-Profil-Backups: die Archive unveraendert, dazu das Skript zum
        Zurueckspielen und backups.json. Fehlt ein Archiv (Projektdatei geladen),
        entsteht eine Hinweisdatei an seiner Stelle. */
    if (activeEdgeBackups(st).length) {
      const en = uiLang() === 'en';
      const eb = inst + '/EdgeBackup/';
      add(eb + 'Restore-EdgeProfile.ps1', edgeRestoreScript(st));
      add(eb + 'backups.json', edgeIndexJson(st));
      /* Eigenstaendiges 7-Zip (7zr.exe/7za.exe) fuer .7z-Backups - ohne Installation, ohne Netz */
      if (st.edge.exe) add(eb + edgeSevenZipName(st), st.edge.exe, true);
      activeEdgeBackups(st).forEach((b) => {
        if (b.blob) add(eb + edgeBackupFile(b), b.blob, true);
        else add(eb + edgeBackupFile(b) + (en ? '.MISSING.txt' : '.FEHLT.txt'), toCRLF(en
          ? 'Copy the backup ' + edgeBackupFile(b) + ' here (created with Backup-EdgeProfile.ps1 from\nhttps://github.com/dmatrix68-boop/edge-profile-backup) and delete this note.\n'
          : 'Das Backup ' + edgeBackupFile(b) + ' hierher kopieren (erzeugt mit Backup-EdgeProfile.ps1 aus\nhttps://github.com/dmatrix68-boop/edge-profile-backup) und diese Hinweisdatei loeschen.\n'));
      });
    }

    /*  Win-ProfileKit: profilekit.exe (self-contained, keine .NET-Runtime noetig) und
        die Profile als .pkprofile. Fehlt eine Datei (z. B. nach dem Laden einer
        Projektdatei), entsteht eine Hinweisdatei an ihrer Stelle. */
    if (activeProfiles(st).length) {
      const en = uiLang() === 'en';
      const pk = inst + '/ProfileKit/';
      if (st.profiles.exe) add(pk + 'profilekit.exe', st.profiles.exe, true);
      else add(pk + (en ? 'PUT-profilekit.exe-HERE.txt' : 'HIER-profilekit.exe-ABLEGEN.txt'), toCRLF(en
        ? 'Copy profilekit.exe (Win-ProfileKit release, package profilekit-cli-<version>-win-x64.zip:\nhttps://github.com/dmatrix68-boop/Win-ProfileKit/releases/latest) into this folder\nand delete this note.\n'
        : 'profilekit.exe (Win-ProfileKit-Release, Paket profilekit-cli-<Version>-win-x64.zip:\nhttps://github.com/dmatrix68-boop/Win-ProfileKit/releases/latest) in diesen Ordner kopieren\nund diese Hinweisdatei loeschen.\n'));
      /* 7z-Profile: profilekit.exe sucht 7-Zip zuerst in 7-Zip\7z.exe neben sich - dorthin
         das eigenstaendige 7zr.exe/7za.exe des Edge-Moduls (reicht fuer 7z, ohne 7z.dll).
         Nur so lassen sich die Windows-Einstellungen schon in Phase 1 anwenden. */
      if (activeProfiles(st).some((p) => p.format === '7z') && st.edge && st.edge.exe) add(pk + '7-Zip/7z.exe', st.edge.exe, true);
      activeProfiles(st).forEach((p) => {
        if (p.blob) add(pk + 'Profiles/' + profileFile(p), p.blob, true);
        else add(pk + 'Profiles/' + profileFile(p) + (en ? '.MISSING.txt' : '.FEHLT.txt'), toCRLF(en
          ? 'Copy the profile ' + profileFile(p) + ' here (created with "profilekit capture --zip" or "collect --zip").\n'
          : 'Das Profil ' + profileFile(p) + ' hierher kopieren (erzeugt mit "profilekit capture --zip" bzw. "collect --zip").\n'));
      });
    }

    if (st.office.enabled) {
      const useLocal = st.office.source === 'local';
      const officeXml = useLocal
        ? withSourcePath(st.office.xml.trim(), officeLocalPath(st))
        : st.office.xml.trim();
      add(inst + '/Office/Configuration.xml', toCRLF(officeXml + '\n'));
      const srcData = useLocal ? officeSourceData(st) : null;
      if (useLocal) {
        const folder = (st.office.localFolder || 'Quelle').replace(/^[\\/]+|[\\/]+$/g, '');
        const dir = inst + '/Office/' + folder;
        /* Eingelesene Quelle (mehrere GB) als Datenstrom mitliefern, sonst Platzhalter */
        if (srcData) srcData.files.forEach((f) => files.push({ path: dir + '/' + f.rel, data: f.blob, binary: true, pkg: dir }));
        else add(dir + '/HIER-OFFICE-QUELLE-ABLEGEN.txt', officeSourceReadme(st));
        add(inst + '/Office/Download-Quelle.ps1', officeDownloadScript(st));
      }
      if (st.office.setupSource === 'bundled' && !officeSetupBundled(st) && srcData && srcData.setup) {
        add(inst + '/Office/setup.exe', srcData.setup, true);
      } else if (st.office.setupSource === 'bundled' && !officeSetupBundled(st)) {
        add(inst + '/Office/HIER-setup.exe-ABLEGEN.txt', toCRLF([
          'Das Office Deployment Tool (setup.exe) muss in diesem Ordner liegen.',
          '',
          'Download: https://www.microsoft.com/download/details.aspx?id=49117',
          'Nach dem Entpacken die Datei setup.exe hierher kopieren und diese',
          'Hinweisdatei loeschen.'
        ].join('\n')));
      }
    }

    if (st.apps.enabled && st.apps.items.some((p) => p.enabled)) {
      if (st.apps.method === 'import') add(inst + '/Apps/packages.json', wingetImportJson(st));
      add(inst + '/Apps/Paketliste.csv', appsCsv(st));
      add(inst + '/Apps/' + (st.meta.name || 'Pakete').replace(/[^\w.-]+/g, '_') + '.ubundle', ubundleJson(st));
      /*  Offline-Cache: das Skript zum Fuellen/Aktualisieren und - falls im
          Browser eingelesen - die Setup-Dateien unter Apps\Cache\<Paket-ID>. */
      if (appCacheActive(st) && cachePackages(st).length) {
        add(inst + '/Apps/Update-AppCache.ps1', appCacheScript(st));
        const entries = cacheEntriesFor(st);
        entries.forEach((e) => e.files.forEach((f) => {
          files.push({ path: inst + '/Apps/Cache/' + e.id + '/' + f.rel, data: f.blob, binary: true, pkg: inst + '/Apps/Cache/' + e.id });
        }));
        if (!entries.length) add(inst + '/Apps/Cache/' + (uiLang() === 'en' ? 'PUT-CACHE-HERE.txt' : 'HIER-CACHE-ABLEGEN.txt'), appCacheReadme(uiLang() === 'en'));
      }
    }

    st.files.items.filter((f) => f.enabled).forEach((f) => {
      if (!f.blob) return;
      const dir = f.dest === 'scripts' ? base + '/$$/Setup/Scripts/' : f.dest === 'office' ? inst + '/Office/' : inst + '/Files/';
      add(dir + f.target, f.blob, true);
    });

    /*  Treiber: pnputil-Pakete unter Install\Drivers, Setup-Treiber unter
        $WinPEDriver$ im Wurzelverzeichnis des Mediums - dort sucht Windows
        Setup selbst danach. Ohne Dateien (z. B. nach dem Laden einer
        Projektdatei) entsteht nur der Ordner mit einer Hinweisdatei. */
    if (st.drivers && st.drivers.enabled) {
      const en = uiLang() === 'en';
      st.drivers.items.filter((d) => d.enabled).forEach((d) => {
        const dir = (d.dest === 'winpe' ? '$WinPEDriver$' : inst + '/Drivers') + '/' + driverFolder(d.name);
        const blobs = (d.files || []).filter((f) => f.blob);
        if (!blobs.length) {
          add(dir + '/' + (en ? 'PUT-DRIVERS-HERE.txt' : 'HIER-TREIBER-ABLEGEN.txt'), driverPlaceholder(d.dest, en));
          return;
        }
        blobs.forEach((f) => files.push({ path: dir + '/' + f.rel, data: f.blob, binary: true, pkg: dir }));
      });
    }

    if (mirror) {
      files.slice().forEach((f) => {
        if (f.path.indexOf(base + '/') === 0) {
          const copy = { path: mirror + f.path.slice(base.length), data: f.data, binary: f.binary };
          if (f.pkg) copy.pkg = mirror + f.pkg.slice(base.length);
          files.push(copy);
        }
      });
    }

    const en = uiLang() === 'en';
    files.push({
      path: en ? 'README.txt' : 'LIESMICH.txt',
      data: en ? readmeEn(st, files.slice()) : readme(st, files.slice()),
      binary: false
    });
    return files;
  }

  global.Templates = { build, relFromRoot, moduleList, hasLateTweaks, collapseDriverFiles, driverFolder, regEntries, activeProfiles, profileFile,
    appCacheScript, appCacheActive, cachePackages, cacheEntriesFor, officeDownloadScript,
    activeEdgeBackups, edgeBackupFile, edgeTargetProfile, edgeSevenZipName };
})(window);
