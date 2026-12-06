#!/usr/bin/env node
/*  Edge-Profil-Backups (github.com/dmatrix68-boop/edge-profile-backup) im Generator:

    1. Import: Manifest und Inhalt aus samples/EdgeBackup_REFERENZ-VM_Default_...zip
       (Eintraege mit Backslash wie von Compress-Archive unter Windows
       PowerShell 5.1), aus einem MiniZip-Archiv ohne Manifest, aus
       samples/EdgeBackup_...7z (7-Zip mit den Schaltern von Backup-EdgeProfile.ps1:
       -m0=lzma2 -mx=9 -md=64m) - jede Datei byte-genau gegen das ZIP -,
       verschluesselte/unlesbare .7z nur ueber den Dateinamen, Ablehnung fremder Archive.
       Mit installiertem 7z zusaetzlich LZMA, unkomprimiert, ohne Header-Kompression,
       nicht solid und ein Manifest hinter mehreren MB Daten.
    2. Erzeugung: Modul nur in Phase 2, Archive und Skript unter Install\EdgeBackup,
       backups.json, Hinweisdateien fuer fehlende Archive, beide Modi.

      node tools/test-edgebackup.js  */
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

function context() {
  const ctx = { console, TextDecoder, TextEncoder, BigInt, Blob, Response, DecompressionStream, CompressionStream };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['i18n.js', 'catalog.js', 'importers.js', 'templates.js', 'zip.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), ctx, { filename: f });
  }
  return ctx;
}

function state() {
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
    profiles: { enabled: false, phase1Windows: true, exe: null, exePresent: false, items: [] },
    edge: { enabled: true, mode: 'shortcut', items: [] },
    custom: { cmdEnabled: false, cmd: '', psEnabled: false, psPhase: 'setup', ps: '' },
    iso: { noPrompt: false },
    answer: { enabled: false }
  };
}

(async () => {
  const ctx = context();
  const I = ctx.Importers;

  console.log('Dateinamen');
  check(I.isEdgeBackupName('EdgeBackup_PC1_Default_2026-07-10_083000.7z'), 'EdgeBackup_*.7z erkannt');
  check(I.isEdgeBackupName('EdgeBackup_PC1_Profile 1_2026-07-10_083000.zip'), 'Profilname mit Leerzeichen');
  check(!I.isEdgeBackupName('Backup.zip') && !I.isEdgeBackupName('EdgeBackup_PC1_Default.zip'), 'andere Archive nicht');
  const n = I.edgeBackupName('EdgeBackup_PC1_Profile 1_2026-07-10_083000.7z');
  check(n && n.computer === 'PC1' && n.profile === 'Profile 1' && n.created === '2026-07-10 08:30' && n.format === '7z',
    'Rechner, Profil, Zeitpunkt aus dem Namen');

  console.log('Import');
  const sampleName = 'EdgeBackup_REFERENZ-VM_Default_2026-07-10_083000.zip';
  const sample = new Blob([fs.readFileSync(path.join(root, 'samples', sampleName))]);
  const info = await I.parseEdgeBackup(sample, sampleName);
  check(info.format === 'zip' && info.manifest, 'ZIP mit Manifest');
  check(info.computer === 'REFERENZ-VM' && info.user === 'max' && info.profile === 'Default', 'Quelle ' + info.computer + '\\' + info.user + ', Profil ' + info.profile);
  check(info.edgeVersion === '138.0.3351.83', 'Edge-Version ' + info.edgeVersion);
  check(/^2026-07-10 \d\d:30$/.test(info.created), 'Zeitpunkt ' + info.created);
  check(info.itemCount === 5 && !info.extensions, info.itemCount + ' Dateien, ohne Extension-Pakete');

  /* Ohne Manifest, aber mit Profilordner und Extension-Paketen (MiniZip, deflate) */
  const zip = await ctx.MiniZip.createZip([
    { path: 'Profile 2/Preferences', data: '{}' },
    { path: 'Profile 2/Extensions/abc/1.0_0/manifest.json', data: '{}' }
  ]);
  const i2 = await I.parseEdgeBackup(zip, 'gesichert.zip');
  check(!i2.manifest && i2.profile === 'Profile 2' && i2.extensions && i2.itemCount === 2, 'ohne Manifest: Profilordner und Extension-Pakete');

  /* .7z wie von Backup-EdgeProfile.ps1 mit 7-Zip erzeugt */
  const sample7Name = sampleName.replace(/\.zip$/, '.7z');
  const sample7 = new Blob([fs.readFileSync(path.join(root, 'samples', sample7Name))]);
  const i7 = await I.parseEdgeBackup(sample7, sample7Name);
  check(i7.format === '7z' && i7.manifest && i7.readable, '.7z: Header (LZMA) und Manifest (LZMA2) gelesen');
  check(i7.computer === 'REFERENZ-VM' && i7.user === 'max' && i7.edgeVersion === '138.0.3351.83' && i7.itemCount === 5,
    '.7z: dieselben Angaben wie das ZIP');
  {
    const arc = await I.sevenZipIndex(sample7);
    const zip = await I.zipIndex(sample);
    let same = 0, all = 0;
    for (const e of zip.entries) {
      all++;
      const a = await arc.read(e.name);
      const b = await zip.read(e.name);
      if (a && b && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0) same++;
    }
    check(all === 6 && same === all, '.7z: ' + same + '/' + all + ' Dateien byte-genau wie im ZIP');
    check(arc.files.some((f) => f.dir && f.name === 'Default/Local Extension Settings'), '.7z: Ordner erkannt');
  }

  const s7 = new Blob([new Uint8Array([0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C, 0, 4]), 'x']);
  const i3 = await I.parseEdgeBackup(s7, 'EdgeBackup_PC9_Default_2026-01-02_030405.7z');
  check(i3.format === '7z' && !i3.readable && i3.computer === 'PC9' && i3.created === '2026-01-02 03:04', 'unlesbares .7z: Angaben aus dem Dateinamen');

  /* Mit 7z (CI: p7zip-full) weitere Varianten erzeugen und vollstaendig vergleichen */
  const sz = require('child_process').spawnSync('7z', ['i'], { encoding: 'utf8' });
  if (sz.status !== 0) console.log('  --   7z nicht installiert, weitere .7z-Varianten uebersprungen');
  else {
    const os = require('os');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oem-7z-'));
    const stage = path.join(tmp, 'stage');
    const put = (rel, data) => { fs.mkdirSync(path.dirname(path.join(stage, rel)), { recursive: true }); fs.writeFileSync(path.join(stage, rel), data); };
    put('backup-manifest.json', '\uFEFF' + JSON.stringify({ Computer: 'PC7', User: 'anna', Profile: 'Default', EdgeVersion: '139', ItemCount: 4, Folders: ['Extensions'] }));
    put('Default/Preferences', '{"a":1}');
    put('Default/Extensions/abc/1.0_0/manifest.json', '{}');
    let seed = 7;
    const rnd = Buffer.alloc(1500000); for (let i = 0; i < rnd.length; i++) { seed = (seed * 1103515245 + 12345) >>> 0; rnd[i] = seed >>> 24; }
    put('Default/IndexedDB/big.ldb', rnd);
    put('Default/Sessions/Session_1', 'abcdefgh '.repeat(150000));
    /*  smalldict/lzmasmall: Woerterbuch (64 KB) kleiner als die Ausgabe - das Fenster des
        Decoders laeuft um; mit mehreren Threads setzt LZMA2 zudem an jeder Blockgrenze
        das Woerterbuch zurueck (Positionen zaehlen dann ab dem Reset). */
    const variants = { lzma2: ['-m0=lzma2', '-mx=9'], lzma: ['-m0=lzma', '-mx=7'], copy: ['-mx=0'], nohc: ['-m0=lzma2', '-mhc=off'], nonsolid: ['-ms=off'],
      smalldict: ['-m0=lzma2', '-mx=9', '-md=64k', '-mmt=4'], lzmasmall: ['-m0=lzma', '-md=64k'] };
    for (const [v, args] of Object.entries(variants)) {
      const file = path.join(tmp, v + '.7z');
      const r = require('child_process').spawnSync('7z', ['a', '-t7z', ...args, '-bso0', '-bsp0', file, '*'], { cwd: stage });
      if (r.status !== 0) { check(false, '7z ' + v + ' erzeugt'); continue; }
      const blob = new Blob([fs.readFileSync(file)]);
      const inf = await I.parseEdgeBackup(blob, 'EdgeBackup_PC7_Default_2026-08-01_101500.7z');
      const arc = await I.sevenZipIndex(blob);
      let ok = 0;
      const want = arc.files.filter((f) => !f.dir);
      for (const f of want) {
        const got = await arc.read(f.name);
        if (Buffer.compare(Buffer.from(got), fs.readFileSync(path.join(stage, f.name))) === 0) ok++;
      }
      check(inf.manifest && inf.user === 'anna' && inf.extensions && ok === 5 && want.length === 5, '7z ' + v + ': Manifest und ' + ok + '/5 Dateien');
    }
    const enc = path.join(tmp, 'enc.7z');
    require('child_process').spawnSync('7z', ['a', '-t7z', '-pgeheim', '-mhe=on', '-bso0', '-bsp0', enc, '*'], { cwd: stage });
    const ie = await I.parseEdgeBackup(new Blob([fs.readFileSync(enc)]), 'EdgeBackup_PC7_Default_2026-08-01_101500.7z');
    check(!ie.readable && /verschluesselt/.test(ie.note || '') && ie.computer === 'PC7', 'verschluesseltes .7z: Hinweis, Angaben aus dem Dateinamen');
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const reject = async (blob, name) => { try { await I.parseEdgeBackup(blob, name); return false; } catch (e) { return true; } };
  check(await reject(new Blob(['PK\u0003\u0004 kaputt']), 'EdgeBackup_A_B_2026-01-01_000000.7z'), '.7z ohne Signatur abgelehnt');
  check(await reject(await ctx.MiniZip.createZip([{ path: 'readme.txt', data: 'x' }]), 'irgendwas.zip'), 'fremdes ZIP abgelehnt');
  check(await reject(new Blob(['x']), 'datei.rar'), 'andere Endung abgelehnt');

  console.log('Erzeugung (Verknuepfung)');
  const T = ctx.Templates;
  const st = state();
  st.edge.items = [
    { name: sampleName, profile: 'Default', user: '', enabled: true, blob: sample, blobPresent: true, info },
    { name: 'EdgeBackup_PC1_Profile 1_2026-07-11_090000.7z', profile: 'Profile 1', user: 'x', enabled: true, blob: null, blobPresent: false },
    { name: 'EdgeBackup_AUS_Default_2026-07-11_090000.zip', profile: '', user: '', enabled: false, blob: null, blobPresent: false }
  ];
  check(!T.moduleList(st, 'setup').some((m) => /EdgeBackup/.test(m[0])), 'nicht in Phase 1');
  check(T.moduleList(st, 'firstlogon').some((m) => m[0] === 'Restore-EdgeBackup.ps1'), 'Phase 2: Restore-EdgeBackup.ps1');

  let byPath = new Map(T.build(st).map((f) => [f.path, f]));
  const eb = '$OEM$/$1/Install/EdgeBackup/';
  check(byPath.has(eb + sampleName) && byPath.get(eb + sampleName).binary, 'Archiv als Binaerdatei');
  check(byPath.has(eb + 'EdgeBackup_PC1_Profile 1_2026-07-11_090000.7z.FEHLT.txt'), 'Hinweisdatei fuer fehlendes Archiv');
  check(![...byPath.keys()].some((p) => /AUS_Default/.test(p)), 'abgeschaltetes Backup fehlt im Paket');
  const helper = byPath.get(eb + 'Restore-EdgeProfile.ps1');
  check(helper && helper.data.charCodeAt(0) === 0xFEFF, 'Restore-EdgeProfile.ps1 mit BOM');
  check(/Expand-Archive/.test(helper.data) && /Get-SevenZip/.test(helper.data) && /EdgeRestore_Safety_/.test(helper.data),
    'Skript: ZIP, 7-Zip, Sicherheitskopie');
  check(/'7-Zip\\7z\.exe'/.test(helper.data) && /\$\{env:ProgramFiles\(x86\)\}/.test(helper.data), 'Skript: Pfade mit einfachem Backslash');
  check(/\[string\]\$SevenZipPath/.test(helper.data) && /@\('7za\.exe', '7zr\.exe', '7z\.exe'\)/.test(helper.data), 'Skript: -SevenZipPath und 7-Zip neben dem Skript');
  check(![...byPath.keys()].some((p) => /EdgeBackup\/7z[ar]\.exe$/.test(p)), 'ohne Auswahl kein 7-Zip im Paket');
  const idx = JSON.parse(byPath.get(eb + 'backups.json').data);
  check(idx.length === 2 && idx[0].File === sampleName && idx[1].Profile === 'Profile 1', 'backups.json mit Zielprofilen');
  const mod = byPath.get('$OEM$/$1/Install/Modules/Restore-EdgeBackup.ps1').data;
  check(/CreateShortcut/.test(mod) && /CommonDesktopDirectory/.test(mod) && /OEM-Setup\\EdgeBackup/.test(mod), 'Verknuepfung auf dem oeffentlichen Desktop, Kopie nach ProgramData');
  check(!/-ProfileName/.test(mod), 'kein sofortiges Zurueckspielen');
  check(/\[switch\]\$SkipExtensionPackages/.test(helper.data) && /-ieq 'Extensions'/.test(helper.data), 'Skript: -SkipExtensionPackages laesst den Ordner Extensions aus');

  st.edge.exe = new Blob(['MZ']); st.edge.exeName = '7za.exe';
  byPath = new Map(T.build(st).map((f) => [f.path, f]));
  check(byPath.has(eb + '7za.exe') && byPath.get(eb + '7za.exe').binary, 'mitgeliefertes 7za.exe neben dem Skript');
  check(/'7za\.exe', '7zr\.exe'\)/.test(byPath.get('$OEM$/$1/Install/Modules/Restore-EdgeBackup.ps1').data), 'Verknuepfung: 7-Zip wird mit nach ProgramData kopiert');
  st.edge.exe = null; st.edge.exeName = '';

  console.log('Erzeugung (sofort in Phase 2)');
  st.edge.mode = 'firstlogon';
  byPath = new Map(T.build(st).map((f) => [f.path, f]));
  const mod2 = byPath.get('$OEM$/$1/Install/Modules/Restore-EdgeBackup.ps1').data;
  check(/-ProfileName \$b\.Profile -LocalAppData \$lad -SkipExtensionPackages -Force -NoPause/.test(mod2), 'Aufruf mit -SkipExtensionPackages -Force -NoPause');
  check(/File = 'EdgeBackup_PC1_Profile 1_2026-07-11_090000\.7z'; Profile = 'Profile 1'; User = 'x'/.test(mod2), 'fester Zielbenutzer');
  check(/ProfileList/.test(mod2) && /-split '\\\\'/.test(mod2), 'Profilpfad ueber ProfileList, angemeldeter Benutzer');
  check(!/CreateShortcut/.test(mod2), 'keine Verknuepfung');

  st.edge.enabled = false;
  check(!T.build(st).some((f) => /EdgeBackup/.test(f.path)), 'Modul aus: nichts im Paket');

  if (failures) { console.error('test-edgebackup: ' + failures + ' Fehler'); process.exit(1); }
  console.log('test-edgebackup: alle Pruefungen bestanden.');
})().catch((e) => { console.error(e); process.exit(1); });
