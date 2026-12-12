/* Katalog: System-Tweaks und AppX-Bloatware.
   reg[].scope: 'machine' -> HKLM, 'user' -> HKCU bzw. Default-User-Hive in Phase 1
   type: DWord | String | ExpandString | QWord
   deferPs: der PowerShell-Teil setzt etwas voraus, das es im specialize-Pass
            noch nicht gibt - je nach deferReason einen initialisierten Netzwerk-
            bzw. Dienststack ('network') oder ein angelegtes Benutzerkonto
            ('account'). Im specialize-Pass von Phase 1 blockieren solche
            Cmdlets, deshalb laeuft er dort erst in Phase 2. Der reg-Teil bleibt
            in der gewaehlten Phase. Solche ps-Bloecke duerfen keine Funktionen
            aus OEM-Common.ps1 verwenden - sie laufen in einem eigenen Runspace.
   timeout: Sekunden, nach denen der ps-Teil abgebrochen wird.
   perUser: Windows setzt den Wert bei der ersten Anmeldung jedes Benutzers
            selbst neu - ein Wert im Default-Profil wird dabei ueberschrieben.
            Die user-Werte werden deshalb zusaetzlich per RunOnce bei der ersten
            Anmeldung gesetzt, danach startet der Explorer neu (wie im Generator
            von Christoph Schneegans, Optimizations.cs).
   group:   Tweaks derselben Gruppe schreiben denselben Wert mit verschiedenen
            Inhalten - die Oberflaeche laesst nur einen davon zu, und im
            Skript gewinnt der zuletzt gewaehlte. */
(function (global) {
  'use strict';

  const TWEAKS = [
    /* ---------- Explorer ---------- */
    { id: 'fileExt', cat: 'Explorer', label: 'Dateinamenerweiterungen anzeigen',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'HideFileExt', type: 'DWord', value: 0 }] },
    { id: 'hiddenFiles', cat: 'Explorer', label: 'Versteckte Dateien anzeigen',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'Hidden', type: 'DWord', value: 1 }] },
    { id: 'superHidden', cat: 'Explorer', label: 'Geschützte Systemdateien anzeigen', desc: 'ShowSuperHidden = 1',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowSuperHidden', type: 'DWord', value: 1 }] },
    { id: 'launchToThisPC', cat: 'Explorer', label: 'Explorer startet mit „Dieser PC“',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'LaunchTo', type: 'DWord', value: 1 }] },
    { id: 'fullPathTitle', cat: 'Explorer', label: 'Vollständigen Pfad in der Titelleiste anzeigen',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\CabinetState', name: 'FullPath', type: 'DWord', value: 1 }] },
    { id: 'classicContext', cat: 'Explorer', label: 'Klassisches Kontextmenü (Windows 10-Stil)',
      desc: 'Blendet „Weitere Optionen anzeigen“ aus',
      reg: [{ scope: 'user', path: 'Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32', name: '(Default)', type: 'String', value: '' }] },
    { id: 'noRecentFiles', cat: 'Explorer', label: 'Zuletzt verwendete Dateien/Apps nicht anzeigen',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'Start_TrackDocs', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'Start_TrackProgs', type: 'DWord', value: 0 }] },
    { id: 'desktopIcons', cat: 'Explorer', label: 'Desktopsymbole „Dieser PC“ und Benutzerordner einblenden',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\HideDesktopIcons\\NewStartPanel', name: '{20D04FE0-3AEA-1069-A2D8-08002B30309D}', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\HideDesktopIcons\\NewStartPanel', name: '{59031a47-3f72-44a7-89c5-5595fe6b30ee}', type: 'DWord', value: 0 }] },
    /*  Ab hier bis zum Ende der Kategorie: aus dem Tweak-Katalog von FluentCleaner
        (builtbybel/FluentCleaner, Plugins/Tweaks/WinRules.ini) uebernommen. */
    { id: 'navGallery', cat: 'Explorer', label: '„Katalog“ im Navigationsbereich ausblenden',
      reg: [{ scope: 'user', path: 'Software\\Classes\\CLSID\\{e88865ea-0e1c-4e20-9aa6-edcd0212c87c}', name: 'System.IsPinnedToNameSpaceTree', type: 'DWord', value: 0 }] },
    { id: 'navHome', cat: 'Explorer', label: '„Start“ im Navigationsbereich ausblenden',
      reg: [{ scope: 'user', path: 'Software\\Classes\\CLSID\\{f874310e-b6b7-47dc-bc84-b9e6b38f5903}', name: 'System.IsPinnedToNameSpaceTree', type: 'DWord', value: 0 }] },
    { id: 'navOneDrive', cat: 'Explorer', label: 'OneDrive im Navigationsbereich ausblenden',
      reg: [{ scope: 'user', path: 'Software\\Classes\\CLSID\\{018D5C66-4533-4307-9B53-224DE2ED1FE6}', name: 'System.IsPinnedToNameSpaceTree', type: 'DWord', value: 0 }] },
    { id: 'syncAds', cat: 'Explorer', label: 'Hinweise von Synchronisierungsanbietern (OneDrive-Werbung) ausblenden',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowSyncProviderNotifications', type: 'DWord', value: 0 }] },
    { id: 'dupDrives', cat: 'Explorer', label: 'Wechseldatenträger nicht doppelt anzeigen',
      desc: 'USB-Laufwerke erscheinen nur noch unter „Dieser PC“, nicht zusätzlich als eigener Eintrag',
      ps: [
        "foreach ($k in @('SOFTWARE', 'SOFTWARE\\WOW6432Node')) {",
        "    Remove-Item -LiteralPath ('Registry::HKEY_LOCAL_MACHINE\\' + $k + '\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Desktop\\NameSpace\\DelegateFolders\\{F5FB2C77-0E2F-4A16-A381-3E560C68BC83}') -Recurse -Force -ErrorAction SilentlyContinue",
        '}'].join('\n') },
    { id: 'ctxGiveAccess', cat: 'Explorer', label: '„Zugriff gewähren auf“ aus dem Kontextmenü entfernen',
      ps: [
        "foreach ($k in @('*', 'Directory', 'Directory\\Background', 'Drive', 'LibraryFolder\\background', 'UserLibraryFolder')) {",
        "    Remove-Item -LiteralPath ('Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\' + $k + '\\shellex\\ContextMenuHandlers\\Sharing') -Recurse -Force -ErrorAction SilentlyContinue",
        '}'].join('\n') },
    { id: 'ctxLibrary', cat: 'Explorer', label: '„In Bibliothek aufnehmen“ aus dem Kontextmenü entfernen',
      ps: "Remove-Item -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\Folder\\ShellEx\\ContextMenuHandlers\\Library Location' -Recurse -Force -ErrorAction SilentlyContinue" },

    /* ---------- Taskleiste ---------- */
    { id: 'taskbarLeft', cat: 'Taskleiste', label: 'Taskleiste linksbündig ausrichten',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarAl', type: 'DWord', value: 0 }] },
    /* SearchboxTaskbarMode: 0 = ausgeblendet, 1 = nur Symbol, 2 = Suchfeld, 3 = Symbol mit Beschriftung */
    { id: 'taskbarSearch', cat: 'Taskleiste', label: 'Suchfeld ausblenden (nur Symbol)',
      desc: 'Wird bei der ersten Anmeldung jedes Benutzers gesetzt – der Explorer startet dabei einmal kurz neu',
      perUser: true, group: 'taskbarSearch',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Search', name: 'SearchboxTaskbarMode', type: 'DWord', value: 1 }] },
    /*  Aus FluentCleaner (zweite Uebernahme, Dezember 2026), wie die weiteren
        Eintraege mit diesem Vermerk. */
    { id: 'taskbarSearchHide', cat: 'Taskleiste', label: 'Suche ganz ausblenden (auch kein Symbol)',
      desc: 'Die Suche bleibt über das Startmenü und Win+S erreichbar. Wird bei der ersten Anmeldung jedes Benutzers gesetzt – der Explorer startet dabei einmal kurz neu',
      perUser: true, group: 'taskbarSearch',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Search', name: 'SearchboxTaskbarMode', type: 'DWord', value: 0 }] },
    { id: 'taskbarWidgets', cat: 'Taskleiste', label: 'Widgets ausblenden',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarDa', type: 'DWord', value: 0 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Dsh', name: 'AllowNewsAndInterests', type: 'DWord', value: 0 }] },
    { id: 'taskbarChat', cat: 'Taskleiste', label: 'Chat-/Teams-Symbol ausblenden',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarMn', type: 'DWord', value: 0 }] },
    { id: 'taskbarCopilot', cat: 'Taskleiste', label: 'Copilot-Schaltfläche ausblenden',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowCopilotButton', type: 'DWord', value: 0 }] },
    { id: 'taskbarEndTask', cat: 'Taskleiste', label: '„Task beenden“ im Rechtsklick aktivieren',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\TaskbarDeveloperSettings', name: 'TaskbarEndTask', type: 'DWord', value: 1 }] },
    { id: 'clockSeconds', cat: 'Taskleiste', label: 'Sekunden in der Uhr anzeigen',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowSecondsInSystemClock', type: 'DWord', value: 1 }] },
    { id: 'taskView', cat: 'Taskleiste', label: 'Schaltfläche „Aktive Anwendungen“ (Task View) ausblenden',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ShowTaskViewButton', type: 'DWord', value: 0 }] },
    { id: 'lastActiveClick', cat: 'Taskleiste', label: 'Klick auf gruppiertes Symbol öffnet das zuletzt aktive Fenster',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'LastActiveClick', type: 'DWord', value: 1 }] },
    { id: 'startMorePins', cat: 'Taskleiste', label: 'Startmenü: Layout „Mehr angeheftete Elemente“',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'Start_Layout', type: 'DWord', value: 1 }] },
    { id: 'startIris', cat: 'Taskleiste', label: 'Startmenü: Empfehlungen für Tipps und Apps aus',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'Start_IrisRecommendations', type: 'DWord', value: 0 }] },
    { id: 'startCompanion', cat: 'Taskleiste', label: 'Startmenü: Smartphone-Bereich ausblenden',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Start', name: 'RightCompanionToggledOpen', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Start\\Companions\\Microsoft.YourPhone_8wekyb3d8bbwe', name: 'IsEnabled', type: 'DWord', value: 0 }] },
    /* FluentCleaner, zweite Uebernahme. Richtlinie: 1 = anzeigen, 2 = ausblenden */
    { id: 'startMostUsed', cat: 'Taskleiste', label: 'Startmenü: „Meistverwendet“ immer anzeigen',
      desc: 'Als Richtlinie gesetzt – der Schalter in den Einstellungen ist dann gesperrt',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\Explorer', name: 'ShowOrHideMostUsedApps', type: 'DWord', value: 1 }] },

    /* ---------- Datenschutz ---------- */
    { id: 'telemetry', cat: 'Datenschutz', label: 'Telemetrie auf Minimum setzen', desc: 'AllowTelemetry = 0 (Security)',
      reg: [
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection', name: 'AllowTelemetry', type: 'DWord', value: 0 },
        { scope: 'machine', path: 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\DataCollection', name: 'AllowTelemetry', type: 'DWord', value: 0 }] },
    { id: 'adId', cat: 'Datenschutz', label: 'Werbe-ID deaktivieren',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\AdvertisingInfo', name: 'DisabledByGroupPolicy', type: 'DWord', value: 1 }] },
    { id: 'consumerFeatures', cat: 'Datenschutz', label: 'Vorgeschlagene Apps / Consumer Features aus',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', name: 'DisableWindowsConsumerFeatures', type: 'DWord', value: 1 }] },
    { id: 'contentDelivery', cat: 'Datenschutz', label: 'Automatische App-Vorschläge im Startmenü aus',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SilentInstalledAppsEnabled', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SystemPaneSuggestionsEnabled', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'PreInstalledAppsEnabled', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-338388Enabled', type: 'DWord', value: 0 }] },
    { id: 'bingSearch', cat: 'Datenschutz', label: 'Bing-/Websuche im Startmenü deaktivieren',
      reg: [
        { scope: 'user', path: 'Software\\Policies\\Microsoft\\Windows\\Explorer', name: 'DisableSearchBoxSuggestions', type: 'DWord', value: 1 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\Windows Search', name: 'DisableWebSearch', type: 'DWord', value: 1 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Search', name: 'BingSearchEnabled', type: 'DWord', value: 0 }] },
    { id: 'cortana', cat: 'Datenschutz', label: 'Cortana deaktivieren',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\Windows Search', name: 'AllowCortana', type: 'DWord', value: 0 }] },
    { id: 'lockscreenTips', cat: 'Datenschutz', label: 'Sperrbildschirm-Tipps und Spotlight aus',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'RotatingLockScreenOverlayEnabled', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-338387Enabled', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'RotatingLockScreenEnabled', type: 'DWord', value: 0 }] },
    /*  Ab hier bis zum Ende der Kategorie Edge: aus FluentCleaner uebernommen
        (siehe Explorer). Die SubscribedContent-Nummern sind die Schalter unter
        Einstellungen > Datenschutz > Allgemein bzw. Benachrichtigungen. */
    { id: 'settingsAds', cat: 'Datenschutz', label: 'Vorgeschlagene Inhalte in der Einstellungen-App aus',
      reg: ['338393', '353694', '353696'].map((n) => (
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-' + n + 'Enabled', type: 'DWord', value: 0 })) },
    { id: 'tipsSuggestions', cat: 'Datenschutz', label: 'Tipps und Vorschläge zu Windows aus',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-338389Enabled', type: 'DWord', value: 0 }] },
    { id: 'welcomeExp', cat: 'Datenschutz', label: 'Willkommensseite nach Updates aus',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SubscribedContent-310093Enabled', type: 'DWord', value: 0 }] },
    { id: 'finishSetup', cat: 'Datenschutz', label: '„Einrichtung des Geräts abschließen“ nicht mehr anbieten',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\UserProfileEngagement', name: 'ScoobeSystemSettingEnabled', type: 'DWord', value: 0 }] },
    { id: 'tailoredExp', cat: 'Datenschutz', label: 'Maßgeschneiderte Erfahrungen mit Diagnosedaten aus',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Privacy', name: 'TailoredExperiencesWithDiagnosticDataEnabled', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Policies\\Microsoft\\Windows\\CloudContent', name: 'DisableTailoredExperiencesWithDiagnosticData', type: 'DWord', value: 1 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', name: 'DisableTailoredExperiencesWithDiagnosticData', type: 'DWord', value: 1 }] },
    { id: 'activityHistory', cat: 'Datenschutz', label: 'Aktivitätsverlauf nicht veröffentlichen',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\System', name: 'PublishUserActivities', type: 'DWord', value: 0 }] },
    { id: 'onlineSpeech', cat: 'Datenschutz', label: 'Online-Spracherkennung und Eingabe-Personalisierung aus',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Speech_OneCore\\Settings\\OnlineSpeechPrivacy', name: 'HasAccepted', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Policies\\Microsoft\\InputPersonalization', name: 'AllowInputPersonalization', type: 'DWord', value: 0 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\InputPersonalization', name: 'AllowInputPersonalization', type: 'DWord', value: 0 }] },
    { id: 'findMyDevice', cat: 'Datenschutz', label: '„Mein Gerät suchen“ deaktivieren',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\FindMyDevice', name: 'AllowFindMyDevice', type: 'DWord', value: 0 }] },
    /* FluentCleaner, zweite Uebernahme */
    { id: 'lockSlideshow', cat: 'Datenschutz', label: 'Diashow auf dem Sperrbildschirm aus',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager', name: 'SlideshowEnabled', type: 'DWord', value: 0 }] },
    { id: 'narratorOnline', cat: 'Datenschutz', label: 'Sprachausgabe (Narrator): keine Onlinedienste',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Narrator\\NoRoam', name: 'OnlineServicesEnabled', type: 'DWord', value: 0 }] },
    { id: 'settingsHome', cat: 'Datenschutz', label: 'Einstellungen-App ohne Startseite',
      desc: 'Öffnet direkt bei „System“, ohne Empfehlungskarten. SettingsPageVisibility ist eine Liste – eine dort schon stehende wird ersetzt',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer', name: 'SettingsPageVisibility', type: 'String', value: 'hide:home' }] },

    /* ---------- KI ---------- */
    { id: 'copilotOff', cat: 'KI', label: 'Windows Copilot per Richtlinie abschalten',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsCopilot', name: 'TurnOffWindowsCopilot', type: 'DWord', value: 1 }] },
    { id: 'recall', cat: 'KI', label: 'Recall (KI-Rückblick) deaktivieren',
      desc: 'Mit AllowRecallEnablement = 0 entfernt Windows die Recall-Komponente beim nächsten Neustart',
      reg: [
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI', name: 'DisableAIDataAnalysis', type: 'DWord', value: 1 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI', name: 'AllowRecallEnablement', type: 'DWord', value: 0 }] },
    { id: 'clickToDo', cat: 'KI', label: '„Click to Do“ deaktivieren',
      reg: [{ scope: 'user', path: 'Software\\Policies\\Microsoft\\Windows\\WindowsAI', name: 'DisableClickToDo', type: 'DWord', value: 1 }] },
    { id: 'notepadAI', cat: 'KI', label: 'Editor (Notepad): KI-Funktionen abschalten',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\WindowsNotepad', name: 'DisableAIFeatures', type: 'DWord', value: 1 }] },
    { id: 'paintAI', cat: 'KI', label: 'Paint: KI-Funktionen abschalten',
      desc: 'Cocreator, Bildgenerator, generatives Füllen und Löschen, Hintergrund entfernen',
      reg: ['DisableCocreator', 'DisableImageCreator', 'DisableGenerativeFill', 'DisableGenerativeErase', 'DisableRemoveBackground'].map((n) => (
        { scope: 'machine', path: 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\Paint', name: n, type: 'DWord', value: 1 })) },
    { id: 'edgeAI', cat: 'KI', label: 'Edge: Copilot- und KI-Funktionen abschalten',
      desc: 'Seitenkontext für Copilot, Copilot-Symbol, KI-Verlaufssuche, Schreibhilfe, Copilot auf der neuen Registerkarte, lokales KI-Modell',
      reg: [['CopilotPageContext', 0], ['CopilotCDPPageContext', 0], ['EdgeEntraCopilotPageContext', 0], ['Microsoft365CopilotChatIconEnabled', 0],
        ['EdgeHistoryAISearchEnabled', 0], ['ComposeInlineEnabled', 0], ['NewTabPageBingChatEnabled', 0], ['GenAILocalFoundationalModelSettings', 1]].map(([n, v]) => (
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: n, type: 'DWord', value: v })) },
    { id: 'chromeAI', cat: 'KI', label: 'Chrome: Gemini- und KI-Funktionen abschalten',
      desc: 'Richtlinien für Google Chrome – wirkungslos, solange Chrome nicht installiert ist',
      reg: [['GeminiSettings', 1], ['GeminiSparkSettings', 1], ['AIModeSetting', 1], ['GenAILocalFoundationalModelSettings', 1],
        ['ChromeSuggestionsSettings', 1], ['SearchContentSharingSettings', 1], ['SmartTabSharingSettings', 1], ['ThirdPartyAiChatSettings', 1],
        ['HelpMeWriteSettings', 2], ['HistorySearchSettings', 2], ['AutofillPredictionSettings', 2], ['CreateThemesSettings', 2],
        ['DevToolsGenAiSettings', 2], ['FindAndFillWithGeminiSettings', 2], ['TabCompareSettings', 2], ['VoiceTypingSettings', 2]].map(([n, v]) => (
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Google\\Chrome', name: n, type: 'DWord', value: v })) },
    /*  FluentCleaner, zweite Uebernahme. Nur wenn der Dienst existiert - ein
        Start-Wert allein legte unter Services einen Dienst ohne Programm an. */
    { id: 'aiFabricManual', cat: 'KI', label: 'KI-Dienst (WSAIFabricSvc) nur bei Bedarf starten',
      desc: 'Starttyp „Manuell“ statt „Automatisch“. Funktionen, die ihn brauchen, starten ihn weiterhin selbst. Fehlt der Dienst, bleibt alles, wie es ist',
      ps: [
        "$svc = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\WSAIFabricSvc'",
        'if (Test-Path -LiteralPath $svc) {',
        "    Set-ItemProperty -LiteralPath $svc -Name 'Start' -Type DWord -Value 3",
        "    Write-Log 'WSAIFabricSvc: Starttyp Manuell'",
        '} else {',
        "    Write-Log 'WSAIFabricSvc ist nicht vorhanden - nichts zu tun.'",
        '}'].join('\n') },

    /* ---------- Edge (Richtlinien) ---------- */
    /*  Frueher ein Tweak "edgePolicies" - loadProject() ersetzt ihn durch beide. */
    { id: 'edgeFirstRun', cat: 'Edge', label: 'Edge: Erststart-Assistent ausblenden',
      desc: 'Überspringt die Begrüßungs- und Einrichtungsdialoge beim ersten Start von Edge, samt der Frage nach personalisierter Werbung',
      reg: [
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'HideFirstRunExperience', type: 'DWord', value: 1 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'PersonalizationReportingEnabled', type: 'DWord', value: 0 }] },
    { id: 'edgeStartupBoost', cat: 'Edge', label: 'Edge: Startup-Boost und Hintergrundmodus aus',
      desc: 'Edge läuft nicht mehr ständig im Hintergrund. Als empfohlene Richtlinie gesetzt – in den Edge-Einstellungen wieder einschaltbar',
      reg: [
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge\\Recommended', name: 'StartupBoostEnabled', type: 'DWord', value: 0 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge\\Recommended', name: 'BackgroundModeEnabled', type: 'DWord', value: 0 }] },
    { id: 'edgeDefaultPrompt', cat: 'Edge', label: 'Edge: nicht nach dem Standardbrowser fragen',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'DefaultBrowserSettingEnabled', type: 'DWord', value: 0 }] },
    { id: 'edgeImport', cat: 'Edge', label: 'Edge: Browserdaten nicht bei jedem Start importieren',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'ImportOnEachLaunch', type: 'DWord', value: 0 }] },
    { id: 'edgeNewTab', cat: 'Edge', label: 'Edge: neue Registerkarte ohne vorgegebene Seiten und Schnelllinks',
      reg: [
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'NewTabPageHideDefaultTopSites', type: 'DWord', value: 1 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'NewTabPageQuickLinksEnabled', type: 'DWord', value: 0 }] },
    { id: 'edgeShopping', cat: 'Edge', label: 'Edge: Shopping-Assistent aus',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'EdgeShoppingAssistantEnabled', type: 'DWord', value: 0 }] },
    { id: 'edgeSidebar', cat: 'Edge', label: 'Edge: Seitenleiste ausblenden',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'HubsSidebarEnabled', type: 'DWord', value: 0 }] },
    { id: 'edgeCollections', cat: 'Edge', label: 'Edge: Sammlungen aus',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'EdgeCollectionsEnabled', type: 'DWord', value: 0 }] },
    { id: 'edgeFeedback', cat: 'Edge', label: 'Edge: Feedback-Funktion aus',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'UserFeedbackAllowed', type: 'DWord', value: 0 }] },
    { id: 'edgeSignin', cat: 'Edge', label: 'Edge: Anmeldung im Browser verbieten',
      desc: 'Ohne Anmeldung gibt es keine Konto-Synchronisierung – nicht zusammen mit Edge-Profil-Backups verwenden',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'BrowserSignin', type: 'DWord', value: 0 }] },
    /* FluentCleaner, zweite Uebernahme */
    { id: 'edgeGamerMode', cat: 'Edge', label: 'Edge: Gamer Mode aus',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Edge', name: 'GamerModeEnabled', type: 'DWord', value: 0 }] },

    /* ---------- System ---------- */
    { id: 'longPaths', cat: 'System', label: 'Lange Pfade (>260 Zeichen) aktivieren',
      reg: [{ scope: 'machine', path: 'SYSTEM\\CurrentControlSet\\Control\\FileSystem', name: 'LongPathsEnabled', type: 'DWord', value: 1 }] },
    { id: 'fastStartup', cat: 'System', label: 'Schnellstart deaktivieren',
      reg: [{ scope: 'machine', path: 'SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power', name: 'HiberbootEnabled', type: 'DWord', value: 0 }] },
    { id: 'hibernateOff', cat: 'System', label: 'Ruhezustand abschalten (hiberfil.sys entfernen)',
      ps: 'powercfg.exe /hibernate off' },
    { id: 'powerHigh', cat: 'System', label: 'Energieplan „Höchstleistung“ aktivieren, Standby aus',
      ps: [
        'powercfg.exe -duplicatescheme 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c 2>$null | Out-Null',
        'powercfg.exe /setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c 2>$null',
        'powercfg.exe /change standby-timeout-ac 0',
        'powercfg.exe /change hibernate-timeout-ac 0',
        'powercfg.exe /change monitor-timeout-ac 20'].join('\n') },
    { id: 'numlock', cat: 'System', label: 'NumLock beim Anmelden aktivieren',
      reg: [{ scope: 'user', path: 'Control Panel\\Keyboard', name: 'InitialKeyboardIndicators', type: 'String', value: '2' }] },
    { id: 'darkMode', cat: 'System', label: 'Dunkles Design für Apps und System',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', name: 'AppsUseLightTheme', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', name: 'SystemUsesLightTheme', type: 'DWord', value: 0 }] },
    { id: 'restoreOn', cat: 'System', label: 'Systemwiederherstellung für C: aktivieren',
      deferPs: true, deferReason: 'network', timeout: 300,
      ps: [
        'Enable-ComputerRestore -Drive "C:\\" -ErrorAction Stop',
        'vssadmin.exe Resize ShadowStorage /For=C: /On=C: /MaxSize=10% | Out-Null'].join('\n') },
    { id: 'timezone', cat: 'System', label: 'Zeitzone auf „W. Europe Standard Time“ setzen',
      ps: 'tzutil.exe /s "W. Europe Standard Time"' },
    { id: 'execPolicy', cat: 'System', label: 'PowerShell-Ausführungsrichtlinie auf RemoteSigned',
      /*  Laeuft der Aufrufer mit -ExecutionPolicy Bypass, meldet Set-ExecutionPolicy
          eine SecurityException ("ueberschrieben durch spezifischeren Bereich"),
          obwohl der Wert gesetzt ist - massgeblich ist die Kontrolle danach. */
      ps: [
        'try { Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope LocalMachine -Force -ErrorAction Stop } catch [System.Security.SecurityException] { }',
        "if ((Get-ExecutionPolicy -Scope LocalMachine) -ne 'RemoteSigned') { throw 'Ausfuehrungsrichtlinie LocalMachine ist nicht RemoteSigned.' }"
      ].join('\n') },
    { id: 'uacSecureDesktop', cat: 'System', label: 'UAC ohne abgedunkelten Desktop',
      desc: 'Schutzstufe bleibt aktiv, nur der sichere Desktop entfällt',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System', name: 'PromptOnSecureDesktop', type: 'DWord', value: 0 }] },
    { id: 'fixDisplayName', cat: 'System', label: 'Anzeigename des Benutzerkontos berichtigen',
      desc: 'Setzt den vollständigen Namen auf den Kontonamen, wenn dort ein Platzhalter wie „USER“ steht. Windows holt das meist von selbst nach – nur für Fälle, in denen der Platzhalter bleibt.',
      deferPs: true, deferReason: 'account', timeout: 60,
      ps: [
        '$platzhalter = @(\'\', \'USER\', \'User\', \'user\', \'Benutzer\', \'Admin\', \'Owner\')',
        '$system = @(\'Administrator\', \'DefaultAccount\', \'Guest\', \'WDAGUtilityAccount\')',
        'Get-LocalUser -ErrorAction SilentlyContinue |',
        '    Where-Object { $_.Enabled -and $system -notcontains $_.Name } |',
        '    ForEach-Object {',
        '        if ($platzhalter -contains [string]$_.FullName) {',
        '            Set-LocalUser -Name $_.Name -FullName $_.Name -ErrorAction SilentlyContinue',
        '            Write-Output ("Anzeigename gesetzt: " + $_.Name)',
        '        }',
        '    }'].join('\n') },
    { id: 'onedriveOff', cat: 'System', label: 'OneDrive-Autostart entfernen',
      ps: [
        'Remove-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run" -Name "OneDriveSetup" -ErrorAction SilentlyContinue',
        'Set-RegValue -Scope Machine -Path "SOFTWARE\\Policies\\Microsoft\\OneDrive" -Name "DisableFileSyncNGSC" -Type DWord -Value 1'].join('\n') },
    /*  Ab hier bis zum Ende der Kategorie Windows Update: aus FluentCleaner uebernommen. */
    { id: 'noDeviceEncryption', cat: 'System', label: 'Automatische Geräteverschlüsselung (BitLocker) verhindern',
      desc: 'Windows verschlüsselt das Systemlaufwerk nicht mehr von selbst, sobald sich ein Microsoft-Konto anmeldet. Muss vor der ersten Anmeldung gesetzt sein – also Phase 1',
      reg: [{ scope: 'machine', path: 'SYSTEM\\CurrentControlSet\\Control\\BitLocker', name: 'PreventDeviceEncryption', type: 'DWord', value: 1 }] },
    { id: 'bsodDetails', cat: 'System', label: 'Bluescreen mit Fehlerdetails statt Smiley',
      reg: [
        { scope: 'machine', path: 'SYSTEM\\CurrentControlSet\\Control\\CrashControl', name: 'DisplayParameters', type: 'DWord', value: 1 },
        { scope: 'machine', path: 'SYSTEM\\CurrentControlSet\\Control\\CrashControl', name: 'DisableEmoticon', type: 'DWord', value: 1 }] },
    { id: 'verboseStatus', cat: 'System', label: 'Ausführliche Statusmeldungen beim Starten und Anmelden',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System', name: 'VerboseStatus', type: 'DWord', value: 1 }] },
    { id: 'mouseAccel', cat: 'System', label: 'Mausbeschleunigung („Zeigerbeschleunigung verbessern“) aus',
      reg: ['MouseSpeed', 'MouseThreshold1', 'MouseThreshold2'].map((n) => (
        { scope: 'user', path: 'Control Panel\\Mouse', name: n, type: 'String', value: '0' })) },
    { id: 'stickyKeys', cat: 'System', label: 'Einrastfunktion nicht per fünfmal Umschalt auslösen',
      reg: [{ scope: 'user', path: 'Control Panel\\Accessibility\\StickyKeys', name: 'Flags', type: 'String', value: '506' }] },
    { id: 'transparencyOff', cat: 'System', label: 'Transparenzeffekte aus',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', name: 'EnableTransparency', type: 'DWord', value: 0 }] },
    { id: 'gameDvr', cat: 'System', label: 'Spieleaufzeichnung (Game DVR) aus',
      reg: [
        { scope: 'user', path: 'System\\GameConfigStore', name: 'GameDVR_Enabled', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR', name: 'AppCaptureEnabled', type: 'DWord', value: 0 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR', name: 'AllowGameDVR', type: 'DWord', value: 0 }] },
    /* FluentCleaner, zweite Uebernahme */
    { id: 'gameBar', cat: 'System', label: 'Spieleleiste (Win+G) aus',
      desc: 'Kein Overlay per Win+G und kein Hinweis beim Spielstart; der Spielmodus bleibt',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\GameBar', name: 'UseNexusForGameBarEnabled', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\GameBar', name: 'ShowStartupPanel', type: 'DWord', value: 0 }] },
    { id: 'visualPerf', cat: 'System', label: 'Visuelle Effekte auf Leistung trimmen',
      desc: 'Ohne Fenster-, Taskleisten- und Peek-Animationen und ohne Fensterinhalt beim Ziehen – praktisch für VMs und schwache Geräte',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects', name: 'VisualFXSetting', type: 'DWord', value: 3 },
        { scope: 'user', path: 'Control Panel\\Desktop\\WindowMetrics', name: 'MinAnimate', type: 'String', value: '0' },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarAnimations', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\DWM', name: 'EnableAeroPeek', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Control Panel\\Desktop', name: 'DragFullWindows', type: 'String', value: '0' }] },
    { id: 'snapLayouts', cat: 'System', label: 'Andocklayouts beim Ziehen und am Maximieren-Knopf aus',
      desc: 'Keine Layoutleiste am oberen Bildschirmrand und kein Flyout über dem Maximieren-Knopf; Andocken an Rand und Ecke bleibt',
      reg: [
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'EnableSnapBar', type: 'DWord', value: 0 },
        { scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'EnableSnapAssistFlyout', type: 'DWord', value: 0 }] },
    { id: 'snapAssist', cat: 'System', label: 'Nach dem Andocken keine anderen Fenster vorschlagen',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'SnapAssist', type: 'DWord', value: 0 }] },
    /* Richtlinie: 1 = alle Tabs, 2 = fuenf, 3 = drei, 4 = nur Fenster */
    { id: 'altTabTabs', cat: 'System', label: 'Alt+Tab ohne Browser-Registerkarten',
      desc: 'Nur geöffnete Fenster, keine Edge-Registerkarten',
      reg: [{ scope: 'user', path: 'Software\\Policies\\Microsoft\\Windows\\Explorer', name: 'MultiTaskingAltTabFilter', type: 'DWord', value: 4 }] },
    { id: 'noLockScreen', cat: 'System', label: 'Sperrbildschirm überspringen (direkt zur Anmeldung)',
      desc: 'Microsoft dokumentiert die Richtlinie nur für Enterprise und Education – auf anderen Editionen kann sie wirkungslos sein',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization', name: 'NoLockScreen', type: 'DWord', value: 1 }] },
    { id: 'storageSenseOff', cat: 'System', label: 'Speicheroptimierung (Storage Sense) aus',
      desc: 'Leert Papierkorb und Downloads nicht mehr nach Zeitplan. Als Richtlinie gesetzt – der Schalter in den Einstellungen ist dann gesperrt',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\StorageSense', name: 'AllowStorageSenseGlobal', type: 'DWord', value: 0 }] },
    { id: 'notifyBanners', cat: 'System', label: 'Benachrichtigungsbanner aus',
      desc: 'Meldungen landen nur noch still in der Mitteilungszentrale – auch die Abschlussmeldung des OEM-Setups',
      reg: [{ scope: 'user', path: 'Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications', name: 'ToastEnabled', type: 'DWord', value: 0 }] },

    /* ---------- Windows Update ---------- */
    { id: 'noDriversWU', cat: 'Windows Update', label: 'Keine Treiber über Windows Update',
      reg: [
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate', name: 'ExcludeWUDriversInQualityUpdate', type: 'DWord', value: 1 },
        { scope: 'machine', path: 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\DriverSearching', name: 'SearchOrderConfig', type: 'DWord', value: 0 }] },
    { id: 'wuNoRebootSignedIn', cat: 'Windows Update', label: 'Kein automatischer Neustart, solange jemand angemeldet ist',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU', name: 'NoAutoRebootWithLoggedOnUsers', type: 'DWord', value: 1 }] },
    { id: 'wuAskInstall', cat: 'Windows Update', label: 'Updates herunterladen, Installation erst nach Nachfrage',
      desc: 'Richtlinie „Automatische Updates konfigurieren“ = 3',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU', name: 'AUOptions', type: 'DWord', value: 3 }] },
    { id: 'wuNotEarly', cat: 'Windows Update', label: 'Neue Funktionen nicht vorab erhalten',
      desc: 'Schaltet „Die neuesten Updates erhalten, sobald sie verfügbar sind“ aus',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Microsoft\\WindowsUpdate\\UX\\Settings', name: 'IsContinuousInnovationOptedIn', type: 'DWord', value: 0 }] },
    { id: 'doHttpOnly', cat: 'Windows Update', label: 'Übermittlungsoptimierung: nur von Microsoft herunterladen',
      desc: 'Kein Austausch mit anderen PCs, auch nicht im lokalen Netz (DODownloadMode = 0)',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization', name: 'DODownloadMode', type: 'DWord', value: 0 }] },
    { id: 'deviceMetadata', cat: 'Windows Update', label: 'Gerätesymbole und -infos nicht aus dem Internet laden',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Device Metadata', name: 'PreventDeviceMetadataFromNetwork', type: 'DWord', value: 1 }] },
    /* FluentCleaner, zweite Uebernahme */
    { id: 'wuPauseLong', cat: 'Windows Update', label: 'Lange Pausezeiträume für Updates anbieten',
      desc: 'Die Einstellungen bieten dann wieder mehr als eine Woche Pause an',
      reg: [
        { scope: 'machine', path: 'SOFTWARE\\Microsoft\\WindowsUpdate\\UX\\Settings', name: 'FlightSettingsMaxPauseDays', type: 'DWord', value: 36500 },
        { scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate', name: 'SetDisablePauseUXAccess', type: 'DWord', value: 0 }] },
    { id: 'wuNoScheduledReboot', cat: 'Windows Update', label: 'Kein automatischer Neustart zur geplanten Zeit',
      desc: 'Richtlinie „Immer automatisch zur geplanten Zeit neu starten“ ausgeschaltet',
      reg: [{ scope: 'machine', path: 'SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU', name: 'AlwaysAutoRebootAtScheduledTime', type: 'DWord', value: 0 }] },

    /* ---------- Netzwerk / Remote ---------- */
    { id: 'rdpOn', cat: 'Netzwerk', label: 'Remotedesktop aktivieren (inkl. Firewallregel)',
      deferPs: true, deferReason: 'network', timeout: 120,
      reg: [
        { scope: 'machine', path: 'SYSTEM\\CurrentControlSet\\Control\\Terminal Server', name: 'fDenyTSConnections', type: 'DWord', value: 0 },
        { scope: 'machine', path: 'SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp', name: 'UserAuthentication', type: 'DWord', value: 1 }],
      ps: 'Enable-NetFirewallRule -DisplayGroup "Remotedesktop" -ErrorAction SilentlyContinue\nEnable-NetFirewallRule -DisplayGroup "Remote Desktop" -ErrorAction SilentlyContinue' },
    { id: 'icmpOn', cat: 'Netzwerk', label: 'Ping (ICMPv4) zulassen',
      deferPs: true, deferReason: 'network', timeout: 120,
      ps: [
        'if (-not (Get-NetFirewallRule -Name "OEM-ICMPv4-In" -ErrorAction SilentlyContinue)) {',
        '    New-NetFirewallRule -Name "OEM-ICMPv4-In" -DisplayName "ICMPv4 eingehend zulassen" -Protocol ICMPv4 -IcmpType 8 -Direction Inbound -Action Allow | Out-Null',
        '}'].join('\n') },
    { id: 'netPrivate', cat: 'Netzwerk', label: 'Netzwerkprofil auf „Privat“ setzen',
      deferPs: true, deferReason: 'network', timeout: 60,
      ps: 'Get-NetConnectionProfile -ErrorAction SilentlyContinue | Set-NetConnectionProfile -NetworkCategory Private -ErrorAction SilentlyContinue' },
    { id: 'smb1Off', cat: 'Netzwerk', label: 'SMBv1 sicher deaktiviert lassen',
      deferPs: true, deferReason: 'network', timeout: 600,
      ps: 'Disable-WindowsOptionalFeature -Online -FeatureName SMB1Protocol -NoRestart -WarningAction SilentlyContinue -ErrorAction SilentlyContinue | Out-Null' }
  ];

  const BLOAT = [
    { id: 'Microsoft.BingNews', name: 'Nachrichten', rec: true },
    { id: 'Microsoft.BingWeather', name: 'Wetter', rec: true },
    { id: 'Microsoft.BingSearch', name: 'Websuche (Bing)', rec: false },
    { id: 'Microsoft.GamingApp', name: 'Xbox App', rec: true },
    { id: 'Microsoft.GetHelp', name: 'Hilfe anfordern', rec: true },
    { id: 'Microsoft.Getstarted', name: 'Tipps / Erste Schritte', rec: true },
    { id: 'Microsoft.MicrosoftOfficeHub', name: 'Office Hub', rec: true },
    { id: 'Microsoft.MicrosoftSolitaireCollection', name: 'Solitaire Collection', rec: true },
    { id: 'Microsoft.MicrosoftStickyNotes', name: 'Kurznotizen', rec: false },
    { id: 'Microsoft.People', name: 'Kontakte', rec: true },
    { id: 'Microsoft.PowerAutomateDesktop', name: 'Power Automate', rec: true },
    { id: 'Microsoft.Todos', name: 'To Do', rec: true },
    { id: 'Microsoft.WindowsAlarms', name: 'Uhr / Wecker', rec: false },
    { id: 'Microsoft.WindowsCamera', name: 'Kamera', rec: false },
    { id: 'microsoft.windowscommunicationsapps', name: 'Mail und Kalender', rec: true },
    { id: 'Microsoft.WindowsFeedbackHub', name: 'Feedback-Hub', rec: true },
    { id: 'Microsoft.WindowsMaps', name: 'Karten', rec: true },
    { id: 'Microsoft.WindowsSoundRecorder', name: 'Sprachrekorder', rec: true },
    { id: 'Microsoft.Xbox.TCUI', name: 'Xbox TCUI', rec: false },
    { id: 'Microsoft.XboxGameOverlay', name: 'Xbox Game Overlay', rec: true },
    { id: 'Microsoft.XboxGamingOverlay', name: 'Xbox Gaming Overlay', rec: true },
    { id: 'Microsoft.XboxIdentityProvider', name: 'Xbox Identity Provider', rec: false },
    { id: 'Microsoft.XboxSpeechToTextOverlay', name: 'Xbox Speech-to-Text', rec: true },
    { id: 'Microsoft.YourPhone', name: 'Smartphone-Link', rec: true },
    { id: 'Microsoft.ZuneMusic', name: 'Media Player', rec: false },
    { id: 'Microsoft.ZuneVideo', name: 'Filme & TV', rec: true },
    { id: 'Microsoft.549981C3F5F10', name: 'Cortana', rec: true },
    { id: 'MicrosoftTeams', name: 'Teams (persönlich, Chat)', rec: true },
    { id: 'MSTeams', name: 'Microsoft Teams (Store-Version)', rec: false },
    { id: 'Clipchamp.Clipchamp', name: 'Clipchamp', rec: true },
    { id: 'Microsoft.OutlookForWindows', name: 'Neues Outlook', rec: false },
    { id: 'Microsoft.Copilot', name: 'Copilot App', rec: true },
    { id: 'Microsoft.QuickAssist', name: 'Schnellhilfe', rec: false },
    { id: 'Microsoft.MixedReality.Portal', name: 'Mixed Reality Portal', rec: true },
    { id: 'Microsoft.SkypeApp', name: 'Skype', rec: true },
    { id: 'Microsoft.Windows.DevHome', name: 'Dev Home', rec: true },
    { id: 'Microsoft.OneDriveSync', name: 'OneDrive Sync (Store)', rec: false },
    { id: 'Microsoft.Family', name: 'Family Safety', rec: true },
    { id: 'Microsoft.WindowsFamilySafety', name: 'Family (neu)', rec: true },
    /*  Ab hier aus FluentCleaner (Plugins/Apps/AppRules.ini, "Apps put there
        to advertise"). Die Apps der Werbepartner legt Windows ueber die
        Consumer Features als Platzhalter an; meist aeltere Builds. */
    { id: 'Microsoft.BingFinance', name: 'Finanzen (MSN)', rec: true },
    { id: 'Microsoft.BingSports', name: 'Sport (MSN)', rec: true },
    { id: 'Microsoft.Wallet', name: 'Wallet', rec: true },
    { id: 'Microsoft.Microsoft3DViewer', name: '3D-Viewer', rec: true },
    { id: 'Microsoft.MSPaint', name: 'Paint 3D', rec: true },
    { id: 'Microsoft.3DBuilder', name: '3D Builder', rec: true },
    { id: 'Microsoft.Office.OneNote', name: 'OneNote für Windows 10', rec: false },
    { id: 'SpotifyAB.SpotifyMusic', name: 'Spotify', rec: true },
    { id: 'Disney.37853FC22B2CE', name: 'Disney+', rec: true },
    { id: 'AmazonVideo.PrimeVideo', name: 'Prime Video', rec: true },
    { id: 'BytedancePte.Ltd.TikTok', name: 'TikTok', rec: true },
    { id: 'Facebook.Facebook', name: 'Facebook', rec: true },
    { id: 'Facebook.InstagramBeta', name: 'Instagram', rec: true },
    { id: 'king.com.CandyCrushSaga', name: 'Candy Crush Saga', rec: true },
    { id: 'king.com.CandyCrushSodaSaga', name: 'Candy Crush Soda Saga', rec: true }
  ];

  /* Paketmanager, die aus UniGetUI-Bundles kommen können */
  /*  Windows-Komponenten. Zwei Arten, die DISM unterschiedlich behandelt:

      kind 'feature'    – optionales Feature, Enable-WindowsOptionalFeature.
                          Steckt im Image, braucht in der Regel keinen Download.
      kind 'capability' – Feature on Demand, Add-WindowsCapability. Wird von
                          Windows Update nachgeladen, braucht also Netzwerk.

      pro     – nur Pro/Enterprise/Education, auf Home nicht vorhanden.
      vt      – braucht im BIOS/UEFI aktivierte Virtualisierung.
      reboot  – wird erst nach einem Neustart nutzbar.
      payload – Installationsdateien liegen nicht im Image (.NET 3.5).
      post    – wird nach dem Aktivieren ausgefuehrt.
      help    – Hilfeseite bei Microsoft; {loc} wird je nach Oberflaechensprache
                durch de-de bzw. en-us ersetzt.  */
  const FEATURES = [
    { id: 'Containers-DisposableClientVM', help: 'https://learn.microsoft.com/{loc}/windows/security/application-security/application-isolation/windows-sandbox/',
      kind: 'feature', cat: 'Virtualisierung',
      label: 'Windows Sandbox', pro: true, vt: true, reboot: true,
      desc: 'Wegwerf-Desktop zum gefahrlosen Testen; beim Schließen verfällt alles.' },
    { id: 'Microsoft-Hyper-V-All', help: 'https://learn.microsoft.com/{loc}/virtualization/hyper-v-on-windows/quick-start/enable-hyper-v',
      kind: 'feature', cat: 'Virtualisierung',
      label: 'Hyper-V (vollständig)', pro: true, vt: true, reboot: true,
      desc: 'Hypervisor, Verwaltungswerkzeuge und PowerShell-Modul.' },
    { id: 'VirtualMachinePlatform', help: 'https://learn.microsoft.com/{loc}/windows/wsl/install-manual',
      kind: 'feature', cat: 'Virtualisierung',
      label: 'Plattform für virtuelle Computer', vt: true, reboot: true,
      desc: 'Voraussetzung für WSL 2 und das Windows-Subsystem für Android.' },
    { id: 'HypervisorPlatform', help: 'https://learn.microsoft.com/{loc}/virtualization/api/hypervisor-platform/hypervisor-platform',
      kind: 'feature', cat: 'Virtualisierung',
      label: 'Windows-Hypervisor-Plattform', vt: true, reboot: true,
      desc: 'Lässt VirtualBox und VMware neben Hyper-V laufen.' },
    { id: 'Microsoft-Windows-Subsystem-Linux', help: 'https://learn.microsoft.com/{loc}/windows/wsl/install',
      kind: 'feature', cat: 'Virtualisierung',
      label: 'Windows-Subsystem für Linux (WSL)', reboot: true,
      desc: 'Nur der Unterbau. Eine Distribution kommt danach über „wsl --install“ oder winget dazu.' },
    { id: 'Containers', help: 'https://learn.microsoft.com/{loc}/virtualization/windowscontainers/about/',
      kind: 'feature', cat: 'Virtualisierung',
      label: 'Windows-Container', pro: true, reboot: true,
      desc: 'Containerunterstützung für Docker Desktop im Windows-Modus.' },

    { id: 'NetFx3', help: 'https://learn.microsoft.com/{loc}/dotnet/framework/install/dotnet-35-windows',
      kind: 'feature', cat: 'Laufzeiten',
      label: '.NET Framework 3.5 (inkl. 2.0 und 3.0)', payload: true,
      desc: 'Liegt nicht im Image. Der Generator sucht sources\\sxs auf allen Laufwerken und weicht sonst auf Windows Update aus.' },

    { id: 'TelnetClient', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/windows-commands/telnet',
      kind: 'feature', cat: 'Netzwerk', label: 'Telnet-Client',
      desc: 'Erreichbarkeit einzelner Ports prüfen.' },
    { id: 'TFTP', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/windows-commands/tftp',
      kind: 'feature', cat: 'Netzwerk', label: 'TFTP-Client' },
    { id: 'SimpleTCP', help: 'https://learn.microsoft.com/{loc}/troubleshoot/windows-server/networking/service-overview-and-network-port-requirements',
      kind: 'feature', cat: 'Netzwerk', label: 'Einfache TCP/IP-Dienste' },
    { id: 'WorkFolders-Client', help: 'https://learn.microsoft.com/{loc}/windows-server/storage/work-folders/work-folders-overview',
      kind: 'feature', cat: 'Netzwerk', label: 'Arbeitsordner', reboot: true },
    { id: 'IIS-WebServerRole', help: 'https://learn.microsoft.com/{loc}/iis/get-started/introduction-to-iis/iis-web-server-overview',
      kind: 'feature', cat: 'Netzwerk', label: 'Internetinformationsdienste (IIS)',
      desc: 'Webserverrolle mit den Standardkomponenten.' },

    { id: 'Client-ProjFS', help: 'https://learn.microsoft.com/{loc}/windows/win32/projfs/enabling-windows-projected-file-system',
      kind: 'feature', cat: 'Entwicklung',
      label: 'Projiziertes Dateisystem (ProjFS)', reboot: true,
      desc: 'Von VFS for Git und einigen Build-Werkzeugen vorausgesetzt.' },
    { id: 'DirectPlay', help: 'https://learn.microsoft.com/{loc}/windows-hardware/manufacture/desktop/enable-or-disable-windows-features-using-dism',
      kind: 'feature', cat: 'Sonstiges', label: 'DirectPlay (Legacykomponenten)',
      desc: 'Für ältere Spiele.' },
    { id: 'Printing-XPSServices-Features', help: 'https://learn.microsoft.com/{loc}/windows-hardware/manufacture/desktop/enable-or-disable-windows-features-using-dism',
      kind: 'feature', cat: 'Sonstiges', label: 'XPS-Druckdienste' },

    { id: 'OpenSSH.Server~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/openssh/openssh_install_firstuse',
      kind: 'capability', cat: 'Fernwartung',
      label: 'OpenSSH-Server', net: true,
      desc: 'Dienst wird auf „Automatisch“ gestellt und gestartet; Port 22 öffnet das Setup in der Firewall.',
      post: "Set-Service -Name sshd -StartupType Automatic -ErrorAction Stop\n    Start-Service -Name sshd -ErrorAction Stop" },
    { id: 'OpenSSH.Client~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/openssh/openssh_install_firstuse',
      kind: 'capability', cat: 'Fernwartung',
      label: 'OpenSSH-Client', net: true, desc: 'In aktuellen Windows-Fassungen meist schon vorhanden.' },

    { id: 'Rsat.ServerManager.Tools~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/install-remote-server-administration-tools',
      kind: 'capability', cat: 'RSAT',
      label: 'RSAT: Server-Manager', net: true },
    { id: 'Rsat.ActiveDirectory.DS-LDS.Tools~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/install-remote-server-administration-tools',
      kind: 'capability', cat: 'RSAT',
      label: 'RSAT: Active Directory', net: true,
      desc: 'Benutzer und Computer, AD-Standorte, das PowerShell-Modul ActiveDirectory.' },
    { id: 'Rsat.GroupPolicy.Management.Tools~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/install-remote-server-administration-tools',
      kind: 'capability', cat: 'RSAT',
      label: 'RSAT: Gruppenrichtlinienverwaltung', net: true },
    { id: 'Rsat.Dns.Tools~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/install-remote-server-administration-tools',
      kind: 'capability', cat: 'RSAT', label: 'RSAT: DNS', net: true },
    { id: 'Rsat.DHCP.Tools~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/install-remote-server-administration-tools',
      kind: 'capability', cat: 'RSAT', label: 'RSAT: DHCP', net: true },
    { id: 'Rsat.FileServices.Tools~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/install-remote-server-administration-tools',
      kind: 'capability', cat: 'RSAT',
      label: 'RSAT: Dateidienste', net: true },
    { id: 'Rsat.BitLocker.Recovery.Tools~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-server/administration/install-remote-server-administration-tools',
      kind: 'capability', cat: 'RSAT',
      label: 'RSAT: BitLocker-Wiederherstellung', net: true },

    { id: 'Print.Management.Console~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-hardware/manufacture/desktop/features-on-demand-non-language-fod',
      kind: 'capability', cat: 'Sonstiges',
      label: 'Druckverwaltung', net: true },
    { id: 'Media.WindowsMediaPlayer~~~~0.0.12.0', help: 'https://support.microsoft.com/{loc}/windows/windows-media-player-legacy-e8f84f54-cd64-865c-2e83-1d8ec121b5b8',
      kind: 'capability', cat: 'Sonstiges',
      label: 'Windows Media Player (alte Fassung)', net: true },
    { id: 'XPS.Viewer~~~~0.0.1.0', help: 'https://learn.microsoft.com/{loc}/windows-hardware/manufacture/desktop/features-on-demand-non-language-fod',
      kind: 'capability', cat: 'Sonstiges',
      label: 'XPS-Viewer', net: true }
  ];

  /*  Abschlussbereinigung: Handler der Windows-Datentraegerbereinigung unter
      HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\VolumeCaches.
      Jeder Handler raeumt selbst auf - dieselben, die Datentraegerbereinigung
      und Speicheroptimierung aufrufen. Auswahl nach Winsys.ini von
      FluentCleaner; Benutzerdaten (Papierkorb, Downloads, Miniaturansichten,
      Browser-Cache) bleiben bewusst draussen. id = Name des Handlers. */
  const CLEANUP = [
    { id: 'Temporary Setup Files', label: 'Temporäre Windows-Setup-Dateien', rec: true,
      desc: '$Windows.~BT und $Windows.~WS, Reste der Installation.' },
    { id: 'Temporary Files', label: 'Temporäre Dateien', rec: true,
      desc: 'Was länger als eine Woche in den Temp-Ordnern liegt.' },
    { id: 'Delivery Optimization Files', label: 'Übermittlungsoptimierung', rec: true,
      desc: 'Zwischenspeicher der Update-Downloads.' },
    { id: 'Update Cleanup', label: 'Windows Update-Bereinigung', rec: true,
      desc: 'Ersetzte Updates im Komponentenspeicher. Installierte Updates lassen sich danach nicht mehr deinstallieren. Kann einige Minuten dauern.' },
    { id: 'Upgrade Discarded Files', label: 'Beim Upgrade verworfene Dateien', rec: true },
    { id: 'Windows Error Reporting Files', label: 'Windows-Fehlerberichte', rec: true },
    { id: 'Old ChkDsk Files', label: 'Alte Chkdsk-Dateien', rec: true },
    { id: 'Windows Defender', label: 'Microsoft Defender: nicht mehr benötigte Dateien', rec: true,
      desc: 'Der Schutz selbst bleibt unberührt.' },
    { id: 'RetailDemo Offline Content', label: 'Inhalte des Vorführmodus (Retail Demo)', rec: true },
    { id: 'System error memory dump files', label: 'Speicherabbilder nach Systemfehlern', rec: true },
    { id: 'System error minidump files', label: 'Minidumps nach Systemfehlern', rec: true },
    { id: 'Setup Log Files', label: 'Setup-Protokolle von Windows', rec: false,
      desc: 'Nur nötig, um eine fehlgeschlagene Installation zu untersuchen.' },
    { id: 'Windows Upgrade Log Files', label: 'Protokolle früherer Windows-Upgrades', rec: false },
    { id: 'D3D Shader Cache', label: 'DirectX-Shader-Cache', rec: false,
      desc: 'Wird beim nächsten Spielstart neu aufgebaut.' },
    { id: 'Device Driver Packages', label: 'Ältere Treiberpakete', rec: false,
      desc: 'Ein Treiber lässt sich danach nicht mehr auf die Vorversion zurücksetzen.' },
    { id: 'Language Pack', label: 'Nicht verwendete Sprachressourcen', rec: false,
      desc: 'Eine später hinzugefügte Sprache wird dann neu heruntergeladen.' },
    { id: 'Windows ESD installation files', label: 'ESD-Installationsdateien („PC zurücksetzen“)', rec: false,
      desc: 'Danach lädt „Diesen PC zurücksetzen“ Windows aus dem Internet.' },
    { id: 'Previous Installations', label: 'Vorherige Windows-Installation (Windows.old)', rec: false,
      desc: 'Entsteht, wenn auf eine Partition mit altem Windows installiert wurde. Danach gibt es kein Zurück zur alten Fassung.' }
  ];

  const MANAGERS = {
    winget: {
      label: 'WinGet',
      cmd: 'winget',
      install: (p, o) => {
        const a = ['install', '--id', p.id, '--exact', '--silent',
          '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'];
        if (p.source) a.push('--source', p.source);
        /* Die msstore-Quelle kennt keine Versionen: --version liefe dort ins Leere. */
        if (o.pinVersions && p.version && /^[0-9]/.test(p.version) && !/^msstore$/i.test(p.source || '')) a.push('--version', p.version);
        if (o.machineScope) a.push('--scope', 'machine');
        if (p.args) a.push(p.args);
        return a.join(' ');
      }
    },
    chocolatey: { label: 'Chocolatey', cmd: 'choco', install: (p) => 'install ' + p.id + ' -y --no-progress' + (p.args ? ' ' + p.args : '') },
    scoop: { label: 'Scoop', cmd: 'scoop', install: (p) => 'install ' + p.id + (p.args ? ' ' + p.args : '') },
    npm: { label: 'npm', cmd: 'npm', install: (p) => 'install -g ' + p.id + (p.args ? ' ' + p.args : '') },
    pip: { label: 'pip', cmd: 'pip', install: (p) => 'install ' + p.id + (p.args ? ' ' + p.args : '') },
    cargo: { label: 'Cargo', cmd: 'cargo', install: (p) => 'install ' + p.id + (p.args ? ' ' + p.args : '') },
    dotnet: { label: '.NET Tool', cmd: 'dotnet', install: (p) => 'tool install --global ' + p.id + (p.args ? ' ' + p.args : '') },
    powershell: { label: 'PowerShell Gallery', cmd: 'powershell', install: (p) => p.id }
  };

  /*  Vorlagen fuer bekannte Setup-Dateien unter "Eigene Dateien": passt der
      Dateiname, werden Parameter und Phase vorbelegt. note erscheint in der
      Tabelle; Platzhalter gibt es keine (Sprache waehlt der Installer selbst). */
  const INSTALLERS = [
    { id: 'rightclicktools', name: 'Right-Click Tools (Les Ferch)', match: /^RightClickTools-Setup.*\.exe$/i,
      run: '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-', phase: 'firstlogon',
      url: 'https://github.com/LesFerch/RightClickTools',
      note: 'Inno Setup. Phase 2, damit Kontextmenü und Privileg-Aufgabe beim ersten Benutzer landen (als SYSTEM gibt es noch keinen). ' +
        'Still installiert gilt immer: Windows 11 – Kontextmenü-Handler (modern + klassisch), Privileg-Aufgabe an. ' +
        'Ohne Privileg-Aufgabe: unter Eigene Befehle → PowerShell (Phase 2) ' +
        '& \'C:\\Program Files\\RightClickTools\\RightClickTools.exe\' /TaskRemoveQuiet. ' +
        'Weitere Benutzer starten C:\\Program Files\\RightClickTools\\RightClickTools.msix selbst.' }
  ];

  /*  Installer-Typ am Dateianfang erkennen (erstes MB genuegt fuer die
      Kennungen der Installer-Baukaesten) und passende Standardschalter. */
  const INSTALLER_TYPES = [
    { name: 'Inno Setup', re: /Inno Setup Setup Data|<description>Inno Setup<\/description>/, run: '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-' },
    { name: 'NSIS', re: /Nullsoft Install System|NullsoftInst/, run: '/S' },
    { name: 'WiX Burn', re: /\.wixburn/, run: '/quiet /norestart' }
  ];

  global.Catalog = { TWEAKS, BLOAT, FEATURES, CLEANUP, MANAGERS, INSTALLERS, INSTALLER_TYPES };
})(window);
