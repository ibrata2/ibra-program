// IBRA WINDOWS — pure logic shared by the main process and the tests.
"use strict";

const CATALOG_URL = "https://raw.githubusercontent.com/ibrata2/ibra-program/catalog/catalog.json";
const CONTROL_URL = "https://ibraprogram.netlify.app/api/windows-store";
const SOURCE_OWNER = "ibrata2";
const SITE = "https://ibraprogram.netlify.app/";

/** "v1.2.10" → [1,2,10]; anything else → []. */
function parseVersion(v) {
  const m = String(v || "").trim().replace(/^[vV]/, "").match(/\d+(\.\d+)*/);
  return m ? m[0].split(".").map((x) => parseInt(x, 10)) : [];
}

/** -1 a<b, 0 equal, 1 a>b, null when either is unknown. */
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x.length || !y.length) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Letters and digits only, lower-case — "IBRA-VPN 2.0" → "ibravpn20". */
const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Strip version numbers and common words from an installed program's name. */
const coreName = (s) => norm(String(s || "").replace(/\bv?\d+(\.\d+)+\b/g, "").replace(/\b(x64|x86|64-bit|32-bit|version|setup)\b/gi, ""));

/** "IBRA-Download-Manager-Setup-1.0.117.exe" → "IBRA Download Manager" (the product name inside the file name). */
function aliasFromFile(name) {
  let n = String(name || "").replace(/\.(exe|msi|msix|appx|zip|7z)$/i, "");
  n = n.replace(/[._-]+/g, " ");
  n = n.replace(/\bv?\d+(\s\d+)+\b/gi, " ")                 // versions like 1 0 117 after dots became spaces
       .replace(/\bv?\d+(\.\d+)*\b/gi, " ")
       .replace(/\b(setup|installer|install|portable|lite|x64|x86|win64|win32|windows|win|amd64|arm64|64bit|32bit|full|release|build\s*\d*)\b/gi, " ")
       .replace(/\s+/g, " ").trim();
  return n;
}

/** Every name a catalog app might be registered under in Windows, strongest first. */
function appKeys(app, learned) {
  const out = [];
  const add = (v, w) => { const k = coreName(v); if (k.length >= 3 && !out.some((x) => x.k === k)) out.push({ k, w }); };
  if (learned) add(learned, 6);
  add(app.regName, 5);
  for (const f of app.files || []) add(aliasFromFile(f.name), 4);
  for (const al of app.aliases || []) add(al, 4);
  add(app.name, 3);
  add(app.repo, 2);
  add(app.repo && app.repo.replace(/[-_]/g, " "), 2);
  return out;
}

/** Names Windows shows for an installed program: its title, its .exe and its folder. */
function entryNames(p) {
  const base = (x) => String(x || "").split(/[\\/]/).filter(Boolean).pop() || "";
  return [p.name, base(p.icon).replace(/\.exe$/i, ""), base(p.location)].map(coreName).filter((x) => x.length >= 3);
}

function scorePair(keys, p) {
  let best = 0;
  const names = entryNames(p);
  for (const { k, w } of keys) {
    for (const n of names) {
      let m = 0;
      if (n === k) m = 3;
      else if (n.startsWith(k) || k.startsWith(n)) m = Math.min(n.length, k.length) >= 4 ? 2 : 0;
      else if (k.length >= 6 && n.includes(k)) m = 1;
      if (m) best = Math.max(best, w * 10 + m);
    }
  }
  return best;
}

/** Finds the installed program that belongs to one catalog app. */
function matchInstalled(app, installed, learned) {
  const keys = appKeys(app, learned);
  let best = null, bestScore = 0;
  for (const p of installed) {
    const sc = scorePair(keys, p);
    if (sc > bestScore) { best = p; bestScore = sc; }
  }
  return best;
}

/**
 * Pairs every catalog app with at most one installed program (and the other
 * way round), strongest matches first — so "IBDM Pro" isn't claimed by two apps.
 */
function assignInstalled(apps, installed, learnedMap = {}) {
  const pairs = [];
  for (const a of apps) {
    if (a.kind !== "windows") continue;
    const keys = appKeys(a, learnedMap[a.repo]);
    installed.forEach((p, i) => { const sc = scorePair(keys, p); if (sc) pairs.push({ repo: a.repo, i, sc }); });
  }
  pairs.sort((x, y) => y.sc - x.sc);
  const map = new Map(), used = new Set();
  for (const { repo, i } of pairs) {
    if (map.has(repo) || used.has(i)) continue;
    map.set(repo, installed[i]);
    used.add(i);
  }
  return map;
}

/** Best file to install: installer .exe, then .msi, then .exe, then .zip. */
function pickFile(files) {
  if (!files || !files.length) return null;
  const order = { installer: 0, msi: 1, exe: 2, msix: 3, zip: 4 };
  return [...files].sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9))[0];
}

/** "20251103" (registry InstallDate) → ms, or null. */
function installDateMs(d) {
  const m = String(d || "").match(/^(\d{4})(\d{2})(\d{2})$/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}

/**
 * Status of one catalog app on this PC.
 * got = {tag, display} remembered when this store installed it: many programs keep
 * an old number inside (e.g. always 1.0.0), so the release tag we installed counts.
 * Without that, a release published well after the install date also means "update".
 */
function statusOf(app, installedEntry, got) {
  if (app.kind !== "windows") return "other";
  if (!installedEntry) return "install";
  const latest = app.versionName || app.version;
  if (installedEntry.portable) return compareVersions(installedEntry.version, latest) === -1 ? "update" : "open";
  if (got && got.tag && (got.display || "") === (installedEntry.version || "")) {
    return compareVersions(got.tag, latest) === -1 ? "update" : "open";
  }
  const c = compareVersions(installedEntry.version, latest);
  if (c === -1) return "update";
  if (c === 0) return "open";
  const inst = installDateMs(installedEntry.installDate);
  const rel = app.releasedAt ? Date.parse(app.releasedAt) : NaN;
  if (inst && rel && rel - inst > 36 * 3600 * 1000) return "update";
  return "open";
}

/** Applies the control panel choices (hide / rename / order / featured / other section). */
function applyControl(catalog, control) {
  const apps = catalog.apps || [];
  if (!control || !control.updatedAt) return { ...catalog, all: apps, apps, showOther: true };
  const ctl = control.apps || {};
  const all = apps.map((a) => {
    const c = ctl[a.repo];
    if (!c) return a;
    return {
      ...a,
      name: c.name || a.name,
      description: c.description || a.description,
      about: c.about || a.about,
      icon: c.icon && /^https:\/\//i.test(c.icon) ? c.icon : a.icon,
      category: c.category || a.category,
      regName: c.regName || a.regName,
    };
  });
  const index = new Map(apps.map((a, i) => [a.repo, i]));
  const showOther = control.showOther !== false;
  const shown = all
    .filter((a) => {
      const c = ctl[a.repo];
      const on = c ? c.visible !== false : !!control.autoPublish;
      return on && (a.kind === "windows" || showOther);
    })
    .sort((a, b) => {
      const fa = ctl[a.repo]?.featured ? 1 : 0, fb = ctl[b.repo]?.featured ? 1 : 0;
      if (fa !== fb) return fb - fa;
      const oa = ctl[a.repo]?.order ?? 5000 + index.get(a.repo), ob = ctl[b.repo]?.order ?? 5000 + index.get(b.repo);
      return oa - ob;
    });
  return { ...catalog, apps: shown, all, showOther };
}

/** Windows file types this app can tell apart in a GitHub release. */
function winType(name) {
  const n = String(name).toLowerCase();
  if (/\.(blockmap|ya?ml|sha256|txt|json|sig)$/.test(n)) return null;
  if (/(android|apk|macos|-mac|_mac|darwin|linux|ios|ipa)/.test(n)) return null;
  if (n.endsWith(".msi")) return "msi";
  if (/\.(msix|appx)$/.test(n)) return "msix";
  if (n.endsWith(".exe")) return /setup|install|تنصيب/.test(n) ? "installer" : "exe";
  if (/\.(zip|7z)$/.test(n)) return "zip";
  return null;
}

/**
 * Turns the PowerShell dump of the Windows uninstall keys (JSON) into
 * [{name, version, publisher, icon, location, uninstall, quietUninstall}].
 */
function mapUninstallEntries(json) {
  let arr = [];
  try { arr = JSON.parse(String(json || "[]")); } catch { return []; }
  if (!Array.isArray(arr)) arr = [arr];
  const out = [];
  const seen = new Set();
  for (const e of arr) {
    if (!e || !e.DisplayName || e.SystemComponent === 1) continue;
    const key = e.DisplayName + "|" + (e.DisplayVersion || "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: String(e.DisplayName),
      version: e.DisplayVersion ? String(e.DisplayVersion) : "",
      installDate: e.InstallDate ? String(e.InstallDate) : "",
      publisher: e.Publisher ? String(e.Publisher) : "",
      icon: e.DisplayIcon ? String(e.DisplayIcon).replace(/,\s*-?\d+$/, "").replace(/^"|"$/g, "") : "",
      location: e.InstallLocation ? String(e.InstallLocation).replace(/^"|"$/g, "") : "",
      uninstall: e.UninstallString ? String(e.UninstallString) : "",
      quietUninstall: e.QuietUninstallString ? String(e.QuietUninstallString) : "",
    });
  }
  return out;
}

/** Which installer engine built this .exe (looks at the first few MB of it). */
function installerKind(buf) {
  const s = buf.toString("latin1");
  if (/Nullsoft|NSIS/.test(s)) return "nsis";
  if (/Inno Setup/.test(s)) return "inno";
  if (/InstallShield|Setup Factory|Advanced Installer|WiX|Squirrel|InstallAware|Wise Installation/.test(s)) return "other-installer";
  return null;
}

/** Silent switches so an install/update runs with no installer windows, when the engine is known. */
function silentArgs(kind, existingLocation) {
  if (kind === "nsis") {
    // keep a machine-wide install machine-wide (electron-builder installers understand /allusers)
    const machine = /^[a-z]:\\program files/i.test(String(existingLocation || ""));
    return machine ? ["/S", "/allusers"] : ["/S"];
  }
  if (kind === "inno") return ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-", "/CLOSEAPPLICATIONS"];
  return null;
}

/** Splits a Windows command line: '"C:\\a b\\x.exe" /S' → {file, args}. */
function splitCommand(cmd) {
  const s = String(cmd || "").trim();
  if (!s) return null;
  let file, rest;
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1);
    if (end < 0) return null;
    file = s.slice(1, end);
    rest = s.slice(end + 1);
  } else {
    const m = s.match(/^(.+?\.exe)(\s|$)/i);
    file = m ? m[1] : s.split(/\s+/)[0];
    rest = s.slice(file.length);
  }
  const args = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(rest))) args.push(m[1] !== undefined ? m[1] : m[2]);
  return { file, args };
}

/**
 * How to remove an installed program quietly.
 * kind = engine of the uninstaller exe ("nsis" / "inno" / null), sniffed by the caller.
 */
function uninstallPlan(entry, kind) {
  const quiet = splitCommand(entry.quietUninstall);
  if (quiet) return { ...quiet, quiet: true };
  const u = splitCommand(entry.uninstall);
  if (!u) return null;
  const guid = (entry.uninstall.match(/\{[0-9A-F-]{36}\}/i) || [])[0];
  if (/msiexec/i.test(u.file) && guid) return { file: "msiexec.exe", args: ["/x", guid, "/passive", "/norestart"], quiet: true };
  const has = (x) => u.args.some((a) => a.toLowerCase() === x.toLowerCase());
  const looksInno = kind === "inno" || /unins\d{3}\.exe$/i.test(u.file);
  if (looksInno) {
    return { file: u.file, args: u.args.concat(["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"].filter((x) => !has(x))), quiet: true };
  }
  if (kind === "nsis" || /uninstall[^\\]*\.exe$/i.test(u.file)) {
    return { file: u.file, args: has("/S") ? u.args : u.args.concat(["/S"]), quiet: true };
  }
  return { file: u.file, args: u.args, quiet: false };
}

module.exports = {
  CATALOG_URL, CONTROL_URL, SOURCE_OWNER, SITE,
  parseVersion, compareVersions, norm, coreName, matchInstalled, assignInstalled, aliasFromFile, appKeys, pickFile, statusOf, applyControl, winType, mapUninstallEntries, installerKind, silentArgs, splitCommand, uninstallPlan,
};
