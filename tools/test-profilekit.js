#!/usr/bin/env node
/*  Win-ProfileKit-Profile im Generator:

    1. Import: profile.json aus einem echten .pkprofile (samples/Beispiel.pkprofile,
       erzeugt mit .NET ZipFile) sowie aus Archiven von MiniZip - einmal mit
       deflate, einmal unkomprimiert (ohne CompressionStream) - und aus einem
       7z-Profil (samples/Beispiel-7z.pkprofile, wie "profilekit ... --7z":
       -t7z -mx9 -m0=lzma2 -ms=on, profile.json als letzter Eintrag).
    2. Erzeugung: Module in den richtigen Phasen, Dateien unter Install\ProfileKit,
       Hinweisdateien fuer fehlende Binaerdateien, Aufrufe von profilekit.exe,
       7-Zip\7z.exe neben profilekit.exe fuer 7z-Profile.

      node tools/test-profilekit.js  */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
let failures = 0;
function check(cond, msg) {
  if (cond) console.log('  ok   ' + msg);
  else { console.error('  FAIL ' + msg); failures++; }
}

function context(withCompression) {
  const ctx = { console, TextDecoder, TextEncoder, BigInt, Blob, Response, DecompressionStream };
  if (withCompression) ctx.CompressionStream = CompressionStream;
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['i18n.js', 'catalog.js', 'importers.js', 'templates.js', 'zip.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), ctx, { filename: f });
  }
  return ctx;
}

async function blobBytes(b) { return new Uint8Array(await b.arrayBuffer()); }

function state(ctx) {
  /* Zustand wie defaultState() in js/app.js */
  return {
    formatVersion: 1, meta: { name: 'Test' },
    paths: { installRoot: 'C:\\Install', zipRoot: 'oem' },
    options: { transcript: false, selfDelete: false, cleanupInstall: false, toastOnFinish: false,
      phase2Runner: 'task', finish: 'none', trigger: 'both', configSet: true, configSetMode: 'new' },
    unattend: { xml: null, name: '', info: null },
    apps: { enabled: false, phase: 'firstlogon', method: 'individual', retries: 2, packageTimeoutMin: 15,
      waitNetwork: true, sourceUpdate: true, bootstrap: true, pinVersions: false, machineScope: false, items: [] },
    office: { enabled: false, phase: 'firstlogon', setupSource: 'bundled', source: 'online', localFolder: 'Quelle', odtUrl: '', xml: '', checkInstalled: true },
    tweaks: { enabled: false, phase: 'setup', allUsers: true, selected: [], regFiles: [] },
    bloat: { enabled: false, phase: 'setup', provisioned: true, selected: [] },
    features: { enabled: false, phase: 'firstlogon', timeoutMin: 20, selected: [] },
    drivers: { enabled: false, phase: 'setup', timeoutMin: 10, items: [] },
    files: { items: [] },
    profiles: { enabled: true, phase1Windows: true, exe: null, exePresent: false, items: [] },
    custom: { cmdEnabled: false, cmd: '', psEnabled: false, psPhase: 'setup', ps: '' },
    iso: { noPrompt: false },
    answer: { enabled: false }
  };
}

(async () => {
  console.log('Import');
  const ctx = context(true);
  const sample = new Uint8Array(fs.readFileSync(path.join(root, 'samples', 'Beispiel.pkprofile')));
  const info = await ctx.Importers.parsePkProfile(sample);
  check(info.name === 'Beispiel', '.NET-Archiv: Name ' + info.name);
  check(info.sourceUser === 'max' && info.sourceMachine === 'REFERENZ-VM', 'Quelle ' + info.sourceUser + '@' + info.sourceMachine);
  check(info.modules.length === 4, info.modules.length + ' Module');
  check(info.modules.some((m) => m.id === '7zip' && m.wingetId === '7zip.7zip'), 'winget-ID von 7-Zip');
  check(info.modules.some((m) => m.id === 'windows.mouse' && !m.wingetId), 'Windows-Modul ohne winget-ID');
  check(info.format === 'zip', 'Format zip');

  const sample7z = new Uint8Array(fs.readFileSync(path.join(root, 'samples', 'Beispiel-7z.pkprofile')));
  const info7 = await ctx.Importers.parsePkProfile(sample7z);
  check(info7.format === '7z', '7z-Profil erkannt (Signatur, gleiche Endung)');
  check(info7.name === info.name && info7.sourceUser === info.sourceUser && JSON.stringify(info7.modules) === JSON.stringify(info.modules),
    '7z-Profil: dieselben Angaben wie das ZIP (' + info7.modules.length + ' Module)');

  for (const withCompression of [true, false]) {
    const c = context(withCompression);
    const manifest = '\uFEFF' + JSON.stringify({
      Name: 'Pascal', Source: { UserName: 'alt', Machine: 'PC1' },
      Modules: [{ Id: 'vlc', DisplayName: 'VLC', WingetId: 'VideoLAN.VLC', ContainsKeyfiles: true }]
    });
    const zip = await c.MiniZip.createZip([
      { path: 'modules/vlc/module.json', data: '{}' },
      { path: 'profile.json', data: manifest }
    ]);
    const parsed = await c.Importers.parsePkProfile(await blobBytes(zip));
    check(parsed.name === 'Pascal' && parsed.modules[0].wingetId === 'VideoLAN.VLC' && parsed.modules[0].keyfiles,
      'MiniZip ' + (withCompression ? 'deflate' : 'stored') + ': BOM und PascalCase gelesen');
  }

  let threw = false;
  try { await ctx.Importers.parsePkProfile(new TextEncoder().encode('kein zip')); } catch (e) { threw = true; }
  check(threw, 'kein ZIP wird abgewiesen');
  threw = false;
  try {
    const z = await ctx.MiniZip.createZip([{ path: 'andere.json', data: '{}' }]);
    await ctx.Importers.parsePkProfile(await blobBytes(z));
  } catch (e) { threw = /profile\.json/.test(e.message); }
  check(threw, 'ZIP ohne profile.json wird abgewiesen');

  console.log('Version der profilekit.exe');
  {
    /* MZ-Kopf + VS_VERSIONINFO-artiger String: Schlüssel UTF-16, Wert auf 32 Bit ausgerichtet */
    const enc = (t) => { const a = []; for (const ch of t) a.push(ch.charCodeAt(0), 0); return a; };
    const bytes = [0x4d, 0x5a]; while (bytes.length < 101) bytes.push(0);
    bytes.push(...enc('ProductVersion\0'));
    while (bytes.length % 4) bytes.push(0);
    bytes.push(...enc('1.2.0+70511238\0'));
    check(ctx.Importers.readExeVersion(new Uint8Array(bytes)) === '1.2.0', 'ProductVersion gelesen, Commit-Anhang entfernt');
    check(ctx.Importers.readExeVersion(new TextEncoder().encode('kein exe')) === null, 'keine EXE -> null');

    /* eigenstaendiger Single-File-Build: Versionsressource weit hinten (1.8.0: bei 10,6 MB) */
    const far = new Uint8Array(11 * 1024 * 1024);
    far[0] = 0x4d; far[1] = 0x5a;
    const res = [...enc('ProductVersion\0')];
    while ((10 * 1024 * 1024 + res.length) % 4) res.push(0);
    res.push(...enc('1.8.0+b5169f32\0'));
    far.set(res, 10 * 1024 * 1024);
    check(ctx.Importers.readExeVersion(far) === '1.8.0', 'Version auch jenseits von 8 MB gefunden');

    /* runtimeconfig.json im Bundle: includedFrameworks = eigenstaendig, framework = Light-Build */
    const exeWith = (json) => { const t = new TextEncoder().encode(json); const b = new Uint8Array(4096 + t.length); b[0] = 0x4d; b[1] = 0x5a; b.set(t, 4000); return b; };
    check(ctx.Importers.readExeRuntime(exeWith('{"runtimeOptions":{"tfm":"net11.0","includedFrameworks":[{"name":"Microsoft.NETCore.App"}]}}')) === 'self-contained',
      'self-contained erkannt (includedFrameworks)');
    check(ctx.Importers.readExeRuntime(exeWith('{\n  "runtimeOptions": {\n    "tfm": "net11.0",\n    "framework": {\n      "name": "Microsoft.NETCore.App"')) === 'framework',
      'Light-Build erkannt (framework)');
    check(ctx.Importers.readExeRuntime(exeWith('nur "Text" ohne Bundle')) === null, 'ohne runtimeconfig -> null');

    const cmp = ctx.Importers.compareVersions;
    check(cmp('1.8.0', '2.0.0') < 0 && cmp('2.0', '2.0.0') === 0 && cmp('2.0.1', '2.0.0') > 0 && cmp('10.0.0', '2.0.0') > 0,
      'Versionsvergleich 1.8.0 < 2.0.0 = 2.0 < 2.0.1 < 10.0.0');
  }

  console.log('Erzeugung');
  const st = state(ctx);
  st.profiles.exe = new Blob(['MZ']); st.profiles.exePresent = true;
  st.profiles.items = [
    { name: 'Beispiel', user: '', enabled: true, blob: new Blob([sample]), blobPresent: true, modules: info.modules },
    { name: 'Nur Apps', user: 'test2', enabled: true, blob: null, blobPresent: false, modules: [{ id: 'vlc', name: 'VLC', wingetId: 'VideoLAN.VLC' }] },
    { name: 'Aus', user: '', enabled: false, blob: null, blobPresent: false, modules: [{ id: 'windows.theme', name: 'Design', wingetId: '' }] }
  ];
  const files = ctx.Templates.build(st);
  const byPath = new Map(files.map((f) => [f.path, f]));
  const inst = '$OEM$/$1/Install/';

  check(byPath.has(inst + 'ProfileKit/profilekit.exe') && byPath.get(inst + 'ProfileKit/profilekit.exe').binary, 'profilekit.exe als Binaerdatei');
  check(byPath.has(inst + 'ProfileKit/Profiles/Beispiel.pkprofile'), 'Profil Beispiel.pkprofile');
  check(byPath.has(inst + 'ProfileKit/Profiles/Nur_Apps.pkprofile.FEHLT.txt'), 'Hinweisdatei fuer fehlendes Profil');
  check(![...byPath.keys()].some((p) => /Aus\.pkprofile/.test(p)), 'abgeschaltetes Profil fehlt im Paket');

  const install = byPath.get(inst + 'Install.ps1').data;
  const setupBlock = install.slice(install.indexOf('$setupSteps'), install.indexOf('$logonSteps'));
  const logonBlock = install.slice(install.indexOf('$logonSteps'), install.indexOf('$steps = '));
  check(/Restore-Profile-P1\.ps1/.test(setupBlock), 'Phase 1: Restore-Profile-P1.ps1');
  check(/Restore-Profile\.ps1/.test(logonBlock), 'Phase 2: Restore-Profile.ps1');

  const p1 = byPath.get(inst + 'Modules/Restore-Profile-P1.ps1').data;
  check(/'--default-user', '--only', 'windows\.\*'/.test(p1), 'Phase 1: Windows-Module ins Default-Profil');
  check(/File = 'Beispiel\.pkprofile'/.test(p1) && !/Nur_Apps/.test(p1), 'Phase 1: nur Profile mit Windows-Modulen');

  const p2 = byPath.get(inst + 'Modules/Restore-Profile.ps1').data;
  check(/File = 'Nur_Apps\.pkprofile'; User = 'test2'/.test(p2), 'Phase 2: fester Zielbenutzer');
  check(/File = 'Beispiel\.pkprofile'; User = ''/.test(p2), 'Phase 2: Benutzer der ersten Anmeldung');
  check(/Win32_ComputerSystem/.test(p2) && /-split '\\\\'/.test(p2), 'Phase 2: angemeldeten Benutzer ermitteln (Regex mit \\\\)');
  check(/'--no-backup'/.test(p2) && /\$code -eq 2/.test(p2), 'Phase 2: ohne Sicherung, Exitcode 2 = Warnung');

  check(![...byPath.keys()].some((p) => /ProfileKit\/7-Zip/.test(p)), 'nur ZIP-Profile: kein 7-Zip im Paket');

  /* 7z-Profil: das eigenstaendige 7-Zip des Edge-Moduls kommt als 7-Zip\7z.exe neben profilekit.exe */
  st.edge = { enabled: false, items: [], exe: new Blob(['MZ7zr']), exeName: '7zr.exe' };
  st.profiles.items[0].format = '7z';
  st.profiles.items[0].blob = new Blob([sample7z]);
  const files7 = new Map(ctx.Templates.build(st).map((f) => [f.path, f]));
  check(files7.has(inst + 'ProfileKit/7-Zip/7z.exe') && files7.get(inst + 'ProfileKit/7-Zip/7z.exe').binary,
    '7z-Profil: 7zr.exe als ProfileKit/7-Zip/7z.exe (auch bei abgeschaltetem Edge-Modul)');
  st.profiles.items[0].enabled = false;
  check(!ctx.Templates.build(st).some((f) => /ProfileKit\/7-Zip/.test(f.path)), '7z-Profil abgeschaltet: kein 7-Zip im Paket');
  st.profiles.items[0].enabled = true;
  st.edge.exe = null;
  check(!ctx.Templates.build(st).some((f) => /ProfileKit\/7-Zip/.test(f.path)), 'ohne gewaehltes 7zr.exe: kein 7-Zip im Paket');

  st.profiles.phase1Windows = false;
  check(!ctx.Templates.moduleList(st, 'setup').some((m) => /Restore-Profile/.test(m[0])), 'ohne Option keine Phase 1');
  st.profiles.enabled = false;
  check(!ctx.Templates.build(st).some((f) => /ProfileKit|Restore-Profile/.test(f.path)), 'Modul aus: nichts im Paket');

  if (failures) { console.error('test-profilekit: ' + failures + ' Fehler'); process.exit(1); }
  console.log('test-profilekit: alle Pruefungen bestanden.');
})().catch((e) => { console.error(e); process.exit(1); });
