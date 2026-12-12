/* OEM Script Generator – Oberfläche, Zustand, Import und Export */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const T = (de) => I18n.term(de);
  const F = function () { return I18n.fmt.apply(null, arguments); };
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const OFFICE_TEMPLATE = [
    '<Configuration ID="oem-script-generator">',
    '  <Add OfficeClientEdition="64" Channel="Current">',
    '    <Product ID="O365ProPlusRetail">',
    '      <Language ID="de-de" />',
    '      <ExcludeApp ID="Groove" />',
    '      <ExcludeApp ID="Lync" />',
    '    </Product>',
    '  </Add>',
    '  <Updates Enabled="TRUE" />',
    '  <RemoveMSI />',
    '  <Display Level="None" AcceptEULA="TRUE" />',
    '  <Property Name="AUTOACTIVATE" Value="1" />',
    '</Configuration>'
  ].join('\n');

  function defaultState() {
    return {
      formatVersion: 1,
      meta: { name: 'MusterPC' },
      paths: { installRoot: 'C:\\Install', zipRoot: 'both' },
      options: {
        transcript: true, selfDelete: false, cleanupInstall: false,
        toastOnFinish: false, report: true, phase2Runner: 'task', finish: 'none', trigger: 'both', configSet: true,
        configSetMode: 'new'
      },
      unattend: { xml: null, name: '', info: null },
      apps: {
        enabled: true, phase: 'firstlogon', method: 'individual', retries: 2, packageTimeoutMin: 15,
        waitNetwork: true, sourceUpdate: true, bootstrap: true,
        pinVersions: false, machineScope: false, items: [],
        /* Offline-Cache: cacheData (eingelesener Ordner) nur im Browser, nicht in der Projektdatei */
        cache: false, cacheFolder: '', cacheData: null
      },
      office: {
        enabled: false, phase: 'firstlogon', setupSource: 'bundled',
        source: 'online', localFolder: 'Quelle',
        /* eingelesene Office-Quelle (nur im Browser, nicht in der Projektdatei) */
        sourceData: null,
        odtUrl: 'https://officecdn.microsoft.com/pr/wsus/setup.exe',
        xml: OFFICE_TEMPLATE, checkInstalled: true
      },
      tweaks: {
        enabled: true, phase: 'setup', allUsers: true,
        selected: ['fileExt', 'hiddenFiles', 'launchToThisPC', 'longPaths', 'taskbarSearch', 'clockSeconds'],
        regFiles: []
      },
      bloat: { enabled: false, phase: 'setup', provisioned: true, selected: [] },
      /* Abschlussbereinigung (cleanmgr /sagerun) am Ende von Phase 2 */
      cleanup: { enabled: false, timeoutMin: 30, selected: Catalog.CLEANUP.filter((c) => c.rec).map((c) => c.id) },
      features: { enabled: false, phase: 'firstlogon', timeoutMin: 20, selected: [] },
      drivers: { enabled: false, phase: 'setup', timeoutMin: 10, items: [] },
      files: { items: [] },
      /* Win-ProfileKit: profilekit.exe und .pkprofile-Dateien (nur im ZIP, nicht in der Projektdatei) */
      profiles: { enabled: false, phase1Windows: true, exe: null, exePresent: false, exeSrc: null, items: [] },
      /* Edge-Profil-Backups (edge-profile-backup): Archive nur im ZIP, nicht in der Projektdatei */
      edge: { enabled: false, mode: 'shortcut', exe: null, exeName: '', items: [] },
      custom: { cmdEnabled: true, cmd: '', psEnabled: true, psPhase: 'setup', ps: '' },
      iso: { noPrompt: false },
      /* Antwortdatei-Designer (js/ug, Port des Schneegans-Generators) */
      answer: answerDefaults()
    };
  }

  let state = defaultState();
  let previewFiles = [];
  let previewActive = null;

  /* ---------------- Infrastruktur ---------------- */

  function toast(msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 250); }, 4200);
  }

  function logImport(msg, kind) {
    const ul = $('#importLog');
    const first = ul.querySelector('.muted');
    if (first) first.remove();
    const li = document.createElement('li');
    li.className = kind || 'ok';
    li.textContent = msg;
    ul.insertBefore(li, ul.firstChild);
  }

  function get(path) { return path.split('.').reduce((o, k) => (o || {})[k], state); }
  function set(path, value) {
    const parts = path.split('.');
    const last = parts.pop();
    parts.reduce((o, k) => o[k], state)[last] = value;
  }

  /* Zwei-Wege-Bindung für einfache Felder */
  /* Designer-Konfiguration plus Felder, die nur die Oberflaeche braucht:
     Hintergrund/Sperrbildschirm unterscheiden "Bild" (eingebettet) und
     "eigenes Skript"; derivePictures() setzt daraus mode/script fuer den Port. */
  function answerDefaults() {
    const a = Object.assign({ enabled: false }, window.UG ? UG.defaultConfig() : {});
    if (a.wallpaper) Object.assign(a.wallpaper, { ui: 'default', imageScript: '', imageName: '', imageSize: 0, customScript: '' });
    if (a.lockScreen) Object.assign(a.lockScreen, { ui: 'default', imageScript: '', imageName: '', imageSize: 0, customScript: '' });
    return a;
  }
  function derivePictures() {
    for (const [key, solid] of [['wallpaper', true], ['lockScreen', false]]) {
      const o = state.answer[key];
      if (!o) continue;
      const ui = o.ui || 'default';
      if (ui === 'solid' && solid) { o.mode = 'solid'; o.script = ''; }
      else if (ui === 'image' && o.imageScript) { o.mode = 'script'; o.script = o.imageScript; }
      else if (ui === 'script') { o.mode = 'script'; o.script = o.customScript || ''; }
      else { o.mode = 'default'; o.script = ''; }
    }
  }
  async function loadPicture(key, file) {
    const o = state.answer[key];
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    const kb = Math.max(1, Math.round(bytes.length / 1024));
    o.imageName = file.name;
    o.imageSize = bytes.length;
    o.imageScript = '# Bild: ' + file.name.replace(/[\r\n]/g, ' ') + ' (' + kb + ' KB)\n' +
      "return ,[System.Convert]::FromBase64String('" + btoa(bin) + "');";
    if (bytes.length > 2 * 1024 * 1024) {
      toast(F('{0} ist {1} MB groß – die Antwortdatei wächst um rund {2} MB. Besser vorher verkleinern.',
        file.name, (bytes.length / 1048576).toFixed(1), (bytes.length * 4 / 3 / 1048576).toFixed(1)), 'warn');
    }
    renderAnswer(); refresh();
  }

  const BINDINGS = [
    ['projectName', 'meta.name', 'text'],
    ['appsEnabled', 'apps.enabled', 'bool'],
    ['appsPhase', 'apps.phase', 'text'],
    ['appsMethod', 'apps.method', 'text'],
    ['appsRetries', 'apps.retries', 'num'],
    ['appsPackageTimeout', 'apps.packageTimeoutMin', 'num'],
    ['appsWaitNetwork', 'apps.waitNetwork', 'bool'],
    ['appsSourceUpdate', 'apps.sourceUpdate', 'bool'],
    ['appsBootstrap', 'apps.bootstrap', 'bool'],
    ['appsPinVersions', 'apps.pinVersions', 'bool'],
    ['appsMachineScope', 'apps.machineScope', 'bool'],
    ['appsCache', 'apps.cache', 'bool'],
    ['officeEnabled', 'office.enabled', 'bool'],
    ['officePhase', 'office.phase', 'text'],
    ['officeSetupSource', 'office.setupSource', 'text'],
    ['officeSource', 'office.source', 'text'],
    ['officeLocalFolder', 'office.localFolder', 'text'],
    ['officeOdtUrl', 'office.odtUrl', 'text'],
    ['officeCheckInstalled', 'office.checkInstalled', 'bool'],
    ['officeXml', 'office.xml', 'text'],
    ['tweaksEnabled', 'tweaks.enabled', 'bool'],
    ['tweaksPhase', 'tweaks.phase', 'text'],
    ['tweaksAllUsers', 'tweaks.allUsers', 'bool'],
    ['bloatEnabled', 'bloat.enabled', 'bool'],
    ['bloatPhase', 'bloat.phase', 'text'],
    ['bloatProvisioned', 'bloat.provisioned', 'bool'],
    ['cleanupEnabled', 'cleanup.enabled', 'bool'],
    ['cleanupTimeout', 'cleanup.timeoutMin', 'num'],
    ['featuresEnabled', 'features.enabled', 'bool'],
    ['featuresPhase', 'features.phase', 'text'],
    ['featuresTimeout', 'features.timeoutMin', 'num'],
    ['driversEnabled', 'drivers.enabled', 'bool'],
    ['driversPhase', 'drivers.phase', 'text'],
    ['driversTimeout', 'drivers.timeoutMin', 'num'],
    ['profilesEnabled', 'profiles.enabled', 'bool'],
    ['profilesPhase1Windows', 'profiles.phase1Windows', 'bool'],
    ['edgeEnabled', 'edge.enabled', 'bool'],
    ['edgeMode', 'edge.mode', 'text'],
    ['customCmdEnabled', 'custom.cmdEnabled', 'bool'],
    ['customCmd', 'custom.cmd', 'text'],
    ['customPsEnabled', 'custom.psEnabled', 'bool'],
    ['customPsPhase', 'custom.psPhase', 'text'],
    ['customPs', 'custom.ps', 'text'],
    ['setInstallRoot', 'paths.installRoot', 'text'],
    ['setZipRoot', 'paths.zipRoot', 'text'],
    ['setTrigger', 'options.trigger', 'text'],
    ['setPhase2Runner', 'options.phase2Runner', 'text'],
    ['setFinish', 'options.finish', 'text'],
    ['setTranscript', 'options.transcript', 'bool'],
    ['setSelfDelete', 'options.selfDelete', 'bool'],
    ['setKeepInstall', 'options.cleanupInstall', 'bool'],
    ['setToastOnFinish', 'options.toastOnFinish', 'bool'],
    ['setReport', 'options.report', 'bool'],
    ['setConfigSetMode', 'options.configSetMode', 'text'],
    ['isoNoPrompt', 'iso.noPrompt', 'bool'],
    ['answerEnabled', 'answer.enabled', 'bool'],
    ['ansLangMode', 'answer.language.mode', 'text'],
    ['ansImageLang', 'answer.language.image', 'text'],
    ['ansGeo', 'answer.language.geo', 'text'],
    ['ansTzMode', 'answer.timeZone.mode', 'text'],
    ['ansTz', 'answer.timeZone.id', 'text'],
    ['ansEditionMode', 'answer.edition.mode', 'text'],
    ['ansEdition', 'answer.edition.edition', 'text'],
    ['ansKey', 'answer.edition.key', 'text'],
    ['ansActivationKey', 'answer.activationKey', 'text'],
    ['ansBypassReq', 'answer.bypassRequirements', 'bool'],
    ['ansBypassNet', 'answer.bypassNetwork', 'bool'],
    ['ansNarrator', 'answer.useNarrator', 'bool'],
    ['ansCnMode', 'answer.computerName.mode', 'text'],
    ['ansCnName', 'answer.computerName.name', 'text'],
    ['ansExpress', 'answer.expressSettings', 'text'],
    ['ansWifi', 'answer.wifi.mode', 'text'],
    ['ansLockMode', 'answer.lockout.mode', 'text'],
    ['ansLockThreshold', 'answer.lockout.threshold', 'num'],
    ['ansLockDuration', 'answer.lockout.duration', 'num'],
    ['ansLockWindow', 'answer.lockout.window', 'num'],
    ['ansPwMode', 'answer.passwordExpiration.mode', 'text'],
    ['ansPwAge', 'answer.passwordExpiration.maxAge', 'num'],
    ['ansHidePs', 'answer.hidePowerShellWindows', 'bool'],
    ['ansKeepFiles', 'answer.keepSensitiveFiles', 'bool'],
    ['ansAccMode', 'answer.account.mode', 'text'],
    ['ansAutoLogon', 'answer.account.autoLogon', 'text'],
    ['ansBuiltinPw', 'answer.account.builtinPassword', 'text'],
    ['ansObscure', 'answer.account.obscure', 'bool'],
    ['ansPeMode', 'answer.pe.mode', 'text'],
    ['ansPeScript', 'answer.pe.script', 'text'],
    ['ansPartMode', 'answer.pe.partition.mode', 'text'],
    ['ansPartLayout', 'answer.pe.partition.layout', 'text'],
    ['ansPartRecovery', 'answer.pe.partition.recovery', 'text'],
    ['ansPartSystem', 'answer.pe.partition.systemSize', 'num'],
    ['ansPartRecoverySize', 'answer.pe.partition.recoverySize', 'num'],
    ['ansPartCustom', 'answer.pe.partition.customScript', 'text'],
    ['ansTargetMode', 'answer.pe.partition.target.mode', 'text'],
    ['ansTargetIndex', 'answer.pe.partition.target.index', 'numnull'],
    ['ansTargetIndexGen', 'answer.pe.partition.target.index', 'numnull'],
    ['ansTargetMin', 'answer.pe.partition.target.minSizeGiB', 'numnull'],
    ['ansTargetMax', 'answer.pe.partition.target.maxSizeGiB', 'numnull'],
    ['ansTargetEmpty', 'answer.pe.partition.target.assertNoPartitions', 'bool'],
    ['ansTargetIface', 'answer.pe.partition.target.assertInterfaceType', 'bool'],
    ['ansTargetMedia', 'answer.pe.partition.target.assertMediaType', 'bool'],
    ['ansTargetScript', 'answer.pe.partition.target.script', 'text'],
    ['ansInstMode', 'answer.pe.installFrom.mode', 'text'],
    ['ansInstEdition', 'answer.pe.installFrom.edition', 'text'],
    ['ansInstIndex', 'answer.pe.installFrom.index', 'num'],
    ['ansInstName', 'answer.pe.installFrom.name', 'text'],
    ['ansPagingMode', 'answer.pe.pagingFile.mode', 'text'],
    ['ansPagingInitial', 'answer.pe.pagingFile.initialSizeMiB', 'num'],
    ['ansPagingMax', 'answer.pe.pagingFile.maxSizeMiB', 'num'],
    ['ansPeDefender', 'answer.pe.disableDefender', 'bool'],
    ['ansPe83', 'answer.pe.disable8Dot3Names', 'bool'],
    ['ansPeCompact', 'answer.pe.compactOs', 'bool'],
    ['ansPeSkipCheck', 'answer.pe.skipIntegrityCheck', 'bool'],
    ['ansPePauseFormat', 'answer.pe.pauseBeforeFormatting', 'bool'],
    ['ansPePauseReboot', 'answer.pe.pauseBeforeReboot', 'bool'],
    ['ansColMode', 'answer.colors.mode', 'text'],
    ['ansColSystem', 'answer.colors.systemTheme', 'text'],
    ['ansColApps', 'answer.colors.appsTheme', 'text'],
    ['ansColAccent', 'answer.colors.accentColor', 'text'],
    ['ansColOnStart', 'answer.colors.accentOnStart', 'bool'],
    ['ansColOnBorders', 'answer.colors.accentOnBorders', 'bool'],
    ['ansColTransparency', 'answer.colors.transparency', 'bool'],
    ['ansLockKeysMode', 'answer.lockKeys.mode', 'text'],
    ['ansCapsInit', 'answer.lockKeys.capsLock.initial', 'text'],
    ['ansCapsBeh', 'answer.lockKeys.capsLock.behavior', 'text'],
    ['ansNumInit', 'answer.lockKeys.numLock.initial', 'text'],
    ['ansNumBeh', 'answer.lockKeys.numLock.behavior', 'text'],
    ['ansScrollInit', 'answer.lockKeys.scrollLock.initial', 'text'],
    ['ansScrollBeh', 'answer.lockKeys.scrollLock.behavior', 'text'],
    ['ansFxMode', 'answer.effects.mode', 'text'],
    ['ansIconsMode', 'answer.desktopIcons.mode', 'text'],
    ['ansDeleteEdge', 'answer.deleteEdgeDesktopIcon', 'bool'],
    ['ansFoldersMode', 'answer.startFolders.mode', 'text'],
    ['ansAlMode', 'answer.appLocker.mode', 'text'],
    ['ansWpUi', 'answer.wallpaper.ui', 'text'],
    ['ansWpColor', 'answer.wallpaper.color', 'text'],
    ['ansWpScript', 'answer.wallpaper.customScript', 'text'],
    ['ansLsUi', 'answer.lockScreen.ui', 'text'],
    ['ansLsScript', 'answer.lockScreen.customScript', 'text'],
    ['ansVmVbox', 'answer.vmTools.virtualBox', 'bool'],
    ['ansVmVmware', 'answer.vmTools.vmware', 'bool'],
    ['ansVmVirtio', 'answer.vmTools.virtIo', 'bool'],
    ['ansVmParallels', 'answer.vmTools.parallels', 'bool'],
    ['ansWifiName', 'answer.wifi.name', 'text'],
    ['ansWifiAuth', 'answer.wifi.authentication', 'text'],
    ['ansWifiPw', 'answer.wifi.password', 'text'],
    ['ansWifiAuto', 'answer.wifi.connectAutomatically', 'bool'],
    ['ansWifiHidden', 'answer.wifi.nonBroadcast', 'bool'],
    ['ansWifiXml', 'answer.wifi.xml', 'text'],
    ['ansAlXml', 'answer.appLocker.policyXml', 'text']
  ];

  function bindAll() {
    for (const [id, path, type] of BINDINGS) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.addEventListener(type === 'bool' ? 'change' : 'input', () => {
        set(path, type === 'bool' ? el.checked : type === 'num' ? parseInt(el.value, 10) || 0
          : type === 'numnull' ? (el.value.trim() === '' ? null : (parseInt(el.value, 10) || 0)) : el.value);
        if (id === 'setConfigSetMode') applyConfigSetMode();
        if (id === 'ansTargetIndex' || id === 'ansTargetIndexGen') {
          const v = get(path);
          $(id === 'ansTargetIndex' ? '#ansTargetIndexGen' : '#ansTargetIndex').value = v === null || v === undefined ? '' : v;
        }
        if (id === 'answerEnabled' || id.startsWith('ans')) renderAnswer();
        if (id === 'officeXml') renderOfficeSummary();
        if (id === 'tweaksPhase') renderTweaks();
        if (id === 'appsCache' || id === 'appsMethod' || id === 'appsPinVersions' || id === 'appsMachineScope') renderApps();
        if (id === 'featuresPhase') renderFeatureHints();
        if ((id === 'setConfigSetMode' || id === 'setTrigger') && configSetActive() && state.paths.zipRoot === 'sources') {
          state.paths.zipRoot = 'both';
          syncInputs();
          toast(T('UseConfigurationSet=true: Setup sucht $OEM$ im Wurzelverzeichnis – Ablage auf „beide Orte“ gestellt.'), 'warn');
        }
        if (id === 'setConfigSetMode' || id === 'setTrigger' || id === 'setZipRoot') { renderUnattend(); renderIsoSource(); }
        refresh();
      });
    }
  }

  function syncInputs() {
    for (const [id, path, type] of BINDINGS) {
      const el = document.getElementById(id);
      if (!el) continue;
      const v = get(path);
      if (type === 'bool') el.checked = !!v; else el.value = v === undefined || v === null ? '' : v;
    }
  }

  /* ---------------- Navigation ---------------- */

  function setView(name) {
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
    if (name === 'preview') renderPreview();
    if (name === 'overview') renderOverview();
    if (name === 'edge') renderEdge();
  }

  /* ---------------- Anwendungen ---------------- */

  /*  Spaltensortierung. Sie ordnet nur die Anzeige; state.apps.items behaelt
      seine Reihenfolge, denn in dieser Reihenfolge wird installiert. Ein
      dritter Klick auf dieselbe Spalte schaltet die Sortierung wieder aus. */
  let appsSort = { key: null, dir: 1 };
  const appsCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

  function appsSortValue(p, key) {
    if (key === 'manager') return (Catalog.MANAGERS[p.manager] || {}).label || p.manager || '';
    return p[key] || '';
  }

  function sortApps(list) {
    if (!appsSort.key) return list;
    const key = appsSort.key;
    return list.slice().sort((a, b) => {
      const va = appsSortValue(a, key), vb = appsSortValue(b, key);
      if (!va !== !vb) return va ? -1 : 1;          /* leere Werte immer ans Ende */
      return appsCollator.compare(va, vb) * appsSort.dir;
    });
  }

  function toggleAppsSort(key) {
    if (appsSort.key !== key) appsSort = { key, dir: 1 };
    else if (appsSort.dir === 1) appsSort.dir = -1;
    else appsSort = { key: null, dir: 1 };
    $$('#appsTable th.sortable').forEach((th) => {
      const on = th.dataset.sort === appsSort.key;
      th.classList.toggle('sort-asc', on && appsSort.dir === 1);
      th.classList.toggle('sort-desc', on && appsSort.dir === -1);
      th.setAttribute('aria-sort', on ? (appsSort.dir === 1 ? 'ascending' : 'descending') : 'none');
    });
    renderApps();
  }

  function renderApps() {
    const tbody = $('#appsTable tbody');
    const filter = ($('#appsFilter').value || '').toLowerCase();
    tbody.innerHTML = '';

    const list = sortApps(state.apps.items.filter((p) =>
      !filter || (p.name + ' ' + p.id + ' ' + p.manager).toLowerCase().includes(filter)));

    if (!list.length) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="7" class="muted" style="padding:18px;text-align:center">' +
        (state.apps.items.length ? T('Keine Treffer.') : T('Noch keine Pakete – UniGetUI-Bundle importieren oder Paket hinzufügen.')) + '</td>';
      tbody.appendChild(tr);
    }

    for (const p of list) {
      const tr = document.createElement('tr');
      tr.className = p.enabled ? '' : 'off';

      const cbTd = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = p.enabled;
      cb.addEventListener('change', () => { p.enabled = cb.checked; tr.className = p.enabled ? '' : 'off'; refresh(); });
      cbTd.appendChild(cb);
      tr.appendChild(cbTd);

      const mkInput = (value, onChange, cls) => {
        const td = document.createElement('td');
        const inp = document.createElement('input');
        inp.type = 'text'; inp.value = value || ''; if (cls) inp.className = cls;
        inp.addEventListener('change', () => { onChange(inp.value); refresh(); });
        td.appendChild(inp);
        return td;
      };

      tr.appendChild(mkInput(p.name, (v) => { p.name = v; }));
      tr.appendChild(mkInput(p.id, (v) => { p.id = v; }, 'pid'));

      const mgrTd = document.createElement('td');
      const sel = document.createElement('select');
      sel.className = 'mgr';
      Object.keys(Catalog.MANAGERS).forEach((k) => {
        const o = document.createElement('option');
        o.value = k; o.textContent = Catalog.MANAGERS[k].label;
        if (k === p.manager) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', () => { p.manager = sel.value; refresh(); });
      mgrTd.appendChild(sel);
      tr.appendChild(mgrTd);

      const verTd = mkInput(p.version, (v) => { p.version = v; });
      const cs = cacheStateOf(p);
      if (cs) {
        const note = document.createElement('div');
        note.className = 'muted'; note.style.fontSize = '11px';
        note.textContent = cs.text; note.title = cs.title || '';
        if (cs.warn) note.style.color = 'var(--warn)';
        verTd.appendChild(note);
      }
      tr.appendChild(verTd);
      tr.appendChild(mkInput(p.args, (v) => { p.args = v; }));

      const actTd = document.createElement('td');
      const del = document.createElement('button');
      del.className = 'btn small icon danger'; del.textContent = '✕'; del.title = T('Entfernen');
      del.addEventListener('click', () => {
        state.apps.items = state.apps.items.filter((x) => x !== p);
        renderApps(); refresh();
      });
      actTd.appendChild(del);
      tr.appendChild(actTd);

      tbody.appendChild(tr);
    }

    const managers = Array.from(new Set(state.apps.items.filter((p) => p.enabled).map((p) => p.manager)));
    const hints = [];
    if (managers.includes('scoop')) hints.push(T('Scoop läuft nur im Benutzerkontext – Phase 2 mit RunOnce wählen.'));
    if (managers.includes('chocolatey')) hints.push(T('Chocolatey wird bei Bedarf automatisch nachinstalliert (Internetzugang nötig).'));
    if (managers.includes('npm') || managers.includes('pip')) hints.push(T('npm-/pip-Pakete setzen eine vorhandene Laufzeitumgebung voraus.'));
    $('#appsManagerHint').textContent = hints.join(' ');
    renderAppsCache();
  }

  /* ---------------- Offline-Cache ---------------- */

  /* Cache-Stand eines Pakets fuer die Tabelle; null = nichts anzeigen. */
  function cacheStateOf(p) {
    if (!Templates.appCacheActive(state) || !p.enabled || p.manager !== 'winget') return null;
    if (/^msstore$/i.test(p.source || '')) return { text: T('Cache: Store-Paket, nur online'), warn: false };
    const data = state.apps.cacheData;
    if (!data) return null;
    const e = data.entries[String(p.id).toLowerCase()];
    if (!e) return { text: T('Cache: fehlt – online'), warn: true };
    if (!e.installable) return { text: F('Cache: {0}, nur online', e.version), title: e.reason, warn: true };
    return { text: F('Cache: {0}', e.version), title: e.updated ? F('Stand {0}', e.updated.replace('T', ' ')) : '' };
  }

  function renderAppsCache() {
    const box = $('#appsCacheBox');
    if (!box) return;
    box.hidden = !state.apps.cache;
    const st = $('#appsCacheStatus');
    st.style.color = '';
    if (!state.apps.cache) { st.textContent = ''; return; }
    const lines = [];
    if (state.apps.method === 'import') {
      st.textContent = T('Der Offline-Cache wirkt nur mit „Einzelbefehle je Paket“ – winget import lädt alles selbst.');
      st.style.color = 'var(--warn)';
      return;
    }
    const pkgs = Templates.cachePackages(state);
    const data = state.apps.cacheData;
    if (!pkgs.length) lines.push(T('Keine WinGet-Pakete in der Liste – der Cache gilt nur für WinGet.'));
    if (!data) {
      lines.push(state.apps.cacheFolder
        ? F('Noch kein Cache eingelesen (zuletzt Ordner „{0}“) – bis dahin enthält das Paket nur Update-AppCache.ps1.', state.apps.cacheFolder)
        : T('Noch kein Cache eingelesen – bis dahin enthält das Paket nur Update-AppCache.ps1.'));
    } else {
      const used = Templates.cacheEntriesFor(state);
      const ok = pkgs.filter((p) => { const e = data.entries[p.id.toLowerCase()]; return e && e.installable; });
      const missing = pkgs.filter((p) => !data.entries[p.id.toLowerCase()]).map((p) => p.id);
      const online = pkgs.map((p) => data.entries[p.id.toLowerCase()]).filter((e) => e && !e.installable);
      const size = used.reduce((a, e) => a + e.size, 0);
      lines.push(F('Cache „{0}“: {1} von {2} Paketen offline installierbar, zusammen {3}.', data.folder, ok.length, pkgs.length, fmtSize(size || 1)) +
        (used.length > ok.length ? ' ' + F('Dazu Abhängigkeiten: {0}', used.filter((e) => !ok.some((p) => p.id.toLowerCase() === e.id.toLowerCase())).map((e) => e.id).join(', ')) : ''));
      if (missing.length) lines.push(F('Fehlen im Cache (Cache aktualisieren): {0}', missing.join(', ')));
      if (online.length) lines.push(F('Nur online: {0}', online.map((e) => e.id + ' (' + e.reason + ')').join(', ')));
      if (missing.length || online.length) st.style.color = 'var(--warn)';
      if (state.paths.zipRoot === 'both' && size) lines.push(T('Ablage „beide Orte“: Der Cache liegt doppelt im Paket.'));
    }
    st.textContent = lines.join('\n');
    st.style.whiteSpace = 'pre-line';
  }

  /* ---------------- Office-Quelle (Vorabdownload) ---------------- */

  /* Abweichungen der eingelesenen Quelle von der aktuellen Configuration.xml */
  function officeSourceMismatch(info) {
    let cfg;
    try { cfg = Importers.parseOfficeConfig(state.office.xml || ''); } catch (e) { return []; }
    const norm = (a) => Array.from(new Set((a || []).map((x) => String(x).toLowerCase()))).sort().join(',');
    const out = [];
    if (norm(info.Products) !== norm(cfg.products.map((p) => p.id))) out.push(T('Produkte'));
    if (norm(info.Languages) !== norm(cfg.products.flatMap((p) => p.languages))) out.push(T('Sprachen'));
    if (String(info.Edition || '') !== String(cfg.edition || '')) out.push(T('32/64 Bit'));
    if (String(info.Channel || '').toLowerCase() !== String(cfg.channel || '').toLowerCase()) out.push(T('Kanal'));
    return out;
  }

  function renderOfficeSource() {
    const tools = $('#officeSourceTools');
    if (!tools) return;
    const on = state.office.enabled && state.office.source === 'local';
    tools.hidden = !on;
    const st = $('#officeSourceStatus');
    st.style.color = '';
    st.style.whiteSpace = 'pre-line';
    if (!on) { st.textContent = ''; return; }
    const d = state.office.sourceData;
    if (!d) {
      st.textContent = T('Noch keine Quelle eingelesen – bis dahin enthält das Paket nur Download-Quelle.ps1 und einen Platzhalter.');
      return;
    }
    const lines = [];
    const size = d.files.reduce((a, f) => a + f.blob.size, 0) + (d.setup ? d.setup.size : 0);
    lines.push(d.info
      ? F('Quelle „{0}“: Office {1}, {2} Bit, Kanal {3} – zusammen {4}.', d.folder, d.info.Version || '?', d.info.Edition || '?', d.info.Channel || '?', fmtSize(size))
      : F('Quelle „{0}“: {1} (ohne oem-office.json – Version unbekannt).', d.folder, fmtSize(size)));
    if (d.info && d.info.Updated) lines.push(F('Stand {0}', String(d.info.Updated).replace('T', ' ')));
    lines.push(d.setup ? T('setup.exe (Deployment Tool) ist enthalten.') : T('Ohne setup.exe – das Deployment Tool selbst ablegen.'));
    const mm = d.info ? officeSourceMismatch(d.info) : [];
    if (mm.length) {
      lines.push(F('Passt nicht zur Configuration.xml ({0}) – Office-Quelle aktualisieren und neu einlesen.', mm.join(', ')));
      st.style.color = 'var(--warn)';
    }
    if (state.paths.zipRoot === 'both') lines.push(T('Ablage „beide Orte“: Die Quelle liegt doppelt im Paket.'));
    st.textContent = lines.join('\n');
  }

  /*  Text in die Zwischenablage; ohne Clipboard-API (aeltere Browser,
      fehlender Fokus) ueber ein unsichtbares Textfeld. */
  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) { /* weiter mit dem Rueckfall */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  async function saveOfficeSourceScript() {
    const text = '\uFEFF' + Templates.officeDownloadScript(state);
    const handle = await pickSaveTarget('Download-Quelle.ps1', { id: 'oem-office-script', description: 'PowerShell', accept: { 'text/plain': ['.ps1'] } });
    if (handle === false) return;
    try {
      if (handle) { const w = await handle.createWritable(); await w.write(text); await w.close(); }
      else download(new Blob([text], { type: 'text/plain' }), 'Download-Quelle.ps1');
    } catch (e) { toast(F('Speichern fehlgeschlagen: {0}', e.message), 'err'); return; }
    const copied = await copyToClipboard('powershell -ExecutionPolicy Bypass -File Download-Quelle.ps1');
    alert(T('Download-Quelle.ps1 gespeichert.\n\nIn einer PowerShell in diesem Ordner ausführen:\n\n    powershell -ExecutionPolicy Bypass -File Download-Quelle.ps1\n\n' +
      'Es lädt das Office Deployment Tool und Office mit den Produkten und Sprachen der Configuration.xml in den Ordner „Office-Quelle“ daneben. ' +
      'Erneut ausgeführt holt es nur eine neuere Version und entfernt die alte. Danach hier „Office-Quelle einlesen“ wählen und den Ordner „Office-Quelle“ angeben.') +
      (copied ? '\n\n' + T('Der Befehl liegt schon in der Zwischenablage – im Explorer im Ordner des Skripts per Rechtsklick „In Terminal öffnen“ wählen und mit Strg+V einfügen.') : ''));
  }

  /* Ordner per <input webkitdirectory> - das Ordner-Handle liesse .exe/.dll beim Auflisten weg. */
  async function loadOfficeSource(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const relOf = (f) => { const r = f.webkitRelativePath || f.name; const i = r.indexOf('/'); return i < 0 ? r : r.slice(i + 1); };
    const folder = (files[0].webkitRelativePath || files[0].name).split('/')[0];
    /* Auch der uebergeordnete Ordner ist recht: dann sitzt Office\Data eine Ebene tiefer. */
    const dataFile = files.find((f) => /(^|\/)Office\/Data\//i.test(relOf(f)));
    if (!dataFile) {
      toast(T('In diesem Ordner liegt keine Office-Quelle (Office\\Data fehlt) – erst Download-Quelle.ps1 ausführen.'), 'warn');
      return;
    }
    const r0 = relOf(dataFile);
    const prefix = r0.slice(0, r0.search(/(^|\/)Office\/Data\//i) + (/^Office\//i.test(r0) ? 0 : 1));
    const own = files.filter((f) => relOf(f).startsWith(prefix)).map((f) => ({ rel: relOf(f).slice(prefix.length), blob: f }));
    let info = null;
    const json = own.find((f) => /^oem-office\.json$/i.test(f.rel));
    if (json) { try { info = JSON.parse((await json.blob.text()).replace(/^\uFEFF/, '')); } catch (e) { info = null; } }
    const setup = own.find((f) => /^setup\.exe$/i.test(f.rel));
    state.office.sourceData = {
      folder: prefix ? prefix.replace(/\/$/, '').split('/').pop() : folder,
      info, setup: setup ? setup.blob : null,
      /* setup.exe kommt nach Office\, die Quelle nach Office\<Ordner> */
      files: own.filter((f) => /^Office\//i.test(f.rel) || /^oem-office\.json$/i.test(f.rel))
    };
    toast(F('Office-Quelle „{0}“ eingelesen{1}.', state.office.sourceData.folder, info && info.Version ? ' (Office ' + info.Version + ')' : ''), 'ok');
    refresh();
  }

  /*  Cache aktualisieren: Update-AppCache.ps1 mit der aktuellen Paketliste
      speichern - am selben Ort wie beim letzten Mal, damit es den vorhandenen
      Cache daneben fortschreibt. Laden kann nur das Skript: die Server der
      Hersteller erlauben Webseiten keinen Download (CORS). */
  async function saveCacheScript() {
    if (!Templates.cachePackages(state).length) { toast(T('Keine WinGet-Pakete in der Liste – der Cache gilt nur für WinGet.'), 'warn'); return; }
    const text = '\uFEFF' + Templates.appCacheScript(state);
    const handle = await pickSaveTarget('Update-AppCache.ps1', { id: 'oem-cache-script', description: 'PowerShell', accept: { 'text/plain': ['.ps1'] } });
    if (handle === false) return;
    try {
      if (handle) { const w = await handle.createWritable(); await w.write(text); await w.close(); }
      else download(new Blob([text], { type: 'text/plain' }), 'Update-AppCache.ps1');
    } catch (e) { toast(F('Speichern fehlgeschlagen: {0}', e.message), 'err'); return; }
    const copied = await copyToClipboard('powershell -ExecutionPolicy Bypass -File Update-AppCache.ps1');
    alert(T('Update-AppCache.ps1 gespeichert.\n\nIn einer PowerShell in diesem Ordner ausführen:\n\n    powershell -ExecutionPolicy Bypass -File Update-AppCache.ps1\n\n' +
      'Es lädt fehlende und neuere Setup-Dateien in den Ordner „Cache“ daneben (unveränderte bleiben liegen) und entfernt Pakete, die nicht mehr in der Liste stehen. ' +
      'Danach hier „Cache-Ordner einlesen“ wählen und den Ordner „Cache“ angeben.') +
      (copied ? '\n\n' + T('Der Befehl liegt schon in der Zwischenablage – im Explorer im Ordner des Skripts per Rechtsklick „In Terminal öffnen“ wählen und mit Strg+V einfügen.') : ''));
  }

  /*  Cache-Ordner einlesen ueber <input webkitdirectory>: die Schnittstelle mit
      Ordner-Handles laesst beim Auflisten Dateitypen wie .exe/.msi weg (siehe
      Treiber). Je Paket ein Unterordner mit oem-cache.json. */
  async function loadCacheFolder(fileList) {
    const files = Array.from(fileList || []);
    const relOf = (f) => f.webkitRelativePath || f.name;
    const jsons = files.filter((f) => /(^|\/)oem-cache\.json$/i.test(relOf(f)));
    if (!jsons.length) {
      toast(T('In diesem Ordner liegt kein Cache (oem-cache.json fehlt) – erst Update-AppCache.ps1 ausführen.'), 'warn');
      return;
    }
    const entries = {};
    for (const j of jsons) {
      const rel = relOf(j);
      const dir = rel.slice(0, rel.lastIndexOf('/'));
      let info;
      try { info = JSON.parse((await j.text()).replace(/^\uFEFF/, '')); } catch (e) { continue; }
      const own = files.filter((f) => { const r = relOf(f); return r.startsWith(dir + '/') && r.indexOf('/', dir.length + 1) < 0; });
      const id = String(info.Id || dir.split('/').pop());
      entries[id.toLowerCase()] = {
        id, version: String(info.Version || ''), installable: !!info.Installable, reason: String(info.Reason || ''),
        deps: (Array.isArray(info.Dependencies) ? info.Dependencies : []).map(String), updated: String(info.Updated || ''),
        size: own.reduce((a, f) => a + f.size, 0),
        files: own.map((f) => ({ rel: f.name, blob: f }))
      };
    }
    const folder = relOf(files[0]).split('/')[0];
    state.apps.cacheData = { folder, entries };
    state.apps.cacheFolder = folder;
    const n = Object.keys(entries).length;
    toast(F('Cache „{0}“ eingelesen: {1} Pakete.', folder, n), 'ok');
    renderApps(); refresh();
  }

  function addPackages(list, replace) {
    if (replace) state.apps.items = [];
    const existing = new Set(state.apps.items.map((p) => p.manager + '::' + p.id.toLowerCase()));
    let added = 0, skipped = 0;
    for (const p of list) {
      const key = p.manager + '::' + p.id.toLowerCase();
      if (existing.has(key)) { skipped++; continue; }
      existing.add(key);
      state.apps.items.push(p);
      added++;
    }
    return { added, skipped };
  }

  /*  Store-Pakete aus einem Bundle: Hinweis, dass sie ueber winget/msstore laufen,
      und welche ohne Produkt-ID abgewaehlt wurden (UniGetUI schreibt dann den
      Anzeigenamen als Id). */
  function logStorePackages(pkgs) {
    const store = pkgs.filter((p) => Importers.isStorePkg(p));
    if (!store.length) return;
    const bad = store.filter((p) => !Importers.isStoreProductId(p.id));
    logImport(F('{0} Microsoft-Store-Pakete werden über winget (Quelle msstore) installiert', store.length));
    if (bad.length) {
      logImport(F('Ohne Store-Produkt-ID abgewählt – ID (z. B. 9NBLGGH4NNS1) von Hand eintragen: {0}',
        bad.map((p) => p.name || p.id).join(', ')), 'warnl');
    }
  }

  /* ---------------- Tweaks ---------------- */

  /*  Je Kategorie ein Kasten (fieldset), die Ueberschrift sitzt auf der
      Rahmenlinie; daneben wie viele Tweaks der Kategorie gewaehlt sind. */
  function renderTweaks() {
    const box = $('#tweaksList');
    const filter = ($('#tweaksFilter').value || '').toLowerCase();
    box.innerHTML = '';
    const groups = new Map();
    for (const t of Catalog.TWEAKS) {
      if (!groups.has(t.cat)) groups.set(t.cat, []);
      groups.get(t.cat).push(t);
    }

    let shown = 0;
    for (const [cat, all] of groups) {
      /* Sowohl die deutsche Vorlage als auch die angezeigte Fassung durchsuchen,
         damit der Filter in beiden Sprachen greift. */
      const list = all.filter((t) => !filter ||
        [t.label, t.cat, t.desc || '', T(t.label), T(t.cat), T(t.desc || '')].join(' ').toLowerCase().includes(filter));
      if (!list.length) continue;
      shown += list.length;

      const group = document.createElement('fieldset');
      group.className = 'tweak-group';
      const legend = document.createElement('legend');
      legend.innerHTML = '<span class="name"></span><span class="count"></span>';
      legend.querySelector('.name').textContent = T(cat);
      const count = legend.querySelector('.count');
      const updateCount = () => {
        const n = all.filter((t) => state.tweaks.selected.includes(t.id)).length;
        count.textContent = n + ' / ' + all.length;
        count.classList.toggle('on', n > 0);
      };
      updateCount();
      group.appendChild(legend);
      const grid = document.createElement('div');
      grid.className = 'tweaks';
      group.appendChild(grid);

      for (const t of list) {
        const on = state.tweaks.selected.includes(t.id);
        const lab = document.createElement('label');
        lab.className = 'tweak' + (on ? ' sel' : '');
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = on;
        cb.addEventListener('change', () => {
          if (cb.checked) { if (!state.tweaks.selected.includes(t.id)) state.tweaks.selected.push(t.id); }
          else state.tweaks.selected = state.tweaks.selected.filter((x) => x !== t.id);
          /* Varianten desselben Werts schliessen sich aus */
          if (cb.checked && t.group) {
            const rivals = Catalog.TWEAKS.filter((x) => x.group === t.group && x.id !== t.id).map((x) => x.id);
            if (rivals.some((id) => state.tweaks.selected.includes(id))) {
              state.tweaks.selected = state.tweaks.selected.filter((x) => !rivals.includes(x));
              renderTweaks(); refresh();
              return;
            }
          }
          lab.classList.toggle('sel', cb.checked);
          updateCount();
          refresh();
        });
        const div = document.createElement('div');
        const late = t.deferPs && t.ps && state.tweaks.phase === 'setup';
        div.innerHTML = (late ? '<div class="cat"></div>' : '') + '<div class="t"></div>' + (t.desc ? '<div class="d"></div>' : '');
        if (late) div.querySelector('.cat').textContent = T('läuft in Phase 2');
        div.querySelector('.t').textContent = T(t.label);
        if (t.desc) div.querySelector('.d').textContent = T(t.desc);
        lab.appendChild(cb); lab.appendChild(div);
        grid.appendChild(lab);
      }
      box.appendChild(group);
    }
    if (!shown) box.innerHTML = '<p class="muted" style="padding:18px;text-align:center">' + T('Keine Treffer.') + '</p>';
    renderTweakDeferHint();
    renderRegFiles();
  }

  function renderTweakDeferHint() {
    const el = $('#tweaksDeferHint');
    if (!el) return;
    const late = Catalog.TWEAKS.filter((t) =>
      state.tweaks.selected.includes(t.id) && t.deferPs && t.ps);
    if (!late.length || state.tweaks.phase !== 'setup') { el.textContent = ''; return; }
    const net = late.filter((t) => t.deferReason !== 'account');
    const acc = late.filter((t) => t.deferReason === 'account');
    const teile = [];
    if (net.length) {
      teile.push('<b>' + net.map((t) => T(t.label)).join(', ') + '</b> ' +
        T(net.length === 1 ? 'braucht' : 'brauchen') +
        T(' einen laufenden Netzwerk- bzw. Dienststack; im <code>specialize</code>-Pass blockieren solche Cmdlets und halten das Setup an'));
    }
    if (acc.length) {
      teile.push('<b>' + acc.map((t) => T(t.label)).join(', ') + '</b> ' +
        T(acc.length === 1 ? 'setzt' : 'setzen') +
        T(' ein angelegtes Benutzerkonto voraus, das es in Phase 1 noch nicht gibt'));
    }
    el.innerHTML = teile.join('. ') +
      T('. Diese Einstellungen werden automatisch in Phase 2 nachgeholt, jeweils mit Zeitgrenze. Die Registry-Anteile bleiben in Phase 1.');
    el.style.color = 'var(--acc2)';
  }

  /* ---------------- Antwortdatei-Designer ---------------- */
  /*  Oberflaeche fuer js/ug (Port des Generators von Christoph Schneegans).
      Die Auswahllisten kommen aus dessen Datentabellen (resources.js); die
      Pruefung laeuft bei jeder Aenderung ueber denselben Code, der die Datei
      erzeugt - eine ConfigurationException erscheint als Hinweis oben. */
  function fillSelect(sel, items, value, empty) {
    sel.innerHTML = '';
    if (empty) { const o = document.createElement('option'); o.value = ''; o.textContent = empty; sel.appendChild(o); }
    for (const it of items) {
      const o = document.createElement('option');
      o.value = it.Id; o.textContent = it.DisplayName;
      sel.appendChild(o);
    }
    sel.value = value || '';
  }
  const byName = (a, b) => a.DisplayName.localeCompare(b.DisplayName);
  function ugList(name) {
    if (!window.UG) return [];
    const l = UG.list(name);
    if (name === 'WindowsEdition') return l.filter((e) => e.Visible);
    return name === 'TimeOffset' ? l : l.slice().sort(byName);
  }

  function renderAnswerLists() {
    if (!window.UG || !$('#ansImageLang')) return;
    $$('#view-answer select[data-list]').forEach((sel) => {
      const binding = BINDINGS.find((b) => b[0] === sel.id);
      fillSelect(sel, ugList(sel.dataset.list), binding ? get(binding[1]) : '');
    });
    renderAnsLocales();
    renderAnsAccounts();
    renderAnsPersonalization();
    $$('.ans-arch').forEach((cb) => { cb.checked = (state.answer.architectures || []).includes(cb.value); });
    renderAnswer();
  }

  function renderAnsLocales() {
    const box = $('#ansLocales');
    if (!box) return;
    const a = state.answer.language;
    if (!Array.isArray(a.locales)) a.locales = [];
    const locales = ugList('UserLocale'), keyboards = ugList('KeyboardIdentifier');
    box.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const pair = a.locales[i] || { locale: '', keyboard: '' };
      const row = document.createElement('div');
      row.className = 'row wrap';
      row.innerHTML = '<label class="field grow"><span></span><select class="loc"></select></label>' +
        '<label class="field grow"><span></span><select class="kbd"></select></label>';
      row.querySelectorAll('span')[0].textContent = i === 0 ? T('Gebietsschema') : F('Gebietsschema {0} (optional)', i + 1);
      row.querySelectorAll('span')[1].textContent = i === 0 ? T('Tastatur') : F('Tastatur {0}', i + 1);
      const loc = row.querySelector('.loc'), kbd = row.querySelector('.kbd');
      fillSelect(loc, locales, pair.locale, i === 0 ? null : '—');
      fillSelect(kbd, keyboards, pair.keyboard, i === 0 ? null : '—');
      const store = () => {
        while (a.locales.length < i) a.locales.push({ locale: '', keyboard: '' });
        a.locales[i] = { locale: loc.value, keyboard: kbd.value };
        renderAnswer(); refresh();
      };
      loc.addEventListener('change', () => {
        /* Wie auf der Seite des Originals: Tastatur und Standort folgen dem Gebietsschema */
        const l = locales.find((x) => x.Id === loc.value);
        if (l && l.KeyboardLayout) kbd.value = l.KeyboardLayout;
        if (!loc.value) kbd.value = '';
        if (i === 0 && l && l.GeoLocation) { a.geo = l.GeoLocation; $('#ansGeo').value = l.GeoLocation; }
        store();
      });
      kbd.addEventListener('change', store);
      box.appendChild(row);
    }
  }

  function renderAnsAccounts() {
    const tbl = $('#ansAccounts');
    if (!tbl) return;
    const acc = state.answer.account;
    if (!Array.isArray(acc.accounts)) acc.accounts = [];
    tbl.innerHTML = '<thead><tr><th>' + T('Name') + '</th><th>' + T('Anzeigename') + '</th><th>' + T('Kennwort') +
      '</th><th>' + T('Gruppe') + '</th><th></th></tr></thead><tbody></tbody>';
    const body = tbl.querySelector('tbody');
    acc.accounts.forEach((u, i) => {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td><input type="text" class="n" maxlength="20" spellcheck="false"></td>' +
        '<td><input type="text" class="d" spellcheck="false"></td>' +
        '<td><input type="text" class="p" spellcheck="false" autocomplete="off"></td>' +
        '<td><select class="g"><option value="Administrators"></option><option value="Users"></option></select></td>' +
        '<td><button class="btn small danger" type="button">✕</button></td>';
      tr.querySelector('.n').value = u.name || '';
      tr.querySelector('.d').value = u.displayName || '';
      tr.querySelector('.p').value = u.password || '';
      const g = tr.querySelector('.g');
      g.options[0].textContent = T('Administratoren'); g.options[1].textContent = T('Benutzer');
      g.value = u.group || 'Administrators';
      tr.querySelector('.n').addEventListener('input', (e) => { u.name = e.target.value; renderAnswer(); });
      tr.querySelector('.d').addEventListener('input', (e) => { u.displayName = e.target.value; renderAnswer(); });
      tr.querySelector('.p').addEventListener('input', (e) => { u.password = e.target.value; renderAnswer(); });
      g.addEventListener('change', () => { u.group = g.value; renderAnswer(); });
      tr.querySelector('button').addEventListener('click', () => { acc.accounts.splice(i, 1); renderAnsAccounts(); renderAnswer(); refresh(); });
      body.appendChild(tr);
    });
  }

  /* Personalisierung: Checkbox-Listen fuer Effekte, Desktopsymbole und
     Ordner im Startmenue. Bezeichnungen wie in den deutschen Windows-Dialogen;
     gespeichert werden die Ids des Originals. */
  const FX_LABELS = {
    ControlAnimations: 'Steuerelemente und Elemente innerhalb von Fenstern animieren',
    AnimateMinMax: 'Animation beim Minimieren und Maximieren von Fenstern',
    TaskbarAnimations: 'Animationen in der Taskleiste',
    DWMAeroPeekEnabled: 'Aero Peek aktivieren',
    MenuAnimation: 'Menüs in Ansicht ein- oder ausblenden',
    TooltipAnimation: 'QuickInfos in Ansicht ein- oder ausblenden',
    SelectionFade: 'Menüelemente nach Aufruf ausblenden',
    DWMSaveThumbnailEnabled: 'Vorschauen von Miniaturansichten der Taskleiste speichern',
    CursorShadow: 'Schatten unter dem Mauszeiger anzeigen',
    ListviewShadow: 'Schatten für Symbolbeschriftungen auf dem Desktop',
    ThumbnailsOrIcon: 'Miniaturansichten anstelle von Symbolen anzeigen',
    ListviewAlphaSelect: 'Durchsichtiges Auswahlrechteck anzeigen',
    DragFullWindows: 'Fensterinhalt beim Ziehen anzeigen',
    ComboBoxAnimation: 'Kombinationsfelder beim Öffnen einblenden',
    FontSmoothing: 'Kanten der Bildschirmschriftarten verfeinern',
    ListBoxSmoothScrolling: 'Bildlauf in Listenfeldern',
    DropShadow: 'Fensterschatten anzeigen'
  };
  const PLACE_LABELS = {
    Music: 'Musik', ThisPC: 'Dieser PC', Downloads: 'Downloads', Pictures: 'Bilder', ControlPanel: 'Systemsteuerung',
    UserFiles: 'Benutzerdateien', RecycleBin: 'Papierkorb', Videos: 'Videos', Documents: 'Dokumente', Desktop: 'Desktop',
    Gallery: 'Katalog', Network: 'Netzwerk', Home: 'Startseite', Settings: 'Einstellungen', FileExplorer: 'Explorer',
    PersonalFolder: 'Persönlicher Ordner'
  };
  function ansCheckGrid(box, items, isOn, onChange) {
    box.innerHTML = '';
    for (const it of items) {
      const l = document.createElement('label');
      l.className = 'chk';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = it.id;
      cb.checked = isOn(it.id);
      cb.addEventListener('change', () => { onChange(it.id, cb.checked); renderAnswer(); refresh(); });
      l.append(cb, ' ', document.createTextNode(it.label));
      box.appendChild(l);
    }
  }
  function renderAnsPersonalization() {
    if (!$('#ansFxList')) return;
    const a = state.answer;
    const lbl = (map, id, fallback) => T(map[id] || fallback || id);
    if (!a.effects.custom) a.effects.custom = {};
    ansCheckGrid($('#ansFxList'), UG.EFFECTS.map((k) => ({ id: k, label: lbl(FX_LABELS, k) })),
      (k) => !!a.effects.custom[k], (k, on) => { a.effects.custom[k] = on; });
    const toggle = (list) => (id, on) => {
      const i = list.indexOf(id);
      if (on && i < 0) list.push(id);
      if (!on && i >= 0) list.splice(i, 1);
    };
    const byLabel = (x, y) => x.label.localeCompare(y.label);
    if (!Array.isArray(a.desktopIcons.show)) a.desktopIcons.show = [];
    ansCheckGrid($('#ansIconList'), UG.list('DesktopIcon').map((d) => ({ id: d.Id, label: lbl(PLACE_LABELS, d.Id, d.DisplayName) })).sort(byLabel),
      (id) => a.desktopIcons.show.includes(id), toggle(a.desktopIcons.show));
    if (!Array.isArray(a.startFolders.show)) a.startFolders.show = [];
    ansCheckGrid($('#ansFolderList'), UG.startFolders().map((f) => ({ id: f.Id, label: lbl(PLACE_LABELS, f.Id, f.DisplayName) })).sort(byLabel),
      (id) => a.startFolders.show.includes(id), toggle(a.startFolders.show));
  }

  /* AppLocker: Richtlinie (Export von Get-AppLockerPolicy -Xml) in den
     Designer uebernehmen. FileReader erkennt UTF-16 am BOM - so schreibt
     PowerShell 5.1 die Umleitung "> datei.xml". */
  const AL_SAMPLE = [
    '<AppLockerPolicy Version="1">',
    '  <RuleCollection Type="Exe" EnforcementMode="AuditOnly">',
    '    <FilePathRule Id="921cc481-6e17-4653-8f75-050b80acca20" Name="(Standardregel) Alle Dateien im Ordner &quot;Programme&quot;" Description="Ermöglicht Mitgliedern der Gruppe &quot;Jeder&quot; das Ausführen von Anwendungen, die sich im Ordner &quot;Programme&quot; befinden." UserOrGroupSid="S-1-1-0" Action="Allow">',
    '      <Conditions>',
    '        <FilePathCondition Path="%PROGRAMFILES%\\*" />',
    '      </Conditions>',
    '    </FilePathRule>',
    '    <FilePathRule Id="a61c8b2c-a319-4cd0-9690-d2177cad7b51" Name="(Standardregel) Alle Dateien im Ordner &quot;Windows&quot;" Description="Ermöglicht Mitgliedern der Gruppe &quot;Jeder&quot; das Ausführen von Anwendungen, die sich im Ordner &quot;Windows&quot; befinden." UserOrGroupSid="S-1-1-0" Action="Allow">',
    '      <Conditions>',
    '        <FilePathCondition Path="%WINDIR%\\*" />',
    '      </Conditions>',
    '    </FilePathRule>',
    '    <FilePathRule Id="fd686d83-a829-4351-8ff4-27c7de5755d2" Name="(Standardregel) Alle Dateien" Description="Ermöglicht Mitgliedern der lokalen Gruppe &quot;Administratoren&quot; das Ausführen aller Anwendungen." UserOrGroupSid="S-1-5-32-544" Action="Allow">',
    '      <Conditions>',
    '        <FilePathCondition Path="*" />',
    '      </Conditions>',
    '    </FilePathRule>',
    '  </RuleCollection>',
    '</AppLockerPolicy>'
  ].join('\n');
  function importAppLocker(name, text) {
    state.answer.appLocker = { mode: 'configure', policyXml: text.replace(/^\uFEFF/, '').trim() };
    syncInputs(); renderAnswer(); refresh();
    logImport(F('AppLocker-Richtlinie übernommen: {0}', name));
    toast(T('AppLocker-Richtlinie übernommen – sie wirkt, sobald die Antwortdatei mit dem Designer erzeugt wird.'), state.answer.enabled ? 'ok' : 'warn');
  }

  /* WLAN-Profil (netsh wlan export profile) in den Designer uebernehmen */
  function importWifi(name, text) {
    Object.assign(state.answer.wifi, { mode: 'xml', xml: text.replace(/^\uFEFF/, '').trim() });
    syncInputs(); renderAnswer(); refresh();
    logImport(F('WLAN-Profil übernommen: {0}', name));
    toast(T('WLAN-Profil übernommen – es wirkt, sobald die Antwortdatei mit dem Designer erzeugt wird.'), state.answer.enabled ? 'ok' : 'warn');
  }

  /* Sichtbarkeit (data-show="pfad=wert") und Pruefung */
  function renderAnswer() {
    const view = $('#view-answer');
    if (!view) return;
    derivePictures();
    for (const [key, id] of [['wallpaper', '#ansWpInfo'], ['lockScreen', '#ansLsInfo']]) {
      const o = state.answer[key];
      if (o && $(id)) $(id).textContent = o.imageScript ? o.imageName + ' (' + Math.max(1, Math.round(o.imageSize / 1024)) + ' KB)' : T('kein Bild gewählt');
    }
    /* data-show="pfad=wert", "pfad!=wert"; data-show-not="pfad=wert1,wert2" */
    $$('[data-show]', view).forEach((el) => {
      const neg = el.dataset.show.includes('!=');
      const [path, value] = el.dataset.show.split(neg ? '!=' : '=');
      el.hidden = (String(get(path)) === value) === neg;
    });
    $$('[data-show-not]', view).forEach((el) => {
      const [path, values] = el.dataset.showNot.split('=');
      el.hidden = values.split(',').includes(String(get(path)));
    });
    const st = $('#answerStatus');
    if (!window.UG) { st.textContent = T('Der Designer ist nicht geladen (js/ug fehlt).'); st.style.color = 'var(--warn)'; return; }
    if (!state.answer.enabled) {
      st.textContent = T('Aus – es wird die eigenständige bzw. importierte Antwortdatei verwendet.');
      st.style.color = '';
      return;
    }
    const notes = [];
    try {
      UG.generate(Object.assign({}, state.answer, { useConfigurationSet: state.options.configSet !== false }));
      notes.push(T('Konfiguration gültig – die Antwortdatei steht in der Vorschau.'));
      st.style.color = 'var(--ok)';
    } catch (e) {
      notes.push(F('Nicht erzeugbar: {0}', e.message));
      st.style.color = 'var(--warn)';
    }
    if (state.options.trigger === 'setupcomplete') notes.push(T('Achtung: Unter Einstellungen → Auslöser ist „nur SetupComplete.cmd“ gewählt – dann entsteht keine autounattend.xml.'));
    if (state.unattend && state.unattend.xml) notes.push(T('Die importierte autounattend.xml wird nicht verwendet, solange der Designer aktiv ist.'));
    if (state.answer.wallpaper && state.answer.wallpaper.ui === 'image' && !state.answer.wallpaper.imageScript) notes.push(T('Kein Bild gewählt – Hintergrundbild bleibt Windows-Standard.'));
    if (state.answer.lockScreen && state.answer.lockScreen.ui === 'image' && !state.answer.lockScreen.imageScript) notes.push(T('Kein Bild gewählt – Sperrbildschirm bleibt Windows-Standard.'));
    const pe = state.answer.pe || {};
    if (pe.mode === 'generate' || pe.mode === 'script') {
      if (state.paths.zipRoot === 'sources') notes.push(T('Achtung: pe.cmd kopiert nur <Medium>\\$OEM$ – die Ablage steht auf „sources“. Unter Einstellungen → Pfade „beide Orte“ wählen.'));
      if (pe.mode === 'generate' && pe.partition && pe.partition.mode === 'unattended') {
        notes.push(T('Achtung: pe.cmd löscht den Zieldatenträger ohne Rückfrage.'));
      }
    }
    st.textContent = notes.join(' ');
  }

  /* ---------------- Registry-Dateien ---------------- */
  /*  Importierte .reg-Dateien laufen im Tweaks-Modul mit: gleiche Phase,
      HKCU wie die Benutzer-Tweaks ins Default-Profil bzw. zu allen Benutzern.
      Eine Datei gleichen Namens ersetzt die vorherige. */
  async function importReg(name, text) {
    let res;
    try { res = Importers.parseReg(text, name); }
    catch (e) {
      logImport(name + ': ' + e.message, 'err');
      toast(F('{0} ist keine gültige .reg-Datei.', name), 'err');
      return;
    }
    if (!state.tweaks.regFiles) state.tweaks.regFiles = [];
    const entry = { name, enabled: true, entries: res.entries, warnings: res.warnings };
    const idx = state.tweaks.regFiles.findIndex((f) => f.name.toLowerCase() === name.toLowerCase());
    if (idx >= 0) state.tweaks.regFiles[idx] = entry; else state.tweaks.regFiles.push(entry);
    state.tweaks.enabled = true;
    logImport(F('Registry-Datei übernommen: {0} – {1} Einträge', name, res.entries.length));
    res.warnings.slice(0, 20).forEach((w) => logImport(w, 'warnl'));
    if (res.warnings.length > 20) logImport(F('… und {0} weitere Hinweise', res.warnings.length - 20), 'warnl');
    toast(res.warnings.length
      ? F('{0}: {1} Einträge übernommen, {2} – siehe Tweaks.', name, res.entries.length, hinweise(res.warnings.length))
      : F('{0}: {1} Einträge übernommen.', name, res.entries.length), res.warnings.length ? 'warn' : 'ok');
    syncInputs(); renderTweaks(); refresh();
  }

  function hinweise(n) { return n === 1 ? T('1 Hinweis') : F('{0} Hinweise', n); }

  function regValueText(e) {
    if (e.op === 'delkey') return T('Schlüssel löschen');
    if (e.op === 'delvalue') return T('Wert löschen');
    switch (e.type) {
      case 'DWord': return '0x' + e.value.toString(16).padStart(8, '0') + ' (' + e.value + ')';
      case 'QWord': return e.value;
      case 'MultiString': return e.value.join(' ¦ ');
      case 'Binary': {
        const hex = e.value.slice(0, 24).map((b) => b.toString(16).padStart(2, '0')).join(' ');
        return hex + (e.value.length > 24 ? ' … (' + e.value.length + ' Bytes)' : '');
      }
      default: return e.value;
    }
  }

  function renderRegFiles() {
    const box = $('#regFilesBox');
    if (!box) return;
    const files = state.tweaks.regFiles || [];
    box.innerHTML = '';
    if (!files.length) {
      box.innerHTML = '<p class="muted">' + T('Keine .reg-Datei importiert.') + '</p>';
      return;
    }
    files.forEach((f, fi) => {
      const on = f.entries.filter((e) => e.enabled).length;
      const wrap = document.createElement('details');
      wrap.className = 'regfile';
      wrap.open = f.entries.length <= 30;
      const sum = document.createElement('summary');
      sum.innerHTML = '<label class="chk"><input type="checkbox"' + (f.enabled ? ' checked' : '') + '> <b>' + esc(f.name) + '</b></label> ' +
        '<span class="muted">' + esc(F('{0} von {1} Einträgen aktiv', on, f.entries.length)) +
        (f.warnings.length ? ' · <span style="color:var(--warn)">' + esc(hinweise(f.warnings.length)) + '</span>' : '') +
        '</span> <button class="btn small danger" type="button">' + T('Entfernen') + '</button>';
      sum.querySelector('input').addEventListener('click', (ev) => ev.stopPropagation());
      sum.querySelector('input').addEventListener('change', (ev) => { f.enabled = ev.target.checked; refresh(); });
      sum.querySelector('button').addEventListener('click', (ev) => {
        ev.preventDefault();
        state.tweaks.regFiles.splice(fi, 1);
        renderRegFiles(); refresh();
      });
      wrap.appendChild(sum);
      if (f.warnings.length) {
        const ul = document.createElement('ul');
        ul.className = 'log';
        f.warnings.forEach((w) => { const li = document.createElement('li'); li.className = 'warnl'; li.textContent = w; ul.appendChild(li); });
        wrap.appendChild(ul);
      }
      const tw = document.createElement('div');
      tw.className = 'table-wrap';
      const rows = f.entries.map((e, ei) =>
        '<tr><td><input type="checkbox" data-i="' + ei + '"' + (e.enabled ? ' checked' : '') + '></td>' +
        '<td>' + (e.scope === 'user' ? T('Benutzer') : T('Rechner')) + '</td>' +
        '<td class="mono">' + esc(e.path) + '</td>' +
        '<td class="mono">' + esc(e.op === 'delkey' ? '' : e.name) + '</td>' +
        '<td>' + esc(e.type || '') + '</td>' +
        '<td class="mono">' + esc(regValueText(e)) + '</td></tr>').join('');
      tw.innerHTML = '<table class="tbl"><thead><tr><th></th><th>' + T('Ziel') + '</th><th>' + T('Schlüssel') + '</th><th>' +
        T('Name') + '</th><th>' + T('Typ') + '</th><th>' + T('Wert') + '</th></tr></thead><tbody>' + rows + '</tbody></table>';
      tw.querySelectorAll('input[data-i]').forEach((cb) => cb.addEventListener('change', () => {
        f.entries[+cb.dataset.i].enabled = cb.checked;
        renderRegFiles(); refresh();
      }));
      wrap.appendChild(tw);
      box.appendChild(wrap);
    });
  }

  /* ---------------- Abschlussbereinigung ---------------- */

  function renderCleanup() {
    const box = $('#cleanupList');
    if (!box) return;
    box.innerHTML = '';
    for (const c of Catalog.CLEANUP) {
      const on = state.cleanup.selected.includes(c.id);
      const lab = document.createElement('label');
      lab.className = 'tweak' + (on ? ' sel' : '');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = on;
      cb.addEventListener('change', () => {
        if (cb.checked) { if (!state.cleanup.selected.includes(c.id)) state.cleanup.selected.push(c.id); }
        else state.cleanup.selected = state.cleanup.selected.filter((x) => x !== c.id);
        lab.classList.toggle('sel', cb.checked);
        refresh();
      });
      const div = document.createElement('div');
      div.innerHTML = '<div class="t"></div>' + (c.desc ? '<div class="d"></div>' : '');
      div.querySelector('.t').textContent = T(c.label);
      if (c.desc) div.querySelector('.d').textContent = T(c.desc);
      lab.title = c.id;
      lab.appendChild(cb); lab.appendChild(div);
      box.appendChild(lab);
    }
  }

  /* ---------------- Bloatware ---------------- */

  function renderBloat() {
    const box = $('#bloatList');
    const filter = ($('#bloatFilter').value || '').toLowerCase();
    box.innerHTML = '';
    const known = Catalog.BLOAT.slice();
    state.bloat.selected.forEach((id) => {
      if (!known.some((b) => b.id === id)) known.push({ id, name: T('(eigenes Paket)') });
    });

    for (const b of known) {
      if (filter && !(b.id + ' ' + b.name + ' ' + T(b.name)).toLowerCase().includes(filter)) continue;
      const on = state.bloat.selected.includes(b.id);
      const lab = document.createElement('label');
      lab.className = on ? 'sel' : '';
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = on;
      cb.addEventListener('change', () => {
        if (cb.checked) { if (!state.bloat.selected.includes(b.id)) state.bloat.selected.push(b.id); }
        else state.bloat.selected = state.bloat.selected.filter((x) => x !== b.id);
        lab.classList.toggle('sel', cb.checked);
        refresh();
      });
      const span = document.createElement('span');
      span.innerHTML = '<span class="id"></span>';
      span.insertBefore(document.createTextNode(T(b.name)), span.firstChild);
      span.querySelector('.id').textContent = b.id;
      lab.appendChild(cb); lab.appendChild(span);
      box.appendChild(lab);
    }
  }

  /* ---------------- Eigene Dateien ---------------- */

  function renderFiles() {
    const tbody = $('#filesTable tbody');
    tbody.innerHTML = '';
    if (!state.files.items.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted" style="padding:18px;text-align:center">' + T('Keine Dateien hinzugefügt.') + '</td></tr>';
      return;
    }
    for (const f of state.files.items) {
      const tr = document.createElement('tr');
      tr.className = f.enabled ? '' : 'off';

      const cbTd = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = f.enabled;
      cb.addEventListener('change', () => { f.enabled = cb.checked; tr.className = f.enabled ? '' : 'off'; refresh(); });
      cbTd.appendChild(cb); tr.appendChild(cbTd);

      const nameTd = document.createElement('td');
      nameTd.innerHTML = '<span class="mono"></span><br><span class="muted" style="font-size:11px"></span>';
      nameTd.querySelector('.mono').textContent = f.name;
      const ss = srcState.get(f);
      nameTd.querySelector('.muted').textContent = f.blob
        ? fmtSize(byteSize(f.blob))
        : ss === 'perm' ? F('Quelle „{0}“ bekannt – oben „Quellen einbinden“', f.src.name)
        : ss === 'gone' ? F('Quelle „{0}“ nicht mehr vorhanden – Datei neu wählen', f.src.name)
        : T('fehlt – nicht im Archiv');
      if (!f.blob) {
        /* Nach dem Laden einer Projektdatei: Datei neu zuordnen, Einstellungen bleiben. */
        nameTd.querySelector('.muted').style.color = 'var(--warn)';
        const pick = document.createElement('button');
        pick.type = 'button'; pick.className = 'btn small mt-s';
        pick.textContent = T('Datei wählen …');
        pick.addEventListener('click', () => pickFileFor(f));
        nameTd.appendChild(document.createElement('br'));
        nameTd.appendChild(pick);
      }
      tr.appendChild(nameTd);

      const destTd = document.createElement('td');
      const ds = document.createElement('select');
      [['files', T('Install\\Files')], ['scripts', T('Setup\\Scripts')], ['office', T('Install\\Office')]].forEach(([v, l]) => {
        const o = document.createElement('option'); o.value = v; o.textContent = l;
        if ((f.dest || 'files') === v) o.selected = true; ds.appendChild(o);
      });
      ds.title = T('Install\\Files: wird vom Modul "Eigene Installer" ausgefuehrt.\nSetup\\Scripts: liegt neben SetupComplete.cmd und ist ueber %~dp0 erreichbar.') +
        '\n' + T('Install\\Office: für die setup.exe des Office Deployment Tools – das Office-Modul startet sie.');
      ds.addEventListener('change', () => { f.dest = ds.value; renderFiles(); refresh(); });
      destTd.appendChild(ds); tr.appendChild(destTd);

      const tgt = document.createElement('td');
      const ti = document.createElement('input');
      ti.type = 'text'; ti.value = f.target;
      ti.addEventListener('change', () => { f.target = ti.value.replace(/^[\\/]+/, ''); refresh(); });
      tgt.appendChild(ti); tr.appendChild(tgt);

      const runTd = document.createElement('td');
      const ri = document.createElement('input');
      ri.type = 'text'; ri.value = f.run; ri.placeholder = T('/S  bzw.  /qn /norestart  – leer = nur kopieren');
      if (f.dest === 'scripts') { ri.disabled = true; ri.placeholder = T('Aufruf über eigene CMD-Zeilen (%~dp0)'); }
      if (f.dest === 'office') { ri.disabled = true; ri.placeholder = T('wird vom Office-Modul gestartet'); }
      ri.addEventListener('change', () => { f.run = ri.value; renderFiles(); refresh(); });
      runTd.appendChild(ri);
      const tpl = f.template && Catalog.INSTALLERS.find((t) => t.id === f.template);
      const note = document.createElement('div');
      note.className = 'hint';
      note.style.fontSize = '11px';
      if (f.dest === 'files' && !f.run.trim() && /\.(exe|msi|msix|appx|msixbundle|appxbundle)$/i.test(f.name)) {
        note.textContent = T('Wird nur kopiert, nicht ausgeführt – Parameter eintragen, damit installiert wird.');
        note.style.color = 'var(--warn)';
        const match = Catalog.INSTALLERS.find((t) => t.match.test(f.name));
        if (match) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'btn small mt-s';
          b.textContent = F('Vorlage „{0}“ anwenden', match.name);
          b.addEventListener('click', () => {
            Object.assign(f, { run: match.run, phase: match.phase, template: match.id });
            renderFiles(); refresh();
          });
          note.appendChild(document.createElement('br'));
          note.appendChild(b);
        }
      } else if (tpl) {
        note.textContent = F('Vorlage: {0}. {1}', tpl.name, T(tpl.note));
      } else if (f.detected) {
        note.textContent = F('Erkannt: {0} – Standardschalter vorgeschlagen.', f.detected);
      }
      if (note.textContent) runTd.appendChild(note);
      tr.appendChild(runTd);

      const phTd = document.createElement('td');
      const ps = document.createElement('select');
      [['setup', T('Phase 1')], ['firstlogon', T('Phase 2')]].forEach(([v, l]) => {
        const o = document.createElement('option'); o.value = v; o.textContent = l;
        if (f.phase === v) o.selected = true; ps.appendChild(o);
      });
      ps.addEventListener('change', () => { f.phase = ps.value; refresh(); });
      phTd.appendChild(ps); tr.appendChild(phTd);

      const actTd = document.createElement('td');
      const del = document.createElement('button');
      del.className = 'btn small icon danger'; del.textContent = '✕';
      del.addEventListener('click', () => {
        state.files.items = state.files.items.filter((x) => x !== f);
        renderFiles(); refresh();
      });
      actTd.appendChild(del); tr.appendChild(actTd);
      tbody.appendChild(tr);
    }
  }

  /* ---------------- Treiber ---------------- */

  /* ---------------- Win-ProfileKit-Profile ---------------- */

  /*  src: gemerkte Quelle (siehe "Quellen merken") - beim Laden des Projekts
      werden Profil und profilekit.exe darueber wieder eingebunden. */
  async function applyProfileFile(item, file) {
    const info = await Importers.parsePkProfile(new Uint8Array(await file.arrayBuffer()));
    Object.assign(item, {
      profileName: info.name, sourceUser: info.sourceUser, sourceMachine: info.sourceMachine,
      modules: info.modules, format: info.format, blob: file, blobPresent: true
    });
    return info;
  }

  async function addProfileFile(file, src) {
    try {
      const name = file.name.replace(/\.pkprofile$/i, '');
      const existing = state.profiles.items.find((p) => p.name.toLowerCase() === name.toLowerCase());
      const item = existing || { name, user: '', enabled: true };
      const info = await applyProfileFile(item, file);
      item.src = src || null;
      srcState.delete(item);
      if (!existing) state.profiles.items.push(item);
      state.profiles.enabled = true;
      /* 7z-Profile entpackt profilekit.exe mit 7-Zip: ohne mitgeliefertes 7zr.exe
         kommt es ueber die Anwendungen (Phase 2 wendet die Profile danach an) */
      if (info.format === '7z' && !state.edge.exe && addSevenZipApp(true)) {
        logImport(T('7-Zip in die Anwendungen übernommen – für die 7z-Profile.'), 'ok');
      }
      syncInputs();
      logImport(F('Profil {0}: {1} Module', name, info.modules.length), 'ok');
    } catch (e) {
      toast(F('{0}: {1}', file.name, e.message), 'err');
    }
  }

  async function setProfileExe(file, src) {
    state.profiles.exe = file; state.profiles.exePresent = true;
    state.profiles.exeSrc = src || null;
    srcState.delete(state.profiles);
    /* Version anzeigen, damit sichtbar ist, welche profilekit.exe ins Paket geht, und
       den Light-Build erkennen (braucht die .NET-Runtime, die dem Zielrechner fehlt) */
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      state.profiles.exeVersion = Importers.readExeVersion(bytes);
      state.profiles.exeRuntime = Importers.readExeRuntime(bytes);
    } catch (err) { state.profiles.exeVersion = null; state.profiles.exeRuntime = null; }
  }

  /* Ab dieser Version liest profilekit.exe 7z-Profile (profilekit ... --7z) */
  const PROFILEKIT_MIN_7Z = '2.0.0';

  /*  Warnungen zur gewaehlten profilekit.exe: Der Light-Build startet auf dem frisch
      installierten Zielrechner nicht (keine .NET-Runtime), aeltere Versionen lesen
      7z-Profile als ZIP und brechen mit "End of Central Directory record could not
      be found" ab. */
  function profileExeWarnings() {
    const pr = state.profiles;
    const out = [];
    if (!pr.exe) return out;
    if (pr.exeRuntime === 'framework') {
      out.push(T('Das ist der Light-Build von profilekit.exe – er braucht die .NET-Runtime, die auf dem frisch installierten Zielrechner fehlt. profilekit.exe aus profilekit-cli-…-win-x64.zip wählen (eigenständig, ohne .NET).'));
    }
    const has7z = pr.items.some((p) => p.enabled && p.format === '7z');
    if (has7z && pr.exeVersion && Importers.compareVersions(pr.exeVersion, PROFILEKIT_MIN_7Z) < 0) {
      out.push(F('profilekit.exe {0} kann keine 7z-Profile lesen (erst ab {1}) – Phase 1 und 2 brechen damit ab. Neuere profilekit.exe wählen.', pr.exeVersion, PROFILEKIT_MIN_7Z));
    } else if (has7z && !pr.exeVersion) {
      out.push(F('Version von profilekit.exe nicht erkannt – 7z-Profile liest erst Version {0} oder neuer.', PROFILEKIT_MIN_7Z));
    }
    return out;
  }

  /*  Ueber den Dialog der File System Access API (Chrome, Edge) - nur so gibt es
      Handles, die sich fuer das naechste Laden des Projekts merken lassen. */
  async function pickProfileExe() {
    let hs;
    try {
      hs = await window.showOpenFilePicker({ id: 'oem-profilekit', multiple: false,
        types: [{ description: 'profilekit.exe', accept: { 'application/octet-stream': ['.exe'] } }] });
    } catch (e) { if (!e || e.name !== 'AbortError') toast(F('Ordner nicht verfügbar: {0}', e.message), 'err'); return; }
    const f = await hs[0].getFile();
    if (!/\.exe$/i.test(f.name)) { toast(T('Bitte profilekit.exe wählen.'), 'err'); return; }
    await setProfileExe(f, await rememberSource(hs[0], 'file'));
    renderSourceBar(); renderProfiles(); refresh();
  }

  async function pickProfiles() {
    let hs;
    try {
      hs = await window.showOpenFilePicker({ id: 'oem-profiles', multiple: true,
        types: [{ description: T('Win-ProfileKit-Profil'), accept: { 'application/zip': ['.pkprofile'] } }] });
    } catch (e) { if (!e || e.name !== 'AbortError') toast(F('Ordner nicht verfügbar: {0}', e.message), 'err'); return; }
    for (const h of hs || []) await addProfileFile(await h.getFile(), await rememberSource(h, 'file'));
    renderSourceBar(); renderProfiles(); refresh();
  }

  /* winget-IDs der Profile in die Anwendungsliste, damit die Programme vor dem Anwenden installiert sind */
  function addProfilePackages() {
    const have = new Set(state.apps.items.filter((p) => p.manager === 'winget').map((p) => p.id.toLowerCase()));
    let added = 0;
    for (const p of state.profiles.items.filter((x) => x.enabled)) {
      for (const m of p.modules || []) {
        if (!m.wingetId || have.has(m.wingetId.toLowerCase())) continue;
        state.apps.items.push(Importers.mkPkg({ id: m.wingetId, name: m.name, manager: 'winget', source: 'winget' }));
        have.add(m.wingetId.toLowerCase());
        added++;
      }
    }
    if (added) state.apps.enabled = true;
    toast(added ? F('{0} Pakete in die Anwendungen übernommen.', added) : T('Alle Pakete der Profile sind schon in der Liste.'), added ? 'ok' : '');
    renderApps(); syncInputs(); refresh();
  }

  /*  7z-Profile: profilekit.exe sucht 7-Zip zuerst in 7-Zip\7z.exe neben sich - dort
      landet das eigenstaendige 7zr.exe/7za.exe des Edge-Moduls. Sonst nimmt es ein
      installiertes 7-Zip; das kommt aber erst mit den Anwendungen, also zu spaet
      fuer die Windows-Einstellungen in Phase 1. */
  function renderProfiles7z() {
    const warn = profileExeWarnings();
    $('#profilesExeHint').textContent = warn.join(' ');
    $('#profilesExeHint').hidden = !warn.length;
    const on = state.profiles.items.filter((p) => p.enabled && p.format === '7z');
    const appHas7z = state.apps.enabled && state.apps.items.some((p) => p.enabled && p.manager === 'winget' && p.id.toLowerCase() === '7zip.7zip');
    const phase1 = state.profiles.phase1Windows && on.some((p) => (p.modules || []).some((m) => /^windows\./i.test(m.id)));
    $('#profiles7zRow').hidden = !on.length;
    $('#btnProfiles7zip').hidden = !on.length || appHas7z;
    $('#profiles7zInfo').textContent = !on.length ? ''
      : state.edge.exe ? F('{0} {1} – kommt als 7-Zip\\7z.exe neben profilekit.exe (gemeinsam mit dem Edge-Modul)', Templates.edgeSevenZipName(state), state.edge.exeVersion || '').replace(/\s+–/, ' –')
      : appHas7z ? T('7-Zip kommt über die Anwendungen (winget 7zip.7zip).') : '';
    $('#profiles7zHint').textContent = !on.length || state.edge.exe ? ''
      : !appHas7z ? T('7z-Profile brauchen auf dem Zielrechner 7-Zip – 7zr.exe mitliefern oder 7-Zip in die Anwendungen übernehmen.')
      : phase1 ? T('Phase 1 läuft vor den Anwendungen – für die Windows-Einstellungen aus 7z-Profilen 7zr.exe mitliefern.') : '';
  }

  function renderProfiles() {
    const exeInfo = $('#profilesExeInfo');
    exeInfo.textContent = state.profiles.exe
      ? (state.profiles.exeVersion
        ? F('profilekit.exe {0} ({1})', state.profiles.exeVersion, fmtSize(byteSize(state.profiles.exe)))
        : F('profilekit.exe ({0})', fmtSize(byteSize(state.profiles.exe))))
      : srcState.get(state.profiles) === 'perm' ? F('Quelle „{0}“ bekannt – oben „Quellen einbinden“', state.profiles.exeSrc.name)
      : srcState.get(state.profiles) === 'gone' ? F('Quelle „{0}“ nicht mehr vorhanden – Datei neu wählen', state.profiles.exeSrc.name)
      : T('profilekit.exe fehlt – wird als Hinweisdatei angelegt');
    exeInfo.style.color = state.profiles.exe ? '' : 'var(--warn)';
    renderProfiles7z();

    const tbody = $('#profilesTable tbody');
    tbody.innerHTML = '';
    if (!state.profiles.items.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted" style="padding:18px;text-align:center">' + T('Keine Profile hinzugefügt.') + '</td></tr>';
      return;
    }
    for (const p of state.profiles.items) {
      const tr = document.createElement('tr');
      tr.className = p.enabled ? '' : 'off';

      const cbTd = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = p.enabled;
      cb.addEventListener('change', () => { p.enabled = cb.checked; tr.className = p.enabled ? '' : 'off'; refresh(); });
      cbTd.appendChild(cb); tr.appendChild(cbTd);

      const nameTd = document.createElement('td');
      nameTd.innerHTML = '<span class="mono"></span><br><span class="muted" style="font-size:11px"></span>';
      nameTd.querySelector('.mono').textContent = Templates.profileFile(p);
      const sub = nameTd.querySelector('.muted');
      if (p.blob) {
        sub.textContent = [p.sourceUser && p.sourceMachine ? p.sourceUser + '@' + p.sourceMachine : '', p.format === '7z' ? '7-Zip' : '', fmtSize(byteSize(p.blob))].filter(Boolean).join(' · ');
      } else {
        const ss = srcState.get(p);
        sub.textContent = ss === 'perm' ? F('Quelle „{0}“ bekannt – oben „Quellen einbinden“', p.src.name)
          : ss === 'gone' ? F('Quelle „{0}“ nicht mehr vorhanden – Datei neu wählen', p.src.name)
          : T('fehlt – nicht im Archiv');
        sub.style.color = 'var(--warn)';
      }
      tr.appendChild(nameTd);

      const modTd = document.createElement('td');
      const mods = p.modules || [];
      const win = mods.filter((m) => /^windows\./i.test(m.id)).length;
      modTd.textContent = F('{0} Programme, {1} Windows', mods.length - win, win);
      modTd.title = mods.map((m) => m.name + (m.wingetId ? ' (' + m.wingetId + ')' : '') + (m.keyfiles ? ' – Keyfile' : '')).join('\n');
      tr.appendChild(modTd);

      const userTd = document.createElement('td');
      const ui = document.createElement('input');
      ui.type = 'text'; ui.value = p.user || ''; ui.placeholder = T('leer = Benutzer der ersten Anmeldung');
      ui.addEventListener('change', () => { p.user = ui.value.trim(); refresh(); });
      userTd.appendChild(ui); tr.appendChild(userTd);

      const actTd = document.createElement('td');
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'btn small'; del.textContent = '✕'; del.title = T('Entfernen');
      del.addEventListener('click', () => { state.profiles.items.splice(state.profiles.items.indexOf(p), 1); renderProfiles(); refresh(); });
      actTd.appendChild(del); tr.appendChild(actTd);
      tbody.appendChild(tr);
    }
  }

  /* ---------------- Edge-Profil-Backups ---------------- */

  /*  Archive von Backup-EdgeProfile.ps1 (github.com/dmatrix68-boop/edge-profile-backup).
      Gelesen werden nur Manifest und Inhaltsverzeichnis; das Archiv geht
      unveraendert ins ZIP. src wie bei den Profilen (Quellen merken). */
  async function applyEdgeFile(item, file) {
    const info = await Importers.parseEdgeBackup(file, file.name);
    Object.assign(item, { info, blob: file, blobPresent: true });
    if (!item.profile) item.profile = 'Default';
    return info;
  }

  async function addEdgeBackup(file, src) {
    try {
      const existing = state.edge.items.find((b) => b.name.toLowerCase() === file.name.toLowerCase());
      const item = existing || { name: file.name, profile: 'Default', user: '', enabled: true };
      const info = await applyEdgeFile(item, file);
      item.src = src || null;
      srcState.delete(item);
      if (!existing) state.edge.items.push(item);
      state.edge.enabled = true;
      /* .7z braucht auf dem Zielrechner 7-Zip: ohne mitgeliefertes 7zr.exe
         kommt 7-Zip ueber die Anwendungen (laufen in Phase 2 vorher) */
      if (info.format === '7z' && !state.edge.exe && addSevenZipApp(true)) {
        logImport(T('7-Zip in die Anwendungen übernommen – für das Entpacken der .7z-Backups.'), 'ok');
      }
      syncInputs();
      logImport(F('Edge-Backup {0}: Profil {1} von {2}', file.name, info.profile || '?', info.computer || '?'), 'ok');
      if (info.note && !info.manifest) logImport(F('{0}: Manifest nicht gelesen ({1})', file.name, info.note), 'warnl');
    } catch (e) {
      toast(F('{0}: {1}', file.name, e.message), 'err');
    }
  }

  async function pickEdgeBackups() {
    let hs;
    try {
      hs = await window.showOpenFilePicker({ id: 'oem-edgebackup', multiple: true,
        types: [{ description: T('Edge-Profil-Backup'), accept: { 'application/zip': ['.zip'], 'application/x-7z-compressed': ['.7z'] } }] });
    } catch (e) { if (!e || e.name !== 'AbortError') toast(F('Ordner nicht verfügbar: {0}', e.message), 'err'); return; }
    for (const h of hs || []) await addEdgeBackup(await h.getFile(), await rememberSource(h, 'file'));
    renderSourceBar(); renderEdge(); refresh();
  }

  /* .7z braucht auf dem Zielrechner 7-Zip - die Anwendungen laufen in Phase 2 vorher */
  function addSevenZipApp(quiet) {
    if (state.apps.items.some((p) => p.manager === 'winget' && p.id.toLowerCase() === '7zip.7zip')) {
      if (!quiet) toast(T('7-Zip ist schon in der Liste.'), '');
      return false;
    }
    state.apps.items.push(Importers.mkPkg({ id: '7zip.7zip', name: '7-Zip', manager: 'winget', source: 'winget' }));
    state.apps.enabled = true;
    if (!quiet) toast(T('7-Zip in die Anwendungen übernommen.'), 'ok');
    renderApps(); syncInputs(); refresh();
    return true;
  }

  /*  Eigenstaendiges 7-Zip (7zr.exe aus 7-zip.org oder 7za.exe aus "7-Zip Extra")
      neben Restore-EdgeProfile.ps1 - entpackt .7z ohne Installation und Netz.
      7z.exe allein reicht nicht, es braucht 7z.dll. */
  async function setEdgeSevenZip(file) {
    if (!/^7z[ar]\.exe$/i.test(file.name)) { toast(T('Bitte 7zr.exe oder 7za.exe wählen – 7z.exe braucht zusätzlich 7z.dll.'), 'err'); return; }
    state.edge.exe = file;
    state.edge.exeName = file.name;
    try { state.edge.exeVersion = Importers.readExeVersion(new Uint8Array(await file.slice(0, 4 * 1024 * 1024).arrayBuffer())); }
    catch (e) { state.edge.exeVersion = null; }
    renderEdge(); renderProfiles(); refresh();
  }

  function renderEdge() {
    const firstlogon = state.edge.mode === 'firstlogon';
    const has7z = state.edge.items.some((b) => b.enabled && /\.7z$/i.test(b.name));
    const appHas7z = state.apps.enabled && state.apps.items.some((p) => p.enabled && p.manager === 'winget' && p.id.toLowerCase() === '7zip.7zip');
    const need7z = has7z && !state.edge.exe && !appHas7z;
    const hint = $('#edge7zHint');
    hint.textContent = need7z ? T('.7z-Archive brauchen auf dem Zielrechner 7-Zip – 7zr.exe mitliefern oder 7-Zip in die Anwendungen übernehmen.') : '';
    $('#btnEdge7zip').hidden = !has7z || appHas7z;
    const exeInfo = $('#edgeExeInfo');
    exeInfo.textContent = state.edge.exe
      ? F('{0} {1} ({2}) – wird neben dem Skript mitgeliefert', Templates.edgeSevenZipName(state), state.edge.exeVersion || '', fmtSize(byteSize(state.edge.exe))).replace(/\s+\(/, ' (')
      : state.edge.exeName ? F('{0} fehlt – nicht in der Projektdatei, bitte neu wählen', state.edge.exeName)
      : appHas7z ? T('7-Zip kommt über die Anwendungen (winget 7zip.7zip).')
      : T('kein 7-Zip mitgeliefert – für .zip-Backups nicht nötig');
    exeInfo.style.color = !state.edge.exe && state.edge.exeName ? 'var(--warn)' : '';
    $('#btnEdgeExeClear').hidden = !state.edge.exe && !state.edge.exeName;
    $('#edgeModeHint').textContent = firstlogon
      ? T('Wird in Phase 2 vor dem ersten Start von Edge zurückgespielt – ohne die Extension-Pakete, die bringt die Konto-Synchronisierung. Deren Einstellungen greifen, sobald sie dieselben Erweiterungen installiert hat.')
      : T('Legt auf dem öffentlichen Desktop die Verknüpfung „Edge-Profil wiederherstellen“ an. Erst im Edge-Konto anmelden, Erweiterungen synchronisieren lassen, dann die Verknüpfung starten.');

    const tbody = $('#edgeTable tbody');
    tbody.innerHTML = '';
    if (!state.edge.items.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted" style="padding:18px;text-align:center">' + T('Keine Edge-Backups hinzugefügt.') + '</td></tr>';
      return;
    }
    for (const b of state.edge.items) {
      const tr = document.createElement('tr');
      tr.className = b.enabled ? '' : 'off';

      const cbTd = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = b.enabled;
      cb.addEventListener('change', () => { b.enabled = cb.checked; tr.className = b.enabled ? '' : 'off'; renderEdge(); refresh(); });
      cbTd.appendChild(cb); tr.appendChild(cbTd);

      const nameTd = document.createElement('td');
      nameTd.innerHTML = '<span class="mono"></span><br><span class="muted" style="font-size:11px"></span>';
      nameTd.querySelector('.mono').textContent = Templates.edgeBackupFile(b);
      const sub = nameTd.querySelector('.muted');
      if (b.blob) {
        sub.textContent = [b.info && b.info.format === '7z' ? '7-Zip' : 'ZIP', fmtSize(byteSize(b.blob))].join(' · ');
      } else {
        const ss = srcState.get(b);
        sub.textContent = ss === 'perm' ? F('Quelle „{0}“ bekannt – oben „Quellen einbinden“', b.src.name)
          : ss === 'gone' ? F('Quelle „{0}“ nicht mehr vorhanden – Datei neu wählen', b.src.name)
          : T('fehlt – nicht im Archiv');
        sub.style.color = 'var(--warn)';
      }
      tr.appendChild(nameTd);

      /* Quelle: Rechner/Benutzer, Profil, Edge-Version, Zeitpunkt */
      const srcTd = document.createElement('td');
      const i = b.info || {};
      srcTd.innerHTML = '<span></span><br><span class="muted" style="font-size:11px"></span>';
      srcTd.firstChild.textContent = [i.user && i.computer ? i.computer + '\\' + i.user : i.computer, i.profile].filter(Boolean).join(' · ') || '–';
      srcTd.lastChild.textContent = [i.created, i.edgeVersion ? 'Edge ' + i.edgeVersion : '', i.itemCount ? F('{0} Dateien', i.itemCount) : '',
        i.extensions ? T('mit Extension-Paketen') : '', i.note && !i.manifest ? F('Manifest nicht gelesen: {0}', i.note) : ''].filter(Boolean).join(' · ');
      tr.appendChild(srcTd);

      const profTd = document.createElement('td');
      const pi = document.createElement('input');
      pi.type = 'text'; pi.value = b.profile || 'Default'; pi.placeholder = 'Default';
      pi.addEventListener('change', () => { b.profile = pi.value.trim() || 'Default'; pi.value = b.profile; refresh(); });
      profTd.appendChild(pi); tr.appendChild(profTd);

      const userTd = document.createElement('td');
      const ui = document.createElement('input');
      ui.type = 'text'; ui.value = b.user || '';
      ui.disabled = !firstlogon;
      ui.placeholder = firstlogon ? T('leer = Benutzer der ersten Anmeldung') : T('wer die Verknüpfung startet');
      ui.addEventListener('change', () => { b.user = ui.value.trim(); refresh(); });
      userTd.appendChild(ui); tr.appendChild(userTd);

      const actTd = document.createElement('td');
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'btn small'; del.textContent = '✕'; del.title = T('Entfernen');
      del.addEventListener('click', () => { state.edge.items.splice(state.edge.items.indexOf(b), 1); renderEdge(); refresh(); });
      actTd.appendChild(del); tr.appendChild(actTd);
      tbody.appendChild(tr);
    }
  }

  function fmtSize(n) {
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  /* Ordnernamen muessen eindeutig sein - jedes Paket ist ein Verzeichnis. */
  function uniqueDriverName(name, self) {
    const base = Templates.driverFolder(name);
    const taken = new Set(state.drivers.items.filter((d) => d !== self).map((d) => Templates.driverFolder(d.name).toLowerCase()));
    let n = base, i = 2;
    while (taken.has(n.toLowerCase())) n = base + ' (' + (i++) + ')';
    return n;
  }

  function driverStats(d) {
    const files = (d.files || []).filter((f) => f.blob);
    return {
      count: files.length,
      inf: files.filter((f) => /\.inf$/i.test(f.rel)).length,
      size: files.reduce((a, f) => a + byteSize(f.blob), 0)
    };
  }

  async function addDriverPackage(name, entries) {
    const d = { name: uniqueDriverName(name, null), dest: 'pnp', models: '', enabled: true, files: [] };
    state.drivers.items.push(d);
    for (const e of entries) d.files.push({ rel: e.rel, blob: e.file });
    if (!state.drivers.enabled) state.drivers.enabled = true;
    return d;
  }

  let driverRefill = null;

  /* Datei fuer einen Platzhalter unter "Eigene Dateien" neu waehlen. */
  async function pickFileFor(f) {
    if (hasPickers) {
      let hs;
      try { hs = await window.showOpenFilePicker({ id: 'oem-files', multiple: false }); }
      catch (e) { if (!e || e.name !== 'AbortError') toast(F('Ordner nicht verfügbar: {0}', e.message), 'err'); return; }
      const file = await hs[0].getFile();
      f.blob = file; f.blobPresent = true;
      f.src = await rememberSource(hs[0], 'file');
      srcState.delete(f);
      if (file.name !== f.name) toast(F('„{0}“ zugeordnet (Eintrag hieß „{1}“).', file.name, f.name), 'warn');
      else toast(F('„{0}“ zugeordnet.', file.name), 'ok');
      renderSourceBar(); renderFiles(); refresh();
      return;
    }
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.addEventListener('change', async () => {
      const file = inp.files[0];
      if (!file) return;
      f.blob = file;
      f.blobPresent = true;
      f.src = null;
      if (file.name !== f.name) toast(F('„{0}“ zugeordnet (Eintrag hieß „{1}“).', file.name, f.name), 'warn');
      else toast(F('„{0}“ zugeordnet.', file.name), 'ok');
      renderFiles(); refresh();
    });
    inp.click();
  }

  function renderDrivers() {
    const tbody = $('#driversTable tbody');
    tbody.innerHTML = '';
    const items = state.drivers.items;
    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted" style="padding:18px;text-align:center">' +
        T('Noch keine Treiberpakete – Ordner hinzufügen oder leeres Paket anlegen.') + '</td></tr>';
    }
    for (const d of items) {
      const tr = document.createElement('tr');
      tr.className = d.enabled ? '' : 'off';

      const cbTd = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = d.enabled;
      cb.addEventListener('change', () => { d.enabled = cb.checked; tr.className = d.enabled ? '' : 'off'; refresh(); });
      cbTd.appendChild(cb); tr.appendChild(cbTd);

      const nameTd = document.createElement('td');
      const ni = document.createElement('input');
      ni.type = 'text'; ni.value = d.name;
      ni.addEventListener('change', () => { d.name = uniqueDriverName(ni.value, d); ni.value = d.name; refresh(); });
      nameTd.appendChild(ni); tr.appendChild(nameTd);

      const st = driverStats(d);
      const infoTd = document.createElement('td');
      infoTd.innerHTML = '<span></span><br><span class="muted" style="font-size:11px"></span>';
      if (st.count) {
        infoTd.firstChild.textContent = F(st.count === 1 ? '{0} Datei · {1} INF' : '{0} Dateien · {1} INF', st.count, st.inf);
        infoTd.lastChild.textContent = fmtSize(st.size);
        if (!st.inf) {
          infoTd.lastChild.textContent += ' – ' + T('keine INF-Datei: EXE-Installer gehören unter „Eigene Dateien“');
          infoTd.lastChild.style.color = 'var(--warn)';
        }
      } else if (d.missing) {
        infoTd.firstChild.textContent = F('fehlt – {0} Dateien nicht im Archiv', d.missing);
        infoTd.firstChild.style.color = 'var(--warn)';
        infoTd.lastChild.textContent = d.srcName
          ? F('Zuletzt aus Ordner „{0}“ – bitte neu wählen', d.srcName)
          : T('Treiberdateien fehlen – Ordner neu wählen');
      } else {
        infoTd.firstChild.textContent = T('leer');
        infoTd.lastChild.textContent = T('Dateien später in den Ordner kopieren');
      }
      if (!st.count) {
        const pick = document.createElement('button');
        pick.type = 'button'; pick.className = 'btn small mt-s';
        pick.textContent = T('Ordner wählen …');
        pick.addEventListener('click', () => { driverRefill = d; $('#driversFolderInput').click(); });
        infoTd.appendChild(document.createElement('br'));
        infoTd.appendChild(pick);
      }
      tr.appendChild(infoTd);

      const destTd = document.createElement('td');
      const ds = document.createElement('select');
      [['pnp', T('pnputil (Phase-Installation)')], ['winpe', T('Windows Setup ($WinPEDriver$)')]].forEach(([v, l]) => {
        const o = document.createElement('option'); o.value = v; o.textContent = l;
        if ((d.dest || 'pnp') === v) o.selected = true; ds.appendChild(o);
      });
      ds.addEventListener('change', () => { d.dest = ds.value; renderDrivers(); refresh(); });
      destTd.appendChild(ds); tr.appendChild(destTd);

      const modTd = document.createElement('td');
      const mi = document.createElement('input');
      mi.type = 'text'; mi.value = d.models || '';
      if (d.dest === 'winpe') {
        mi.disabled = true; mi.value = ''; mi.placeholder = T('Setup wählt selbst nach Hardware');
      } else {
        mi.placeholder = T('alle Geräte – z. B. Latitude 5440; ThinkPad T14 Gen 3');
      }
      mi.addEventListener('change', () => { d.models = mi.value; refresh(); });
      modTd.appendChild(mi); tr.appendChild(modTd);

      const actTd = document.createElement('td');
      const del = document.createElement('button');
      del.className = 'btn small icon danger'; del.textContent = '✕'; del.title = T('Entfernen');
      del.addEventListener('click', () => {
        state.drivers.items = state.drivers.items.filter((x) => x !== d);
        renderDrivers(); refresh();
      });
      actTd.appendChild(del); tr.appendChild(actTd);
      tbody.appendChild(tr);
    }

    const hint = $('#driversHint');
    const active = items.filter((d) => d.enabled);
    const total = active.reduce((a, d) => a + driverStats(d).size, 0);
    const parts = [];
    if (total) parts.push(F('Zusammen {0} Treiberdateien im ZIP.', fmtSize(total)));
    if (total > 1024 * 1024 * 1024) {
      parts.push(T('Über 1 GB: Das ZIP wird dann sehr groß. „In Ordner exportieren“ (Chrome, Edge) schreibt direkt auf den Stick und spart das Entpacken.'));
    }
    if (total && state.paths.zipRoot === 'both' && active.some((d) => d.dest !== 'winpe' && driverStats(d).count)) {
      parts.push(T('Mit der ZIP-Wurzel „beide Orte“ liegen die pnputil-Pakete doppelt im Archiv.'));
    }
    if (active.some((d) => d.dest === 'winpe')) {
      parts.push(T('$WinPEDriver$ liegt im Wurzelverzeichnis des ZIP und gehört ins Wurzelverzeichnis des Mediums.'));
    }
    hint.textContent = parts.join(' ');
  }

  /* ---------------- Office ---------------- */

  function renderOfficeSummary() {
    const box = $('#officeSummary');
    const xml = state.office.xml || '';
    if (!xml.trim()) { box.innerHTML = '<p class="muted">' + T('Keine Configuration.xml hinterlegt.') + '</p>'; return; }
    let cfg;
    try { cfg = Importers.parseOfficeConfig(xml); }
    catch (e) { box.innerHTML = '<p class="muted">' + T('Nicht lesbar: ') + e.message + '</p>'; return; }

    const silent = /<Display\b[^>]*Level\s*=\s*"None"/i.test(xml);
    const dl = document.createElement('dl');
    const row = (k, v) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.appendChild(dt); dl.appendChild(dd);
    };
    row(T('Architektur'), cfg.edition ? cfg.edition + T(' Bit') : '–');
    row(T('Kanal'), cfg.channel || '–');
    if (cfg.version) row(T('Version'), cfg.version);
    row(T('Produkte'), cfg.products.length ? '' : '–');
    box.innerHTML = '';
    box.appendChild(dl);

    if (cfg.products.length) {
      const ul = document.createElement('ul');
      cfg.products.forEach((p) => {
        const li = document.createElement('li');
        li.textContent = p.id + (p.languages.length ? ' [' + p.languages.join(', ') + ']' : '') +
          (p.excluded.length ? T(' – ohne: ') + p.excluded.join(', ') : '');
        ul.appendChild(li);
      });
      dl.lastChild.appendChild(ul);
    }
    row(T('MSI-Vorgänger entfernen'), cfg.removeMSI ? T('ja') : T('nein'));
    row(T('Updates'), cfg.updatesEnabled === null ? T('Standard') : cfg.updatesEnabled);
    row(T('Benutzereinstellungen'), F('{0} Einträge', cfg.appSettings));

    const warn = document.createElement('p');
    warn.className = 'hint';
    if (silent) {
      warn.textContent = T('Unbeaufsichtigte Installation ist konfiguriert (Display Level="None").');
    } else {
      warn.innerHTML = T('Kein <code>&lt;Display Level="None" AcceptEULA="TRUE" /&gt;</code> – die Installation würde eine Oberfläche anzeigen. ');
      const b = document.createElement('button');
      b.className = 'btn small'; b.textContent = T('Automatisch ergänzen');
      b.addEventListener('click', () => {
        state.office.xml = Importers.ensureSilentDisplay(state.office.xml);
        $('#officeXml').value = state.office.xml;
        renderOfficeSummary(); refresh();
        toast(T('Display-Element ergänzt.'), 'ok');
      });
      warn.appendChild(b);
    }
    box.appendChild(warn);
  }

  /*  Zielsystem -> UseConfigurationSet (siehe Issue #474 bei Schneegans und
      eigene Tests): Ab Windows 11 24H2 kopiert Setup $OEM$ nur mit true, ein
      ConfigSetRoot entsteht dort nicht. Bis 23H2 kopiert Setup mit true alles,
      was neben der Antwortdatei liegt, nach C:\Windows\ConfigSetRoot - das
      ganze Medium, bei Ventoy die ganze Datenpartition; mit false wird
      sources\$OEM$ kopiert. */
  const NEW_SETUP_BUILD = 26100;

  function applyConfigSetMode() {
    const m = state.options.configSetMode;
    state.options.configSetMode = m === 'old' || m === 'mixed' ? m : 'new';
    state.options.configSet = state.options.configSetMode !== 'old';
  }

  /* UseConfigurationSet wirkt nur, wenn eine autounattend.xml erzeugt wird. */
  function configSetActive() {
    return state.options.configSet !== false && state.options.trigger !== 'setupcomplete';
  }

  function renderConfigSetHint() {
    const h = $('#configSetHint');
    if (!h) return;
    let txt = '', warn = false;
    if (state.options.trigger === 'setupcomplete') {
      txt = T('Ohne autounattend.xml ohne Wirkung – $OEM$ gehört dann nach sources\\.');
    } else if (state.options.configSetMode === 'old') {
      txt = T('UseConfigurationSet=false: Setup kopiert sources\\$OEM$, eine Kopie des Mediums entsteht nicht. Achtung: Windows 11 ab 24H2 kopiert $OEM$ damit überhaupt nicht – kein Installationsordner, keine Phase 2.');
      warn = state.paths.zipRoot === 'oem';
      if (warn) txt += ' ' + T('Die Ablage steht auf „Wurzelverzeichnis“ – ohne UseConfigurationSet braucht Setup aber sources\\$OEM$.');
    } else if (state.paths.zipRoot === 'sources') {
      txt = T('Achtung: Mit UseConfigurationSet=true sucht Setup $OEM$ im Wurzelverzeichnis – die Ablage „sources“ allein wird ignoriert.');
      warn = true;
    } else if (state.options.configSetMode === 'mixed') {
      txt = T('UseConfigurationSet=true für beide Generationen. Auf Windows 10 und Windows 11 bis 23H2 kopiert Setup damit alles, was neben der Antwortdatei liegt, nach C:\\Windows\\ConfigSetRoot – das ganze Medium (mehrere GB), bei Ventoy die ganze Datenpartition. Ab 24H2 entsteht kein ConfigSetRoot.');
      warn = true;
    } else {
      txt = T('UseConfigurationSet=true: Ab Windows 11 24H2 kopiert Setup $OEM$ nur mit diesem Wert; ein ConfigSetRoot entsteht dort nicht. Für ältere Builds „Windows 10 / Windows 11 bis 23H2“ wählen – dort würde das ganze Medium nach C:\\Windows\\ConfigSetRoot kopiert.');
    }
    h.textContent = txt;
    h.style.color = warn ? 'var(--warn)' : '';
  }

  function renderUnattend() {
    renderConfigSetHint();
    const box = $('#unattendBox');
    const drop = $('#btnUnattendDrop');
    box.innerHTML = '';
    if (state.options.trigger === 'setupcomplete') { drop.hidden = true; return; }

    const u = state.unattend || {};
    if (!u.xml) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = T('Es wird eine eigenständige autounattend.xml erzeugt, die nur die Skripte startet. ' +
        'Wenn Sie bereits eine Antwortdatei verwenden, importieren Sie diese hier – der Generator ergänzt sie, ' +
        'statt sie zu ersetzen.');
      box.appendChild(p);
      drop.hidden = true;
      return;
    }

    drop.hidden = false;
    const dl = document.createElement('dl');
    const row = (k, v) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.appendChild(dt); dl.appendChild(dd);
    };
    row(T('Importierte Datei'), u.name);
    row(T('Vorhandene Befehle'), String(u.info.commandCount));
    row(T('Passes'), u.info.passes.filter(Boolean).join(', ') || '–');
    row(T('UseConfigurationSet'), (u.info.useConfigurationSet ? 'true' : 'false') +
      (configSetActive() && !u.info.useConfigurationSet ? ' → true' + T(' (setzt der Generator)') : '') +
      (state.options.configSetMode === 'old' && u.info.useConfigurationSet ? ' → false' + T(' (setzt der Generator)') : ''));
    if (u.info.productKey) row(T('Produktschlüssel'), u.info.productKey);
    box.appendChild(dl);

    const p = document.createElement('p');
    p.className = 'hint';
    if (u.info.useConfigurationSet || configSetActive()) {
      p.innerHTML = T('<b>UseConfigurationSet=true:</b> Windows Setup sucht den <code>$OEM$</code>-Ordner neben der ' +
        'Antwortdatei, also im <b>Wurzelverzeichnis</b> des Mediums – nicht unter <code>sources\\</code>. ' +
        'Die Ablage steht deshalb auf „beide Orte“.');
      p.style.color = 'var(--warn)';
    } else {
      p.textContent = T('Die Aufrufe werden mit fortlaufender Order in die vorhandenen Blöcke eingefügt; ' +
        'bereits vorhandene Einträge des Generators werden dabei ersetzt.');
    }
    box.appendChild(p);
  }

  /* ---------------- Windows-Komponenten ---------------- */

  function renderFeatures() {
    const box = $('#featuresList');
    const filter = ($('#featuresFilter').value || '').toLowerCase();
    box.innerHTML = '';

    for (const f of Catalog.FEATURES) {
      const haystack = [f.id, f.label, f.cat, f.desc || '', T(f.label), T(f.cat), T(f.desc || '')]
        .join(' ').toLowerCase();
      if (filter && !haystack.includes(filter)) continue;
      const on = state.features.selected.includes(f.id);
      const lab = document.createElement('label');
      lab.className = 'tweak' + (on ? ' sel' : '');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = on;
      cb.addEventListener('change', () => {
        if (cb.checked) { if (!state.features.selected.includes(f.id)) state.features.selected.push(f.id); }
        else state.features.selected = state.features.selected.filter((x) => x !== f.id);
        lab.classList.toggle('sel', cb.checked);
        renderFeatureHints();
        refresh();
      });
      const marks = [];
      if (f.pro) marks.push(T('nur Pro/Enterprise'));
      if (f.vt) marks.push(T('VT im BIOS'));
      if (f.net) marks.push(T('Netzwerk'));
      if (f.payload) marks.push(T('Quelle nötig'));
      if (f.reboot) marks.push(T('Neustart nötig'));
      const div = document.createElement('div');
      div.innerHTML = '<div class="cat"></div><div class="t"></div><div class="d"></div>';
      div.querySelector('.cat').textContent = T(f.cat) + (marks.length ? ' · ' + marks.join(' · ') : '');
      div.querySelector('.t').textContent = T(f.label);
      if (f.help) {
        /* Ein Link in einem <label> löst kein Umschalten der Checkbox aus. */
        const a = document.createElement('a');
        a.className = 'help-link';
        a.href = helpUrl(f.help);
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = '?';
        a.title = T('Hilfe bei Microsoft');
        a.setAttribute('aria-label', T('Hilfe bei Microsoft') + ': ' + T(f.label));
        div.querySelector('.t').appendChild(a);
      }
      div.querySelector('.d').textContent = (f.desc ? T(f.desc) + ' ' : '') + f.id;
      lab.appendChild(cb); lab.appendChild(div);
      box.appendChild(lab);
    }
    renderFeatureHints();
  }

  /* Microsoft-Hilfeseiten in der Sprache der Oberfläche. */
  function helpUrl(url) {
    return url.replace('{loc}', I18n.lang === 'en' ? 'en-us' : 'de-de');
  }

  function renderFeatureHints() {
    const sel = Catalog.FEATURES.filter((f) => state.features.selected.includes(f.id));
    const phase = $('#featuresPhaseHint');
    if (phase) {
      const needNet = sel.filter((f) => f.net || f.payload);
      if (state.features.phase === 'setup') {
        phase.innerHTML = T('In Phase 1 wartet Windows Setup auf jeden DISM-Aufruf – das verlängert die Installation ' +
          'erheblich, und nachzuladende Komponenten scheitern dort mangels Netzwerk.') +
          (needNet.length ? ' <b>' + needNet.map((f) => T(f.label)).join(', ') + '</b>' +
            T(' braucht einen Download und gehört deshalb in Phase 2.') : '');
        phase.style.color = needNet.length ? 'var(--warn)' : 'var(--acc2)';
      } else {
        phase.textContent = T('Empfohlen: DISM läuft dann ohne Zeitdruck, und für Features on Demand steht das Netzwerk bereit.');
        phase.style.color = '';
      }
    }
    const vt = $('#featuresVtHint');
    if (vt) {
      const need = sel.filter((f) => f.vt);
      if (!need.length) vt.textContent = '';
      else {
        vt.innerHTML = '<b>' + need.map((f) => T(f.label)).join(', ') + '</b>' +
          T(' – brauchen eingeschaltete Virtualisierung. Fehlt sie (BIOS/UEFI, oder eine VM ohne verschachtelte ' +
            'Virtualisierung), überspringt das Modul diese Komponenten, sonst bliebe der Neustart hängen.');
        vt.style.color = 'var(--warn)';
      }
    }
    const reb = $('#featuresRebootHint');
    if (reb) {
      const need = sel.filter((f) => f.reboot);
      if (!need.length) { reb.textContent = ''; return; }
      reb.innerHTML = '<b>' + need.map((f) => T(f.label)).join(', ') + '</b>' +
        T(' – erst nach einem Neustart nutzbar. Unter Einstellungen → Abschluss lässt sich dafür „Neustart“ ' +
          'einstellen; andernfalls vermerkt das Modul nur HKLM\\SOFTWARE\\OEM-Setup\\RestartNeeded = 1.');
      reb.style.color = 'var(--acc2)';
    }
  }

  /* ---------------- Übersicht ---------------- */

  function renderOverview() {
    const cards = $('#overviewCards');
    const activeApps = state.apps.items.filter((p) => p.enabled).length;
    const data = [
      { on: state.apps.enabled && activeApps > 0, k: T('Anwendungen'), v: activeApps,
        d: T(state.apps.phase === 'setup' ? 'Phase 1' : 'Phase 2') + (Templates.appCacheActive(state) ? ' · ' + T('Offline-Cache') : '') },
      { on: state.office.enabled, k: T('Office (ODT)'), v: T(state.office.enabled ? 'aktiv' : 'aus'), d: state.office.enabled ? T(state.office.phase === 'setup' ? 'Phase 1' : 'Phase 2') : '–' },
      { on: state.tweaks.enabled && state.tweaks.selected.length > 0, k: T('Tweaks'), v: state.tweaks.selected.length, d: T(state.tweaks.phase === 'setup' ? 'Phase 1' : 'Phase 2') },
      { on: state.bloat.enabled && state.bloat.selected.length > 0, k: T('Bloatware'), v: state.bloat.selected.length, d: T('AppX-Pakete') },
      { on: state.features.enabled && state.features.selected.length > 0, k: T('Komponenten'), v: state.features.selected.length, d: T(state.features.phase === 'setup' ? 'Phase 1' : 'Phase 2') },
      { on: state.drivers.enabled && state.drivers.items.some((d) => d.enabled), k: T('Treiber'), v: state.drivers.items.filter((d) => d.enabled).length,
        d: state.drivers.items.some((d) => d.enabled && d.dest !== 'winpe') ? T(state.drivers.phase === 'setup' ? 'Phase 1' : 'Phase 2') : T('Windows Setup') },
      { on: state.files.items.some((f) => f.enabled), k: T('Eigene Dateien'), v: state.files.items.filter((f) => f.enabled).length, d: T('im Archiv') },
      { on: state.profiles.enabled && Templates.activeProfiles(state).length > 0, k: T('Profile'), v: Templates.activeProfiles(state).length,
        d: T(Templates.moduleList(state, 'setup').some((m) => /Restore-Profile/.test(m[0])) ? 'Phase 1 + 2' : 'Phase 2') },
      { on: Templates.activeEdgeBackups(state).length > 0, k: T('Edge-Backups'), v: Templates.activeEdgeBackups(state).length,
        d: T(state.edge.mode === 'firstlogon' ? 'Phase 2' : 'Verknüpfung') },
      { on: state.cleanup.enabled && state.cleanup.selected.length > 0, k: T('Bereinigung'), v: state.cleanup.selected.length,
        d: T('Ende Phase 2') }
    ];
    cards.innerHTML = '';
    data.forEach((c) => {
      const div = document.createElement('div');
      div.className = 'card ' + (c.on ? 'on' : 'off');
      div.innerHTML = '<div class="k"></div><div class="v"></div><div class="d"></div>';
      div.querySelector('.k').textContent = c.k;
      div.querySelector('.v').textContent = c.v;
      div.querySelector('.d').textContent = c.d;
      cards.appendChild(div);
    });

    const flow = $('#flowList');
    flow.innerHTML = '';
    const steps = [];
    steps.push(['Setup', T('Windows Setup kopiert <code>$OEM$\\$1</code> nach ') + esc(state.paths.installRoot) + T(' und <code>$OEM$\\$$</code> nach <code>%WINDIR%</code>')]);
    if (state.drivers.enabled && state.drivers.items.some((d) => d.enabled && d.dest === 'winpe')) {
      steps.push(['Setup', T('Windows Setup lädt die Treiber aus <code>$WinPEDriver$</code>')]);
    }
    steps.push(['P1', T('<code>SetupComplete.cmd</code> startet <code>Install.ps1 -Phase Setup</code> als SYSTEM')]);
    Templates.moduleList(state, 'setup').forEach((m) => steps.push(['P1', esc(T(m[1]))]));
    if (state.custom.cmdEnabled && state.custom.cmd.trim()) steps.push(['P1', T('Eigene CMD-Befehle')]);
    const logon = Templates.moduleList(state, 'firstlogon');
    if (logon.length) {
      steps.push(['P2', T(state.options.phase2Runner === 'task'
        ? 'Geplante Aufgabe <code>OEM-Setup-Phase2</code> startet als SYSTEM bei der ersten Anmeldung'
        : '<code>RunOnce</code> startet <code>Install.ps1 -Phase FirstLogon</code>')]);
      logon.forEach((m) => steps.push(['P2', esc(T(m[1]))]));
    }
    if (state.options.finish === 'reboot') steps.push(['P2', T('Neustart')]);
    if (state.options.finish === 'shutdown') steps.push(['P2', T('Herunterfahren')]);
    steps.forEach((s) => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="ph">' + s[0] + '</span>' + s[1];
      flow.appendChild(li);
    });

    $('#overviewTree').textContent = treeFromPaths(Templates.collapseDriverFiles(previewFiles, I18n.lang === 'en').map((e) => e.path));
  }

  function esc(s) {
    return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  }

  function treeFromPaths(paths) {
    const root = {};
    paths.slice().sort().forEach((p) => {
      let node = root;
      p.split('/').forEach((part) => { node = node[part] = node[part] || {}; });
    });
    const out = [];
    (function walk(node, prefix) {
      const keys = Object.keys(node);
      keys.forEach((k, i) => {
        const last = i === keys.length - 1;
        out.push(prefix + (last ? '└─ ' : '├─ ') + k);
        walk(node[k], prefix + (last ? '   ' : '│  '));
      });
    })(root, '');
    return out.join('\n') || T('(leer)');
  }

  /* ---------------- Vorschau ---------------- */

  function renderPreview() {
    const list = $('#fileList');
    list.innerHTML = '';
    /* Treiberpakete erscheinen als eine Zeile je Paket statt tausender Dateien. */
    const entries = Templates.collapseDriverFiles(previewFiles, I18n.lang === 'en');
    entries.forEach((e) => {
      const b = document.createElement('button');
      b.className = 'f' + (e.path === previewActive ? ' active' : '');
      b.innerHTML = '<span></span>';
      b.querySelector('span').textContent = e.path;
      b.title = e.path;
      b.addEventListener('click', () => { previewActive = e.path; renderPreview(); });
      list.appendChild(b);
    });
    if (!entries.some((e) => e.path === previewActive)) {
      previewActive = entries.length ? entries[0].path : null;
      if (previewActive) return renderPreview();
    }
    const entry = entries.find((e) => e.path === previewActive);
    $('#previewPath').textContent = entry ? (entry.pkg || entry.path) : '–';
    if (entry && entry.pkg) {
      const size = entry.files.reduce((a, f) => a + byteSize(f.data), 0);
      const rels = entry.files.map((f) => f.path.slice(entry.pkg.length + 1)).sort();
      $('#previewBody').textContent = F('{0} Dateien, zusammen {1} – werden unverändert ins Archiv übernommen:', rels.length, fmtSize(size)) +
        '\n\n' + rels.slice(0, 1000).join('\n') + (rels.length > 1000 ? '\n…' : '');
      $('#previewSize').textContent = fmtSize(size);
      return;
    }
    const cur = entry && entry.file;
    if (!cur) { $('#previewBody').textContent = ''; $('#previewSize').textContent = ''; return; }
    if (cur.binary) {
      $('#previewBody').textContent = T('[Binärdatei – ') + (byteSize(cur.data) / 1024).toFixed(0) + T(' KB – wird unverändert ins Archiv übernommen]');
      $('#previewSize').textContent = (byteSize(cur.data) / 1024).toFixed(0) + ' KB';
    } else {
      $('#previewBody').textContent = cur.data;
      $('#previewSize').textContent = new Blob([cur.data]).size + ' ' + T('Bytes') + ' · ' + cur.data.split('\n').length + ' ' + T('Zeilen');
    }
  }

  /* ---------------- Zentrale Aktualisierung ---------------- */

  let refreshTimer = null;
  function refresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      try {
        previewFiles = Templates.build(state);
      } catch (e) {
        console.error(e);
        toast('Fehler beim Erzeugen: ' + e.message, 'err');
        previewFiles = [];
      }
      /* Erst uebersetzen, dann die dynamischen Werte setzen - apply() schreibt
         ganze Elementinhalte neu und wuerde sie sonst wieder ueberbuegeln. */
      I18n.apply();
      $('#badgeApps').textContent = state.apps.items.filter((p) => p.enabled).length;
      /* Tweaks plus importierte .reg-Dateien - je Datei eins, nicht je Zeile */
      $('#badgeTweaks').textContent = state.tweaks.selected.length +
        (state.tweaks.regFiles || []).filter((f) => f.enabled && f.entries.some((e) => e.enabled)).length;
      $('#badgeBloat').textContent = state.bloat.selected.length;
      $('#badgeFeatures').textContent = state.features.selected.length;
      labelHelp();
      $('#badgeDrivers').textContent = state.drivers.items.filter((d) => d.enabled).length;
      $('#badgeFiles').textContent = state.files.items.filter((f) => f.enabled).length;
      $('#badgeProfiles').textContent = state.profiles.items.filter((p) => p.enabled).length;
      renderProfiles7z();
      $('#badgeEdge').textContent = state.edge.items.filter((b) => b.enabled).length;
      const rel = Templates.relFromRoot(state.paths.installRoot);
      $('#officeSetupPath').textContent = '$OEM$\\$1\\' + rel + '\\Office\\setup.exe';
      $('#filesTargetPath').textContent = state.paths.installRoot.replace(/\\+$/, '') + '\\Files';
      $('#setKeepInstallLabel').textContent = state.paths.installRoot.replace(/\\+$/, '');
      const wingetApps = state.apps.enabled && state.apps.items.some((p) => p.enabled && p.manager === 'winget');
      const systemContext = state.apps.phase === 'setup' ||
        (state.options.trigger === 'setupcomplete' && state.options.phase2Runner === 'task');
      let hint;
      if (wingetApps && systemContext) {
        hint = T('Achtung: winget läuft hier als SYSTEM. Der App-Execution-Alias existiert nur je Benutzer, ' +
          'und der direkte Aufruf aus WindowsApps bricht mit 0xC0000135 ab – in diesem Kontext schlägt ' +
          'jedes Paket fehl. Phase 2 über die autounattend.xml (FirstLogonCommands) oder RunOnce starten, ' +
          'damit die Installation im Benutzerkontext läuft.');
      } else if (state.apps.phase === 'setup') {
        hint = T('In Phase 1 existiert noch kein Benutzerprofil; Pakete, die nur benutzerbezogen installieren, schlagen dort fehl.');
      } else {
        hint = T('Empfohlen: Netzwerk und App Installer sind bei der ersten Anmeldung zuverlässig verfügbar.');
      }
      if (wingetApps && systemContext && Templates.appCacheActive(state)) hint += ' ' + T('Pakete aus dem Offline-Cache installiert Install-Apps.ps1 dagegen direkt – das klappt auch als SYSTEM.');
      $('#appsPhaseHint').textContent = hint;
      $('#appsPhaseHint').style.color = (wingetApps && systemContext) ? 'var(--warn)' : '';

      const sb = $('#officeSourceBox');
      if (sb) {
        if (state.office.enabled && state.office.source === 'local') {
          const rel = Templates.relFromRoot(state.paths.installRoot);
          const folder = (state.office.localFolder || 'Quelle').replace(/^[\\/]+|[\\/]+$/g, '');
          sb.innerHTML = '<p class="hint">' + T('Der Generator trägt <code>SourcePath</code> automatisch in die Configuration.xml ein und legt den Ordner sowie das Hilfsskript an:') + '</p>' +
            '<pre class="tree">' + esc(
              '$OEM$\\$1\\' + rel + '\\Office\\\n' +
              T('  ├─ setup.exe                   (ODT – mit der Quelle eingelesen oder selbst ablegen)') + '\n' +
              '  ├─ Configuration.xml           SourcePath=' + state.paths.installRoot.replace(/\\+$/, '') + '\\Office\\' + folder + '\n' +
              T('  ├─ Download-Quelle.ps1         erzeugt die Quelle auf diesem Rechner') + '\n' +
              '  └─ ' + folder + T('\\                      hierhin kommt Office\\Data\\…')
            ) + '</pre>' +
            '<p class="hint">' + T('<b>Office-Quelle aktualisieren</b> speichert ein Skript, das auf einem Windows-Rechner das ' +
            'Deployment Tool und genau die Produkte und Sprachen dieser Configuration.xml in den Ordner <code>Office-Quelle</code> ' +
            'daneben lädt (mehrere GB); erneut ausgeführt holt es nur eine neuere Version und entfernt die alte. Danach ' +
            '<b>Office-Quelle einlesen</b>: Beim Export (ZIP, Ordner, ISO) kommt die Quelle samt setup.exe ins Paket, und Office ' +
            'installiert ohne Download – auch in Phase 1. Ohne eingelesene Quelle lässt sich <code>Download-Quelle.ps1</code> ' +
            'nach dem Entpacken im Office-Ordner ausführen. Fehlt die Quelle, weicht das Modul auf den Online-Bezug aus.') + '</p>';
        } else {
          sb.innerHTML = '';
        }
      }
      renderOfficeSource();

      const oh = $('#officePhaseHint');
      if (oh) {
        let localSource = state.office.source === 'local';
        if (!localSource) {
          try {
            localSource = !!Importers.parseOfficeConfig(state.office.xml || '').sourcePath;
          } catch (e) { /* ungültige XML meldet bereits die Zusammenfassung */ }
        }
        if (state.office.enabled && state.office.phase === 'setup' && !localSource) {
          oh.textContent = T('Achtung: In Phase 1 (specialize) besteht noch keine Netzwerkverbindung. ' +
            'Das Office Deployment Tool lädt die Installationsdateien aber von Microsoft – auch mit ' +
            'mitgelieferter setup.exe. Entweder Phase 2 wählen oder in der Configuration.xml ' +
            'SourcePath auf eine lokale Quelle setzen.');
          oh.style.color = 'var(--warn)';
        } else if (state.office.enabled && state.office.phase === 'setup' && localSource) {
          oh.textContent = T('Die Configuration.xml verweist per SourcePath auf eine lokale Quelle – ' +
            'damit ist die Installation auch ohne Netzwerk in Phase 1 möglich.');
          oh.style.color = '';
        } else {
          oh.textContent = '';
        }
      }
      const refs = [];
      const re = /%~dp0"?([A-Za-z0-9_.\\-]+)/g;
      let m;
      while ((m = re.exec(state.custom.cmd || '')) !== null) if (!refs.includes(m[1])) refs.push(m[1]);
      const inScripts = state.files.items
        .filter((f) => f.enabled && f.dest === 'scripts')
        .map((f) => f.target.toLowerCase());
      const missing = refs.filter((r) => !inScripts.includes(r.toLowerCase()));
      $('#customCmdRefHint').textContent = missing.length
        ? T('Referenziert, aber nicht im Archiv: ') + missing.join(', ') +
          T(' – die Dateien unter „Eigene Dateien“ mit Zielordner „Setup\\Scripts“ hinzufügen.')
        : '';
      $('#customCmdRefHint').style.color = missing.length ? 'var(--warn)' : '';
      if ($('#view-preview').classList.contains('active')) renderPreview();
      if ($('#view-overview').classList.contains('active')) renderOverview();
    }, 60);
  }

  function renderAll() {
    syncInputs();
    I18n.apply();
    renderApps(); renderTweaks(); renderCleanup(); renderBloat(); renderFeatures(); renderDrivers(); renderFiles(); renderProfiles(); renderEdge(); renderOfficeSummary(); renderUnattend();
    renderIsoSource();
    renderAnswerLists();
    refresh();
  }

  /* ---------------- Import ---------------- */

  function readText(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error);
      r.readAsText(file, 'utf-8');
    });
  }
  /*  Binaerdateien (Installer, Treiber) werden nicht mehr beim Hinzufuegen
      eingelesen: gespeichert wird das File-Objekt, also nur ein Verweis auf die
      Datei auf der Platte. Gelesen wird erst beim Export - beim Ordner-Export
      sogar als Datenstrom, ohne die Datei ganz in den Arbeitsspeicher zu holen.
      Text aus Importen (z. B. .ps1) bleibt ein Uint8Array. */
  function byteSize(x) {
    if (!x) return 0;
    if (typeof Blob !== 'undefined' && x instanceof Blob) return x.size;
    return x.length || 0;
  }

  function readBytes(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(new Uint8Array(r.result));
      r.onerror = () => rej(r.error);
      r.readAsArrayBuffer(file);
    });
  }

  const BINARY_EXT = /\.(exe|msi|msix|msixbundle|appx|appxbundle|zip|7z|cab|msu|dll|sys|inf|reg|ico|png|jpg|bmp)$/i;

  async function importFile(file, opts) {
    opts = opts || {};
    const name = file.name;

    /* Edge-Profil-Backup (EdgeBackup_<PC>_<Profil>_<Zeit>.zip/.7z) - ebenso vor den Binaerdateien */
    if (Importers.isEdgeBackupName(name)) {
      await addEdgeBackup(file, opts.handle ? await rememberSource(opts.handle, 'file') : null);
      renderSourceBar(); renderEdge(); refresh();
      return;
    }

    /* Win-ProfileKit-Profil (ZIP) - vor den Binaerdateien, sonst landet es unter "Eigene Dateien" */
    if (/\.pkprofile$/i.test(name)) {
      await addProfileFile(file, opts.handle ? await rememberSource(opts.handle, 'file') : null);
      renderSourceBar(); renderProfiles(); refresh();
      return;
    }

    /* .reg zuerst: regedit exportiert UTF-16, readText ginge von UTF-8 aus */
    if (/\.reg$/i.test(name)) {
      await importReg(name, Importers.decodeRegBytes(new Uint8Array(await file.arrayBuffer())));
      return;
    }

    if (BINARY_EXT.test(name) && !/\.reg$/i.test(name)) {
      state.files.items.push(await newFileItem(file, opts.handle ? await rememberSource(opts.handle, 'file') : null));
      logImport(F('Datei übernommen: {0} ({1} KB)', name, Math.round(file.size / 1024)));
      renderFiles(); refresh();
      return;
    }

    const text = await readText(file);
    const type = opts.forceType || Importers.detectType(name, text);

    switch (type) {
      case 'project': {
        loadProject(JSON.parse(text));
        logImport('Projekt geladen: ' + name);
        toast(T('Projekt geladen.'), 'ok');
        return;
      }
      case 'bundle': {
        const pkgs = Importers.parseBundle(text, name);
        if (!pkgs.length) { logImport(F('Keine Pakete gefunden in {0}', name), 'warnl'); toast(T('Keine Pakete gefunden.'), 'warn'); return; }
        const r = addPackages(pkgs, !!opts.replace);
        state.apps.enabled = true;
        logImport(F('Bundle {0}: {1} Pakete übernommen', name, r.added) +
          (r.skipped ? F(', {0} Duplikate übersprungen', r.skipped) : ''));
        logStorePackages(pkgs);
        toast(F('{0} Pakete importiert.', r.added), 'ok');
        renderAll();
        return;
      }
      case 'officexml': {
        state.office.xml = text.trim();
        state.office.enabled = true;
        let info = '';
        try {
          const cfg = Importers.parseOfficeConfig(text);
          info = ' (' + cfg.products.map((p) => p.id).join(', ') + ')';
        } catch (e) { /* Zusammenfassung optional */ }
        logImport(F('Office-Konfiguration übernommen: {0}', name) + info);
        toast(T('Configuration.xml importiert.'), 'ok');
        renderAll();
        return;
      }
      case 'cmd': {
        const res = Importers.parseSetupComplete(text);
        if (res.packages.length) {
          const r = addPackages(res.packages, false);
          logImport(F('{0}: {1} winget-Aufrufe erkannt ({2} neu', name, res.packages.length, r.added) +
            (r.skipped ? F(', {0} bereits vorhanden', r.skipped) : '') + ')');
        }
        if (res.officeConfigName) {
          state.office.enabled = true;
          logImport(F('{0}: Office-Aufruf erkannt – Configuration.xml separat importieren', name), 'warnl');
        }
        if (res.custom.length) {
          state.custom.cmd = (state.custom.cmd ? state.custom.cmd + '\n' : '') + res.custom.join('\n');
          state.custom.cmdEnabled = true;
          logImport(F('{0}: {1} eigene Befehlszeilen übernommen', name, res.custom.length));
        }
        res.notes.forEach((n) => logImport(name + ': ' + n, 'warnl'));
        if (!res.packages.length && !res.custom.length && !res.officeConfigName) {
          logImport(F('{0}: nichts Verwertbares gefunden', name), 'warnl');
        }
        toast(T('SetupComplete.cmd analysiert.'), 'ok');
        renderAll();
        return;
      }
      case 'ps1': {
        const bytes = new TextEncoder().encode(text);
        state.files.items.push({
          name, target: name, run: '', phase: 'setup', enabled: true, dest: 'files', blob: bytes, blobPresent: true
        });
        state.custom.ps = (state.custom.ps ? state.custom.ps + '\n' : '') +
          T('# Importiertes Skript ausführen') + '\n' +
          '& (Join-Path $Global:OemRoot ' + "'Files\\" + name + "')";
        state.custom.psEnabled = true;
        logImport(F('PowerShell-Skript übernommen und Aufruf ergänzt: {0}', name));
        toast(T('PowerShell-Skript importiert.'), 'ok');
        renderAll();
        return;
      }
      case 'reg': {
        await importReg(name, text);
        return;
      }
      case 'applocker': {
        importAppLocker(name, text);
        return;
      }
      case 'wlan': {
        importWifi(name, text);
        return;
      }
      case 'unattend': {
        let info;
        try { info = Importers.parseUnattend(text); }
        catch (e) { logImport(name + ': ' + e.message, 'err'); toast(T('autounattend.xml nicht lesbar.'), 'err'); return; }
        state.unattend = { xml: text, name: name, info: info };
        if (state.options.trigger === 'setupcomplete') state.options.trigger = 'both';
        if ((info.useConfigurationSet || state.options.configSet !== false) && state.paths.zipRoot === 'sources') state.paths.zipRoot = 'both';
        logImport(F('autounattend.xml übernommen: {0} – {1} vorhandene Befehle, UseConfigurationSet={2}',
          name, info.commandCount, info.useConfigurationSet ? 'true' : 'false'));
        if (!info.useConfigurationSet && state.options.configSet !== false) {
          logImport(T('UseConfigurationSet=false: Ohne true kopiert ein aktuelles Windows-11-Setup $OEM$ unter Umständen gar nicht – der Generator setzt den Wert beim Export auf true.'), 'warnl');
        }
        if (info.useConfigurationSet) {
          logImport(T('UseConfigurationSet=true erkannt: $OEM$ gehört ins Wurzelverzeichnis des Mediums – Ablage auf „beide Orte“ gestellt.'), 'warnl');
        }
        toast(T('autounattend.xml wird ergänzt statt ersetzt.'), 'ok');
        renderAll();
        return;
      }
      default: {
        const bytes = new TextEncoder().encode(text);
        state.files.items.push({ name, target: name, run: '', phase: 'firstlogon', enabled: true, dest: 'files', blob: bytes, blobPresent: true });
        logImport(F('Als Datei übernommen: {0}', name), 'warnl');
        renderFiles(); refresh();
      }
    }
  }

  async function importFiles(fileList, opts) {
    const handles = (opts && opts.handles) || [];
    for (const f of Array.from(fileList)) {
      const handle = handles.find((h) => h.name === f.name) || null;
      try { await importFile(f, Object.assign({}, opts, { handle })); }
      catch (e) { console.error(e); logImport('Fehler bei ' + f.name + ': ' + e.message, 'err'); toast('Import fehlgeschlagen: ' + f.name, 'err'); }
    }
  }

  /* ---------------- Projekt speichern / laden ---------------- */

  function projectJson() {
    const clone = JSON.parse(JSON.stringify(state, (k, v) => (k === 'blob' || k === 'exe' || k === 'cacheData' || k === 'sourceData' ? undefined : v)));
    clone.files.items.forEach((f) => { f.blobPresent = false; });
    clone.profiles.exePresent = false;
    delete clone.profiles.exeVersion;
    delete clone.profiles.exeRuntime;
    clone.profiles.items.forEach((p) => { p.blobPresent = false; });
    clone.edge.items.forEach((b) => { b.blobPresent = false; });
    delete clone.edge.exeVersion;
    /* Treiberdateien gehoeren nicht in die Projektdatei - auch nicht als Liste. */
    clone.drivers.items.forEach((d, i) => {
      const n = (state.drivers.items[i].files || []).filter((f) => f.blob).length || state.drivers.items[i].missing || 0;
      d.files = [];
      if (n) d.fileCount = n; else delete d.fileCount;
      delete d.missing;
    });
    clone.savedAt = new Date().toISOString();
    return JSON.stringify(clone, null, 2);
  }

  function loadProject(obj) {
    const base = defaultState();
    const merge = (dst, src) => {
      for (const k of Object.keys(src || {})) {
        if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k]) && dst[k]) merge(dst[k], src[k]);
        else dst[k] = src[k];
      }
      return dst;
    };
    const hadMode = obj && obj.options && obj.options.configSetMode;
    /* Ein eingelesener Cache-Ordner gilt weiter - er passt zu jeder Paketliste. */
    const keepCache = state.apps.cacheData;
    const keepOffice = state.office.sourceData;
    state = merge(base, obj);
    state.apps.cacheData = keepCache || null;
    state.office.sourceData = keepOffice || null;
    /* Projekte vor der Zielsystem-Auswahl: abgeschaltetes UseConfigurationSet hiess "alte Builds" */
    if (!hadMode) state.options.configSetMode = state.options.configSet === false ? 'old' : 'new';
    applyConfigSetMode();
    /* Aufgeteilte Tweaks: aus einem alten Eintrag werden beide neuen */
    const SPLIT_TWEAKS = { edgePolicies: ['edgeFirstRun', 'edgeStartupBoost'] };
    if (Array.isArray(state.tweaks.selected)) {
      state.tweaks.selected = [...new Set(state.tweaks.selected.flatMap((id) => SPLIT_TWEAKS[id] || [id]))];
    }
    state.apps.items = (state.apps.items || []).map((p) => Importers.mkPkg(p));
    if (!state.unattend) state.unattend = { xml: null, name: '', info: null };
    state.files.items = (state.files.items || []).map((f) => ({
      name: f.name, target: f.target || f.name, run: f.run || '',
      phase: f.phase || 'firstlogon', dest: /^(files|scripts|office)$/.test(f.dest) ? f.dest : 'files',
      enabled: f.enabled !== false, blob: null, blobPresent: false, src: validSrc(f.src)
    }));
    state.profiles.exe = null;
    state.profiles.exePresent = false;
    state.profiles.exeVersion = null;
    state.profiles.exeRuntime = null;
    state.profiles.exeSrc = validSrc(state.profiles.exeSrc);
    state.profiles.items = (state.profiles.items || []).map((p) => ({
      name: String(p.name || 'Profil'), user: String(p.user || ''), enabled: p.enabled !== false,
      profileName: String(p.profileName || ''), sourceUser: String(p.sourceUser || ''), sourceMachine: String(p.sourceMachine || ''),
      format: p.format === '7z' ? '7z' : 'zip',
      modules: Array.isArray(p.modules) ? p.modules.map((m) => ({
        id: String(m.id || ''), name: String(m.name || m.id || ''), wingetId: String(m.wingetId || ''), keyfiles: !!m.keyfiles
      })) : [],
      blob: null, blobPresent: false, src: validSrc(p.src)
    }));
    state.edge.mode = state.edge.mode === 'firstlogon' ? 'firstlogon' : 'shortcut';
    state.edge.exe = null;
    state.edge.exeVersion = null;
    state.edge.exeName = String(state.edge.exeName || '');
    state.edge.items = (state.edge.items || []).map((b) => ({
      name: String(b.name || 'EdgeBackup.zip'), profile: String(b.profile || 'Default'), user: String(b.user || ''),
      enabled: b.enabled !== false, info: b.info && typeof b.info === 'object' ? b.info : null,
      blob: null, blobPresent: false, src: validSrc(b.src)
    }));
    state.drivers.items = (state.drivers.items || []).map((d) => ({
      name: d.name || 'Treiber', dest: d.dest === 'winpe' ? 'winpe' : 'pnp', models: d.models || '',
      enabled: d.enabled !== false, files: [], missing: d.fileCount > 0 ? d.fileCount : 0,
      srcName: String(d.srcName || (d.src && d.src.name) || '')
    }));
    renderAll();
    /* Gemerkte Quellen pruefen und gleich einbinden; die Freigabe-Abfrage
       klappt nur, solange der Klick auf "Projekt laden" frisch ist. */
    reattachSources(true).then((res) => {
      reportSources(res);
      const lost = missingBinaries();
      if (res.perm.length) {
        toast(F('{0} Quellen brauchen deine Freigabe – oben „Quellen einbinden“ klicken.', res.perm.length), 'warn');
      } else if (lost.length) {
        toast(F('Die Projektdatei enthält keine Binärdateien. Neu zuordnen: {0}', lost.join(', ')), 'warn');
      }
    });
  }

  function validSrc(src) {
    return src && typeof src.id === 'string' && src.kind === 'file'
      ? { id: src.id, kind: src.kind, name: String(src.name || '') } : null;
  }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /*  "Speichern unter"-Dialog ueber die File System Access API (Chrome, Edge -
      auch per file://). Ergebnis: ein Datei-Handle, false bei Abbruch durch den
      Benutzer, null wenn der Browser den Dialog nicht kennt (Firefox, Safari)
      oder ihn verweigert - dann bleibt es beim gewohnten Download.
      Der Dialog muss direkt aus dem Klick heraus geoeffnet werden; Chrome
      verlangt dafuer eine frische Benutzeraktion. Deshalb erst waehlen lassen,
      dann den Inhalt erzeugen. Ueber "id" merkt sich Chrome den zuletzt
      gewaehlten Ordner getrennt fuer Projektdateien und ZIPs. */
  /*  Letzter Speicherort. Chrome merkt sich ueber "id" zwar selbst einen Ordner,
      bei per file:// geoeffneten Seiten aber nicht verlaesslich. Deshalb wird der
      zuletzt gewaehlte Datei-Handle in IndexedDB abgelegt (Handles lassen sich
      dort speichern) und beim naechsten Dialog als startIn uebergeben - der
      Dialog oeffnet dann im Ordner dieser Datei, auch nach einem Neuladen.
      Projektdatei und ZIP haben je einen eigenen Eintrag; fehlt einer, gilt der
      andere. Ohne IndexedDB (privates Fenster) bleibt es beim Verhalten des
      Browsers. */
  const lastPlace = (function () {
    let dbp = null;
    function db() {
      if (!dbp) {
        dbp = new Promise((resolve) => {
          try {
            const req = indexedDB.open('oemgen', 1);
            req.onupgradeneeded = () => req.result.createObjectStore('handles');
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
          } catch (e) { resolve(null); }
        });
      }
      return dbp;
    }
    async function run(mode, fn) {
      const d = await db();
      if (!d) return null;
      return new Promise((resolve) => {
        try {
          const tx = d.transaction('handles', mode);
          const req = fn(tx.objectStore('handles'));
          tx.oncomplete = () => resolve(req ? req.result : null);
          tx.onerror = tx.onabort = () => resolve(null);
        } catch (e) { resolve(null); }
      });
    }
    return {
      get: (key) => run('readonly', (st) => st.get(key)),
      set: (key, handle) => run('readwrite', (st) => st.put(handle, key))
    };
  })();

  const PLACE_KEYS = ['oem-project', 'oem-zip', 'oem-folder', 'oem-iso', 'oem-iso-src'];

  /* ---------------- Quellen merken und wieder einbinden ---------------- */
  /*  Die Projektdatei enthaelt keine Binaerdateien, und der Browser verraet
      keine Pfade. Werden Dateien unter "Eigene Dateien" aber ueber den Dialog der
      File System Access API gewaehlt (Chrome, Edge), gibt es Handles - und die
      lassen sich in IndexedDB ablegen.
      Treiberordner bewusst NICHT: Beim Auflisten eines Ordners ueber diese
      Schnittstelle laesst Chrome alle Dateitypen weg, die Safe Browsing als
      gefaehrlich fuehrt (.dll, .ini, .cfg ...) - ein Treiberpaket kaeme ohne
      seine DLLs an. Treiber laufen deshalb ueber <input webkitdirectory>, das
      alle Dateien liefert; gemerkt wird nur der Ordnername als Hinweis. Die Projektdatei traegt nur deren
      Kennung (src.id). Beim Laden werden die Quellen geprueft und direkt wieder
      eingebunden; verlangt Chrome eine neue Freigabe und fehlt dafuer der
      Klick, erscheint oben die Leiste "Quellen einbinden". Das gilt nur im
      selben Browserprofil - auf einem anderen PC bleibt es bei Platzhaltern. */
  const hasPickers = typeof window.showOpenFilePicker === 'function' && typeof window.showDirectoryPicker === 'function';
  /* Zustand je Eintrag (perm, gone) - bewusst nicht im Projekt-Objekt */
  const srcState = new WeakMap();

  async function rememberSource(handle, kind) {
    const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    await lastPlace.set('src:' + id, handle);
    const name = Array.isArray(handle) ? handle.map((h) => h.name).join(', ') : handle.name;
    return { id, kind, name };
  }

  async function sourcePermission(handles, ask) {
    for (const h of handles) {
      let p = 'prompt';
      try { p = await h.queryPermission({ mode: 'read' }); } catch (e) { /* alter Browser */ }
      if (p !== 'granted' && ask) {
        /* Ohne frischen Klick wirft Chrome hier einen SecurityError. */
        try { p = await h.requestPermission({ mode: 'read' }); } catch (e) { p = 'prompt'; }
      }
      if (p !== 'granted') return p;
    }
    return 'granted';
  }

  /*  Ergebnis: ok (mit entries), perm (Freigabe noetig), gone (nicht mehr da),
      unknown (in diesem Browserprofil nie gewaehlt) */
  async function loadSource(src, ask) {
    const stored = src && src.id && src.kind === 'file' ? await lastPlace.get('src:' + src.id) : null;
    if (!stored) return { status: 'unknown' };
    const handles = Array.isArray(stored) ? stored : [stored];
    if ((await sourcePermission(handles, ask)) !== 'granted') return { status: 'perm' };
    try {
      const entries = [];
      for (const h of handles) entries.push({ rel: h.name, file: await h.getFile() });
      return { status: 'ok', entries };
    } catch (e) {
      return { status: 'gone', error: e };
    }
  }

  /*  item dient zugleich als Schluessel fuer srcState; bei profilekit.exe ist
      das state.profiles selbst. */
  function pendingSources() {
    const list = [];
    state.files.items.forEach((f) => { if (f.src && !f.blob) list.push({ item: f, src: f.src, name: f.name, kind: 'file' }); });
    const pr = state.profiles;
    if (pr.exeSrc && !pr.exe) list.push({ item: pr, src: pr.exeSrc, name: 'profilekit.exe', kind: 'exe' });
    pr.items.forEach((p) => { if (p.src && !p.blob) list.push({ item: p, src: p.src, name: Templates.profileFile(p), kind: 'profile' }); });
    state.edge.items.forEach((b) => { if (b.src && !b.blob) list.push({ item: b, src: b.src, name: b.name, kind: 'edge' }); });
    return list;
  }

  async function attachSource(p, file) {
    if (p.kind === 'exe') await setProfileExe(file, p.src);
    else if (p.kind === 'profile') await applyProfileFile(p.item, file);
    else if (p.kind === 'edge') await applyEdgeFile(p.item, file);
    else { p.item.blob = file; p.item.blobPresent = true; }
  }

  let sourcesBusy = false;
  async function reattachSources(ask) {
    const res = { ok: [], perm: [], gone: [] };
    if (sourcesBusy) return res;
    sourcesBusy = true;
    try {
      for (const p of pendingSources()) {
        const it = p.item;
        const r = await loadSource(p.src, ask);
        if (r.status === 'ok' && r.entries.length) {
          try {
            await attachSource(p, r.entries[0].file);
            srcState.delete(it);
            res.ok.push(p.name);
          } catch (e) {
            /* z. B. ein inzwischen ueberschriebenes, kaputtes Profil */
            srcState.set(it, 'gone'); res.gone.push(p.name);
          }
        } else if (r.status === 'perm') {
          srcState.set(it, 'perm'); res.perm.push(p.name);
        } else if (r.status === 'gone') {
          srcState.set(it, 'gone'); res.gone.push(p.name);
        }
      }
    } finally {
      sourcesBusy = false;
    }
    renderSourceBar();
    renderFiles(); renderProfiles(); renderEdge(); refresh();
    return res;
  }

  function reportSources(res) {
    if (res.ok.length) toast(F('{0} Quellen wieder eingebunden: {1}', res.ok.length, res.ok.join(', ')), 'ok');
    if (res.gone.length) toast(F('Quelle nicht mehr vorhanden: {0} – bitte neu wählen.', res.gone.join(', ')), 'warn');
  }

  function renderSourceBar() {
    const n = pendingSources().filter((p) => srcState.get(p.item) === 'perm').length;
    let bar = $('#sourceBar');
    if (!n) { if (bar) bar.hidden = true; return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'sourceBar'; bar.className = 'source-bar';
      bar.innerHTML = '<span></span><button type="button" class="btn small primary"></button>';
      bar.querySelector('button').addEventListener('click', async () => reportSources(await reattachSources(true)));
      $('main.content').insertBefore(bar, $('main.content').firstChild);
    }
    bar.hidden = false;
    bar.querySelector('span').textContent = F('{0} Quellen aus dem gespeicherten Projekt sind bekannt – Chrome braucht für den Zugriff einmal deine Freigabe.', n);
    bar.querySelector('button').textContent = T('Quellen einbinden');
  }

  /*  Dateien ueber den Dialog statt ueber <input type=file> - nur so gibt es
      Handles, die sich merken lassen. */
  /*  setup.exe bei aktivem Office-Modul (setup.exe mitliefern): gehoert nach
      Install\Office, nicht unter Install\Files. */
  function defaultFileDest(name) {
    return /^setup\.exe$/i.test(name) && state.office.enabled && state.office.setupSource === 'bundled' ? 'office' : 'files';
  }

  /*  Neuer Eintrag unter "Eigene Dateien": Vorlage aus dem Katalog, sonst den
      Installer-Typ am Dateianfang erkennen und Standardschalter vorschlagen. */
  async function newFileItem(file, src) {
    const name = file.name;
    const item = {
      name, target: name, run: /\.msi$/i.test(name) ? '/qn /norestart' : '',
      phase: 'firstlogon', enabled: true, dest: defaultFileDest(name), blob: file, blobPresent: true, src: src || null
    };
    if (item.dest !== 'files') return item;
    const tpl = Catalog.INSTALLERS.find((t) => t.match.test(name));
    if (tpl) {
      Object.assign(item, { run: tpl.run, phase: tpl.phase, template: tpl.id });
      logImport(F('Vorlage „{0}“ angewendet: {1}', tpl.name, tpl.run));
      return item;
    }
    if (/\.exe$/i.test(name)) {
      const type = await detectInstaller(file);
      if (type) {
        Object.assign(item, { run: type.run, detected: type.name });
        logImport(F('{0}: als {1} erkannt – Parameter {2} vorgeschlagen', name, type.name, type.run));
      }
    }
    return item;
  }
  async function detectInstaller(file) {
    try {
      const head = new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer());
      let text = '';
      for (let i = 0; i < head.length; i += 0x8000) text += String.fromCharCode.apply(null, head.subarray(i, i + 0x8000));
      return Catalog.INSTALLER_TYPES.find((t) => t.re.test(text)) || null;
    } catch (e) { return null; }
  }

  async function pickFiles() {
    let hs;
    try { hs = await window.showOpenFilePicker({ id: 'oem-files', multiple: true }); }
    catch (e) { if (!e || e.name !== 'AbortError') toast(F('Ordner nicht verfügbar: {0}', e.message), 'err'); return; }
    for (const h of hs || []) {
      const f = await h.getFile();
      state.files.items.push(await newFileItem(f, await rememberSource(h, 'file')));
    }
    renderFiles(); refresh();
  }

  async function startInFor(id) {
    const own = await lastPlace.get(id);
    if (own) return own;
    for (const k of PLACE_KEYS) {
      if (k === id) continue;
      const other = await lastPlace.get(k);
      if (other) return other;
    }
    return null;
  }

  async function pickSaveTarget(filename, opts) {
    if (typeof window.showSaveFilePicker !== 'function') return null;
    const startIn = await startInFor(opts.id);
    const base = { suggestedName: filename, id: opts.id, types: [{ description: opts.description, accept: opts.accept }] };
    let handle = null;
    try {
      handle = await window.showSaveFilePicker(startIn ? Object.assign({ startIn }, base) : base);
    } catch (e) {
      if (e && e.name === 'AbortError') return false;
      /* Ohne frische Benutzeraktion (SecurityError) darf der Aufrufer entscheiden,
         statt still auf den Download auszuweichen - bei einer ISO waeren das
         mehrere Gigabyte im Download-Ordner. */
      if (opts.strict && e && e.name === 'SecurityError') throw e;
      /* Ein veralteter Ort (Datei geloescht, Laufwerk weg) darf den Dialog nicht verhindern. */
      if (startIn) {
        try { handle = await window.showSaveFilePicker(base); }
        catch (e2) {
          if (e2 && e2.name === 'AbortError') return false;
          if (opts.strict && e2 && e2.name === 'SecurityError') throw e2;
          console.warn('Speichern-Dialog nicht verfuegbar, falle auf Download zurueck:', e2);
          return null;
        }
      } else {
        console.warn('Speichern-Dialog nicht verfuegbar, falle auf Download zurueck:', e);
        return null;
      }
    }
    await lastPlace.set(opts.id, handle);
    return handle;
  }

  /*  Projekt laden ueber den Oeffnen-Dialog, im Ordner der zuletzt gespeicherten
      bzw. geladenen Projektdatei. Ohne die Schnittstelle: das versteckte
      Datei-Feld wie bisher. */
  async function openProjectFile() {
    if (typeof window.showOpenFilePicker !== 'function') { $('#projectInput').click(); return; }
    const startIn = await startInFor('oem-project');
    const base = { id: 'oem-project', multiple: false,
      types: [{ description: T('OEM-Projektdatei'), accept: { 'application/json': ['.json'] } }] };
    let handles;
    try {
      handles = await window.showOpenFilePicker(startIn ? Object.assign({ startIn }, base) : base);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      try { handles = await window.showOpenFilePicker(base); }
      catch (e2) { if (!e2 || e2.name !== 'AbortError') $('#projectInput').click(); return; }
    }
    const handle = handles && handles[0];
    if (!handle) return;
    await lastPlace.set('oem-project', handle);
    importFile(await handle.getFile(), { forceType: 'project' });
  }

  /*  Schreibt Stueck fuer Stueck: kleine Teile werden zu Bloecken von bis zu
      8 MB gesammelt, Blob-Teile (grosse Dateien) als Datenstrom weitergereicht.
      Ein einzelner write() mit mehreren Gigabyte bleibt so aussen vor, und ein
      Fehler laesst sich der Datei zuordnen, an der er auftrat. */
  const WRITE_CHUNK = 8 * 1024 * 1024;

  async function writeParts(w, parts, labels, onProgress) {
    let buf = [], bufLen = 0, written = 0;
    const flush = async () => {
      if (!bufLen) return;
      const all = new Uint8Array(bufLen);
      let p = 0;
      for (const b of buf) { all.set(b, p); p += b.length; }
      buf = []; bufLen = 0;
      await w.write(all);
      written += all.length;
      if (onProgress) onProgress(written);
    };
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      try {
        if (part instanceof Blob) {
          await flush();
          const reader = part.stream().getReader();
          let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            got += value.length;
            buf.push(value); bufLen += value.length;
            if (bufLen >= WRITE_CHUNK) await flush();
          }
          /* Jeder Verweis steht im Inhaltsverzeichnis mit seiner Groesse -
             liefert er mehr oder weniger, waere das Archiv kaputt. */
          if (got !== part.size) throw new Error(F('{0} statt {1} Bytes gelesen – die Datei wurde verändert', got, part.size));
          await flush();
        } else {
          buf.push(part); bufLen += part.length;
          if (bufLen >= WRITE_CHUNK) await flush();
        }
      } catch (err) {
        const e = new Error(((labels && labels[i]) ? labels[i] + ': ' : '') + ((err && err.message) || err));
        e.name = (err && err.name) || 'Error';
        e.data = part;
        e.path = labels && labels[i];
        throw e;
      }
    }
    await flush();
  }

  async function writeToHandle(handle, blob, onProgress) {
    const w = await handle.createWritable();
    try {
      if (blob.zipParts) await writeParts(w, blob.zipParts, blob.zipLabels, onProgress);
      else if (blob.isoParts) await writeParts(w, blob.isoParts, blob.isoLabels, onProgress);
      else await w.write(blob);
      await w.close();
    } catch (e) {
      /* Nach einem Schreibfehler ist der Datenstrom "errored"; ein close()
         wuerde nur "Cannot close a ERRORED writable stream" melden und den
         eigentlichen Fehler verdecken. */
      try { await w.abort(); } catch (x) { /* bereits abgebrochen */ }
      throw e;
    }
  }

  /*  Namen, die Chrome beim Schreiben auf die Platte ablehnt ("Name is not
      allowed") und die sich auch durch Umbenennen nicht retten lassen (Regeln
      aus Chromium, FileSystemAccessManagerImpl::IsSafePathComponent):
      unzulaessige Zeichen, reservierte Windows-Namen und Namen mit Punkt oder
      Leerzeichen am Ende. Dazu die Explorer-Hilfsdateien desktop.ini und
      Thumbs.db, die in Treiberordnern oft herumliegen und nichts bewirken.
      Gesperrte Dateitypen (.dll, .ini, .cfg, .lnk ...) behandelt exportFolder
      ueber RENAME_EXT. */
  function unsafeNameReason(name) {
    if (!name || name === '.' || name === '..') return T('ungültiger Name');
    if (/[<>:"|?*\\/\u0000-\u001f]/.test(name)) return T('unzulässige Zeichen');
    if (/[. ]$/.test(name)) return T('endet auf Punkt oder Leerzeichen');
    if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9]|clock\$)(\..*)?$/i.test(name)) return T('reservierter Gerätename');
    if (/^(desktop\.ini|thumbs\.db)$/i.test(name)) return T('Explorer-Hilfsdatei');
    return null;
  }

  /*  Dateitypen, die Safe Browsing als gefaehrlich fuehrt (unter Windows u. a.
      .dll, .ini, .cfg, .manifest), dazu .lnk, .scf, .url und CLSID-Endungen,
      schreibt Chrome nicht in echte Ordner - Treiberpakete bestehen aber zum
      grossen Teil aus DLLs. Solche Dateien bekommen die Zusatzendung
      RENAME_EXT; Install.ps1 sucht vor dem ersten Modul nach *.oemrename und
      gibt ihnen ihren Namen zurueck. Erkannt wird das an
      der Ablehnung selbst (TypeError), weil Chrome die Liste aktualisiert. */
  const RENAME_EXT = '.oemrename';
  function isNameRejected(err) {
    return !!err && (err instanceof TypeError || err.name === 'TypeError');
  }


  /* Datei, die beim Export nicht mehr lesbar war, als fehlend markieren -
     dann zeigt die Oberflaeche den Platzhalter mit "Datei/Ordner wählen". */
  function markUnreadable(data) {
    if (!data) return null;
    for (const f of state.files.items) {
      if (f.blob === data) { f.blob = null; f.blobPresent = false; return f.name; }
    }
    for (const d of state.drivers.items) {
      const i = (d.files || []).findIndex((x) => x.blob === data);
      if (i >= 0) {
        d.missing = (d.files || []).length;
        d.files = [];
        return F('Treiber „{0}“', d.name);
      }
    }
    return null;
  }

  function isReadError(e) {
    return !!e && (e.name === 'NotReadableError' || e.name === 'NotFoundError');
  }

  /*  Ist die Quelldatei noch lesbar? Chrome meldet eine inzwischen geloeschte
      oder geaenderte Datei beim Lesen als Datenstrom nur mit "network error" -
      daran laesst sich nicht erkennen, ob das Lesen oder das Schreiben
      scheiterte. Ein Byte lesen klaert es. */
  async function stillReadable(data) {
    if (!(data instanceof Blob) || data.size === 0) return true;
    try { await data.slice(0, 1).arrayBuffer(); return true; } catch (e) { return false; }
  }

  async function saveProject() {
    const name = (state.meta.name || 'Projekt').replace(/[^\w.-]+/g, '_') + '.oemproj.json';
    const handle = await pickSaveTarget(name, {
      id: 'oem-project', description: T('OEM-Projektdatei'), accept: { 'application/json': ['.json'] }
    });
    if (handle === false) return;
    const blob = new Blob([projectJson()], { type: 'application/json' });
    if (handle) {
      try {
        await writeToHandle(handle, blob);
        toast(F('Projekt gespeichert: {0}', handle.name), 'ok');
      } catch (e) {
        console.error(e);
        toast(F('Speichern fehlgeschlagen: {0}', e.message), 'err');
      }
      return;
    }
    download(blob, name);
    toast(T('Projektdatei gespeichert.'), 'ok');
  }

  /*  Was ins ZIP gehoert, aber nur als Platzhalter vorliegt - typisch nach dem
      Laden einer Projektdatei. Bewusst leer angelegte Treiberpakete zaehlen
      nicht dazu. */
  function missingBinaries() {
    const out = [];
    state.files.items.filter((f) => f.enabled && !f.blob).forEach((f) => out.push(f.name));
    Templates.activeEdgeBackups(state).filter((b) => !b.blob).forEach((b) => out.push(b.name));
    if (state.drivers.enabled) {
      state.drivers.items.filter((d) => d.enabled && d.missing && !driverStats(d).count)
        .forEach((d) => out.push(F('Treiber „{0}“', d.name)));
    }
    return out;
  }

  /*  In Ordner exportieren (Chrome, Edge): schreibt die Struktur direkt in einen
      Ordner - auch gleich ins Wurzelverzeichnis des USB-Sticks. Das spart das
      Entpacken, und Binaerdateien werden als Datenstrom von der Platte kopiert.
      Vor dem Schreiben: Liegen im Ziel schon $OEM$, sources\$OEM$ oder
      $WinPEDriver$, werden genau diese Ordner nach Rueckfrage geleert - sonst
      blieben z. B. entfernte Treiber liegen und wuerden mit eingespielt. Alles
      andere (etwa sources\install.wim) bleibt unberuehrt. */
  async function entryExists(dir, name, kind) {
    try {
      if (kind === 'dir') await dir.getDirectoryHandle(name);
      else await dir.getFileHandle(name);
      return true;
    } catch (e) { return false; }
  }

  async function dirFor(root, parts) {
    let d = root;
    for (const p of parts) d = await d.getDirectoryHandle(p, { create: true });
    return d;
  }

  async function exportFolder() {
    if (typeof window.showDirectoryPicker !== 'function') {
      toast(T('„In Ordner exportieren“ gibt es nur in Chrome und Edge – bitte „ZIP erzeugen“ verwenden.'), 'warn');
      return;
    }
    if (!previewFiles.length) previewFiles = Templates.build(state);
    const lost = missingBinaries();
    if (lost.length && !confirm(F('Diese Dateien fehlen und kommen nur als Platzhalter in den Ordner:\n\n{0}\n\n' +
        'Die Projektdatei enthält keine Binärdateien – nach dem Laden müssen sie unter „Eigene Dateien“ bzw. „Treiber“ ' +
        'neu zugeordnet werden. Trotzdem exportieren?', lost.map((x) => '• ' + x).join('\n')))) return;

    const startIn = await startInFor('oem-folder');
    const base = { id: 'oem-folder', mode: 'readwrite' };
    let root;
    try {
      root = await window.showDirectoryPicker(startIn && startIn.kind === 'directory' ? Object.assign({ startIn }, base) : base);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      try { root = await window.showDirectoryPicker(base); }
      catch (e2) {
        if (!e2 || e2.name !== 'AbortError') toast(F('Ordner nicht verfügbar: {0}', e2.message), 'err');
        return;
      }
    }
    await lastPlace.set('oem-folder', root);

    /* Vorhandenes pruefen */
    const old = [];
    if (await entryExists(root, '$OEM$', 'dir')) old.push('$OEM$');
    if (await entryExists(root, '$WinPEDriver$', 'dir')) old.push('$WinPEDriver$');
    let sources = null;
    if (await entryExists(root, 'sources', 'dir')) {
      sources = await root.getDirectoryHandle('sources');
      if (await entryExists(sources, '$OEM$', 'dir')) old.push('sources\\$OEM$');
    }
    const notes = [];
    if (old.length) {
      notes.push(F('Vorhandene Ordner werden vorher geleert: {0}', old.join(', ')));
    }
    const writesUnattend = previewFiles.some((f) => f.path === 'autounattend.xml');
    if (writesUnattend && !(state.unattend && state.unattend.xml) && await entryExists(root, 'autounattend.xml', 'file')) {
      notes.push(T('Im Ziel liegt bereits eine autounattend.xml, die nicht importiert wurde – sie wird durch die des Generators ersetzt. ' +
        'Wer sie behalten will: abbrechen und sie unter Einstellungen → Auslöser importieren.'));
    }
    if (notes.length && !confirm(F('Export nach „{0}“:\n\n{1}\n\nFortfahren?', root.name, notes.map((x) => '• ' + x).join('\n\n')))) return;

    const btn = $('#btnExportFolder');
    const label = btn.textContent;
    btn.disabled = true; $('#btnExport').disabled = true;
    let done = 0;
    try {
      for (const name of old) {
        if (name === 'sources\\$OEM$') await sources.removeEntry('$OEM$', { recursive: true });
        else await root.removeEntry(name, { recursive: true });
      }
      const entries = previewFiles.map((f) => ({ path: f.path, data: f.data }));
      entries.push({ path: (state.meta.name || 'Projekt').replace(/[^\w.-]+/g, '_') + '.oemproj.json', data: projectJson() });
      const skipped = [], failed = [], lostNow = new Set(), renamed = [], winpeBlocked = [];
      let n = 0;
      for (const e of entries) {
        n++;
        if (n % 10 === 0 || n === entries.length) btn.textContent = F('Schreibe {0}/{1} …', n, entries.length);
        const parts = e.path.split('/');
        const bad = parts.map((x) => [x, unsafeNameReason(x)]).find((x) => x[1]);
        if (bad) { skipped.push(e.path + ' (' + bad[1] + ')'); continue; }
        const fileName = parts.pop();
        let w = null;
        try {
          const dir = await dirFor(root, parts);
          let fh, asRenamed = false;
          try {
            fh = await dir.getFileHandle(fileName, { create: true });
          } catch (err) {
            if (!isNameRejected(err)) throw err;
            /* $WinPEDriver$ liest Windows Setup selbst - dort laeuft kein
               Skript, das den Namen zurueckgeben koennte. */
            if (parts[0] === '$WinPEDriver$') { winpeBlocked.push(e.path); continue; }
            fh = await dir.getFileHandle(fileName + RENAME_EXT, { create: true });
            asRenamed = true;
          }
          w = await fh.createWritable();
          /* Blob/File als Datenstrom, Text und Bytes direkt */
          if (typeof Blob !== 'undefined' && e.data instanceof Blob) await e.data.stream().pipeTo(w);
          else { await w.write(e.data); await w.close(); }
          if (asRenamed) {
            /* Nachpruefen: liegt die umbenannte Datei wirklich vollstaendig da? */
            const chk = await (await dir.getFileHandle(fileName + RENAME_EXT)).getFile();
            if (e.data instanceof Blob && chk.size !== e.data.size) {
              throw new Error(F('nach dem Schreiben {0} statt {1} Bytes', chk.size, e.data.size));
            }
            renamed.push(e.path);
          }
          done++;
        } catch (err) {
          if (w) { try { await w.abort(); } catch (x) { /* schon abgebrochen */ } }
          const unreadable = isReadError(err) || !(await stillReadable(e.data));
          failed.push(e.path + ': ' + (unreadable ? T('Quelldatei nicht mehr lesbar') : ((err && err.message) || err)));
          if (unreadable) { const who = markUnreadable(e.data); if (who) lostNow.add(who); }
          /* Platte voll o. ae.: weitere Versuche sind zwecklos */
          if (err && (err.name === 'QuotaExceededError' || failed.length >= 25)) break;
        }
      }
      if (winpeBlocked.length) {
        failed.push(F('$WinPEDriver$: {0} Dateien mit gesperrtem Dateityp (z. B. .dll) – Chrome schreibt sie nicht in Ordner, und Windows Setup liest diesen Ordner ohne Skript. ' +
          'Diese Treiber per „ZIP erzeugen“ ausliefern oder auf Phase „Setup“ (pnputil) umstellen. Erste Datei: {1}', winpeBlocked.length, winpeBlocked[0]));
      }
      if (renamed.length) {
        toast(F('{0} Dateien (z. B. .dll) schreibt Chrome nicht unter ihrem Namen in Ordner – sie tragen die Endung {1}, Install.ps1 benennt sie bei der Installation zurück.',
          renamed.length, RENAME_EXT), 'info');
      }
      if (!skipped.length && !failed.length) {
        toast(F('{0} Dateien nach „{1}“ geschrieben.', done, root.name), 'ok');
      } else {
        const list = (arr) => arr.slice(0, 15).map((x) => '• ' + x).join('\n') + (arr.length > 15 ? '\n• …' : '');
        let msg = F('{0} Dateien nach „{1}“ geschrieben.', done, root.name);
        if (skipped.length) msg += '\n\n' + F('Übersprungen, weil der Browser diese Namen nicht schreiben darf ({0}):', skipped.length) + '\n' + list(skipped);
        if (failed.length) msg += '\n\n' + F('Nicht geschrieben ({0}):', failed.length) + '\n' + list(failed);
        if (renamed.length) msg += '\n\n' + F('{0} Dateien (z. B. .dll) schreibt Chrome nicht unter ihrem Namen in Ordner – sie tragen die Endung {1}, Install.ps1 benennt sie bei der Installation zurück.', renamed.length, RENAME_EXT);
        if (lostNow.size) msg += '\n\n' + F('Nicht mehr lesbar – seit dem Hinzufügen geändert, verschoben oder gelöscht. Bitte neu zuordnen: {0}', Array.from(lostNow).join(', '));
        toast(failed.length ? T('Export unvollständig – Details im Hinweisfenster.') : F('{0} Dateien geschrieben, {1} übersprungen.', done, skipped.length), failed.length ? 'err' : 'warn');
        alert(msg);
        if (lostNow.size) { renderFiles(); renderDrivers(); }
      }
    } catch (e) {
      console.error(e);
      toast(F('Export fehlgeschlagen nach {0} Dateien: {1}', done, e.message), 'err');
    } finally {
      btn.disabled = false; $('#btnExport').disabled = false; btn.textContent = label;
      refresh();
    }
  }

  async function exportZip() {
    if (!previewFiles.length) previewFiles = Templates.build(state);
    const lost = missingBinaries();
    if (lost.length && !confirm(F('Diese Dateien fehlen und kommen nur als Platzhalter ins ZIP:\n\n{0}\n\n' +
        'Die Projektdatei enthält keine Binärdateien – nach dem Laden müssen sie unter „Eigene Dateien“ bzw. „Treiber“ ' +
        'neu zugeordnet werden. Trotzdem erzeugen?', lost.map((x) => '• ' + x).join('\n')))) return;
    const zipName = (state.meta.name || 'OEM').replace(/[^\w.-]+/g, '_') + '-OEM.zip';
    const handle = await pickSaveTarget(zipName, {
      id: 'oem-zip', description: T('ZIP-Archiv'), accept: { 'application/zip': ['.zip'] }
    });
    if (handle === false) return;
    const btn = $('#btnExport');
    btn.disabled = true; btn.textContent = T('Erzeuge …');
    try {
      const entries = previewFiles.map((f) => ({ path: f.path, data: f.data }));
      entries.push({ path: (state.meta.name || 'Projekt').replace(/[^\w.-]+/g, '_') + '.oemproj.json', data: projectJson() });
      const blob = await MiniZip.createZip(entries);
      const over4 = blob.size >= 4 * 1024 * 1024 * 1024;
      if (handle) {
        try {
          await writeToHandle(handle, blob);
        } catch (e) {
          /* DOMException.message ist schreibgeschuetzt - daher neues Error-Objekt */
          if (!over4) throw e;
          const e2 = new Error(((e && e.message) || e) + ' ' + T('– Das ZIP ist größer als 4 GB. Liegt das Ziel auf einem FAT32-Laufwerk (viele USB-Sticks)? FAT32 erlaubt höchstens 4 GB je Datei – das ZIP auf die Festplatte speichern oder „In Ordner exportieren“ verwenden.'));
          e2.name = e.name; e2.data = e.data; e2.path = e.path;
          throw e2;
        }
        toast(F('ZIP mit {0} Dateien gespeichert: {1}', entries.length, handle.name), 'ok');
      } else {
        download(blob, zipName);
        toast(F('ZIP mit {0} Dateien erstellt.', entries.length), 'ok');
      }
      if (over4) toast(T('Das ZIP ist größer als 4 GB (ZIP64). Auf FAT32-Laufwerken lässt es sich nicht speichern – dort „In Ordner exportieren“ verwenden.'), 'warn');
    } catch (e) {
      console.error(e);
      if (isReadError(e) || (e && e.data && !(await stillReadable(e.data)))) {
        const who = markUnreadable(e.data);
        alert(F('Export fehlgeschlagen: {0}', e.message) + '\n\n' +
          F('Die Datei ist nicht mehr lesbar – sie wurde seit dem Hinzufügen geändert, verschoben oder gelöscht (etwa weil sie im Zielordner eines früheren Exports lag). Bitte neu zuordnen: {0}', who || e.path || '?'));
        renderFiles(); renderDrivers(); refresh();
      } else {
        toast(F('Export fehlgeschlagen: {0}', e.message), 'err');
      }
    } finally {
      btn.disabled = false; btn.textContent = T('ZIP erzeugen');
    }
  }

  /* ---------------- ISO-Abbild ---------------- */
  /*  Workflow "ISO neu schreiben": Windows-ISO waehlen, die erzeugten Dateien
      kommen hinzu, es entsteht eine neue, bootfaehige ISO (js/iso.js). Die
      Quell-ISO wird nicht eingelesen - ihre Dateien gehen als Ausschnitt der
      Datei ins Ergebnis. Die Quelle bleibt fuer diese Sitzung gewaehlt; nach
      einem Neuladen oeffnet der Dialog im Ordner der zuletzt gewaehlten ISO. */
  let isoSource = null;          // { file, info, unattendDone }

  const ISO_DROP = /^(\$oem\$|sources\/\$oem\$|\$winpedriver\$)(\/|$)/i;

  function isoErrorText(e) {
    const detail = e && e.message ? e.message : String(e);
    switch (e && e.isoCode) {
      case 'noudf': return T('Die Datei enthält kein UDF-Dateisystem – das ist keine Windows-Installations-ISO.');
      case 'unsupported': return T('Diese ISO nutzt einen Aufbau, den der Generator nicht schreiben kann (UDF 2.x oder Festplatten-Emulation, typisch für Brennprogramme). Bitte die Original-ISO von Microsoft verwenden.') + '\n' + detail;
      case 'boot': return T('Der Bootkatalog der ISO ist beschädigt.') + '\n' + detail;
      default: return detail;
    }
  }

  async function pickIsoFile() {
    if (typeof window.showOpenFilePicker !== 'function') {
      return new Promise((resolve) => {
        const inp = $('#isoInput');
        const done = () => { inp.removeEventListener('change', done); const f = inp.files[0] || null; inp.value = ''; resolve(f); };
        inp.addEventListener('change', done);
        inp.click();
      });
    }
    const startIn = await startInFor('oem-iso-src');
    const base = { id: 'oem-iso-src', multiple: false,
      types: [{ description: T('ISO-Abbild'), accept: { 'application/x-iso9660-image': ['.iso'] } }] };
    let handles;
    try {
      handles = await window.showOpenFilePicker(startIn ? Object.assign({ startIn }, base) : base);
    } catch (e) {
      if (e && e.name === 'AbortError') return null;
      try { handles = await window.showOpenFilePicker(base); }
      catch (e2) { if (!e2 || e2.name !== 'AbortError') toast(F('Datei nicht verfügbar: {0}', e2.message), 'err'); return null; }
    }
    if (!handles || !handles[0]) return null;
    await lastPlace.set('oem-iso-src', handles[0]);
    return handles[0].getFile();
  }

  async function chooseIsoSource() {
    const file = await pickIsoFile();
    if (!file) return false;
    const box = $('#isoSourceBox');
    if (box) box.innerHTML = '<p class="muted">' + esc(F('Lese {0} …', file.name)) + '</p>';
    try {
      const info = await IsoImage.readIso(file);
      isoSource = { file, info, unattendDone: false };
      isoAdoptBuild(info);
      renderIsoSource();
      const w = info.warnings.length ? ' ' + F('({0} Einträge übersprungen)', info.warnings.length) : '';
      toast(F('Quell-ISO eingelesen: {0} – {1} Dateien.', info.label || file.name, info.files.length) + w, 'ok');
      if (!info.windows.image) toast(T('In dieser ISO fehlt sources\\install.wim bzw. install.esd – ist das eine Windows-Installations-ISO?'), 'warn');
      return true;
    } catch (e) {
      console.error(e);
      isoSource = null;
      renderIsoSource();
      toast(F('ISO nicht lesbar: {0}', isoErrorText(e)), 'err');
      return false;
    }
  }

  /*  Zielsystem nach dem Build der Quell-ISO stellen - "beide" bleibt, weil
      der Benutzer damit ausdruecklich ein Medium fuer alle Builds will. */
  function isoAdoptBuild(info) {
    const w = info.windows.wim;
    if (!w || !w.build || state.options.configSetMode === 'mixed') return;
    const want = w.minBuild >= NEW_SETUP_BUILD ? 'new' : w.build < NEW_SETUP_BUILD ? 'old' : 'mixed';
    if (want === state.options.configSetMode) return;
    state.options.configSetMode = want;
    applyConfigSetMode();
    if (configSetActive() && state.paths.zipRoot === 'sources') state.paths.zipRoot = 'both';
    syncInputs(); renderUnattend(); refresh();
    toast(F('Quell-ISO mit Build {0}: Zielsystem auf „{1}“ gestellt (UseConfigurationSet={2}).', w.build,
      T(want === 'new' ? 'Windows 11 24H2 und neuer' : want === 'old' ? 'Windows 10 / Windows 11 bis 23H2' : 'beide Generationen'),
      state.options.configSet ? 'true' : 'false'), 'info');
  }

  function wimSummary(w) {
    const editions = w.images.map((i) => i.name || i.edition).filter(Boolean);
    const shown = editions.slice(0, 4).join(', ') + (editions.length > 4 ? ' …' : '');
    const arch = Array.from(new Set(w.images.map((i) => i.arch).filter(Boolean))).join('/');
    const build = w.build === w.minBuild ? String(w.build) : w.minBuild + '–' + w.build;
    return F('Build {0}', build) + (arch ? ' · ' + arch : '') + ' · ' +
      (w.images.length === 1 ? T('1 Edition') : F('{0} Editionen', w.images.length)) + (shown ? ': ' + esc(shown) : '');
  }

  function bootLabel(b) {
    const plat = b.platform === 0xEF ? 'UEFI' : b.platform === 0 ? 'BIOS' : '0x' + b.platform.toString(16);
    return plat + ' (' + fmtSize(b.data.length) + ')';
  }

  function renderIsoSource() {
    const box = $('#isoSourceBox');
    if (!box) return;
    $('#btnIsoDrop').hidden = !isoSource;
    if (!isoSource) {
      box.innerHTML = '<p class="muted">' + T('Noch keine Quell-ISO gewählt.') + '</p>';
      return;
    }
    const i = isoSource.info;
    const old = i.files.filter((f) => ISO_DROP.test(f.path)).length;
    const rows = [
      [T('Datei'), esc(i.name) + ' · ' + fmtSize(i.size)],
      [T('Bezeichnung'), esc(i.label || '–')],
      [T('Abbild'), i.windows.image ? '<code>' + esc(i.windows.image.replace(/\//g, '\\')) + '</code> · ' + fmtSize(i.windows.imageSize)
        : '<span style="color:var(--warn)">' + T('fehlt – keine Windows-Installations-ISO?') + '</span>'],
      [T('Windows'), i.windows.wim ? wimSummary(i.windows.wim) : '<span class="muted">' + T('Build nicht lesbar (verschlüsseltes ESD?)') + '</span>'],
      [T('Booten'), i.boot.length ? i.boot.map(bootLabel).join(', ') : '<span style="color:var(--warn)">' + T('kein Bootkatalog – die neue ISO startet nicht') + '</span>'],
      [T('Inhalt'), F('{0} Dateien, {1} Ordner', i.files.length, i.dirs.length)]
    ];
    if (old) {
      rows.push([T('Wird ersetzt'), old === 1 ? T('1 Datei unter $OEM$, sources\\$OEM$ bzw. $WinPEDriver$ aus der Quelle')
        : F('{0} Dateien unter $OEM$, sources\\$OEM$ bzw. $WinPEDriver$ aus der Quelle', old)]);
    }
    if (i.files.some((f) => f.path.toLowerCase() === 'autounattend.xml')) {
      rows.push(['autounattend.xml', state.unattend && state.unattend.xml
        ? T('in der Quelle vorhanden – die importierte Antwortdatei ersetzt sie')
        : T('in der Quelle vorhanden – beim Erzeugen wird gefragt, ob sie übernommen und ergänzt wird')]);
    }
    box.innerHTML = '<dl>' + rows.map((r) => '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>').join('') + '</dl>';
  }

  /*  Liegt in der Quelle eine autounattend.xml und hat der Benutzer keine
      importiert, wuerde die des Generators sie ersetzen. Einmal je Quelle
      fragen: uebernehmen und ergaenzen oder ersetzen. */
  async function isoAdoptUnattend() {
    if (isoSource.unattendDone) return;
    isoSource.unattendDone = true;
    if ((state.options.trigger || 'both') === 'setupcomplete' || (state.unattend && state.unattend.xml)) return;
    const f = isoSource.info.files.find((x) => x.path.toLowerCase() === 'autounattend.xml');
    if (!f) return;
    if (!confirm(T('Die Quell-ISO enthält bereits eine autounattend.xml.\n\nOK: übernehmen und um die Aufrufe des Generators ergänzen (empfohlen)\nAbbrechen: durch die Antwortdatei des Generators ersetzen'))) return;
    const text = await f.data.text();
    await importFile(new File([text], 'autounattend.xml', { type: 'text/xml' }), { forceType: 'unattend' });
  }

  function isoName() {
    const base = (isoSource.info.name || 'Windows.iso').replace(/\.iso$/i, '');
    return base + '-' + (state.meta.name || 'OEM').replace(/[^\w.-]+/g, '_') + '.iso';
  }

  async function isoContents() {
    const src = isoSource.info;
    const gen = previewFiles.map((f) => ({ path: f.path, data: f.data }));
    gen.push({ path: (state.meta.name || 'Projekt').replace(/[^\w.-]+/g, '_') + '.oemproj.json', data: projectJson() });
    const genKeys = new Set(gen.map((e) => e.path.toLowerCase()));
    const noPrompt = !!(state.iso && state.iso.noPrompt);
    let files = src.files.filter((f) => !ISO_DROP.test(f.path) && !genKeys.has(f.path.toLowerCase()));
    if (noPrompt) files = files.filter((f) => f.path.toLowerCase() !== 'boot/bootfix.bin');
    const boot = src.boot.map((b) => Object.assign({}, b));
    if (noPrompt && src.windows.efiNoPrompt) {
      const data = new Uint8Array(await src.windows.efiNoPrompt.data.arrayBuffer());
      boot.filter((b) => b.platform === 0xEF).forEach((b) => {
        if (b.count > 1) b.count = Math.min(0xFFFF, Math.ceil(data.length / 512));
        b.data = data;
      });
    }
    return {
      label: src.label, isoLabel: src.isoLabel, volId: src.volId, fileSetId: src.fileSetId,
      root: src.root, dirs: src.dirs.filter((d) => !ISO_DROP.test(d.path)),
      files: files.concat(gen), boot,
      filePerms: mostCommon(src.files.map((f) => f.perms)), dirPerms: mostCommon(src.dirs.map((d) => d.perms))
    };
  }

  function mostCommon(arr) {
    const n = new Map();
    let best = 0, bestN = 0;
    arr.forEach((v) => { if (!v) return; const c = (n.get(v) || 0) + 1; n.set(v, c); if (c > bestN) { best = v; bestN = c; } });
    return best || undefined;
  }

  async function exportIso() {
    if (!isoSource) {
      if (!(await chooseIsoSource())) return;
    } else {
      /* Quelle seit dem Einlesen veraendert oder geloescht? */
      try { await isoSource.file.slice(0, 1).arrayBuffer(); }
      catch (e) {
        isoSource = null; renderIsoSource();
        toast(T('Die Quell-ISO ist nicht mehr lesbar – bitte neu wählen.'), 'err');
        return;
      }
    }
    await isoAdoptUnattend();
    previewFiles = Templates.build(state);

    const src = isoSource.info;
    const notes = [];
    if (!src.windows.image) notes.push(T('In der Quell-ISO fehlt sources\\install.wim bzw. install.esd – sie ist vermutlich keine Windows-Installations-ISO.'));
    if (!src.boot.length) notes.push(T('Die Quell-ISO hat keinen Bootkatalog – die neue ISO startet nicht von selbst.'));
    if (state.iso && state.iso.noPrompt) {
      notes.push(src.windows.efiNoPrompt
        ? T('Ohne „Press any key“: Die ISO startet Windows Setup sofort. Bleibt sie in einer VM eingelegt, beginnt die Installation nach dem ersten Neustart von vorn – mit einer autounattend.xml, die Datenträger löscht, ein echtes Risiko.')
        : T('„Ohne Press any key“ ist gewählt, aber efi\\microsoft\\boot\\efisys_noprompt.bin fehlt in der Quelle – UEFI fragt weiterhin nach.'));
    }
    const lost = missingBinaries();
    if (lost.length) notes.push(F('Diese Dateien fehlen und kommen nur als Platzhalter in die ISO: {0}', lost.join(', ')));
    if (notes.length && !confirm(F('ISO erzeugen aus „{0}“:\n\n{1}\n\nFortfahren?', src.name, notes.map((x) => '• ' + x).join('\n\n')))) return;

    let handle;
    try {
      handle = await pickSaveTarget(isoName(), {
        id: 'oem-iso', description: T('ISO-Abbild'), accept: { 'application/x-iso9660-image': ['.iso'] }, strict: true
      });
    } catch (e) {
      /* Einlesen und Rueckfragen haben die Benutzeraktion aufgebraucht */
      toast(T('Quell-ISO ist eingelesen – zum Speichern bitte noch einmal auf „ISO erzeugen“ klicken.'), 'info');
      return;
    }
    if (handle === false) return;

    const btn = $('#btnExportIso');
    const label = btn.textContent;
    btn.disabled = true; $('#btnExport').disabled = true; $('#btnExportFolder').disabled = true;
    btn.textContent = T('Erzeuge …');
    let blob = null;
    try {
      blob = IsoImage.buildIso(await isoContents());
      const total = blob.size;
      const over4 = total >= 4 * 1024 * 1024 * 1024;
      if (handle) {
        let last = -1;
        try {
          await writeToHandle(handle, blob, (n) => {
            const pct = Math.floor(n * 100 / total);
            if (pct !== last) { last = pct; btn.textContent = F('ISO {0} %', pct); }
          });
        } catch (e) {
          if (!over4) throw e;
          const e2 = new Error(((e && e.message) || e) + ' ' + T('– Die ISO ist größer als 4 GB. Liegt das Ziel auf einem FAT32-Laufwerk (viele USB-Sticks)? FAT32 erlaubt höchstens 4 GB je Datei – die ISO auf die Festplatte oder ein NTFS-/exFAT-Laufwerk speichern.'));
          e2.name = e.name; e2.data = e.data; e2.path = e.path;
          throw e2;
        }
        toast(F('ISO gespeichert: {0} ({1})', handle.name, fmtSize(total)), 'ok');
      } else {
        download(blob, isoName());
        toast(F('ISO erstellt ({0}) – der Browser lädt sie herunter.', fmtSize(total)), 'ok');
      }
    } catch (e) {
      console.error(e);
      if (e && e.isoCode) toast(F('ISO nicht erzeugt: {0}', isoErrorText(e)), 'err');
      else if (isoSource && !(await stillReadable(isoSource.file))) {
        isoSource = null; renderIsoSource();
        alert(F('Export fehlgeschlagen: {0}', e.message) + '\n\n' +
          T('Die Quell-ISO ist nicht mehr lesbar – sie wurde seit dem Einlesen geändert, verschoben oder gelöscht. Bitte neu wählen.'));
      } else if (isReadError(e) || (e && e.data && !(await stillReadable(e.data)))) {
        const who = (e && e.data && markUnreadable(e.data)) || e.path || '?';
        alert(F('Export fehlgeschlagen: {0}', e.message) + '\n\n' +
          F('Die Datei ist nicht mehr lesbar – sie wurde seit dem Hinzufügen geändert, verschoben oder gelöscht. Bitte neu zuordnen: {0}', who));
        renderFiles(); renderDrivers(); refresh();
      } else {
        toast(F('Export fehlgeschlagen: {0}', e.message), 'err');
      }
    } finally {
      btn.disabled = false; $('#btnExport').disabled = false; $('#btnExportFolder').disabled = false;
      btn.textContent = label;
    }
  }

  /* ---------------- Ereignisse ---------------- */

  function wire() {
    $$('.nav-item').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

    $('#btnExport').addEventListener('click', exportZip);
    $('#btnExportFolder').addEventListener('click', exportFolder);
    $('#btnExportIso').addEventListener('click', exportIso);
    $('#btnIsoPick').addEventListener('click', chooseIsoSource);
    $('#btnIsoDrop').addEventListener('click', () => { isoSource = null; renderIsoSource(); });
    $('#btnRegImport').addEventListener('click', () => $('#regInput').click());
    if ($('#btnAnsAddAccount')) {
      $('#btnAnsAddAccount').addEventListener('click', () => {
        const acc = state.answer.account;
        acc.accounts.push({ name: '', displayName: '', password: '', group: acc.accounts.some((u) => u.group === 'Administrators') ? 'Users' : 'Administrators' });
        renderAnsAccounts(); renderAnswer(); refresh();
      });
      $$('.ans-arch').forEach((cb) => cb.addEventListener('change', () => {
        state.answer.architectures = $$('.ans-arch').filter((x) => x.checked).map((x) => x.value);
        renderAnswer(); refresh();
      }));
      $('#btnAlSample').addEventListener('click', () => {
        state.answer.appLocker.policyXml = AL_SAMPLE;
        syncInputs(); renderAnswer(); refresh();
      });
      $('#btnAlLoad').addEventListener('click', () => $('#alInput').click());
      for (const [btn, input, key] of [['#btnWpImage', '#wpInput', 'wallpaper'], ['#btnLsImage', '#lsInput', 'lockScreen']]) {
        $(btn).addEventListener('click', () => $(input).click());
        $(input).addEventListener('change', async (e) => {
          const f = e.target.files[0];
          e.target.value = '';
          if (f) await loadPicture(key, f);
        });
      }
      $('#btnWifiLoad').addEventListener('click', () => $('#wifiInput').click());
      $('#wifiInput').addEventListener('change', async (e) => {
        const f = e.target.files[0];
        e.target.value = '';
        if (f) importWifi(f.name, await readText(f));
      });
      $('#alInput').addEventListener('change', async (e) => {
        const f = e.target.files[0];
        e.target.value = '';
        if (f) importAppLocker(f.name, await readText(f));
      });
      $('#view-answer').addEventListener('change', () => refresh());
      $('#view-answer').addEventListener('input', () => refresh());
    }
    $('#regInput').addEventListener('change', async (e) => { await importFiles(e.target.files); e.target.value = ''; });
    if (typeof window.showDirectoryPicker !== 'function') $('#btnExportFolder').hidden = true;
    $('#btnSaveProject').addEventListener('click', saveProject);
    $('#btnLoadProject').addEventListener('click', openProjectFile);
    $('#projectInput').addEventListener('change', (e) => {
      if (e.target.files[0]) importFile(e.target.files[0], { forceType: 'project' });
      e.target.value = '';
    });

    /* Import */
    $('#btnPickFiles').addEventListener('click', () => $('#fileInput').click());
    $('#dropzone').addEventListener('click', (e) => { if (!e.target.closest('button')) $('#fileInput').click(); });
    $('#fileInput').addEventListener('change', async (e) => { await importFiles(e.target.files); e.target.value = ''; });
    $('#btnPickBundle').addEventListener('click', () => $('#bundleInput').click());
    $('#bundleInput').addEventListener('change', async (e) => {
      await importFiles(e.target.files, { forceType: 'bundle', replace: $('#bundleReplace').checked });
      e.target.value = '';
    });
    $('#btnParsePaste').addEventListener('click', () => {
      const txt = $('#bundlePaste').value.trim();
      if (!txt) return;
      try {
        const pkgs = Importers.parseBundle(txt, 'einfuegen.json');
        const r = addPackages(pkgs, $('#bundleReplace').checked);
        state.apps.enabled = true;
        logImport(F('Eingefügtes Bundle: {0} Pakete übernommen', r.added));
        logStorePackages(pkgs);
        toast(F('{0} Pakete importiert.', r.added), 'ok');
        renderAll();
      } catch (e) { toast(F('Konnte nicht gelesen werden: {0}', e.message), 'err'); }
    });
    $('#btnClearLog').addEventListener('click', () => {
      $('#importLog').innerHTML = '<li class="muted">' + T('Noch nichts importiert.') + '</li>';
    });

    /* Drag & Drop global */
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); $('#dropzone').classList.add('hot'); });
    window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { document.body.classList.remove('dragging'); $('#dropzone').classList.remove('hot'); } });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragDepth = 0;
      document.body.classList.remove('dragging'); $('#dropzone').classList.remove('hot');
      if (e.dataTransfer && e.dataTransfer.files.length) {
        /* Handles muessen noch im Ereignis angefordert werden - danach ist
           dataTransfer leer. */
        const files = Array.from(e.dataTransfer.files);
        const hp = Array.from(e.dataTransfer.items || []).filter((i) => i.kind === 'file')
          .map((i) => (typeof i.getAsFileSystemHandle === 'function' ? i.getAsFileSystemHandle().catch(() => null) : null));
        setView('import');
        const handles = (await Promise.all(hp)).filter((h) => h && h.kind === 'file');
        await importFiles(files, { handles });
      }
    });

    /* Anwendungen */
    $('#appsFilter').addEventListener('input', renderApps);
    $$('#appsTable th.sortable').forEach((th) => th.addEventListener('click', () => toggleAppsSort(th.dataset.sort)));
    $('#btnAppsAll').addEventListener('click', () => { state.apps.items.forEach((p) => { p.enabled = true; }); renderApps(); refresh(); });
    $('#btnAppsNone').addEventListener('click', () => { state.apps.items.forEach((p) => { p.enabled = false; }); renderApps(); refresh(); });
    $('#btnAppsClear').addEventListener('click', () => {
      if (!state.apps.items.length || confirm(T('Paketliste wirklich leeren?'))) { state.apps.items = []; renderApps(); refresh(); }
    });
    $('#btnAppsAdd').addEventListener('click', () => {
      const id = prompt(T('Paket-ID (z. B. 7zip.7zip):'));
      if (!id) return;
      state.apps.items.push(Importers.mkPkg({ id: id.trim(), name: id.trim(), manager: 'winget', source: 'winget' }));
      $('#appsFilter').value = '';
      renderApps(); refresh();
    });

    /* Office */
    $('#btnOfficeImport').addEventListener('click', () => $('#officeInput').click());
    $('#officeInput').addEventListener('change', async (e) => {
      if (e.target.files[0]) await importFile(e.target.files[0], { forceType: 'officexml' });
      e.target.value = '';
    });
    $('#btnOfficeTemplate').addEventListener('click', () => {
      state.office.xml = OFFICE_TEMPLATE;
      $('#officeXml').value = OFFICE_TEMPLATE;
      renderOfficeSummary(); refresh();
    });

    /* Tweaks / Bloatware */
    $('#tweaksFilter').addEventListener('input', renderTweaks);
    $('#btnTweaksNone').addEventListener('click', () => { state.tweaks.selected = []; renderTweaks(); refresh(); });
    $('#featuresFilter').addEventListener('input', renderFeatures);
    $('#btnFeaturesNone').addEventListener('click', () => { state.features.selected = []; renderFeatures(); refresh(); });
    $('#bloatFilter').addEventListener('input', renderBloat);
    $('#btnBloatNone').addEventListener('click', () => { state.bloat.selected = []; renderBloat(); refresh(); });
    $('#btnCleanupNone').addEventListener('click', () => { state.cleanup.selected = []; renderCleanup(); refresh(); });
    $('#btnCleanupRec').addEventListener('click', () => {
      state.cleanup.selected = Catalog.CLEANUP.filter((c) => c.rec).map((c) => c.id);
      state.cleanup.enabled = true;
      syncInputs(); renderCleanup(); refresh();
    });
    $('#btnBloatRec').addEventListener('click', () => {
      Catalog.BLOAT.filter((b) => b.rec).forEach((b) => {
        if (!state.bloat.selected.includes(b.id)) state.bloat.selected.push(b.id);
      });
      state.bloat.enabled = true;
      renderAll();
      toast(F('{0} Pakete zum Entfernen ausgewählt.', state.bloat.selected.length), 'ok');
    });
    $('#btnBloatAdd').addEventListener('click', () => {
      const id = prompt(T('AppX-Paketname (z. B. Microsoft.BingNews):'));
      if (!id) return;
      if (!state.bloat.selected.includes(id.trim())) state.bloat.selected.push(id.trim());
      state.bloat.enabled = true;
      renderAll();
    });

    /* Dateien */
    $('#btnFilesAdd').addEventListener('click', () => (hasPickers ? pickFiles() : $('#filesInput').click()));
    /* Treiber */
    $('#btnDriversFolder').addEventListener('click', () => $('#driversFolderInput').click());
    $('#btnDriversFiles').addEventListener('click', () => $('#driversFilesInput').click());
    $('#btnDriversEmpty').addEventListener('click', () => {
      state.drivers.items.push({ name: uniqueDriverName(T('Treiber'), null), dest: 'pnp', models: '', enabled: true, files: [] });
      state.drivers.enabled = true;
      syncInputs(); renderDrivers(); refresh();
    });
    $('#driversFolderInput').addEventListener('change', async (e) => {
      /* Ein gewaehlter Ordner wird ein Paket; der Ordnername wird der Paketname. */
      const groups = new Map();
      for (const f of Array.from(e.target.files)) {
        const parts = (f.webkitRelativePath || f.name).split('/');
        const top = parts.length > 1 ? parts[0] : 'Treiber';
        const rel = parts.length > 1 ? parts.slice(1).join('/') : f.name;
        if (!groups.has(top)) groups.set(top, []);
        groups.get(top).push({ rel, file: f });
      }
      e.target.value = '';
      if (driverRefill) {
        /* Vorhandenes Paket fuellen: Name, Ziel und Modellfilter bleiben. */
        const d = driverRefill;
        driverRefill = null;
        d.files = [];
        for (const list of groups.values()) for (const x of list) d.files.push({ rel: x.rel, blob: x.file });
        d.missing = 0;
        d.srcName = groups.keys().next().value || '';
        const st = driverStats(d);
        toast(F(st.count === 1 ? 'Treiberpaket „{0}“: {1} Datei, {2} INF.' : 'Treiberpaket „{0}“: {1} Dateien, {2} INF.', d.name, st.count, st.inf), st.inf ? 'ok' : 'warn');
        renderDrivers(); refresh();
        return;
      }
      for (const [name, list] of groups) {
        const d = await addDriverPackage(name, list);
        d.srcName = name;
        const st = driverStats(d);
        toast(F(st.count === 1 ? 'Treiberpaket „{0}“: {1} Datei, {2} INF.' : 'Treiberpaket „{0}“: {1} Dateien, {2} INF.', d.name, st.count, st.inf), st.inf ? 'ok' : 'warn');
      }
      syncInputs(); renderDrivers(); refresh();
    });
    $('#driversFilesInput').addEventListener('change', async (e) => {
      const list = Array.from(e.target.files).map((f) => ({ rel: f.name, file: f }));
      e.target.value = '';
      if (!list.length) return;
      const inf = list.find((x) => /\.inf$/i.test(x.rel)) || list[0];
      await addDriverPackage(inf.rel.replace(/\.[^.]+$/, ''), list);
      syncInputs(); renderDrivers(); refresh();
    });

    /* Seite "Über": Reiter */
    $$('[data-about-tab]').forEach((b) => b.addEventListener('click', () => {
      $$('[data-about-tab]').forEach((x) => x.classList.toggle('active', x === b));
      $$('[data-about-panel]').forEach((p) => { p.hidden = p.dataset.aboutPanel !== b.dataset.aboutTab; });
    }));

    /* Office-Quelle */
    $('#btnOfficeSourceScript').addEventListener('click', saveOfficeSourceScript);
    $('#btnOfficeSourceFolder').addEventListener('click', () => $('#officeSourceInput').click());
    $('#officeSourceInput').addEventListener('change', async (e) => { await loadOfficeSource(e.target.files); e.target.value = ''; });
    $('#btnOfficeSourceClear').addEventListener('click', () => { state.office.sourceData = null; refresh(); });

    /* Offline-Cache */
    $('#btnCacheScript').addEventListener('click', saveCacheScript);
    $('#btnCacheFolder').addEventListener('click', () => $('#appsCacheInput').click());
    $('#appsCacheInput').addEventListener('change', async (e) => { await loadCacheFolder(e.target.files); e.target.value = ''; });
    $('#btnCacheClear').addEventListener('click', () => { state.apps.cacheData = null; renderApps(); refresh(); });

    /* Win-ProfileKit */
    $('#btnProfilesAdd').addEventListener('click', () => (hasPickers ? pickProfiles() : $('#profilesInput').click()));
    $('#btnProfilesExe').addEventListener('click', () => (hasPickers ? pickProfileExe() : $('#profilesExeInput').click()));
    $('#btnProfilesPackages').addEventListener('click', addProfilePackages);
    $('#profilesInput').addEventListener('change', async (e) => {
      for (const f of Array.from(e.target.files)) await addProfileFile(f);
      e.target.value = '';
      renderProfiles(); refresh();
    });
    $('#profilesExeInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      if (!/\.exe$/i.test(f.name)) { toast(T('Bitte profilekit.exe wählen.'), 'err'); return; }
      await setProfileExe(f, null);
      renderSourceBar(); renderProfiles(); refresh();
    });
    /* 7-Zip fuer 7z-Profile: dasselbe eigenstaendige 7-Zip wie beim Edge-Modul */
    $('#btnProfiles7zExe').addEventListener('click', () => $('#edgeExeInput').click());
    $('#btnProfiles7zip').addEventListener('click', () => { addSevenZipApp(); renderProfiles(); });

    /* Edge-Profil-Backups */
    $('#btnEdgeAdd').addEventListener('click', () => (hasPickers ? pickEdgeBackups() : $('#edgeInput').click()));
    $('#btnEdge7zip').addEventListener('click', () => addSevenZipApp());
    $('#edgeInput').addEventListener('change', async (e) => {
      for (const f of Array.from(e.target.files)) await addEdgeBackup(f);
      e.target.value = '';
      renderEdge(); refresh();
    });
    $('#edgeMode').addEventListener('change', () => renderEdge());
    $('#btnEdgeExe').addEventListener('click', () => $('#edgeExeInput').click());
    $('#edgeExeInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) await setEdgeSevenZip(f);
    });
    $('#btnEdgeExeClear').addEventListener('click', () => {
      state.edge.exe = null; state.edge.exeName = ''; state.edge.exeVersion = null;
      renderEdge(); renderProfiles(); refresh();
    });

    $('#filesInput').addEventListener('change', async (e) => {
      for (const f of Array.from(e.target.files)) state.files.items.push(await newFileItem(f, null));
      e.target.value = '';
      renderFiles(); refresh();
    });

    /* Vorschau */
    $('#btnCopyFile').addEventListener('click', async () => {
      const cur = previewFiles.find((f) => f.path === previewActive);
      if (!cur || cur.binary) return;
      try { await navigator.clipboard.writeText(cur.data); toast(T('In die Zwischenablage kopiert.'), 'ok'); }
      catch (e) { toast(T('Kopieren nicht möglich.'), 'err'); }
    });
    $('#btnDownloadFile').addEventListener('click', () => {
      const cur = previewFiles.find((f) => f.path === previewActive);
      if (!cur) return;
      download(new Blob([cur.data]), cur.path.split('/').pop());
    });

    /* Auslöser */
    $('#setTrigger').addEventListener('change', renderUnattend);
    $('#btnUnattendImport').addEventListener('click', () => $('#unattendInput').click());
    $('#unattendInput').addEventListener('change', async (e) => {
      if (e.target.files[0]) await importFile(e.target.files[0], { forceType: 'unattend' });
      e.target.value = '';
    });
    $('#btnUnattendDrop').addEventListener('click', () => {
      state.unattend = { xml: null, name: '', info: null };
      renderUnattend(); refresh();
      toast(T('Importierte autounattend.xml verworfen.'), 'ok');
    });

    /* Einstellungen */
    $('#btnReset').addEventListener('click', () => {
      if (!confirm(T('Projekt auf Werkseinstellungen zurücksetzen?'))) return;
      state = defaultState();
      renderAll();
      toast(T('Projekt zurückgesetzt.'), 'ok');
    });

    /* Sprache */
    $$('.langswitch .lang').forEach((b) => {
      b.addEventListener('click', () => I18n.setLanguage(b.dataset.lang));
    });
    document.addEventListener('oemgen:language', () => {
      $$('.langswitch .lang').forEach((b) => b.classList.toggle('active', b.dataset.lang === I18n.lang));
      renderAll();
    });

    window.addEventListener('beforeunload', (e) => {
      if (state.apps.items.length || state.tweaks.selected.length || state.office.enabled) {
        e.preventDefault(); e.returnValue = '';
      }
    });
  }

  /* ---------------- Hilfe ---------------- */

  /*  Jede Seite bekommt im Kopf einen Hilfe-Knopf. Das h2 traegt data-i18n und
      wird bei jedem Sprachwechsel neu beschrieben - der Knopf darf deshalb
      nicht darin liegen, sondern daneben in einem eigenen Kopfbereich. */
  let helpTopic = null;

  function setupHelp() {
    $$('section.view').forEach((sec) => {
      const h2 = sec.querySelector(':scope > h2');
      if (!h2) return;
      const view = sec.id.replace(/^view-/, '');
      if (!Help.get(view, 'de')) return;
      const head = document.createElement('div');
      head.className = 'view-head';
      sec.insertBefore(head, h2);
      head.appendChild(h2);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small help-btn';
      btn.dataset.helpView = view;
      btn.innerHTML = '<span class="q">?</span><span class="lbl"></span>';
      btn.addEventListener('click', () => openHelp(view));
      head.appendChild(btn);
    });
    $('#helpClose').addEventListener('click', () => $('#helpDialog').close());
    /* Klick auf den abgedunkelten Hintergrund schliesst ebenfalls. */
    $('#helpDialog').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
    $('#helpBody').addEventListener('click', (e) => {
      const a = e.target.closest('a[data-help]');
      if (!a) return;
      e.preventDefault();
      openHelp(a.dataset.help);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'F1') return;
      e.preventDefault();
      const active = document.querySelector('section.view.active');
      if (active) openHelp(active.id.replace(/^view-/, ''));
    });
  }

  function labelHelp() {
    $$('.help-btn').forEach((b) => {
      b.querySelector('.lbl').textContent = T('Hilfe');
      b.title = T('Hilfe zu dieser Seite (F1)');
    });
    $('#helpClose').title = T('Schließen');
    $('#helpClose').setAttribute('aria-label', T('Schließen'));
    const en = I18n.lang === 'en';
    $('#helpReadme').textContent = T('Vollständige Dokumentation im README');
    $('#helpReadme').href = 'https://github.com/dmatrix68-boop/OEM-script-gen/blob/main/' + (en ? 'README.en.md' : 'README.md');
    $('#helpKeys').textContent = T('F1 öffnet die Hilfe, Esc schließt sie');
    if (helpTopic && $('#helpDialog').open) renderHelp();
  }

  function renderHelp() {
    const doc = Help.get(helpTopic, I18n.lang);
    if (!doc) return;
    $('#helpTitle').textContent = doc.title;
    $('#helpBody').innerHTML = doc.html;
    $('#helpBody').scrollTop = 0;
  }

  function openHelp(view) {
    if (!Help.get(view, 'de')) return;
    helpTopic = view;
    renderHelp();
    const dlg = $('#helpDialog');
    if (!dlg.open) dlg.showModal();
  }

  /* ---------------- Start ---------------- */

  function init() {
    const ver = $('#appVersion');
    if (ver && window.APP_VERSION) ver.textContent = 'V' + window.APP_VERSION;
    const aboutVer = $('#aboutVersion');
    if (aboutVer && window.APP_VERSION) aboutVer.textContent = 'V' + window.APP_VERSION;
    bindAll();
    wire();
    setupHelp();
    I18n.setLanguage(I18n.detect());   /* löst renderAll über das Sprachereignis aus */
    setView('overview');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
