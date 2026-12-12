#!/usr/bin/env node
/*  Erzeugt die Skripte des Generators ohne Browser - fuer die PowerShell-Tests
    in GitHub Actions (tools/test-powershell.ps1).

      node tools/emit-scripts.js <Zielordner>

    Je Profil ein Unterordner mit der Struktur wie im ZIP (nur Textdateien):
      voll     - alle Module aktiv, alle Tweaks/Bloatware/Komponenten/Bereinigungen, mehrere
                 Paketmanager, Office mit lokaler Quelle, Treiber mit
                 Modellfilter, eigene Dateien und Befehle, .reg-Werte,
                 Win-ProfileKit-Profile (Phase 1 und 2), Edge-Backups per
                 Verknuepfung
      edge     - Edge-Backups sofort in Phase 2 (fester und angemeldeter Benutzer)
      phase1   - Anwendungen (mit Offline-Cache), Office und Komponenten in
                 Phase 1, nur SetupComplete.cmd, RunOnce, Neustart am Ende
      cache    - nur Anwendungen mit Offline-Cache, ohne Netzwerk-Wartezeit
                 (Funktionstest mit einem vorbereiteten Cache)
      standard - Voreinstellungen der Oberflaeche
      regtest  - nur die .reg-Werte aus samples/Beispiel.reg (Funktionstest)

    Der Zustand entspricht defaultState() aus js/app.js; dort neue Felder
    hier nachziehen. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const out = process.argv[2];
if (!out) { console.error('Aufruf: node tools/emit-scripts.js <Zielordner>'); process.exit(2); }

const ctx = { console, TextDecoder, TextEncoder, BigInt, Blob };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['version.js', 'i18n.js', 'catalog.js', 'importers.js', 'templates.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), ctx, { filename: f });
}
const { Importers, Catalog, Templates } = ctx;

const OFFICE = [
  '<Configuration ID="test">',
  '  <Add OfficeClientEdition="64" Channel="Current">',
  '    <Product ID="O365ProPlusRetail"><Language ID="de-de" /></Product>',
  '  </Add>',
  '  <Display Level="None" AcceptEULA="TRUE" />',
  '</Configuration>'
].join('\n');

function base() {
  return {
    formatVersion: 1,
    meta: { name: 'Test' },
    paths: { installRoot: 'C:\\Install', zipRoot: 'both' },
    options: { transcript: true, selfDelete: false, cleanupInstall: false, toastOnFinish: false, report: true,
      phase2Runner: 'task', finish: 'none', trigger: 'both', configSet: true, configSetMode: 'new' },
    unattend: { xml: null, name: '', info: null },
    apps: { enabled: true, phase: 'firstlogon', method: 'individual', retries: 2, packageTimeoutMin: 15,
      waitNetwork: true, sourceUpdate: true, bootstrap: true, pinVersions: false, machineScope: false,
      cache: false, cacheFolder: '', cacheData: null, items: [] },
    office: { enabled: false, phase: 'firstlogon', setupSource: 'bundled', source: 'online', localFolder: 'Quelle',
      odtUrl: 'https://officecdn.microsoft.com/pr/wsus/setup.exe', xml: OFFICE, checkInstalled: true },
    tweaks: { enabled: true, phase: 'setup', allUsers: true,
      selected: ['fileExt', 'hiddenFiles', 'launchToThisPC', 'longPaths', 'taskbarSearch', 'clockSeconds'], regFiles: [] },
    bloat: { enabled: false, phase: 'setup', provisioned: true, selected: [] },
    cleanup: { enabled: false, timeoutMin: 30, selected: Catalog.CLEANUP.filter((c) => c.rec).map((c) => c.id) },
    features: { enabled: false, phase: 'firstlogon', timeoutMin: 20, selected: [] },
    drivers: { enabled: false, phase: 'setup', timeoutMin: 10, items: [] },
    files: { items: [] },
    profiles: { enabled: false, phase1Windows: true, exe: null, exePresent: false, items: [] },
    edge: { enabled: false, mode: 'shortcut', items: [] },
    custom: { cmdEnabled: true, cmd: '', psEnabled: true, psPhase: 'setup', ps: '' },
    iso: { noPrompt: false },
    answer: { enabled: false }
  };
}

function regFile() {
  const text = Importers.decodeRegBytes(fs.readFileSync(path.join(root, 'samples', 'Beispiel.reg')));
  const r = Importers.parseReg(text, 'Beispiel.reg');
  return { name: 'Beispiel.reg', enabled: true, entries: r.entries, warnings: r.warnings };
}

const pkgs = [
  { id: '7zip.7zip', name: '7-Zip', manager: 'winget' },
  { id: 'Mozilla.Firefox', name: 'Firefox', manager: 'winget', version: '120.0' },
  { id: 'notepadplusplus', name: 'Notepad++', manager: 'chocolatey' },
  { id: 'git', name: 'Git', manager: 'scoop' },
  { id: 'requests', name: 'requests', manager: 'pip' },
  /* Store-Paket aus UniGetUI 2027.1 (eigener Store-Manager): wird zu winget/msstore */
  { id: '9NBLGGH4NNS1', name: 'App Installer', manager: 'MicrosoftStore', source: 'Microsoft Store', version: '1.0' }
];

const profiles = {
  standard: base(),
  voll: (() => {
    const s = base();
    s.apps.items = pkgs.map((p) => Importers.mkPkg(p));
    s.apps.items[0].args = '--scope machine --override "/S /D=C:\\Programme\\7-Zip" --locale de-DE';
    s.apps.cache = true;
    s.office.enabled = true; s.office.source = 'local';
    /*  Alle Tweaks; von der Gruppe taskbarSearch gewinnt die zuletzt gewaehlte -
        "nur Symbol" steht deshalb am Ende (test-powershell.ps1 prueft den Wert 1). */
    s.tweaks.selected = Catalog.TWEAKS.map((t) => t.id).filter((id) => id !== 'taskbarSearch').concat('taskbarSearch');
    s.tweaks.regFiles = [regFile()];
    s.bloat.enabled = true; s.bloat.selected = Catalog.BLOAT.map((b) => b.id);
    s.cleanup.enabled = true; s.cleanup.selected = Catalog.CLEANUP.map((c) => c.id);
    s.features.enabled = true; s.features.selected = Catalog.FEATURES.map((f) => f.id);
    s.drivers.enabled = true;
    s.drivers.items = [
      { name: 'Chipsatz', dest: 'pnp', models: 'ThinkPad*;20XW', enabled: true, files: [] },
      { name: 'NVMe', dest: 'winpe', models: '', enabled: true, files: [] }
    ];
    s.files.items = [
      { name: 'setup.exe', target: 'setup.exe', run: '/S', phase: 'firstlogon', dest: 'files', enabled: true, blob: new Blob(['MZ']), blobPresent: true },
      { name: 'paket.msi', target: 'paket.msi', run: '/qn', phase: 'setup', dest: 'files', enabled: true, blob: new Blob(['x']), blobPresent: true }
    ];
    /* Win-ProfileKit: ein Profil fuer die erste Anmeldung, eines fuer einen festen Benutzer */
    s.profiles.enabled = true;
    s.profiles.exe = new Blob(['MZ']); s.profiles.exePresent = true;
    s.profiles.items = [
      { name: 'Dev', user: '', enabled: true, blob: new Blob(['PK']), blobPresent: true,
        modules: [{ id: '7zip', name: '7-Zip', wingetId: '7zip.7zip' }, { id: 'windows.mouse', name: 'Maus', wingetId: '' }] },
      { name: "Test O'Brien", user: 'test2', enabled: true, blob: null, blobPresent: false,
        modules: [{ id: 'vlc', name: 'VLC', wingetId: 'VideoLAN.VLC' }] }
    ];
    /* Edge-Backups: ein vorhandenes .7z und ein fehlendes .zip, Verknuepfung */
    s.edge.enabled = true;
    s.edge.exe = new Blob(['MZ']); s.edge.exeName = '7zr.exe';
    s.edge.items = [
      { name: 'EdgeBackup_PC1_Default_2026-07-10_083000.7z', profile: 'Default', user: '', enabled: true, blob: new Blob(['7z']), blobPresent: true,
        info: { format: '7z', created: '2026-07-10 08:30' } },
      { name: "EdgeBackup_PC1_Profile 1_2026-07-11_090000.zip", profile: "Profile 1", user: '', enabled: true, blob: null, blobPresent: false }
    ];
    s.custom.cmd = 'echo Hallo';
    s.custom.ps = "Write-Host 'Eigener Code mit Umlauten: äöü'";
    s.options.toastOnFinish = true; s.options.selfDelete = true;
    return s;
  })(),
  phase1: (() => {
    const s = base();
    s.apps.items = pkgs.slice(0, 2).map((p) => Importers.mkPkg(p));
    s.apps.phase = 'setup'; s.apps.cache = true;
    s.office.enabled = true; s.office.phase = 'setup';
    s.features.enabled = true; s.features.phase = 'setup'; s.features.selected = ['NetFx3', 'OpenSSH.Server~~~~0.0.1.0'];
    s.options.trigger = 'setupcomplete'; s.options.phase2Runner = 'runonce'; s.options.finish = 'reboot';
    return s;
  })(),
  edge: (() => {
    const s = base();
    s.tweaks.enabled = false;
    s.apps.enabled = false;
    s.edge.enabled = true; s.edge.mode = 'firstlogon';
    s.edge.items = [
      { name: 'EdgeBackup_PC1_Default_2026-07-10_083000.zip', profile: 'Default', user: '', enabled: true, blob: new Blob(['PK']), blobPresent: true },
      { name: "EdgeBackup_PC2_Default_2026-07-12_101500.zip", profile: 'Default', user: "O'Brien", enabled: true, blob: new Blob(['PK']), blobPresent: true }
    ];
    return s;
  })(),
  cache: (() => {
    const s = base();
    s.tweaks.enabled = false;
    s.apps.cache = true; s.apps.waitNetwork = false; s.apps.sourceUpdate = false; s.apps.bootstrap = false;
    s.apps.retries = 0;
    s.apps.items = [Importers.mkPkg({ id: 'OemTest.App', name: 'Testpaket', manager: 'winget' }),
      Importers.mkPkg({ id: 'OemTest.Zwei', name: 'Zweites Paket', manager: 'winget' })];
    return s;
  })(),
  regtest: (() => {
    const s = base();
    s.apps.enabled = false;
    s.tweaks.selected = [];
    s.tweaks.allUsers = false;
    s.tweaks.regFiles = [regFile()];
    return s;
  })()
};

let count = 0;
for (const [name, st] of Object.entries(profiles)) {
  const files = Templates.build(st);
  for (const f of files) {
    if (f.binary || typeof f.data !== 'string') continue;
    const p = path.join(out, name, ...f.path.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, f.data, 'utf8');
    count++;
  }
}
console.log('emit-scripts: ' + count + ' Dateien in ' + Object.keys(profiles).length + ' Profilen nach ' + out);
