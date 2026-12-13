@{
    <#  Einstellungen fuer PSScriptAnalyzer - gelten fuer die erzeugten Skripte
        (node tools/emit-scripts.js out) und fuer tools/*.ps1.

          pwsh -Command "./tools/test-psscriptanalyzer.ps1 -Path out, tools"

        Geprueft werden alle Standardregeln mit Schweregrad Error und Warning,
        dazu die Syntax fuer Windows PowerShell 5.1 und PowerShell 7. Jeder Fund
        laesst den CI-Job "psscriptanalyzer" scheitern.

        Ausgeschlossen sind nur Regeln, die dem Aufbau der Skripte widersprechen.
        Wer eine Regel ausschliesst, schreibt den Grund dazu.  #>

    Severity     = @('Error', 'Warning')

    ExcludeRules = @(
        # Die Skripte laufen sichtbar im Setup-Fenster; farbige Konsolenausgabe ist gewollt.
        'PSAvoidUsingWriteHost'
        # $Global:OemRoot, $Global:OemLogDir, $Global:OemLogFile verbinden die
        # per Dot-Sourcing geladenen Module (OEM-Common.ps1) - so gewollt.
        'PSAvoidGlobalVars'
        # Leere catch-Bloecke stehen bei Aufraeumarbeiten, die scheitern duerfen
        # (Temp-Ordner loeschen, Hive entladen, optionale Diagnosewerte).
        'PSAvoidUsingEmptyCatchBlock'
        # Unbeaufsichtigte Skripte, kein Modul: -WhatIf/-Confirm ergeben hier keinen Sinn.
        'PSUseShouldProcessForStateChangingFunctions'
        # Stilregel; Namen wie Open-UserHives oder Get-OfficeVersions bleiben, wie sie sind.
        'PSUseSingularNouns'
        # Write-Log aus OEM-Common.ps1: ein Cmdlet dieses Namens gibt es weder in
        # Windows PowerShell 5.1 noch in PowerShell 7, nur im Profil core-6.1.
        'PSAvoidOverwritingBuiltInCmdlets'
        # Erkennt nicht, dass Skriptparameter in Funktionen desselben Skripts
        # verwendet werden (Fehlalarme in Restore-EdgeProfile.ps1).
        'PSReviewUnusedParameter'
        # Bewusst an zwei Stellen: offizieller Chocolatey-Installer (Install-Apps.ps1)
        # und Nachbereitung aus dem Feature-Katalog (Install-Features.ps1).
        'PSAvoidUsingInvokeExpression'
    )

    Rules        = @{
        # Zielsysteme: Windows PowerShell 5.1 (OEM-Lauf) und PowerShell 7.
        PSUseCompatibleSyntax = @{
            Enable         = $true
            TargetVersions = @('5.1', '7.0')
        }
    }
}
