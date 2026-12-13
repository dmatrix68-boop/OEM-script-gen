<p align="center"><img src="docs/logo/oem-logo.svg" width="220" alt="OEM Script Generator logo"></p>

# OEM Script Generator

*[Deutsche Fassung](README.md) · English version*

Web interface for generating installation scripts for the `$OEM$` folder of a
Windows 11 installation medium. You configure everything in the browser and get a
ZIP with the finished folder structure, ready to copy onto the ISO or the USB stick.

Runs entirely locally: no server component, no external libraries, no build step.
Opening `index.html` in a browser is enough (`file://` works too).

The interface is bilingual — German and English. The switch sits in the header
(**DE** / **EN**); on first start the browser language decides. The language also
determines whether the generated archive contains `LIESMICH.txt` or `README.txt`.

## Screenshots

![Overview with the run sequence and target layout](docs/screenshots/en-overview.png)

| | |
|---|---|
| ![Applications from winget, Chocolatey & co.](docs/screenshots/en-apps.png) | ![Microsoft Office via the Deployment Tool](docs/screenshots/en-office.png) |
| **Applications** – packages from bundles and scripts, each with manager and version | **Office / ODT** – analyse and check Configuration.xml |
| ![System tweaks](docs/screenshots/en-tweaks.png) | ![Windows components with help links and VT note](docs/screenshots/en-features.png) |
| **Tweaks** – settings with phase and network needs | **Windows components** – with help link and virtualisation check |
| ![Settings: paths, trigger, sequence](docs/screenshots/en-settings.png) | ![Preview of every generated file](docs/screenshots/en-preview.png) |
| **Settings** – trigger, phase 2, completion | **Preview** – every generated file before export |
| ![Driver packages with target and model filter](docs/screenshots/en-drivers.png) | ![Help dialog for the current page](docs/screenshots/en-help.png) |
| **Drivers** – packages for pnputil or Windows Setup, with a model filter | **Help** – a detailed description of every page, also via F1 |
| ![Edge profile backups with source, target profile and 7-Zip](docs/screenshots/en-edge.png) | |
| **Edge backup** – restore extension settings and tabs from `.zip`/`.7z` | |

## Download

The ready-made package is under [Releases](https://github.com/dmatrix68-boop/OEM-script-gen/releases):
unpack the ZIP and open `index.html`. Inside the package the screenshots are links only.

## Features

* **Import of existing scripts** – `SetupComplete.cmd`/`.bat` is analysed:
  `winget install` calls become packages, ODT calls are recognised, and everything
  else is preserved unchanged as "custom commands". Also importable: ODT
  `Configuration.xml`, PowerShell scripts, arbitrary binaries.
* **UniGetUI import** – `.ubundle` (JSON, XML, YAML) and winget `export` files.
  Non-winget managers (Chocolatey, Scoop, npm, pip, Cargo, .NET tool) are taken
  over and installed appropriately; Chocolatey is installed on demand. Packages
  from the UniGetUI Microsoft Store manager (2027.1 and later) go through winget
  with the source `msstore`; entries without a Store product ID are deselected. Export
  produces a `.ubundle` again that UniGetUI can read back. The package list can
  be sorted by clicking a column header; the installation order stays as it is.
* **Installation report** – at the end of the installation `Installationsbericht.html`
  on the desktop (and as Markdown in the log folder): every step, every application
  with its source (offline cache/online), Office and the configuration.
* **Offline cache** – download the setup files of the WinGet packages in advance and
  put them on the medium; installing then needs no download, not even a network.
  Running the cache script again only downloads newer versions (see below).
* **Microsoft Office (ODT)** – import or edit Configuration.xml, with an analysis
  (products, languages, channel) and a check for unattended installation. Runs in
  phase 2 by default, because the Deployment Tool downloads the installation files
  from the network.
* **System tweaks** – more than 100 settings for Explorer, taskbar and Start menu, privacy,
  AI features (Copilot, Recall, Click to Do, Paint, Notepad, Edge, Chrome), Edge policies,
  system, Windows Update and network – many of them from the tweak catalogue of
  [FluentCleaner](https://github.com/builtbybel/FluentCleaner). User-scoped values are written to `C:\Users\Default\NTUSER.DAT` in phase 1
  and therefore apply to new accounts. Settings that need a running network or
  service stack are automatically deferred to phase 2 (see below).
* **Registry files** – `.reg` exports (REGEDIT4 and 5.00, UTF-16) are taken over value
  by value and run with the tweaks. `HKCU` goes into the default profile or to all users
  instead of – as with `reg import` as SYSTEM – the SYSTEM profile; `HKCR` becomes
  `HKLM\SOFTWARE\Classes`, `HKEY_USERS` is skipped.
* **Bloatware** – pick pre-installed AppX packages, provisioning removal included.
* **Final cleanup** – cleans up with the Windows Disk Cleanup at the end of phase 2
  (`cleanmgr /sagerun`): temporary setup files, Delivery Optimization, Windows Update Cleanup and more,
  selected after FluentCleaner's `Winsys.ini`. User data stays untouched.
* **Windows components** – turn on Windows Sandbox, Hyper-V, WSL, .NET 3.5, OpenSSH,
  RSAT and other features along the way (see below).
* **Drivers** – install unpacked drivers with `pnputil` or load them in Windows
  Setup already via `$WinPEDriver$`, optionally per device model (see below).
* **Custom files** – ship installers and scripts, either to `Install\Files` (where
  they are executed) or next to `SetupComplete.cmd` in `Setup\Scripts` (reachable
  via `%~dp0`).
  Known setup files get their parameters from a template catalog (`Catalog.INSTALLERS`,
  e.g. Right-Click Tools); for other `.exe` files the generator detects Inno Setup, NSIS
  and WiX Burn from the file header and suggests the default switches. An installer without
  parameters is only copied – the table points that out.
* **Profiles (Win-ProfileKit)** – ship the program and Windows settings of a reference user:
  add `.pkprofile` files from [Win-ProfileKit](https://github.com/dmatrix68-boop/Win-ProfileKit)
  plus `profilekit.exe`, and add the profiles' winget packages to the applications with one click.
  Phase 1 writes the Windows settings to the Default profile, phase 2 applies the profiles after the
  installations (see below).
* **Edge profile backups** – read backups from [edge-profile-backup](https://github.com/dmatrix68-boop/edge-profile-backup)
  (`EdgeBackup_*.zip`/`.7z`) and restore them on the new computer: extension settings, open tabs
  and session – what the Edge account sync does not bring along. Via a desktop shortcut after
  signing in to the Edge account or right away in phase 2 (see below).
* **autounattend.xml** – generated as a trigger or, if you already use an answer
  file, imported and **extended rather than replaced**: the calls are inserted into
  the existing blocks with a continuing `<Order>`.
* **Answer file designer** – creates a complete `autounattend.xml` (language, accounts,
  computer name, edition, OOBE) as a port of Christoph Schneegans' generator; the generator
  inserts its calls (see below).
* **Diagnose.ps1** – ships inside the generated package and answers, after the
  installation, why nothing ran.
* **Help on every page** – the *Help* button in the page header (or <kbd>F1</kbd>)
  opens a detailed description of every option on the page, in German or
  English, with cross references between the topics.
* **Preview** of every generated file, a **project file** to save and continue
  working, ZIP export (ZIP64 from 4 GB on) or (Chrome, Edge) **export straight into a
  folder** or onto the USB stick. Chrome and Edge ask for the target with a "Save as"
  dialog; Firefox and Safari download the file.
* **Create ISO** – pick a Windows ISO, the generated files are added and a new bootable
  ISO (BIOS and UEFI) is written – without oscdimg, ADK or admin rights (see below).

## Two-phase model

| Phase | Trigger | Context | Suitable for |
|-------|---------|---------|--------------|
| 1 | `SetupComplete.cmd` at the end of setup | SYSTEM, before the first logon | registry, bloatware, Office (ODT) |
| 2 | Scheduled task or `RunOnce` at the first logon | SYSTEM resp. first user | winget packages, anything needing the network |

## Triggers – why `SetupComplete.cmd` alone is not enough

Windows Setup does **not** run `SetupComplete.cmd` when the installation uses a
product key from the OEM channel – for instance the key stored in the BIOS/UEFI of
a branded device. This affects the client editions (Home, Pro); Enterprise and
Windows Server are exempt. The setup log
`C:\Windows\Panther\setupact.log` then says, in effect:

```
Client OS edition and OEM license detected and no enterprise edition detected,
will not run SetupComplete.cmd
```

The generator therefore offers three triggers, both together by default:

| Trigger | Phase 1 | Phase 2 | affected by the OEM block |
|---|---|---|---|
| `SetupComplete.cmd` | at the end of setup | scheduled task / RunOnce | **yes** |
| `autounattend.xml` | `specialize` pass | `FirstLogonCommands` | no |

Running more than once does no harm: `Install.ps1` records every completed phase
under `HKLM\SOFTWARE\OEM-Setup` and skips it on the next call; `-Force` forces the
repetition.

Concurrent runs are guarded twice over. A named mutex alone is not enough: if
SYSTEM creates it with default permissions, a run in the user context fails to open
it with "access denied" and would run in parallel unchecked. The mutex is therefore
created with an access rule for everyone, and in addition `Install.ps1` keeps a run
marker with the process ID in the registry, which every context can read. If the
autounattend.xml already covers phase 2 via `FirstLogonCommands`, the scheduled task
only starts after a 15-minute delay — as a fallback, not as a second concurrent run.

### Why some tweaks only run in phase 2

In the `specialize` pass the network stack is not yet initialised. Cmdlets such as
`Get-NetConnectionProfile`, `Enable-NetFirewallRule` or
`Disable-WindowsOptionalFeature` may wait there indefinitely — and because Windows
Setup waits for the command to finish, **the entire installation comes to a halt**.
`-ErrorAction SilentlyContinue` does not help against that: it suppresses errors,
not blocking.

The same deferral applies to settings that need an existing user account — such as
"correct the display name of the user account". In the account settings Windows shows
the full name (`FullName`) and only falls back to the account name; shortly after an
installation a placeholder such as `USER` is sometimes shown there. **As a rule
Windows picks up the correct name by itself**, so this tweak is not a default case —
it is meant for installations where the placeholder sticks. It sets `FullName` to the
account name, and only where there really is a placeholder: self-assigned names,
disabled accounts and system accounts are left untouched.

The affected entries are marked `deferPs` in the catalog (`deferReason`
distinguishes network from account dependency). If the tweak module is set to
phase 1, the generator derives a second module `Set-Tweaks-Spaet.ps1` from it that
runs in phase 2; the registry parts of the same tweak stay in phase 1. Each of
these calls additionally runs through `Invoke-WithTimeout` with its own time limit,
is cancelled when that expires and is logged — so a hanging cmdlet can no longer
block the sequence.

The block runs in a runspace of its own and does not know the functions from
`OEM-Common.ps1`; `deferPs` tweaks may therefore only use native cmdlets.

## Where does `$OEM$` belong?

That depends on the answer file – putting it in the wrong place is the most common
reason why nothing gets copied at all:

| Answer file | Location |
|---|---|
| `<UseConfigurationSet>true</UseConfigurationSet>` (set by the generator) | `<medium>\$OEM$\…` (root directory) |
| no answer file | `<medium>\sources\$OEM$\…` |
| answer file with `UseConfigurationSet=false` | up to 23H2 `<medium>\sources\$OEM$\…`; from 24H2 on **not copied at all** |

Which value is right depends on the Windows build:

| Target system | `UseConfigurationSet` | Setup behaviour |
|---|---|---|
| Windows 11 24H2 and later | `true` | copies `$OEM$`; no `ConfigSetRoot` |
| Windows 11 24H2 and later | `false` | does **not** copy `$OEM$` – no installation folder, no phase 2 (own test with build 26300) |
| Windows 10, Windows 11 up to 23H2 | `false` | copies `sources\$OEM$` |
| Windows 10, Windows 11 up to 23H2 | `true` | copies `$OEM$`, but also **everything next to the answer file** to `C:\Windows\ConfigSetRoot` – the whole medium, with Ventoy the whole data partition |

The source for the older builds is the discussion in Christoph Schneegans' project
([unattend-generator#474](https://github.com/cschneegans/unattend-generator/issues/474)),
which no longer sets `true` unconditionally for this reason.

The generator therefore asks for the **target system** under *Settings → Trigger* and
writes the matching value into the generated and into an imported answer file. An
imported file with `true` is set to `false` for "up to 23H2". For a medium meant to
install both generations there is "both": `true` with a clear note about the copy.
When a source ISO is chosen (*Create ISO*), the generator reads the build from
`install.wim`/`.esd` and sets the target system accordingly. The location "both
places" serves every case – Setup only evaluates the matching folder, the other one is
ignored.

### Office needs a network

The Office Deployment Tool downloads the installation files from Microsoft — even
when `setup.exe` is shipped along; the archive only contains the tool, not Office
itself. In phase 1 (`specialize`) there is no network connection available yet,
exactly as with the network tweaks above.

The Office module is therefore set to phase 2. Without a network and without a local
source it aborts with an explanatory message instead of running into nothing.

#### Offline installation from a shipped source

For phase 1 — or for machines without internet access — set the installation source
under *Office → installation source* to **shipped locally**. The generator then
writes `SourcePath` into the `Configuration.xml` and creates in the package:

```
Office/
├─ setup.exe                      (ODT, loaded with the source or added by hand)
├─ Configuration.xml              SourcePath=C:\Install\Office\Quelle
├─ Download-Quelle.ps1            creates the source
└─ Quelle/                        this is where Office\Data\… goes
```

**Download in advance and add it to the package (recommended):**

1. **Update Office source …** saves `Download-Quelle.ps1` with the current
   Configuration.xml, preferably to a fixed folder on the staging machine.
2. Run it there: `powershell -ExecutionPolicy Bypass -File Download-Quelle.ps1`.
   The script fetches a fresh Office Deployment Tool (`setup.exe`) from Microsoft
   and downloads exactly the configured products and languages via
   `setup.exe /download` into the folder `Office-Quelle` next to it. For checking
   it writes `oem-office.json` alongside (version, channel, products, languages).
3. **Load Office source** and select the folder `Office-Quelle`. On export
   (ZIP, folder, ISO) the source goes to `Office\Quelle` and `setup.exe` to
   `Office\`. If the loaded source no longer matches the Configuration.xml
   (products, languages, bitness, channel), the page says so.

**Updating:** save the script again and run it. The Deployment Tool only fetches
what is missing; if a newer Office version is out, the script removes the old one
(`-KeepOld` keeps it). Then load it again. `Language ID="MatchOS"` cannot be
resolved while downloading – for a complete source enter fixed languages such as
`de-de`.

**Without loading:** `Download-Quelle.ps1` is in the package as well. Run it once
after extracting; it fills `Office\Quelle` in place and puts `setup.exe` next to it:

```powershell
powershell -ExecutionPolicy Bypass -File Office\Download-Quelle.ps1
```

The Deployment Tool's exit code is not the only verdict: after the installation
`Install-Office.ps1` reads
`HKLM\SOFTWARE\Microsoft\Office\ClickToRun\Configuration` and treats a deviating
exit code as a warning when Office is there afterwards. If it is not, the module
aborts with an exception, so that the summary at the end of the run does not
report `OK` regardless.

`Install-Office.ps1` checks at runtime whether `Office\Data` really exists under
`SourcePath`. If the source is missing — because it was not copied along, for
instance — it removes `SourcePath` from a working copy of the answer file and
continues installing online instead of failing on an empty folder.

### Windows components

Optional features (`Enable-WindowsOptionalFeature`) and features on demand
(`Add-WindowsCapability`) can be turned on along the way – Windows Sandbox,
Hyper-V, WSL, containers, .NET 3.5, Telnet, IIS, ProjFS, OpenSSH and the RSAT
tools. The **?** next to each component opens the matching Microsoft help page
in German or English, following the interface language. The module defaults to
phase 2 and checks before every call:

| Check | Behaviour |
|---|---|
| already enabled or installed | skipped, no DISM call |
| edition (`EditionID` starts with `Core`) | Sandbox, Hyper-V and containers are dropped on Home |
| virtualisation (VT-x/AMD-V, firmware, SLAT – also inside a VM with nested virtualisation; alternatively VBS or Hyper-V already active) | Sandbox, Hyper-V, Virtual Machine Platform and Hypervisor Platform are skipped without virtualisation – otherwise the restart would hang. The raw values go to the log |
| network | features on demand are skipped without a connection |

Every call runs through `Invoke-WithTimeout` with its own time limit (20 minutes
by default) – so a hanging DISM cannot block the sequence. That counts double if
the module does run in phase 1, because Windows Setup waits for every call there.

`.NET Framework 3.5` is not part of the installed image. The module looks for
`sources\sxs` on every drive – if the installation medium is still in the
machine it installs from there, otherwise via Windows Update. Features on demand
(OpenSSH, RSAT) always come from Windows Update; a WSUS policy that does not
allow features on demand makes them fail.

Components that need a restart set
`HKLM\SOFTWARE\OEM-Setup\RestartNeeded = 1`. *Settings → When phase 2 finishes →
restart* takes care of that by itself.

### Drivers

Unpacked drivers (INF, SYS, CAT …) are shipped as packages – one folder per
package. Add them with **Add driver folder** (the folder name becomes the package
name), as single files, or as an **empty package** whose files you copy to the
medium yourself later. Empty packages suit large driver collections you would
rather not push through the browser.

| Target | Location | When | Suited for |
|---|---|---|---|
| **pnputil** | `$OEM$\$1\Install\Drivers\<package>` | in the selected phase (default: phase 1) | chipset, graphics, audio, Wi-Fi … |
| **Windows Setup** | `$WinPEDriver$\<package>` in the root of the medium | Setup loads them itself, before the installation | NVMe/RAID, network – anything Setup cannot do without |

`Install-Drivers.ps1` calls
`pnputil /add-driver <package>\*.inf /subdirs /install` per package, with its own
time limit. Exit code 3010 sets `RestartNeeded`, 259 means "in the driver store,
but no device took it" – both count as success.

**Model filter:** a package can be limited to certain devices, so one medium
serves several models. Separate several patterns with `;`, `*` and `?` are
allowed, a pattern without wildcards counts as a substring. It is compared with
the model, manufacturer + model, SKU and – for Lenovo, where `Model` only holds
the machine type – the product name from `Win32_ComputerSystemProduct`. The
detected values are written to the log. To show them on the target device:

```powershell
Get-CimInstance Win32_ComputerSystem | Select Manufacturer, Model, SystemSKUNumber
```

Driver files go into the ZIP only, not into the project file: after loading a
project the packages are back, but empty, showing the folder they last came
from. They cannot be attached automatically – when a web page reads a
remembered folder, Chrome leaves out every file type it rates as dangerous, the
DLLs of all things. Files under *Own files*, on the other hand, are remembered
by Chrome/Edge and attached again right away when the project is loaded; if
Chrome needs permission again, one click on **Attach sources** is enough (same
browser profile only). With the ZIP root "both places" the
pnputil packages are in the archive twice. Driver installers as EXE still belong
under *Own files* in the interface.

### Profiles (Win-ProfileKit)

[Win-ProfileKit](https://github.com/dmatrix68-boop/Win-ProfileKit) captures program and Windows
settings on a reference system as a profile (`profilekit collect --zip` or `capture --zip`, result:
`.pkprofile`). The **Profiles** page puts these files and `profilekit.exe` (a single file, no .NET
installation needed) into the package:

```
$OEM$\$1\Install\
├─ ProfileKit\profilekit.exe
├─ ProfileKit\Profiles\<profile>.pkprofile
├─ ProfileKit\7-Zip\7z.exe          (only for 7z profiles with a shipped 7zr.exe/7za.exe)
└─ Modules\Restore-Profile-P1.ps1, Restore-Profile.ps1
```

Profiles from `profilekit … --7z` are 7z archives (LZMA2, same `.pkprofile` extension, usually much
smaller). The generator reads both formats itself; on the target computer, however, `profilekit.exe`
needs 7-Zip for 7z profiles. It looks for `7-Zip\7z.exe` next to itself first – that is where the
standalone 7zr.exe/7za.exe goes, the same one the Edge module uses (a renamed 7zr.exe is enough,
7z.dll is not needed). Without it, the generator adds 7-Zip to the applications; that is enough for
phase 2, but too late for the Windows settings in phase 1.

`profilekit.exe` reads 7z profiles only from version 2.0.0 on; older versions fail with "End of
Central Directory record could not be found". For the OEM run, ship the self-contained
`profilekit.exe` from `profilekit-cli-<version>-win-x64.zip`, not the one from the light package –
that one needs the .NET runtime, which is missing on the freshly installed computer. The
**Profiles** page shows the version of the chosen file and warns in both cases.

| Module | Phase | Effect |
|---|---|---|
| `Restore-Profile-P1.ps1` | 1 (SYSTEM) | Windows modules of the profiles (`windows.*`) into the Default profile – every new user inherits them, like the tweaks |
| `Restore-Profile.ps1` | 2, after `Install-Apps.ps1` | apply the profiles: without a target user to the user of the first sign-in (if phase 2 runs as SYSTEM it is determined via `Win32_ComputerSystem`), with a target user offline to that account |

Accounts from the answer file that have never signed in have no profile yet; `profilekit.exe`
creates it. Paths of the reference user are rewritten to the target user; profiles contain no
credentials, but they do contain license keyfiles such as `rarreg.key`. Exit code 2 of
`profilekit.exe` (partial success) counts as a warning, anything else but 0 as an error. A missing
file is replaced by a note file (e.g. after loading a project file – profiles and `profilekit.exe`
are not stored in the project file). In Chrome/Edge, however, the browser remembers their sources
as under *Own files* and attaches them again right away when the project is loaded (possibly one
click on **Attach sources**).

### Edge profile backups

[edge-profile-backup](https://github.com/dmatrix68-boop/edge-profile-backup) uses
`Backup-EdgeProfile.ps1` to back up exactly what the Edge account sync does not restore: settings
and data of the extensions (`Local Extension Settings`, `IndexedDB`, `Local Storage` …), open tabs
and the last session, optionally the extension packages. The **Edge backup** page puts these
archives into the package. The table shows source computer, user, profile, Edge version and time
from `backup-manifest.json` – for a `.zip` (only the central directory and the manifest are read)
as for a `.7z`: a reader of its own for 7-Zip archives (header, LZMA, LZMA2, no extra library)
unpacks up to the manifest, at most 32 MB; encrypted or larger archives show the details from the
file name.

```
$OEM$\$1\Install\
├─ EdgeBackup\EdgeBackup_<PC>_<profile>_<timestamp>.zip|.7z
├─ EdgeBackup\Restore-EdgeProfile.ps1, backups.json
└─ Modules\Restore-EdgeBackup.ps1
```

| Mode | Effect |
|---|---|
| Shortcut (default) | Phase 2 copies the backups and the script to `C:\ProgramData\OEM-Setup\EdgeBackup` and creates **Restore Edge profile** on the public desktop. The user signs in to Edge, lets the extensions sync and then starts the shortcut – as the original intends, because the settings are stored per extension ID. |
| Right away in phase 2 | Restores every backup into the target profile without asking, before Edge starts for the first time (creates the profile folder). It skips the extension packages (`Extensions`) – Edge deletes the packages of extensions that are not installed at its start, the sync downloads them again; settings and data of the extensions are kept. Target user as with Win-ProfileKit: empty = user of the first sign-in, otherwise an account that has signed in once. |

`Restore-EdgeProfile.ps1` stands alone (also usable by hand: `-Archive`, `-ProfileName`,
`-LocalAppData`, `-SevenZipPath`, `-Force`) and saves the previous state to
`%TEMP%\EdgeRestore_Safety_*` before overwriting. For `.7z` it looks for 7-Zip in this order:
`-SevenZipPath`, a shipped `7zr.exe`/`7za.exe` next to the script (**Ship 7-Zip** – offline, no
installation; copied to ProgramData along with it in shortcut mode), an installed 7-Zip (when a `.7z`
is added the generator puts `7zip.7zip` into the applications automatically unless 7-Zip is
shipped), finally the Windows `tar.exe`. A backup deliberately contains no cookies and
passwords (DPAPI). A sample backup is in `samples/`.

### winget needs a user context

`winget.exe` is part of an MSIX package. It is reachable through the app execution
alias at `%LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe` — and that exists **per
user only**. Calling the file directly from `C:\Program Files\WindowsApps\…`
instead, as seems natural under SYSTEM, makes it abort with `0xC0000135`
(`-1073741515`, DLL not found), because the MSIX dependencies are not resolved.

Measured on a run with 33 packages: as SYSTEM 3 succeeded, in the user context 33.

Which winget exit codes count as success follows `AppInstallerErrors.h` from
winget-cli: besides `0` and the reboot codes `3010` and `1641` those are
`0x8A150061` (package already installed) and `0x8A15002B` (no applicable upgrade).
`0x8A150014` means *no package found* and explicitly does **not** count — otherwise a
misspelled package ID would pass as successfully installed. For the most common
error codes the module writes a plain-language line into the log.

For the same reason `Install-Apps.ps1` calls the package managers **directly**
(`& $exe $args`) and not via `Start-Process`: the alias kicks off the actual
operation and exits immediately, so `Start-Process`/`WaitForExit` only waits on the
stub, returns an empty exit code and reports a package that is currently installing
as failed. The necessary time limit comes instead from running the call in a
background job — there `$LASTEXITCODE` is preserved. For applications, phase 2
therefore has to run in the user context — via `FirstLogonCommands` of the
autounattend.xml or via `RunOnce`. `Resolve-Winget` checks every candidate up front
with `--version` and aborts with an explanatory message instead of letting every
package fail individually.

Background on the phases: in phase 1 `winget` is only usable to a limited extent –
the App Installer is an MSIX package that is not in the search path under SYSTEM
(the generator resolves the path under `Program Files\WindowsApps` itself), and
packages that install per user only fail without a user profile. That is why phase 2
is preselected for applications.

### Offline cache for WinGet packages

With **Download setup files in advance (offline cache)** under *Applications* the
installers are already on the medium. Install-Apps.ps1 then has nothing to
download and works without a network. Since it doesn't need winget for that, it
also works as SYSTEM in phase 1.

The browser cannot download the installers – the vendors' servers do not allow
downloads from web pages (CORS). `Update-AppCache.ps1`, generated with the
current package list, does that instead:

1. **Update cache …** saves `Update-AppCache.ps1`, preferably to a fixed folder on
   the preparation PC (Windows 10/11, winget 1.8 or newer).
2. Run it there: `powershell -ExecutionPolicy Bypass -File Update-AppCache.ps1`.
   For each package `winget download` fetches the setup file and manifest into
   `Cache\<package ID>\`. The script evaluates the manifest (installer type,
   silent switches, success codes, dependencies) and stores the result as
   `oem-cache.json` next to them. Dependencies from the manifest (e.g. VC++
   runtimes) end up in the cache as well.
3. **Load cache folder** and select the folder `Cache`. The table shows the cached
   version of each package. On export (ZIP, folder, ISO) the files go to
   `Apps\Cache`.

**Updating:** after changing the list, save the script again and run it. It
checks the current version with `winget show` and only downloads missing or
newer packages; packages no longer in the list are removed (`-KeepOthers`
prevents that, `-Force` downloads everything again). Then load the folder
again. The script is also in the package under `Apps\Update-AppCache.ps1`.
Whoever unpacks the ZIP can run it there – the cache then goes straight into
`Apps\Cache`.

On the target system Install-Apps.ps1 installs a cached package directly:
MSI/WiX via `msiexec /i … /quiet /norestart` (with `ALLUSERS=1` for
`--scope machine`), Inno Setup, NSIS and Burn with their default silent switches,
EXE installers with the silent switch from the manifest, ZIP with a nested
installer and MSIX/AppX. `--override` and `--custom` from the extra arguments
apply here too. If a package is missing from the cache, cannot be installed
offline (e.g. `portable`, Store packages) or the installation fails, winget takes
over online as before. Without a network only the cached packages are
installed. The cache only works with the method *one command per package*.

## Answer file designer

The **Answer file** page creates a complete `autounattend.xml`: image language, up to three
locales with keyboard, location, time zone, edition or product key, hardware-check bypass,
setup without internet, computer name (fixed or asked during installation), local accounts
with automatic sign-in, privacy and Wi-Fi pages, account lockout and password expiration.
The generator then inserts its calls – as with an imported file – and sets
`UseConfigurationSet` according to the target system.

The designer is a **port** of the generator by Christoph Schneegans
([unattend-generator](https://github.com/cschneegans/unattend-generator), MIT licence,
licence text in `vendor/schneegans/LICENSE.txt`). The logic is carried over to JavaScript
file by file (`js/ug/core.js`, `js/ug/modifiers.js`, one section per modifier with the same
name); the original's data tables and scripts are taken over unchanged (`js/ug/resources.js`,
generated). Deviations are marked `PORT:` in the code.

With **Installation & partitioning → pe.cmd** a script handles the windowsPE phase:
determine the target disk (by criteria, fixed, asked or via VBScript), partition it with
`diskpart` (GPT/MBR by firmware, recovery partition, or an own script), apply the image via
`dism`, `bcdboot`, drivers from `$WinPEDriver$`, copy `$OEM$` from the root via `robocopy`,
restart. **Automatic partitioning wipes the target disk without asking**; if the disk is not
unique, Setup halts.

**Personalisation** covers colours (theme, accent colour, transparency), lock keys (state at
startup, ignore a key), visual effects, desktop icons, “delete Edge shortcut” and the folders
on Start. They apply to every new account at its first sign-in – also without activation.
Where they overlap with tweaks (dark mode, desktop icons, NumLock), pick only one.

**AppLocker** takes a policy as XML (export of `Get-AppLockerPolicy -Local -Xml` or from
`secpol.msc`; drag & drop works too, UTF-16 included), checks it against the original's
`AppLocker.xsd` and applies it in the `specialize` pass via `Set-AppLockerPolicy`. The schema
check is rebuilt in the port because browsers have no XSD support; its messages therefore
differ from the original's, and the golden test compares only the prefix there.

**Wi-Fi** connects with network name, password and security (WPA2, WPA3, open, hidden too) or
takes a profile from `netsh wlan export profile key=clear` (checked against
`WLAN_profile_v1.xsd`, also rebuilt). The password is stored in plain text in the answer file.

**Wallpaper and lock screen** take a color, an uploaded image (Base64 in the answer file) or an own
PowerShell script that delivers the image data. **Guest additions** for VirtualBox, VMware, VirtIO
(QEMU/KVM, Proxmox) and Parallels are installed if the medium is inserted in the VM; with `pe.cmd`,
VirtIO also loads storage and network drivers.

That covers every modifier of the original – except bloatware and the remaining optimizations,
for which the generator has its own catalogs (pages *Bloatware* and *Tweaks*). Tweaks and
bloatware are provided by the generator itself.

### Watching the original for changes

`vendor/schneegans/UPSTREAM.json` records the commit the port is based on and, per file,
the Git blob id, the target in the port and the porting status. The *Schneegans beobachten*
workflow clones the original every week, compares and opens an issue on changes – with the
new commits, the affected files and their target module, a diff link and changed scripts
verbatim (they run as SYSTEM on the target machines). Nothing is taken over automatically.
After review and porting:

```bash
git clone https://github.com/cschneegans/unattend-generator.git ../unattend-generator
node tools/sync-schneegans.js ../unattend-generator --resources --write
```

`--resources` regenerates `js/ug/resources.js`, `--write` sets the port state. Without
these switches the tool only prints the report.

### Golden test against the original

`tools/test-golden.js` checks whether the port produces the same as the original: for every
case in `tools/golden/cases.json` the port creates the answer file in Chromium, and a small
C# program (`tools/golden`) compiles the **unchanged** sources of the original, translates
the same configuration into its `Configuration` and writes its result. The comparison is
byte by byte (only `<Build>` with the respective commit hash is masked), for error cases the
message as well. The *Tests* workflow compares against the port state, the *Schneegans
beobachten* workflow compares against the latest state on changes and adds the result to the
issue. Locally (needs .NET 8 and Playwright; runs the original's code):

```bash
node tools/test-golden.js --upstream ../unattend-generator
```

## Generated structure

```
autounattend.xml                            → root directory of the medium
sources/$OEM$/  or  $OEM$/
├── $$/Setup/Scripts/SetupComplete.cmd     → %WINDIR%\Setup\Scripts
└── $1/Install/                            → C:\Install
    ├── Install.ps1                        control script (-Phase Setup|FirstLogon|Manual)
    ├── Diagnose.ps1                       troubleshooting after the installation
    ├── Lib/OEM-Common.ps1                 logging, registry helpers, winget resolution
    ├── Modules/                            Set-Tweaks, Remove-Bloatware,
    │                                       Install-Features, Install-Office,
    │                                       Install-Apps, Install-Files-P1/P2,
    │                                       Restore-Profile, Restore-EdgeBackup,
    │                                       Invoke-Custom, Clear-Disk
    ├── EdgeBackup/                        Edge profile backups and Restore-EdgeProfile.ps1
    ├── Office/Configuration.xml
    ├── Apps/  Paketliste.csv, packages.json, *.ubundle
    │   ├── Update-AppCache.ps1            fill/update the offline cache
    │   └── Cache/<package ID>/            setup files (offline cache)
    └── Logs/                              logs and transcripts
```

## Usage

1. Open `index.html` (Chrome, Edge or Firefox).
2. Drag and drop existing scripts or the UniGetUI bundle.
3. Configure the modules, check the preview, **generate the ZIP**.
4. Copy the contents of the ZIP into the root directory of the installation medium so
   that `<medium>\sources\$OEM$\...` results. The `README.txt` contained in the ZIP
   (`LIESMICH.txt` in German) lists what is still missing (e.g. `setup.exe` of the
   Office Deployment Tool).

Instead of 3. and 4., Chrome and Edge also offer **Export to folder**: pick the root of
the USB stick and you are done – no unpacking, installers and drivers are copied from
disk as a stream. Existing `$OEM$`, `sources\$OEM$` and `$WinPEDriver$` folders in the target
are emptied first after a confirmation – otherwise removed drivers, for example, would
stay behind. Everything else on the stick stays untouched; an existing
`autounattend.xml` that was not imported would be replaced, which the confirmation
points out. File types Chrome does not write to folders (above all `.dll`, plus `.ini`,
`.cfg`, `.manifest`) end up on the stick as `*.oemrename`;
`Install.ps1` renames them back before the first module. That does not work for drivers
under `$WinPEDriver$` – use the ZIP for those.

### Create ISO

If you need the medium as an ISO anyway – for VMs, Ventoy or Rufus – **Create ISO** saves
unpacking and rewriting with oscdimg, AnyBurn & co.:

1. Click **Create ISO** (or beforehand *Settings → ISO image → Choose source ISO*) and pick
   the original ISO from Microsoft. The summary shows the label, image, boot entries and
   what gets replaced.
2. Pick the destination – done. Chrome and Edge ask via "Save as" and show the progress in
   the button; Firefox downloads.

The new ISO holds the whole content of the source plus `autounattend.xml`, `$OEM$`,
`$WinPEDriver$`, `README.txt` and the project file. Existing `$OEM$`, `sources\$OEM$`
and `$WinPEDriver$` folders of the source are replaced. If the source brings its own
`autounattend.xml` and none is imported, the generator asks once whether to adopt and
extend it or to replace it. `install.wim`/`install.esd` and `boot.wim` stay unchanged.
Unlike the folder export, `.dll` files arrive under their own name – under
`$WinPEDriver$` too.

Layout as with Microsoft (`oscdimg -u2 -udfver102`): UDF 1.02 with the whole content,
ISO 9660 only as a shell with one `README.TXT`, El Torito boot catalogue with the source's
entries (BIOS `etfsboot.com`, UEFI `efisys.bin`). Files over 4 GB span several extents;
every file starts on a 4 KB boundary. The source ISO is not loaded into memory – its files
go into the result as slices of the file.

*Start without "Press any key"* (settings) uses `efisys_noprompt.bin` and leaves out
`boot\bootfix.bin`. Handy for VMs, but careful: if the ISO stays inserted, the
installation starts over after every restart.

Not supported are ISOs from burning software with UDF 2.x (metadata partition) or
hard-disk emulation in the boot catalogue – use the original ISO instead. An ISO over
4 GB does not fit on a FAT32 drive.

Large packages fit into the ZIP as well: from 4 GB or 65,535 files on the generator
writes **ZIP64** automatically, which Windows Explorer (Windows 10 and later) and 7-Zip
unpack. Files over 128 MB go in uncompressed – drivers and installers are usually
compressed already – but the browser reads them straight from disk instead of collecting
them in memory (tested: a 5.2 GB archive with less than 90 MB of memory).

### The installation has to be booted from the medium

Windows Setup only evaluates `$OEM$` and `autounattend.xml` when you **boot** from
the installation medium. If you start `setup.exe` from within a running Windows,
Setup runs in the downlevel phase (working folder `C:\$WINDOWS.~BT`) and ignores
both. The setup logs of that phase are located under
`C:\$WINDOWS.~BT\Sources\Panther\` – `Diagnose.ps1` searches them as well.

### When nothing happened

On the installed system, in an elevated PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File C:\Install\Diagnose.ps1
```

If the package sits somewhere else — still on the medium, say — the script finds its
own folder by itself; `-InstallRoot <path>` lets you specify it as well.

The script checks files, execution markers, the scheduled task and the logs,
evaluates `setupact.log` and reports explicitly when Setup refused
`SetupComplete.cmd` because of the OEM licence channel, or when `$OEM$` was in the
wrong place.

With `-Export` it packs the relevant parts into a ZIP of typically a few kilobytes –
the matching lines from every `setupact.log` location found, its own logs and the
system state. That is what you need in order to pass it on; whole setup folders are
not necessary for that:

```powershell
powershell -ExecutionPolicy Bypass -File C:\Install\Diagnose.ps1 -Export
```

### Testing without a reinstallation

On a test system, in an elevated PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File C:\Install\Install.ps1 -Phase Manual
powershell -ExecutionPolicy Bypass -File C:\Install\Install.ps1 -Phase Manual -Only Set-Tweaks.ps1
```

## Notes

* The generated `.ps1` files are written with a UTF-8 BOM so that Windows
  PowerShell 5.1 reads umlauts correctly.
* `$OEM$` is only evaluated when setup is started from this medium.
* If phase 1 runs via the `specialize` pass, every module delays setup, because
  Windows waits for the command to finish. Long runners such as the Office
  installation are therefore better placed in phase 2.
* When a project is saved, shipped binaries are **not** included in the project file –
  they have to be added again after loading.
* The generated PowerShell scripts and their log output are German regardless of the
  interface language; only the documentation in the archive follows the switch.

## Development

The PowerShell scripts are produced inside JavaScript template literals. There
JavaScript swallows backslash sequences it does not know as an escape: `'\s+'`
becomes `'s+'`, `'\|'` becomes `'|'` — the generated code then silently contains a
different pattern. Among other things that produced a `-split` that never split
anything, and a `-replace` that replaced every "s" with a space. Inside a template
literal such sequences therefore belong doubled (`\\s+`). This checks for it:

```bash
node tools/check-escapes.js
```

On bilingualism: interface strings carry `data-i18n`, catalog and runtime
strings go through `T()`/`F()` with the German version as the key. A translated
element must not contain an element with an `id` – `I18n.apply()` rewrites its
contents wholesale and would overwrite counters or paths set there. This checks
for it:

```bash
node tools/check-i18n.js
```

The answer file designer (`js/ug`) needs DOM and XPath; its test therefore runs in
Chromium and requires Playwright (without Playwright it reports "skipped"):

```bash
node tools/test-unattend.js
```

The *Tests* workflow checks the generated PowerShell scripts on every push and pull request
on a Windows runner: syntax under Windows PowerShell 5.1 and
PowerShell 7, plus functional tests under 5.1 – the tweak module really writes the values
from `samples/Beispiel.reg` into the registry (including the default profile) and reads them
back, and `Diagnose.ps1` has to run through. Locally (only on a throwaway system, the tweaks
change the system):

```bash
node tools/emit-scripts.js out
```

```bash
powershell -ExecutionPolicy Bypass -File tools/test-powershell.ps1 -Root out -Functional
```

PSScriptAnalyzer runs as a separate *psscriptanalyzer* job over the generated scripts and
`tools/*.ps1`: all default rules with severity Error and Warning, plus the syntax for
Windows PowerShell 5.1 and PowerShell 7. Rules and justified exclusions are in
`PSScriptAnalyzerSettings.psd1`; every finding fails the job and shows up as an annotation
and as a table in the run summary. Locally (PSScriptAnalyzer 1.25 or newer, works on
Linux too):

```bash
pwsh -Command "./tools/test-psscriptanalyzer.ps1 -Path out, tools"
```

The ISO writer (`js/iso.js`) can be checked without a browser: the test tool builds a
synthetic Windows ISO, reads it back, rewrites it the way the interface does and compares –
with `udfinfo` and 7-Zip, if installed, against independent UDF implementations too:

```bash
node tools/test-iso.js
```

Processes are started through `ProcessStartInfo`, not through
`Start-Process -PassThru`: that process object returns an empty `ExitCode` after
`WaitForExit()`, because PowerShell does not keep the handle open. It made the
Office Deployment Tool look like a failure despite a successful installation.
Output is read asynchronously – waiting first and reading afterwards hangs as
soon as the program writes more than fits in the buffer.

## Project layout

```
index.html        interface
css/app.css       layout
js/version.js     version number (the only place)
js/help.js        help texts per page (German/English)
js/i18n.js        German/English dictionary and language switching
js/zip.js         ZIP writer (deflate via CompressionStream, otherwise "stored")
js/iso.js         reads and rewrites ISO images (UDF 1.02, El Torito)
js/ug/            answer file designer (port of the Schneegans generator):
                  core.js, modifiers.js, resources.js (generated)
vendor/schneegans/ licence and port state (UPSTREAM.json) of the original
js/catalog.js     catalog of tweaks, bloatware and Windows components, package managers
js/importers.js   parsers for bundles, SetupComplete.cmd and ODT XML
js/templates.js   generation of every script
js/app.js         state, interface, import/export
samples/          sample files for testing the import function
tools/            check-escapes.js – checks the template literals for swallowed escapes
                  check-i18n.js    – checks the dictionary against the interface
                  test-iso.js      – checks the ISO writer
                  test-reg.js      – checks the .reg import
                  test-profilekit.js – checks import and output of Win-ProfileKit profiles
                  test-edgebackup.js – checks import and output of Edge profile backups
                  test-unattend.js – checks the answer file designer (Playwright)
                  sync-schneegans.js – compares with the original, generates resources.js
                  test-golden.js   – port against the C# original (golden/: harness, cases)
                  emit-scripts.js  – generates the scripts of several test profiles without a browser
                  test-powershell.ps1 – checks them on Windows (syntax,
                                     registry functional test, Diagnose.ps1)
                  test-psscriptanalyzer.ps1 – PSScriptAnalyzer over the scripts and tools/
                                     (rules: PSScriptAnalyzerSettings.psd1)
                  build-release.js – builds the release package
docs/screenshots/ images for the README (not in the release package)
docs/releases/    release notes per version
```

### Creating a release

A `v*` tag starts the workflow `.github/workflows/release.yml`. It runs both
checks, builds the package `dist/OEM-Script-Generator-<tag>.zip` with
`node tools/build-release.js <tag>` and creates the GitHub release. The release
notes come from `docs/releases/<tag>.md`. Inside the package the script replaces
the embedded screenshots in both READMEs with links to the repository at the
same tag. Adjust the version number in `js/version.js` first – the build script
stops if it does not match the tag.

```bash
git tag v3.0 && git push origin v3.0
```
