/* Importer für UniGetUI-Bundles, winget-Exporte, SetupComplete.cmd und ODT-Configuration.xml */
(function (global) {
  'use strict';

  /*  Meldungen fuer die Oberflaeche. Mit geladenem i18n-Modul uebersetzt F()
      die deutsche Vorlage und fuellt {0}, {1}, ...; ohne Modul bleibt es deutsch. */
  function F(german) {
    const args = Array.prototype.slice.call(arguments, 1);
    const tpl = global.I18n ? global.I18n.term(german) : german;
    return String(tpl).replace(/\{(\d+)\}/g, (m, i) => (args[i] !== undefined ? args[i] : m));
  }

  const MGR_MAP = [
    [/winget|windows package manager|app installer/i, 'winget'],
    [/choco/i, 'chocolatey'],
    [/scoop/i, 'scoop'],
    [/\bnpm\b|node/i, 'npm'],
    [/pip|python/i, 'pip'],
    [/cargo|rust/i, 'cargo'],
    [/\.net|dotnet/i, 'dotnet'],
    [/powershell/i, 'powershell']
  ];

  function normManager(value) {
    const s = String(value || '').trim();
    if (!s) return 'winget';
    for (const [re, id] of MGR_MAP) if (re.test(s)) return id;
    return 'winget';
  }

  /*  Microsoft Store: UniGetUI 2027.1 hat einen eigenen Store-Manager (store.exe),
      der im Bundle als ManagerName "MicrosoftStore" mit Source "Microsoft Store"
      steht. store.exe laeuft nur im Benutzerkontext und ist eine Preview; die
      Produkt-IDs versteht winget mit --source msstore genauso. Solche Pakete
      werden daher zu winget/msstore. */
  const STORE_RE = /^(microsoft\s*store|msstore)$/i;

  /*  Store-Produkt-IDs: 9 + 11 Zeichen (9NBLGGH4NNS1) oder XP + 12 Zeichen
      (XP89DCGQ3K6VLD). Fuer installierte Apps ohne bekannte Produkt-ID schreibt
      UniGetUI den Anzeigenamen als Id - damit kann winget nichts anfangen. */
  function isStoreProductId(id) {
    return /^(9[0-9A-Z]{11}|XP[0-9A-Z]{12})$/i.test(String(id || '').trim());
  }

  function isStorePkg(p) {
    return !!p && p.manager === 'winget' && STORE_RE.test(p.source || '');
  }

  function mkPkg(o) {
    const p = {
      uid: 'p' + Math.random().toString(36).slice(2, 9),
      enabled: o.enabled !== false,
      id: String(o.id || '').trim(),
      name: String(o.name || o.id || '').trim(),
      version: String(o.version || '').trim(),
      source: String(o.source || '').trim(),
      manager: normManager(o.manager),
      args: String(o.args || '').trim()
    };
    if (STORE_RE.test(String(o.manager || '').trim()) || (p.manager === 'winget' && STORE_RE.test(p.source))) {
      p.manager = 'winget';
      p.source = 'msstore';
      /* Ohne gueltige Produkt-ID wuerde die Installation scheitern: abgewaehlt
         uebernehmen, damit die ID von Hand nachgetragen werden kann. */
      if (!isStoreProductId(p.id)) p.enabled = false;
    }
    return p;
  }

  function dedupe(list) {
    const seen = new Set(); const out = [];
    for (const p of list) {
      const key = p.manager + '::' + p.id.toLowerCase();
      if (!p.id || seen.has(key)) continue;
      seen.add(key); out.push(p);
    }
    return out;
  }

  /* ---------- UniGetUI / winget Bundles ---------- */

  function parseBundleJson(obj) {
    const out = [];

    // UniGetUI (.ubundle, export_version 2/3)
    if (Array.isArray(obj.packages)) {
      for (const p of obj.packages) {
        out.push(mkPkg({
          id: p.Id || p.id || p.PackageId,
          name: p.Name || p.name,
          version: p.Version || p.version,
          source: p.Source || p.source,
          manager: p.ManagerName || p.Manager || p.manager || p.Source
        }));
      }
    }

    // UniGetUI listet inkompatible Pakete separat – nur als Hinweis
    // winget export: { Sources: [ { Packages: [ { PackageIdentifier, Version } ], SourceDetails: { Name } } ] }
    if (Array.isArray(obj.Sources)) {
      for (const src of obj.Sources) {
        const srcName = (src.SourceDetails && src.SourceDetails.Name) || 'winget';
        for (const p of (src.Packages || [])) {
          out.push(mkPkg({
            id: p.PackageIdentifier || p.Id,
            name: p.PackageIdentifier || p.Id,
            version: p.Version,
            source: srcName,
            manager: 'winget'
          }));
        }
      }
    }
    return out;
  }

  function parseBundleXml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) return [];
    const out = [];
    const nodes = doc.querySelectorAll('Package, package');
    for (const n of nodes) {
      const get = (tag) => {
        const el = n.querySelector(tag);
        return el ? el.textContent.trim() : '';
      };
      out.push(mkPkg({
        id: get('Id') || get('id') || n.getAttribute('Id') || '',
        name: get('Name') || get('name'),
        version: get('Version') || get('version'),
        source: get('Source') || get('source'),
        manager: get('ManagerName') || get('Manager') || get('Source')
      }));
    }
    return out;
  }

  function parseBundleYaml(text) {
    /* Bewusst simpel: erkennt Blöcke aus "- Id: x" / "Name:" / "Version:" / "ManagerName:" */
    const out = [];
    let cur = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      const m = line.match(/^-?\s*(Id|Name|Version|Source|ManagerName|Manager|PackageIdentifier)\s*:\s*(.*)$/i);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].replace(/^["']|["']$/g, '').trim();
      const isStart = /^-/.test(line) || (key === 'id' || key === 'packageidentifier');
      if (isStart && (key === 'id' || key === 'packageidentifier')) {
        if (cur) out.push(mkPkg(cur));
        cur = { id: val };
      } else if (cur) {
        cur[key === 'managername' || key === 'manager' ? 'manager' : key] = val;
      }
    }
    if (cur) out.push(mkPkg(cur));
    return out;
  }

  function parseBundle(text, filename) {
    const trimmed = text.replace(/^﻿/, '').trim();
    const name = (filename || '').toLowerCase();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const obj = JSON.parse(trimmed);
      return dedupe(parseBundleJson(Array.isArray(obj) ? { packages: obj } : obj));
    }
    if (trimmed.startsWith('<')) return dedupe(parseBundleXml(trimmed));
    if (/\.ya?ml$/.test(name) || /^[-\s]*(id|packages)\s*:/im.test(trimmed)) return dedupe(parseBundleYaml(trimmed));
    throw new Error(F('Unbekanntes Bundle-Format'));
  }

  /* ---------- SetupComplete.cmd ---------- */

  const NOISE = [
    /^@?echo\s+(off|on)\s*$/i,
    /^setlocal/i, /^endlocal/i,
    /^rem\b/i, /^::/,
    /^echo\b/i,
    /^exit\s*\/b/i,
    /^fltmc\b/i,
    /^cd\s/i, /^cd\\?$/i,
    /^set\s+"?LOG/i,
    /^if\s+not\s+exist\s+.*mkdir/i,
    /^\(goto\)/i,
    /^pause\s*$/i,
    /^popd|^pushd/i
  ];

  function parseSetupComplete(text) {
    const res = { packages: [], custom: [], notes: [], officeConfigName: null, scripts: [] };
    const lines = text.split(/\r?\n/);

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (NOISE.some((re) => re.test(line))) continue;

      // Office Deployment Tool
      let m = line.match(/setup\.exe\s+\/configure\s+"?([^"\s]+\.xml)"?/i);
      if (m) { res.officeConfigName = m[1].replace(/.*[\\/]/, ''); res.notes.push(F('Office-Installation (ODT) erkannt: {0}', m[1])); continue; }

      // winget
      m = line.match(/winget(?:\.exe)?\s+install\s+(.*)$/i);
      if (m) {
        const idm = m[1].match(/(?:--id|-e\s+--id|--id=)\s*"?([A-Za-z0-9_.+-]+)"?/i) || m[1].match(/^\s*"?([A-Za-z0-9_]+(?:\.[A-Za-z0-9_+-]+)+)"?/);
        if (idm) {
          const vm = m[1].match(/--version\s+"?([^"\s]+)"?/i);
          res.packages.push(mkPkg({ id: idm[1], name: idm[1], version: vm ? vm[1] : '', manager: 'winget' }));
          continue;
        }
      }

      // PowerShell-Skriptaufrufe
      m = line.match(/-File\s+"?([^"]+\.ps1)"?/i);
      if (m) { res.scripts.push(m[1]); res.notes.push(F('PowerShell-Aufruf erkannt: {0}', m[1])); continue; }

      // DISM / AppX-Entfernung
      if (/Remove-AppxPackage|Remove-AppxProvisionedPackage/i.test(line)) {
        res.notes.push(F('AppX-Entfernung erkannt – bitte im Modul „Bloatware“ nachpflegen.'));
        res.custom.push(line); continue;
      }

      res.custom.push(line);
    }

    res.packages = dedupe(res.packages);
    return res;
  }

  /* ---------- ODT Configuration.xml ---------- */

  function parseOfficeConfig(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error(F('XML nicht lesbar'));
    const root = doc.documentElement;
    if (!root || root.nodeName !== 'Configuration') throw new Error(F('Kein <Configuration>-Element'));

    const add = root.querySelector('Add');
    const products = [];
    if (add) {
      for (const p of add.querySelectorAll('Product')) {
        products.push({
          id: p.getAttribute('ID') || '',
          languages: Array.from(p.querySelectorAll('Language')).map((l) => l.getAttribute('ID')).filter(Boolean),
          excluded: Array.from(p.querySelectorAll('ExcludeApp')).map((e) => e.getAttribute('ID')).filter(Boolean)
        });
      }
    }
    const display = root.querySelector('Display');
    return {
      id: root.getAttribute('ID') || '',
      edition: add ? (add.getAttribute('OfficeClientEdition') || '') : '',
      channel: add ? (add.getAttribute('Channel') || '') : '',
      version: add ? (add.getAttribute('Version') || '') : '',
      sourcePath: add ? (add.getAttribute('SourcePath') || '') : '',
      products,
      removeMSI: !!root.querySelector('RemoveMSI'),
      updatesEnabled: (() => { const u = root.querySelector('Updates'); return u ? u.getAttribute('Enabled') : null; })(),
      displayLevel: display ? display.getAttribute('Level') : null,
      acceptEula: display ? display.getAttribute('AcceptEULA') : null,
      appSettings: root.querySelectorAll('AppSettings User').length
    };
  }

  /* Ergänzt <Display Level="None" AcceptEULA="TRUE"/> für unbeaufsichtigte Installation */
  function ensureSilentDisplay(text) {
    if (/<Display\b/i.test(text)) {
      return text.replace(/<Display\b[^>]*\/?>/i, '<Display Level="None" AcceptEULA="TRUE" />');
    }
    return text.replace(/<\/Configuration>/i, '  <Display Level="None" AcceptEULA="TRUE" />\n</Configuration>');
  }

  /* ---------- autounattend.xml ---------- */

  const UNS = 'urn:schemas-microsoft-com:unattend';
  const WCM = 'http://schemas.microsoft.com/WMIConfig/2002/State';

  function parseUnattend(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error(F('XML nicht lesbar'));
    const root = doc.documentElement;
    if (!root || root.localName !== 'unattend') throw new Error(F('Kein <unattend>-Element'));

    const el = (sel) => root.getElementsByTagName(sel);
    const first = (sel) => (el(sel).length ? el(sel)[0] : null);
    const ucs = first('UseConfigurationSet');
    const passes = Array.from(root.children)
      .filter((e) => e.localName === 'settings')
      .map((e) => e.getAttribute('pass'));

    const key = first('Key');
    return {
      useConfigurationSet: !!(ucs && /true/i.test(ucs.textContent)),
      passes,
      productKey: key ? key.textContent.trim() : '',
      hasSpecializeRunSync: !!root.querySelector('settings[pass="specialize"] RunSynchronous'),
      hasFirstLogon: !!root.querySelector('settings[pass="oobeSystem"] FirstLogonCommands'),
      generator: (function () {
        const m = text.match(/schneegans\.de|unattend-generator|UnattendedWinstall/i);
        return m ? m[0] : '';
      })(),
      commandCount: root.getElementsByTagName('RunSynchronousCommand').length +
        root.getElementsByTagName('SynchronousCommand').length
    };
  }

  /* Fuegt die Aufrufe von Install.ps1 in eine bestehende autounattend.xml ein.
     Idempotent: eigene Eintraege werden zuvor entfernt, die Order neu vergeben. */
  function patchUnattend(text, commands, opts) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error(F('XML nicht lesbar'));
    const root = doc.documentElement;
    if (!root || root.localName !== 'unattend') throw new Error(F('Kein <unattend>-Element'));

    const MARK = 'OEM Setup Phase';

    const child = (parent, localName) =>
      Array.from(parent.children).find((e) => e.localName === localName) || null;

    const indentOf = (node) => {
      const prev = node.previousSibling;
      return prev && prev.nodeType === 3 && /\n[ \t]*$/.test(prev.nodeValue)
        ? prev.nodeValue.match(/\n([ \t]*)$/)[1] : '\t';
    };

    function make(localName, attrs) {
      const e = doc.createElementNS(UNS, localName);
      for (const k of Object.keys(attrs || {})) e.setAttribute(k, attrs[k]);
      return e;
    }

    function getSettings(pass) {
      let s = Array.from(root.children).find(
        (e) => e.localName === 'settings' && e.getAttribute('pass') === pass);
      if (!s) {
        s = make('settings', { pass: pass });
        root.appendChild(doc.createTextNode('\n\t'));
        root.appendChild(s);
      }
      return s;
    }

    function getComponent(settings, name) {
      let c = Array.from(settings.children).find(
        (e) => e.localName === 'component' && e.getAttribute('name') === name);
      if (!c) {
        c = make('component', {
          name: name, processorArchitecture: 'amd64',
          publicKeyToken: '31bf3856ad364e35', language: 'neutral', versionScope: 'nonSxS'
        });
        settings.appendChild(doc.createTextNode('\n\t\t'));
        settings.appendChild(c);
      }
      return c;
    }

    function getContainer(component, localName) {
      let c = child(component, localName);
      if (!c) {
        c = make(localName, {});
        component.appendChild(doc.createTextNode('\n\t\t\t'));
        component.appendChild(c);
      }
      return c;
    }

    /* eigene Alteintraege entfernen */
    function purge(container, itemName) {
      Array.from(container.children)
        .filter((e) => e.localName === itemName)
        .forEach((e) => {
          const d = child(e, 'Description');
          if (d && d.textContent.indexOf(MARK) === 0) {
            const prev = e.previousSibling;
            if (prev && prev.nodeType === 3 && !prev.nodeValue.trim()) prev.remove();
            e.remove();
          }
        });
    }

    function nextOrder(container, itemName) {
      let max = 0;
      Array.from(container.children).filter((e) => e.localName === itemName).forEach((e) => {
        const o = child(e, 'Order');
        const v = o ? parseInt(o.textContent, 10) : 0;
        if (v > max) max = v;
      });
      return max + 1;
    }

    function append(container, itemName, order, description, valueTag, value) {
      const pad = indentOf(container.firstElementChild || container);
      const item = make(itemName, {});
      item.setAttributeNS(WCM, 'wcm:action', 'add');
      const add = (tag, txt) => {
        const e = make(tag, {});
        e.textContent = txt;
        item.appendChild(doc.createTextNode('\n' + pad + '\t'));
        item.appendChild(e);
      };
      add('Order', String(order));
      add('Description', description);
      add(valueTag, value);
      if (itemName === 'SynchronousCommand') add('RequiresUserInput', 'false');
      item.appendChild(doc.createTextNode('\n' + pad));
      container.appendChild(doc.createTextNode('\n' + pad));
      container.appendChild(item);
      return item;
    }

    const applied = [];

    /*  windowsPE / Microsoft-Windows-Setup / UseConfigurationSet = true. Ohne
        diesen Wert hat ein aktuelles Windows-11-Setup $OEM$ nicht kopiert. */
    if (opts && opts.configSet) {
      const comp = getComponent(getSettings('windowsPE'), 'Microsoft-Windows-Setup');
      let ucs = child(comp, 'UseConfigurationSet');
      if (!ucs) {
        ucs = make('UseConfigurationSet', {});
        comp.appendChild(doc.createTextNode('\n' + indentOf(comp.firstElementChild || comp) + (comp.firstElementChild ? '' : '\t')));
        comp.appendChild(ucs);
      }
      if (ucs.textContent.trim().toLowerCase() !== 'true') {
        ucs.textContent = 'true';
        applied.push('windowsPE / UseConfigurationSet = true');
      }
    }
    /*  Zielsystem bis 23H2: true wuerde das ganze Medium nach ConfigSetRoot
        kopieren - einen vorhandenen Wert deshalb auf false setzen. */
    if (opts && opts.configSet === false) {
      const pe = Array.from(doc.getElementsByTagNameNS('*', 'settings')).find((x) => x.getAttribute('pass') === 'windowsPE');
      const comp = pe && Array.from(pe.getElementsByTagNameNS('*', 'component')).find((x) => x.getAttribute('name') === 'Microsoft-Windows-Setup');
      const ucs = comp && child(comp, 'UseConfigurationSet');
      if (ucs && ucs.textContent.trim().toLowerCase() === 'true') {
        ucs.textContent = 'false';
        applied.push('windowsPE / UseConfigurationSet = false');
      }
    }

    if (commands.setup) {
      const comp = getComponent(getSettings('specialize'), 'Microsoft-Windows-Deployment');
      const cont = getContainer(comp, 'RunSynchronous');
      purge(cont, 'RunSynchronousCommand');
      const order = nextOrder(cont, 'RunSynchronousCommand');
      append(cont, 'RunSynchronousCommand', order, MARK + ' 1', 'Path', commands.setup);
      applied.push('specialize / RunSynchronousCommand Order ' + order);
    }

    if (commands.logon) {
      const comp = getComponent(getSettings('oobeSystem'), 'Microsoft-Windows-Shell-Setup');
      const cont = getContainer(comp, 'FirstLogonCommands');
      purge(cont, 'SynchronousCommand');
      const order = nextOrder(cont, 'SynchronousCommand');
      append(cont, 'SynchronousCommand', order, MARK + ' 2', 'CommandLine', commands.logon);
      applied.push('oobeSystem / SynchronousCommand Order ' + order);
    }

    let out = new XMLSerializer().serializeToString(doc);
    if (!/^\s*<\?xml/.test(out)) out = '<?xml version="1.0" encoding="utf-8"?>\n' + out;
    /*  Windows Setup erwartet utf-8 im Kopf, verarbeitet aber nur ASCII
        zuverlaessig (so auch der Generator von Christoph Schneegans): alles
        andere als Zeichenreferenz. In CDATA-Abschnitten wirken Referenzen
        nicht - dort bleibt der Text unveraendert. */
    if (out.indexOf('<![CDATA[') < 0) {
      out = out.replace(/[^\x00-\x7F]/gu, (c) => '&#x' + c.codePointAt(0).toString(16).toUpperCase() + ';');
    }
    return { xml: out.replace(/\r?\n/g, '\r\n'), applied: applied };
  }

  /* ---------- Typerkennung ---------- */

  function detectType(filename, text) {
    const n = (filename || '').toLowerCase();
    const t = (text || '').replace(/^﻿/, '').trimStart();

    if (n.endsWith('.oemproj.json') || /"formatVersion"\s*:\s*\d/.test(t.slice(0, 400))) return 'project';
    if (n.endsWith('.ubundle')) return 'bundle';
    if (n.endsWith('.cmd') || n.endsWith('.bat')) return 'cmd';
    if (n.endsWith('.ps1')) return 'ps1';
    if (n.endsWith('.reg') || /^(Windows Registry Editor Version 5\.00|REGEDIT4)\s*$/im.test(t.slice(0, 80))) return 'reg';
    if (t.startsWith('<')) {
      if (/<Configuration[\s>]/i.test(t)) return 'officexml';
      if (/<Package[\s>]/i.test(t)) return 'bundle';
      if (/<unattend[\s>]/i.test(t)) return 'unattend';
      if (/<AppLockerPolicy[\s>/]/.test(t)) return 'applocker';
      if (/<WLANProfile[\s>/]/.test(t)) return 'wlan';
      return 'xml';
    }
    if (t.startsWith('{') || t.startsWith('[')) {
      if (/"packages"\s*:|"Sources"\s*:|"export_version"/.test(t)) return 'bundle';
      return 'json';
    }
    if (/\.ya?ml$/.test(n)) return 'bundle';
    return 'text';
  }


  /* ---------- .reg-Dateien (Registrierungs-Editor) ----------

     Unterstützt REGEDIT4 (ANSI) und "Windows Registry Editor Version 5.00"
     (UTF-16), Zeilenfortsetzung mit "\", Kommentare, den Standardwert "@",
     Löschungen von Werten ("Name"=-) und Schlüsseln ([-Schlüssel]) sowie die
     Typen REG_SZ, REG_EXPAND_SZ, REG_MULTI_SZ, REG_DWORD, REG_QWORD und
     REG_BINARY. Seltene Typen (REG_NONE, Big-Endian ...) werden als Binärwert
     übernommen - mit Warnung, weil sich der Typ dabei ändert.

     Ziel ist das Modell der Tweaks: scope 'machine' oder 'user' plus Pfad
     relativ zum Zweig. HKCU landet damit wie jeder Benutzer-Tweak im
     Default-Profil bzw. bei allen Benutzern - ein schlichtes "reg import" als
     SYSTEM schriebe dagegen in das Profil von SYSTEM.  */

  /* Bytes einer .reg-Datei in Text: BOM entscheidet, sonst UTF-8, notfalls ANSI. */
  function decodeRegBytes(bytes) {
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return new TextDecoder('utf-8').decode(bytes.subarray(3));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (e) { return new TextDecoder('windows-1252').decode(bytes); }
  }

  const REG_HIVES = {
    HKEY_LOCAL_MACHINE: 'HKLM', HKLM: 'HKLM',
    HKEY_CURRENT_USER: 'HKCU', HKCU: 'HKCU',
    HKEY_CLASSES_ROOT: 'HKCR', HKCR: 'HKCR',
    HKEY_CURRENT_CONFIG: 'HKCC', HKCC: 'HKCC',
    HKEY_USERS: 'HKU', HKU: 'HKU'
  };

  /* Vollständigen Schlüssel auf scope + Pfad abbilden; null + Grund, wenn nicht übertragbar. */
  function mapRegKey(full) {
    const parts = full.split('\\').filter(Boolean);
    const hive = REG_HIVES[(parts.shift() || '').toUpperCase()];
    const rest = parts.join('\\');
    if (!hive) return { skip: 'unbekannter Zweig' };
    if (hive === 'HKLM') return rest ? { scope: 'machine', path: rest, hive } : { skip: 'Wurzel von HKLM' };
    if (hive === 'HKCU') return rest ? { scope: 'user', path: rest, hive } : { skip: 'Wurzel von HKCU' };
    if (hive === 'HKCR') return { scope: 'machine', path: 'SOFTWARE\\Classes' + (rest ? '\\' + rest : ''), hive };
    if (hive === 'HKCC') return { scope: 'machine', path: 'SYSTEM\\CurrentControlSet\\Hardware Profiles\\Current' + (rest ? '\\' + rest : ''), hive };
    if (parts[0] && parts[0].toUpperCase() === '.DEFAULT') return { skip: 'HKEY_USERS\\.DEFAULT ist das Profil des SYSTEM-Kontos' };
    return { skip: 'HKEY_USERS mit Benutzer-SID – auf einem neuen System nicht übertragbar' };
  }

  function regUnescape(s) { return s.replace(/\\(["\\])/g, '$1'); }

  /* Ab pos eine Zeichenkette in Anführungszeichen lesen: [Wert, Ende] */
  function regQuoted(line, pos) {
    let out = '', i = pos + 1;
    for (; i < line.length; i++) {
      const c = line[i];
      if (c === '\\' && i + 1 < line.length) { out += line[i + 1]; i++; continue; }
      if (c === '"') return [out, i + 1];
      out += c;
    }
    return null;
  }

  function hexBytes(s) {
    const t = s.replace(/[\s\\]/g, '');
    if (!t) return [];
    return t.split(',').filter((x) => x !== '').map((x) => {
      if (!/^[0-9a-f]{1,2}$/i.test(x)) throw new Error('ungültiges Byte "' + x + '"');
      return parseInt(x, 16);
    });
  }

  function bytesToString(bytes, unicode) {
    const u8 = new Uint8Array(bytes);
    const txt = unicode ? new TextDecoder('utf-16le').decode(u8) : new TextDecoder('windows-1252').decode(u8);
    return txt;
  }

  function parseReg(text, filename) {
    const src = String(text || '').replace(/^\uFEFF/, '');
    const raw = src.split(/\r\n|\r|\n/);
    let i = 0;
    while (i < raw.length && !raw[i].trim()) i++;
    const header = (raw[i] || '').trim();
    let unicode;
    if (/^Windows Registry Editor Version 5\.00$/i.test(header)) unicode = true;
    else if (/^REGEDIT4$/i.test(header)) unicode = false;
    else throw new Error('Keine .reg-Datei (Kopfzeile „Windows Registry Editor Version 5.00“ bzw. „REGEDIT4“ fehlt).');

    /* Logische Zeilen: Fortsetzung mit "\" am Zeilenende */
    const lines = [];
    let buf = null, start = 0;
    for (i = i + 1; i < raw.length; i++) {
      const l = raw[i];
      if (buf !== null) {
        const t = l.trim();
        if (/\\$/.test(t)) { buf += t.slice(0, -1); continue; }
        lines.push([buf + t, start]); buf = null; continue;
      }
      const t = l.replace(/^\s+/, '');
      if (/^[^;[].*\\$/.test(t.trimEnd()) && /=\s*hex/i.test(t)) { buf = t.trimEnd().slice(0, -1); start = i + 1; continue; }
      lines.push([l, i + 1]);
    }
    if (buf !== null) lines.push([buf, start]);

    const entries = [], warnings = [];
    let key = null;   // { full, map, del }
    const warn = (ln, msg) => warnings.push((filename ? filename + ', ' : '') + 'Zeile ' + ln + ': ' + msg);

    for (const [line, ln] of lines) {
      const t = line.trim();
      if (!t || t.startsWith(';')) continue;
      if (t.startsWith('[')) {
        const m = t.match(/^\[(-?)\s*([^\]]+?)\s*\]$/);
        if (!m) { warn(ln, 'ungültige Schlüsselzeile'); key = null; continue; }
        const map = mapRegKey(m[2]);
        key = { full: m[2], map, del: !!m[1] };
        if (map.skip) { warn(ln, m[2] + ' übersprungen – ' + map.skip); continue; }
        if (key.del) {
          if (map.path.split('\\').length < 2) { warn(ln, 'Löschen von ' + m[2] + ' verweigert – Schlüssel zu weit oben'); key.map = { skip: 'gesperrt' }; continue; }
          entries.push({ op: 'delkey', scope: map.scope, path: map.path, hive: map.hive, line: ln, enabled: true });
        }
        continue;
      }
      if (!key) { warn(ln, 'Wert ohne Schlüssel übersprungen'); continue; }
      if (key.map.skip) continue;
      if (key.del) { warn(ln, 'Wert unter einem zu löschenden Schlüssel ignoriert'); continue; }

      let name, pos;
      if (t.startsWith('@')) { name = '(Default)'; pos = 1; }
      else if (t.startsWith('"')) {
        const q = regQuoted(t, 0);
        if (!q) { warn(ln, 'Name ohne schließendes Anführungszeichen'); continue; }
        name = q[0]; pos = q[1];
      } else { warn(ln, 'unbekannte Zeile übersprungen'); continue; }
      const rest = t.slice(pos).replace(/^\s*=\s*/, '');
      if (rest === t.slice(pos)) { warn(ln, 'Gleichheitszeichen fehlt'); continue; }

      const base = { scope: key.map.scope, path: key.map.path, hive: key.map.hive, name, line: ln, enabled: true };
      try {
        if (rest === '-') { entries.push(Object.assign(base, { op: 'delvalue' })); continue; }
        if (rest.startsWith('"')) {
          const q = regQuoted(rest, 0);
          if (!q) throw new Error('Zeichenkette ohne schließendes Anführungszeichen');
          entries.push(Object.assign(base, { op: 'set', type: 'String', value: q[0] }));
          continue;
        }
        let m = rest.match(/^dword:([0-9a-f]{1,8})$/i);
        if (m) { entries.push(Object.assign(base, { op: 'set', type: 'DWord', value: parseInt(m[1], 16) })); continue; }
        m = rest.match(/^hex(?:\(([0-9a-f]+)\))?:(.*)$/i);
        if (!m) throw new Error('unbekanntes Datenformat');
        const kind = m[1] === undefined ? 3 : parseInt(m[1], 16);
        const bytes = hexBytes(m[2]);
        if (kind === 1 || kind === 2) {
          const sv = bytesToString(bytes, unicode).replace(/\u0000+$/, '');
          entries.push(Object.assign(base, { op: 'set', type: kind === 1 ? 'String' : 'ExpandString', value: sv }));
        } else if (kind === 7) {
          const parts = bytesToString(bytes, unicode).split('\u0000');
          while (parts.length && parts[parts.length - 1] === '') parts.pop();
          entries.push(Object.assign(base, { op: 'set', type: 'MultiString', value: parts }));
        } else if (kind === 4 && bytes.length === 4) {
          entries.push(Object.assign(base, { op: 'set', type: 'DWord', value: (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16)) + bytes[3] * 0x1000000 }));
        } else if (kind === 0xb && bytes.length === 8) {
          let v = 0n;
          for (let k = 7; k >= 0; k--) v = (v << 8n) | BigInt(bytes[k]);
          entries.push(Object.assign(base, { op: 'set', type: 'QWord', value: v.toString() }));
        } else {
          if (kind !== 3) warn(ln, name + ': Typ hex(' + m[1] + ') wird als REG_BINARY geschrieben');
          entries.push(Object.assign(base, { op: 'set', type: 'Binary', value: bytes }));
        }
      } catch (e) {
        warn(ln, name + ': ' + e.message);
      }
    }
    return { entries, warnings, unicode };
  }

  /* ---------- Win-ProfileKit-Profile (.pkprofile) ---------- */

  /*  Ein .pkprofile ist ein ZIP - oder seit profilekit "--7z" ein 7z-Archiv
      (LZMA2, -mx9, solid; gleiche Endung, erkannt an der Signatur) - mit
      profile.json im Wurzelverzeichnis. Fuer die
      Anzeige und die winget-Pakete reicht dieser eine Eintrag: das Zentralverzeichnis
      wird von hinten gesucht, der Eintrag gezielt gelesen und - bei Methode 8 -
      ueber DecompressionStream('deflate-raw') entpackt. Das Archiv selbst kommt
      unveraendert auf das Medium; profilekit.exe entpackt es dort. */
  async function readZipEntry(bytes, wanted) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('kein ZIP-Archiv (Zentralverzeichnis fehlt)');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const want = wanted.toLowerCase();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('beschaedigtes Zentralverzeichnis');
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');
      if (name.toLowerCase() === want) {
        if (dv.getUint32(local, true) !== 0x04034b50) throw new Error('beschaedigter Eintrag ' + name);
        const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
        const data = bytes.subarray(start, start + compSize);
        if (method === 0) return data;
        if (method !== 8) throw new Error('Kompressionsmethode ' + method + ' wird nicht unterstuetzt');
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  }

  /*  Liefert die Eckdaten eines Profils: Name, Quelle und Module (mit winget-ID).
      Windows-Module (windows.*) gehen in Phase 1 ins Default-Profil.
      format: 'zip' oder '7z' - ein 7z-Profil braucht auf dem Zielrechner 7-Zip. */
  async function parsePkProfile(bytes) {
    const is7z = bytes.length >= 6 && bytes[0] === 0x37 && bytes[1] === 0x7A && bytes[2] === 0xBC &&
      bytes[3] === 0xAF && bytes[4] === 0x27 && bytes[5] === 0x1C;
    /* 7z: profile.json steht hinter allen Moduldateien - das Archiv liegt ganz im Speicher */
    const raw = is7z
      ? await (await sevenZipIndex(new Blob([bytes]), { maxPack: Infinity })).read('profile.json')
      : await readZipEntry(bytes, 'profile.json');
    if (!raw) throw new Error('profile.json fehlt – kein Win-ProfileKit-Profil');
    let text = new TextDecoder('utf-8').decode(raw);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const m = JSON.parse(text);
    const pick = (o, a, b) => (o ? (o[a] !== undefined ? o[a] : o[b]) : undefined);
    const modules = (pick(m, 'modules', 'Modules') || []).map((x) => ({
      id: String(pick(x, 'id', 'Id') || ''),
      name: String(pick(x, 'displayName', 'DisplayName') || pick(x, 'id', 'Id') || ''),
      wingetId: pick(x, 'wingetId', 'WingetId') ? String(pick(x, 'wingetId', 'WingetId')) : '',
      keyfiles: !!pick(x, 'containsKeyfiles', 'ContainsKeyfiles')
    })).filter((x) => x.id);
    const src = pick(m, 'source', 'Source') || {};
    return {
      format: is7z ? '7z' : 'zip',
      name: String(pick(m, 'name', 'Name') || 'Profil'),
      sourceUser: String(pick(src, 'userName', 'UserName') || ''),
      sourceMachine: String(pick(src, 'machine', 'Machine') || ''),
      modules
    };
  }

  /*  Version einer EXE aus der Versionsressource (VS_VERSIONINFO): sucht den UTF-16-Schlüssel
      ProductVersion (sonst FileVersion) und liest den Wert dahinter. Bei profilekit.exe ist das die
      Release-Version, z. B. "1.2.0+abc123" → "1.2.0". Beim eigenstaendigen Single-File-Build liegt
      die Ressource nicht am Anfang (profilekit.exe 1.8.0, 80 MB: bei 10,6 MB), daher die ganze
      EXE uebergeben. null, wenn nichts gefunden. */
  function readExeVersion(bytes) {
    if (!bytes || bytes.length < 64 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return null;   // "MZ"
    for (const key of ['ProductVersion', 'FileVersion']) {
      const needle = [];
      for (const ch of key + '\0') { needle.push(ch.charCodeAt(0), 0); }
      outer:
      for (let i = 6; (i = bytes.indexOf(needle[0], i)) !== -1 && i <= bytes.length - needle.length; i++) {
        for (let j = 1; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
        let p = (i + needle.length + 3) & ~3;   // Wert ist auf 32 Bit ausgerichtet
        let value = '';
        while (p + 1 < bytes.length && value.length < 64) {
          const c = bytes[p] | (bytes[p + 1] << 8);
          if (c === 0) break;
          value += String.fromCharCode(c);
          p += 2;
        }
        value = value.split('+')[0].trim();
        if (/^\d+(\.\d+)+/.test(value)) return value;
      }
    }
    return null;
  }

  /*  .NET-Single-File-Build: Das Bundle traegt die runtimeconfig.json unkomprimiert mit.
      Eigenstaendig (self-contained) steht dort "includedFrameworks", beim Light-Build
      "framework"/"frameworks" - der braucht die installierte .NET-Runtime, die auf einem
      frisch installierten Zielrechner fehlt. Die Datei liegt im Bundle hinten (bei
      profilekit.exe 1.8.0 nach rund 10 MB), daher die ganze EXE uebergeben.
      'self-contained' | 'framework' | null (nicht erkannt). */
  function readExeRuntime(bytes) {
    if (!bytes || bytes.length < 64 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return null;   // "MZ"
    const needle = Array.from('"runtimeOptions"', (c) => c.charCodeAt(0));
    let i = 0;
    while ((i = bytes.indexOf(needle[0], i)) !== -1 && i <= bytes.length - needle.length) {
      let hit = true;
      for (let j = 1; j < needle.length; j++) if (bytes[i + j] !== needle[j]) { hit = false; break; }
      if (hit) {
        let text = '';
        for (let p = i; p < Math.min(bytes.length, i + 2048); p++) text += String.fromCharCode(bytes[p]);
        if (/"includedFrameworks"/.test(text)) return 'self-contained';
        if (/"frameworks?"\s*:/.test(text)) return 'framework';
      }
      i++;
    }
    return null;
  }

  /* Versionen wie "1.8.0" und "2.0.0" vergleichen: <0, 0, >0 */
  function compareVersions(a, b) {
    const x = String(a || '').split('.').map((n) => parseInt(n, 10) || 0);
    const y = String(b || '').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  /* ---------- Edge-Profil-Backups (edge-profile-backup) ---------- */

  /*  Backup-EdgeProfile.ps1 aus github.com/dmatrix68-boop/edge-profile-backup
      erzeugt EdgeBackup_<Computer>_<Profil>_<yyyy-MM-dd_HHmmss>.7z (mit 7-Zip)
      bzw. .zip (Compress-Archive). Darin: backup-manifest.json und ein Ordner
      mit dem Namen des Quellprofils. */
  const EDGE_BACKUP_NAME = /^EdgeBackup_(.+?)_(.+)_(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})(\d{2})\.(7z|zip)$/i;

  function isEdgeBackupName(filename) { return EDGE_BACKUP_NAME.test(String(filename || '')); }

  function edgeBackupName(filename) {
    const m = EDGE_BACKUP_NAME.exec(String(filename || ''));
    if (!m) return null;
    return { computer: m[1], profile: m[2], created: m[3] + ' ' + m[4] + ':' + m[5], format: m[7].toLowerCase() };
  }

  /*  Inhaltsverzeichnis eines ZIP aus einem Blob - gelesen werden nur das Ende
      (Zentralverzeichnis) und die angefragten Eintraege, nicht das ganze Archiv.
      Backups mit Extension-Paketen koennen einige hundert MB gross sein. */
  async function zipIndex(blob) {
    const size = blob.size;
    const tailLen = Math.min(size, 65557);
    const tail = new Uint8Array(await blob.slice(size - tailLen).arrayBuffer());
    const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('kein ZIP-Archiv (Zentralverzeichnis fehlt)');
    const count = tv.getUint16(eocd + 10, true);
    const cdSize = tv.getUint32(eocd + 12, true);
    const cdOff = tv.getUint32(eocd + 16, true);
    if (count === 0xFFFF || cdOff === 0xFFFFFFFF) throw new Error('ZIP64-Archive werden nicht gelesen');
    const cd = new Uint8Array(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
    const dv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
    const entries = [];
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('beschaedigtes Zentralverzeichnis');
      const nameLen = dv.getUint16(p + 28, true);
      entries.push({
        name: new TextDecoder().decode(cd.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/'),
        method: dv.getUint16(p + 10, true),
        compSize: dv.getUint32(p + 20, true),
        size: dv.getUint32(p + 24, true),
        local: dv.getUint32(p + 42, true)
      });
      p += 46 + nameLen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    }
    async function read(name) {
      const e = entries.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!e) return null;
      const lh = new Uint8Array(await blob.slice(e.local, e.local + 30).arrayBuffer());
      const lv = new DataView(lh.buffer, lh.byteOffset, lh.byteLength);
      if (lh.length < 30 || lv.getUint32(0, true) !== 0x04034b50) throw new Error('beschaedigter Eintrag ' + e.name);
      const start = e.local + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
      const data = new Uint8Array(await blob.slice(start, start + e.compSize).arrayBuffer());
      if (e.method === 0) return data;
      if (e.method !== 8) throw new Error('Kompressionsmethode ' + e.method + ' wird nicht unterstuetzt');
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return { entries, read };
  }

  /* ---------- 7z lesen (Inhaltsverzeichnis und kleine Dateien) ---------- */

  /*  Backup-EdgeProfile.ps1 packt mit 7-Zip, sobald es installiert ist
      (-t7z -m0=lzma2 -mx=9). Ohne externe Bibliothek liest der Generator davon:
      den Header (bei 7-Zip meist selbst LZMA-komprimiert) mit allen Dateinamen
      und einzelne Dateien aus Ordnern mit LZMA, LZMA2 oder ohne Kompression.
      Verschluesselte Archive und Filterketten (BCJ ...) werden nicht entpackt.
      Entpackt wird nur bis zum Ende der gesuchten Datei - LZMA schafft im
      Browser rund 50 MB je Sekunde. Win-ProfileKit packt .pkprofile genauso
      (-mx9, solid); profile.json steht dort als letzter Eintrag hinter allen
      Moduldateien. Daher haelt der Decoder nur ein Fenster in Groesse des
      Woerterbuchs (bei -mx9 64 MB) und nicht die ganze Ausgabe. */

  const SEVENZ_MAX_PACK = 64 * 1048576;     // gepackte Daten je Ordner (Standard, s. sevenZipIndex)
  const SEVENZ_MAX_WINDOW = 256 * 1048576;  // Fenster bzw. gesuchte Datei

  function pow2AtLeast(n) {
    let w = 4096;
    while (w < n) w *= 2;
    return w;
  }

  /* LZMA-Decoder nach LzmaSpec.cpp (Igor Pavlov, Public Domain). Die Ausgabe ist
     zugleich das Woerterbuch - ein Ringpuffer (Laenge 2^n), pos zaehlt absolut.
     LZMA2 ruft decode() je Block auf. */
  function LzmaDecoder(out) {
    this.out = out;
    this.mask = out.length - 1;
    this.pos = 0;
    this.start = 0;   // Position des letzten Woerterbuch-Resets (LZMA2)
  }
  /* unkomprimierte Bytes (LZMA2-Kopierblock) ins Fenster */
  LzmaDecoder.prototype.put = function (bytes) {
    const out = this.out, mask = this.mask, n = bytes.length;
    for (let i = Math.max(0, n - out.length); i < n; i++) out[(this.pos + i) & mask] = bytes[i];
    this.pos += n;
  };
  /* Bytes [start, end) aus dem Fenster - muessen noch darin liegen */
  LzmaDecoder.prototype.extract = function (start, end) {
    if (end > this.pos || this.pos - start > this.out.length) throw new Error('7z: Fenster zu klein');
    const res = new Uint8Array(end - start);
    for (let i = 0; i < res.length; i++) res[i] = this.out[(start + i) & this.mask];
    return res;
  };
  LzmaDecoder.prototype.setProps = function (lc, lp, pb) {
    if (lc > 8 || lp > 4 || pb > 4) throw new Error('7z: ungueltige LZMA-Eigenschaften');
    this.lc = lc; this.lp = lp; this.pb = pb;
    this.literal = new Uint16Array(0x300 << (lc + lp));
  };
  LzmaDecoder.prototype.resetState = function () {
    const fill = (a) => { a.fill(1024); return a; };
    fill(this.literal);
    this.isMatch = fill(new Uint16Array(192));
    this.isRep = fill(new Uint16Array(12));
    this.isRepG0 = fill(new Uint16Array(12));
    this.isRepG1 = fill(new Uint16Array(12));
    this.isRepG2 = fill(new Uint16Array(12));
    this.isRep0Long = fill(new Uint16Array(192));
    this.posSlot = fill(new Uint16Array(256));
    this.posDec = fill(new Uint16Array(115));
    this.align = fill(new Uint16Array(16));
    const len = () => ({ choice: fill(new Uint16Array(2)), low: fill(new Uint16Array(128)), mid: fill(new Uint16Array(128)), high: fill(new Uint16Array(256)) });
    this.lenDec = len();
    this.repLenDec = len();
    this.state = 0;
    this.rep0 = this.rep1 = this.rep2 = this.rep3 = 0;
  };
  LzmaDecoder.prototype.initRange = function (buf, pos) {
    this.buf = buf; this.bp = pos + 1;
    this.range = 0xFFFFFFFF;
    this.code = 0;
    for (let i = 0; i < 4; i++) this.code = this.code * 256 + this.next();
  };
  LzmaDecoder.prototype.next = function () {
    if (this.bp >= this.buf.length) throw new Error('7z: Daten zu kurz');
    return this.buf[this.bp++];
  };
  LzmaDecoder.prototype.bit = function (p, i) {
    const bound = (this.range >>> 11) * p[i];
    let b;
    if (this.code < bound) { this.range = bound; p[i] += (2048 - p[i]) >>> 5; b = 0; }
    else { this.range -= bound; this.code -= bound; p[i] -= p[i] >>> 5; b = 1; }
    if (this.range < 0x1000000) { this.range *= 256; this.code = this.code * 256 + this.next(); }
    return b;
  };
  LzmaDecoder.prototype.direct = function (n) {
    let r = 0;
    for (let i = 0; i < n; i++) {
      this.range = this.range >>> 1;
      if (this.code >= this.range) { this.code -= this.range; r = r * 2 + 1; } else r = r * 2;
      if (this.range < 0x1000000) { this.range *= 256; this.code = this.code * 256 + this.next(); }
    }
    return r;
  };
  LzmaDecoder.prototype.tree = function (p, base, bits) {
    let m = 1;
    for (let i = 0; i < bits; i++) m = (m << 1) + this.bit(p, base + m);
    return m - (1 << bits);
  };
  LzmaDecoder.prototype.reverse = function (p, base, bits) {
    let m = 1, sym = 0;
    for (let i = 0; i < bits; i++) { const b = this.bit(p, base + m); m = (m << 1) + b; sym |= b << i; }
    return sym;
  };
  LzmaDecoder.prototype.len = function (d, posState) {
    if (!this.bit(d.choice, 0)) return this.tree(d.low, posState << 3, 3);
    if (!this.bit(d.choice, 1)) return 8 + this.tree(d.mid, posState << 3, 3);
    return 16 + this.tree(d.high, 0, 8);
  };
  /* Dekodiert, bis die Ausgabe 'end' erreicht oder die Endmarke kommt. */
  LzmaDecoder.prototype.decode = function (end) {
    const out = this.out, mask = this.mask, win = out.length;
    const pbMask = (1 << this.pb) - 1, lpMask = (1 << this.lp) - 1;
    while (this.pos < end) {
      const posState = (this.pos - this.start) & pbMask;
      let state = this.state;
      if (!this.bit(this.isMatch, (state << 4) + posState)) {
        const prev = this.pos > this.start ? out[(this.pos - 1) & mask] : 0;
        const base = 0x300 * ((((this.pos - this.start) & lpMask) << this.lc) + (prev >>> (8 - this.lc)));
        let sym = 1;
        if (state >= 7) {
          if (this.rep0 >= this.pos - this.start) throw new Error('7z: ungueltige Distanz');
          let matchByte = out[(this.pos - this.rep0 - 1) & mask];
          while (sym < 0x100) {
            const mb = (matchByte >>> 7) & 1;
            matchByte <<= 1;
            const b = this.bit(this.literal, base + ((1 + mb) << 8) + sym);
            sym = (sym << 1) | b;
            if (mb !== b) break;
          }
        }
        while (sym < 0x100) sym = (sym << 1) | this.bit(this.literal, base + sym);
        out[this.pos & mask] = sym - 0x100;
        this.pos++;
        this.state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
        continue;
      }
      let len;
      if (this.bit(this.isRep, state)) {
        if (this.pos === this.start) throw new Error('7z: ungueltige Daten');
        if (!this.bit(this.isRepG0, state)) {
          if (!this.bit(this.isRep0Long, (state << 4) + posState)) {
            this.state = state < 7 ? 9 : 11;
            out[this.pos & mask] = out[(this.pos - this.rep0 - 1) & mask];
            this.pos++;
            continue;
          }
        } else {
          let dist;
          if (!this.bit(this.isRepG1, state)) dist = this.rep1;
          else {
            if (!this.bit(this.isRepG2, state)) dist = this.rep2;
            else { dist = this.rep3; this.rep3 = this.rep2; }
            this.rep2 = this.rep1;
          }
          this.rep1 = this.rep0; this.rep0 = dist;
        }
        len = this.len(this.repLenDec, posState);
        this.state = state < 7 ? 8 : 11;
      } else {
        this.rep3 = this.rep2; this.rep2 = this.rep1; this.rep1 = this.rep0;
        len = this.len(this.lenDec, posState);
        this.state = state < 7 ? 7 : 10;
        const lenState = len < 3 ? len : 3;
        const slot = this.tree(this.posSlot, lenState << 6, 6);
        let dist;
        if (slot < 4) dist = slot;
        else {
          const bits = (slot >>> 1) - 1;
          dist = (2 | (slot & 1)) * Math.pow(2, bits);
          if (slot < 14) dist += this.reverse(this.posDec, dist - slot, bits);
          else dist += this.direct(bits - 4) * 16 + this.reverse(this.align, 0, 4);
          if (dist === 0xFFFFFFFF) return;   // Endmarke
        }
        this.rep0 = dist;
      }
      if (this.rep0 >= this.pos - this.start || this.rep0 >= win) throw new Error('7z: ungueltige Distanz');
      len += 2;
      const stop = Math.min(end, this.pos + len);
      let src = this.pos - this.rep0 - 1;
      while (this.pos < stop) { out[this.pos & mask] = out[src & mask]; this.pos++; src++; }
    }
  };

  function lzmaProps(byte) {
    if (byte >= 225) throw new Error('7z: ungueltige LZMA-Eigenschaften');
    return { lc: byte % 9, lp: Math.floor(byte / 9) % 5, pb: Math.floor(byte / 45) };
  }

  /* Woerterbuchgroesse aus den Coder-Eigenschaften (LZMA: Bytes 1-4, LZMA2: ein Byte) */
  function lzmaDictSize(c) {
    const pr = c.props || [];
    if (c.id === '030101') return pr.length >= 5 ? (pr[1] | (pr[2] << 8) | (pr[3] << 16)) + pr[4] * 16777216 : 1 << 24;
    const b = pr.length ? pr[0] : 40;
    return b >= 40 ? 0xFFFFFFFF : (2 | (b & 1)) * Math.pow(2, (b >>> 1) + 11);
  }

  function unpackLzma(packed, propsBytes, d, outSize) {
    const pr = lzmaProps(propsBytes[0]);
    d.setProps(pr.lc, pr.lp, pr.pb);
    d.resetState();
    d.initRange(packed, 0);
    d.decode(outSize);
  }

  function unpackLzma2(packed, d, outSize) {
    let p = 0, needProps = true;
    while (d.pos < outSize) {
      if (p >= packed.length) throw new Error('7z: Daten zu kurz');
      const c = packed[p++];
      if (c === 0) break;
      /* 1 und Modus 3: Woerterbuch-Reset - Positionen zaehlen ab hier (7-Zip setzt ihn
         mit mehreren Threads an jeder Blockgrenze) */
      if (c === 1 || (c >= 0xE0)) d.start = d.pos;
      if (c === 1 || c === 2) {
        /* unkomprimierter Block */
        const size = ((packed[p] << 8) | packed[p + 1]) + 1;
        p += 2;
        if (p + size > packed.length) throw new Error('7z: Daten zu kurz');
        d.put(packed.subarray(p, p + Math.min(size, outSize - d.pos)));
        p += size;
        continue;
      }
      if (c < 0x80) throw new Error('7z: ungueltiger LZMA2-Block');
      const unpacked = (c & 0x1F) * 65536 + (packed[p] << 8) + packed[p + 1] + 1;
      const packSize = (packed[p + 2] << 8) + packed[p + 3] + 1;
      p += 4;
      const mode = (c >>> 5) & 3;
      if (mode >= 2) {
        const pr = lzmaProps(packed[p++]);
        d.setProps(pr.lc, pr.lp, pr.pb);
        needProps = false;
      }
      if (needProps) throw new Error('7z: LZMA2 ohne Eigenschaften');
      if (mode >= 1) d.resetState();
      d.initRange(packed.subarray(0, p + packSize), p);
      d.decode(Math.min(outSize, d.pos + unpacked));
      p += packSize;
    }
  }

  /* Leser fuer die Header-Strukturen von 7z (Zahlen mit variabler Laenge) */
  function SevenZReader(bytes) { this.b = bytes; this.p = 0; }
  SevenZReader.prototype.byte = function () {
    if (this.p >= this.b.length) throw new Error('7z: Header zu kurz');
    return this.b[this.p++];
  };
  SevenZReader.prototype.num = function () {
    const first = this.byte();
    let mask = 0x80, value = 0;
    for (let i = 0; i < 8; i++) {
      if ((first & mask) === 0) return value + (first & (mask - 1)) * Math.pow(2, 8 * i);
      value += this.byte() * Math.pow(2, 8 * i);
      mask >>>= 1;
    }
    return value;
  };
  SevenZReader.prototype.bits = function (n) {
    const v = [];
    let cur = 0, mask = 0;
    for (let i = 0; i < n; i++) {
      if (mask === 0) { cur = this.byte(); mask = 0x80; }
      v.push((cur & mask) !== 0);
      mask >>>= 1;
    }
    return v;
  };
  SevenZReader.prototype.defined = function (n) {
    const all = this.byte();
    return all ? new Array(n).fill(true) : this.bits(n);
  };
  SevenZReader.prototype.skipDigests = function (n) {
    const def = this.defined(n);
    this.p += 4 * def.filter(Boolean).length;
  };

  function readStreamsInfo(r) {
    const si = { packPos: 0, packSizes: [], folders: [], subCounts: null, subSizes: null, folderCrc: null };
    for (;;) {
      const id = r.byte();
      if (id === 0x00) break;
      if (id === 0x06) {                       // PackInfo
        si.packPos = r.num();
        const n = r.num();
        for (;;) {
          const t = r.byte();
          if (t === 0x00) break;
          if (t === 0x09) for (let i = 0; i < n; i++) si.packSizes.push(r.num());
          else if (t === 0x0A) r.skipDigests(n);
          else throw new Error('7z: unbekannter PackInfo-Eintrag');
        }
      } else if (id === 0x07) {                // UnpackInfo
        if (r.byte() !== 0x0B) throw new Error('7z: Ordnerliste erwartet');
        const n = r.num();
        if (r.byte() !== 0) throw new Error('7z: externe Ordnerliste nicht unterstuetzt');
        for (let f = 0; f < n; f++) {
          const folder = { coders: [], bindPairs: [], packed: [], unpackSizes: [] };
          const nc = r.num();
          let totalIn = 0, totalOut = 0;
          for (let c = 0; c < nc; c++) {
            const flag = r.byte();
            const idBytes = r.b.subarray(r.p, r.p + (flag & 0x0F)); r.p += flag & 0x0F;
            const coder = { id: Array.from(idBytes).map((x) => x.toString(16).padStart(2, '0')).join(''), inN: 1, outN: 1, props: null };
            if (flag & 0x10) { coder.inN = r.num(); coder.outN = r.num(); }
            if (flag & 0x20) { const n2 = r.num(); coder.props = r.b.subarray(r.p, r.p + n2); r.p += n2; }
            totalIn += coder.inN; totalOut += coder.outN;
            folder.coders.push(coder);
          }
          for (let i = 0; i < totalOut - 1; i++) folder.bindPairs.push([r.num(), r.num()]);
          const np = totalIn - (totalOut - 1);
          if (np === 1) {
            for (let i = 0; i < totalIn; i++) if (!folder.bindPairs.some((bp) => bp[0] === i)) { folder.packed.push(i); break; }
          } else for (let i = 0; i < np; i++) folder.packed.push(r.num());
          folder.totalOut = totalOut;
          si.folders.push(folder);
        }
        if (r.byte() !== 0x0C) throw new Error('7z: Groessen erwartet');
        for (const folder of si.folders) for (let i = 0; i < folder.totalOut; i++) folder.unpackSizes.push(r.num());
        for (;;) {
          const t = r.byte();
          if (t === 0x00) break;
          if (t === 0x0A) {
            si.folderCrc = r.defined(si.folders.length);
            r.p += 4 * si.folderCrc.filter(Boolean).length;
          } else throw new Error('7z: unbekannter UnpackInfo-Eintrag');
        }
      } else if (id === 0x08) {                // SubStreamsInfo
        si.subCounts = si.folders.map(() => 1);
        let t = r.byte();
        if (t === 0x0D) { si.subCounts = si.folders.map(() => r.num()); t = r.byte(); }
        si.subSizes = [];
        si.folders.forEach((folder, i) => {
          const n = si.subCounts[i];
          if (!n) return;
          const total = folderSize(folder);
          let sum = 0;
          for (let k = 0; k < n - 1; k++) {
            const s = t === 0x09 ? r.num() : 0;
            si.subSizes.push(s); sum += s;
          }
          si.subSizes.push(total - sum);
        });
        if (t === 0x09) t = r.byte();
        while (t !== 0x00) {
          if (t === 0x0A) {
            /* Ordner mit genau einem Teilstrom und eigener CRC haben hier keine */
            let unknown = 0;
            si.folders.forEach((f, i) => {
              if (!(si.subCounts[i] === 1 && si.folderCrc && si.folderCrc[i])) unknown += si.subCounts[i];
            });
            r.skipDigests(unknown);
          } else throw new Error('7z: unbekannter SubStreams-Eintrag');
          t = r.byte();
        }
      } else throw new Error('7z: unbekannter StreamsInfo-Eintrag ' + id);
    }
    return si;
  }

  /* Groesse der Ordnerausgabe: der Ausgang, der in kein anderes Glied fuehrt */
  function folderSize(folder) {
    for (let i = folder.unpackSizes.length - 1; i >= 0; i--) {
      if (!folder.bindPairs.some((bp) => bp[1] === i)) return folder.unpackSizes[i];
    }
    return folder.unpackSizes[folder.unpackSizes.length - 1] || 0;
  }

  /*  Liest die Bytes [start, end) eines Ordners (ohne Angabe: den ganzen) - nur
      Kopie, LZMA und LZMA2 ohne Filter. maxPack begrenzt die gelesenen gepackten
      Daten; reichen sie nicht bis 'end', endet es mit "Daten zu kurz". */
  async function unpackFolder(blob, si, fIndex, start, end, maxPack) {
    const folder = si.folders[fIndex];
    if (folder.coders.some((c) => c.id === '06f10701')) throw new Error('7z: Archiv ist verschluesselt');
    if (folder.coders.length !== 1) throw new Error('7z: Filterkette wird nicht entpackt');
    let packIndex = 0;
    for (let i = 0; i < fIndex; i++) packIndex += si.folders[i].packed.length;
    let off = 32 + si.packPos;
    for (let i = 0; i < packIndex; i++) off += si.packSizes[i];
    const packSize = si.packSizes[packIndex];
    const total = folderSize(folder);
    const from = start || 0;
    const outSize = Math.min(total, end === undefined ? total : end);
    if (outSize - from > SEVENZ_MAX_WINDOW) throw new Error('7z: zu gross zum Lesen im Browser');
    const c = folder.coders[0];
    if (c.id === '00') return new Uint8Array(await blob.slice(off + from, off + outSize).arrayBuffer());
    if (c.id !== '030101' && c.id !== '21') throw new Error('7z: Methode ' + c.id + ' wird nicht unterstuetzt');
    /* Fenster: so gross wie das Woerterbuch (hoechstens bis 'end'), mindestens die gesuchte Datei */
    const win = pow2AtLeast(Math.max(outSize - from, Math.min(lzmaDictSize(c), outSize)));
    if (win > SEVENZ_MAX_WINDOW) throw new Error('7z: Woerterbuch zu gross zum Lesen im Browser');
    const packed = new Uint8Array(await blob.slice(off, off + Math.min(packSize, maxPack || SEVENZ_MAX_PACK)).arrayBuffer());
    const d = new LzmaDecoder(new Uint8Array(win));
    if (c.id === '030101') unpackLzma(packed, c.props || [0x5D], d, outSize);
    else unpackLzma2(packed, d, outSize);
    if (d.pos < outSize) throw new Error('7z: Daten zu kurz');
    return d.extract(from, outSize);
  }

  /*  opts.maxPack: gepackte Bytes, die je Ordner hoechstens gelesen werden (Standard
      64 MB - genug fuer ein Edge-Manifest am Anfang). Liegt das Archiv ohnehin im
      Speicher (.pkprofile), darf es Infinity sein. */
  async function sevenZipIndex(blob, opts) {
    const maxPack = (opts && opts.maxPack) || SEVENZ_MAX_PACK;
    const sig = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
    if (sig.length < 32 || sig[0] !== 0x37 || sig[1] !== 0x7A || sig[2] !== 0xBC || sig[3] !== 0xAF || sig[4] !== 0x27 || sig[5] !== 0x1C) {
      throw new Error('keine 7-Zip-Datei');
    }
    const sv = new DataView(sig.buffer, sig.byteOffset, sig.byteLength);
    const nextOff = sv.getUint32(12, true) + sv.getUint32(16, true) * 4294967296;
    const nextSize = sv.getUint32(20, true) + sv.getUint32(24, true) * 4294967296;
    if (nextSize === 0) return { files: [], read: async () => null };
    if (nextSize > SEVENZ_MAX_PACK) throw new Error('7z: Header zu gross');
    let hdr = new Uint8Array(await blob.slice(32 + nextOff, 32 + nextOff + nextSize).arrayBuffer());
    let r = new SevenZReader(hdr);
    let id = r.byte();
    /* Kodierter Header: erst entpacken (meist LZMA) */
    for (let guard = 0; id === 0x17 && guard < 4; guard++) {
      const si = readStreamsInfo(r);
      hdr = await unpackFolder(blob, si, 0, 0, undefined, maxPack);
      r = new SevenZReader(hdr);
      id = r.byte();
    }
    if (id !== 0x01) throw new Error('7z: Header nicht lesbar');

    let main = { packPos: 0, packSizes: [], folders: [], subCounts: null, subSizes: null };
    const files = [];
    for (;;) {
      const t = r.byte();
      if (t === 0x00) break;
      if (t === 0x02) {                        // ArchiveProperties
        for (;;) { const pt = r.byte(); if (pt === 0) break; r.p += r.num(); }
      } else if (t === 0x03) {
        readStreamsInfo(r);                    // AdditionalStreams - ungenutzt
      } else if (t === 0x04) {
        main = readStreamsInfo(r);
      } else if (t === 0x05) {                 // FilesInfo
        const n = r.num();
        for (let i = 0; i < n; i++) files.push({ name: '', emptyStream: false, emptyFile: false, dir: false });
        let numEmpty = 0;
        for (;;) {
          const pt = r.byte();
          if (pt === 0x00) break;
          const size = r.num();
          const end = r.p + size;
          if (pt === 0x0E) {
            r.bits(n).forEach((v, i) => { files[i].emptyStream = v; });
            numEmpty = files.filter((f) => f.emptyStream).length;
          } else if (pt === 0x0F) {
            const v = r.bits(numEmpty);
            let k = 0;
            files.forEach((f) => { if (f.emptyStream) f.emptyFile = v[k++]; });
          } else if (pt === 0x11) {
            if (r.byte() !== 0) throw new Error('7z: externe Namen nicht unterstuetzt');
            let s = '';
            let i = 0;
            while (r.p + 1 < end && i < n) {
              const ch = r.b[r.p] | (r.b[r.p + 1] << 8);
              r.p += 2;
              if (ch === 0) { files[i++].name = s.replace(/\\/g, '/'); s = ''; } else s += String.fromCharCode(ch);
            }
          } else if (pt === 0x15) {
            const def = r.defined(n);
            if (r.byte() !== 0) throw new Error('7z: externe Attribute nicht unterstuetzt');
            def.forEach((d, i) => {
              if (!d) return;
              const a = r.b[r.p] | (r.b[r.p + 1] << 8) | (r.b[r.p + 2] << 16) | (r.b[r.p + 3] << 24);
              r.p += 4;
              if (a & 0x10) files[i].dir = true;
            });
          }
          r.p = end;
        }
      } else throw new Error('7z: unbekannter Header-Eintrag ' + t);
    }

    /* Dateien mit Inhalt der Reihe nach auf Ordner und Teilstroeme verteilen */
    const counts = main.subCounts || main.folders.map(() => 1);
    const sizes = main.subSizes || main.folders.map(folderSize);
    let folderIdx = 0, inFolder = 0, sizeIdx = 0, offset = 0;
    for (const f of files) {
      if (f.emptyStream) { if (!f.emptyFile) f.dir = true; f.size = 0; continue; }
      while (folderIdx < counts.length && inFolder >= counts[folderIdx]) { folderIdx++; inFolder = 0; offset = 0; }
      f.folder = folderIdx; f.offset = offset; f.size = sizes[sizeIdx++] || 0;
      offset += f.size; inFolder++;
    }

    async function read(name) {
      const f = files.find((x) => !x.dir && x.name.toLowerCase() === name.toLowerCase());
      if (!f) return null;
      if (f.folder === undefined) return new Uint8Array(0);
      return unpackFolder(blob, main, f.folder, f.offset, f.offset + f.size, maxPack);
    }
    return { files: files.map((f) => ({ name: f.name, dir: f.dir, size: f.size || 0 })), read };
  }

  /*  Eckdaten eines Edge-Backups fuer die Anzeige - aus dem Manifest und dem
      Inhaltsverzeichnis, bei .zip wie bei .7z. Laesst sich ein .7z nicht lesen
      (verschluesselt, zu gross bis zum Manifest), bleibt es beim Dateinamen.
      Das Archiv selbst kommt unveraendert auf das Medium. */
  async function parseEdgeBackup(blob, filename) {
    const name = String(filename || blob.name || '');
    const format = /\.7z$/i.test(name) ? '7z' : /\.zip$/i.test(name) ? 'zip' : null;
    if (!format) throw new Error('kein .zip- oder .7z-Archiv');
    const head = new Uint8Array(await blob.slice(0, 6).arrayBuffer());
    const is7z = head.length === 6 && head[0] === 0x37 && head[1] === 0x7A && head[2] === 0xBC &&
      head[3] === 0xAF && head[4] === 0x27 && head[5] === 0x1C;
    const isZip = head.length >= 4 && head[0] === 0x50 && head[1] === 0x4B;
    if (format === '7z' && !is7z) throw new Error('keine 7-Zip-Datei');
    if (format === 'zip' && !isZip) throw new Error('kein ZIP-Archiv');

    const fromName = edgeBackupName(name) || {};
    const info = {
      format, computer: fromName.computer || '', user: '', profile: fromName.profile || '',
      edgeVersion: '', created: fromName.created || '', itemCount: 0, extensions: false, manifest: false, readable: true
    };

    /* Einheitliche Sicht auf beide Formate: Eintraege und eine Lesefunktion */
    let entries, read;
    if (format === 'zip') {
      const zip = await zipIndex(blob);
      entries = zip.entries.map((e) => ({ name: e.name.replace(/\/$/, ''), dir: /\/$/.test(e.name) }));
      read = zip.read;
    } else {
      try {
        const arc = await sevenZipIndex(blob);
        entries = arc.files;
        read = arc.read;
      } catch (e) {
        /* z. B. verschluesselter Header: dann nur die Angaben aus dem Dateinamen */
        info.readable = false;
        info.note = e.message;
        return info;
      }
    }

    let raw = null;
    try { raw = await read('backup-manifest.json'); } catch (e) { info.note = e.message; }
    if (raw) {
      let text = new TextDecoder('utf-8').decode(raw);
      if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
      let m = null;
      try { m = JSON.parse(text); } catch (e) { m = null; }
      if (m) {
        info.manifest = true;
        info.computer = String(m.Computer || info.computer);
        info.user = String(m.User || '');
        info.profile = String(m.Profile || info.profile);
        info.edgeVersion = String(m.EdgeVersion || '');
        if (m.CreatedUtc) {
          const d = new Date(m.CreatedUtc);
          if (!isNaN(d)) {
            const pad = (n) => String(n).padStart(2, '0');
            info.created = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
          }
        }
        info.itemCount = Number(m.ItemCount) || 0;
        if (Array.isArray(m.Folders) && m.Folders.some((f) => /^extensions$/i.test(f))) info.extensions = true;
      }
    }
    /* Profilordner im Archiv: oberste Ebene ausser dem Manifest */
    const tops = new Set(entries.filter((e) => e.name.includes('/') || e.dir).map((e) => e.name.split('/')[0]).filter(Boolean));
    const hasPrefs = [...tops].some((t) => entries.some((e) => !e.dir && e.name.toLowerCase() === (t + '/preferences').toLowerCase()));
    const listsManifest = entries.some((e) => !e.dir && /^backup-manifest\.json$/i.test(e.name));
    if (!info.manifest && !hasPrefs && !listsManifest) throw new Error('backup-manifest.json fehlt – kein Edge-Profil-Backup');
    if (!info.profile && tops.size) info.profile = [...tops][0];
    if (!info.itemCount) info.itemCount = entries.filter((e) => !e.dir && e.name.includes('/')).length;
    if (entries.some((e) => /^[^/]+\/Extensions(\/|$)/i.test(e.name))) info.extensions = true;
    return info;
  }

  global.Importers = {
    parseBundle, parseSetupComplete, parseOfficeConfig, parseUnattend, patchUnattend,
    ensureSilentDisplay, detectType, normManager, mkPkg, isStoreProductId, isStorePkg, dedupe, parseReg, decodeRegBytes,
    readZipEntry, parsePkProfile, readExeVersion, readExeRuntime, compareVersions, zipIndex, sevenZipIndex, parseEdgeBackup, isEdgeBackupName, edgeBackupName
  };
})(window);
