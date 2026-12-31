// IBRA PROGRAM — متجر برامج IBRA PROGRAM للويندوز
// برمجة وتطوير ابراهيم الخزرجي
"use strict";

const { app, BrowserWindow, ipcMain, shell, Tray, Menu, Notification, net, nativeImage, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const { spawn, execFile } = require("node:child_process");
const core = require("./lib/core");

let autoUpdater = null;
try { autoUpdater = require("electron-updater").autoUpdater; } catch { /* dev without the module */ }

app.setAppUserModelId("com.ibraprogram.store");
if (!app.requestSingleInstanceLock()) { app.quit(); }

const DATA = app.getPath("userData");
const DL_DIR = path.join(DATA, "downloads");
const APPS_DIR = path.join(process.env.LOCALAPPDATA || DATA, "IBRA PROGRAM", "apps");
const FILE = (n) => path.join(DATA, n);
const startHidden = process.argv.includes("--hidden");

let win = null, tray = null, quitting = false;

/* ---------------- settings ---------------- */
const DEFAULT_SETTINGS = { autoUpdate: true, notify: true, runInBackground: true, startWithWindows: true, theme: "system", lang: "ar" };
let settings = { ...DEFAULT_SETTINGS };
function loadJSON(name, def) { try { return JSON.parse(fs.readFileSync(FILE(name), "utf8")); } catch { return def; } }
function saveJSON(name, v) { try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(FILE(name), JSON.stringify(v, null, 1)); } catch {} }

/* ---------------- state ---------------- */
let catalog = null;        // after control panel
let installed = [];        // Windows uninstall list
let portable = {};         // apps we unpacked ourselves: repo → {version, exe, dir, shortcut}
const tasks = {};          // repo → {phase, progress, message}
const live = {};           // repo → newer release found by "البحث عن تحديثات"
const jobs = {};           // repo → {abort}
let selfUpdate = { state: "idle" };
let offline = false;

const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };
function setTask(repo, t) { if (t) tasks[repo] = t; else delete tasks[repo]; send("tasks", { ...tasks }); }

/* ---------------- network ---------------- */
async function getText(url, timeout = 20000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await net.fetch(url, { signal: ctl.signal, headers: { "user-agent": "IBRA-PROGRAM/" + app.getVersion(), "cache-control": "no-cache" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(timer); }
}

async function refreshCatalog() {
  let raw = null;
  try {
    const text = await getText(core.CATALOG_URL + "?t=" + Math.floor(Date.now() / 60000));
    raw = JSON.parse(text);
    saveJSON("catalog.json", raw);
    offline = false;
  } catch {
    raw = loadJSON("catalog.json", null);
    offline = true;
  }
  let control = null;
  try {
    control = JSON.parse(await getText(core.CONTROL_URL, 12000));
    saveJSON("control.json", control);
  } catch { control = loadJSON("control.json", null); }
  if (raw) {
    // drop live finds that the catalog already caught up with
    for (const repo of Object.keys(live)) {
      const a = (raw.apps || []).find((x) => x.repo === repo);
      if (a && (a.files || []).some((f) => live[repo].files.some((g) => g.url === f.url))) delete live[repo];
    }
    catalog = core.applyControl(raw, control);
    instMapKey = null;
  }
  return catalog;
}

/* ---------------- installed programs ---------------- */
function readInstalled() {
  instMapKey = null;
  return new Promise((resolve) => {
    if (process.platform !== "win32") return resolve([]);
    const ps = [
      "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;",
      "$k=@('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*');",
      "Get-ItemProperty $k -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName } |",
      "Select-Object DisplayName,DisplayVersion,InstallDate,Publisher,DisplayIcon,InstallLocation,UninstallString,QuietUninstallString,SystemComponent |",
      "ConvertTo-Json -Compress",
    ].join(" ");
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps],
      { windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: "utf8", timeout: 30000 },
      (err, out) => resolve(err ? installed : core.mapUninstallEntries(out)));
  });
}

let learned = {};          // repo → the name Windows lists it under (learned when we install it)
let learnedExe = {};       // repo → the .exe that opened it last time
let gotVer = {};           // repo → {tag, display}: which release we installed, and what Windows showed right after
let instMap = new Map();   // repo → installed entry
let instMapKey = null;

function remap() {
  if (!catalog) return;
  const k = installed.length + "|" + catalog.all.length + "|" + Object.keys(learned).length;
  if (k === instMapKey && instMap.size) return;
  instMap = core.assignInstalled(catalog.all.map(withLive), installed, learned);
  instMapKey = k;
}

function installedFor(a) {
  const p = portable[a.repo];
  if (p && fs.existsSync(p.exe)) return { name: a.name, version: p.version, exe: p.exe, portable: true };
  remap();
  return instMap.get(a.repo) || null;
}

/** After an install: whatever entry is new or changed in Windows' list is this program. */
function learnFrom(a, before) {
  const old = new Map(before.map((p) => [p.name, p.version]));
  const fresh = installed.filter((p) => !old.has(p.name) || old.get(p.name) !== p.version);
  if (fresh.length !== 1) return;
  learned[a.repo] = fresh[0].name.replace(/\s+v?\d+(\.\d+)+\s*$/, "");
  saveJSON("learned.json", learned);
  instMapKey = null;
}

function withLive(a) {
  const l = live[a.repo];
  return l ? { ...a, version: l.version, versionName: l.versionName, files: l.files, size: l.size, releaseNotes: l.releaseNotes || a.releaseNotes, releasedAt: l.releasedAt } : a;
}

function rows() {
  if (!catalog) return null;
  const make = (a0) => {
    const a = withLive(a0);
    const inst = installedFor(a);
    let status = core.statusOf(a, inst, gotVer[a.repo]);
    if (a.self) status = "self";
    return { app: a, status, installedVersion: inst ? inst.version : null };
  };
  return {
    apps: catalog.apps.map(make),
    self: { current: app.getVersion(), update: selfUpdate },
    showOther: catalog.showOther,
    offline,
    site: core.SITE,
  };
}

async function fullRefresh() {
  [installed] = await Promise.all([readInstalled(), refreshCatalog()]);
  const r = rows();
  send("state", r);
  tray && tray.setToolTip(trayTip(r));
  return r;
}

/* ---------------- download + install ---------------- */
function download(url, dest, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, redirect: "follow" });
    req.setHeader("user-agent", "IBRA-PROGRAM/" + app.getVersion());
    let file = null, total = 0, done = 0, last = -1;
    const part = dest + ".part";
    const abort = () => { try { req.abort(); } catch {} ; reject(new Error("cancelled")); };
    if (signal) signal.onabort = abort;
    req.on("response", (res) => {
      if (res.statusCode !== 200) { reject(new Error("HTTP " + res.statusCode)); return; }
      total = parseInt(res.headers["content-length"] || "0", 10) || 0;
      file = fs.createWriteStream(part);
      res.on("data", (chunk) => {
        file.write(chunk);
        done += chunk.length;
        if (total) { const p = Math.floor(done * 100 / total); if (p !== last) { last = p; onProgress(p); } }
      });
      res.on("end", () => file.end(() => { try { fs.renameSync(part, dest); resolve(dest); } catch (e) { reject(e); } }));
      res.on("error", (e) => { file.destroy(); reject(e); });
    });
    req.on("error", reject);
    req.end();
  });
}

async function sniffInstaller(file) {
  const fh = await fsp.open(file, "r");
  try {
    const size = (await fh.stat()).size;
    const len = Math.min(size, 6 * 1024 * 1024);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, 0);
    return core.installerKind(buf);
  } finally { await fh.close(); }
}

/** Runs a program and waits for it to finish (max `minutes`). Asks for admin rights if the program needs them. */
function run(file, args = [], { minutes = 15 } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => finish({ ok: false, timeout: true }), minutes * 60000);
    let child;
    try {
      child = spawn(file, args, { stdio: "ignore", windowsHide: true });
    } catch (e) { return elevated(); }
    child.on("error", (e) => (/EACCES|EPERM|740|elevation/i.test(String(e.code) + e.message) ? elevated() : finish({ ok: false, error: e.message })));
    child.on("exit", (code) => finish({ ok: code === 0, code }));
    function elevated() {
      // the installer is marked "run as administrator": start it through Windows so the UAC prompt appears
      const argList = args.length ? " -ArgumentList " + args.map(psq).join(",") : "";
      const cmd = `$p = Start-Process -FilePath ${psq(file)}${argList} -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", cmd],
        { windowsHide: true, timeout: minutes * 60000 }, (err) => finish({ ok: !err, code: err ? err.code : 0, error: err && /canceled|cancelled|1223/i.test(String(err.message)) ? "cancelled-uac" : undefined }));
    }
  });
}

/** Closes a program before updating or removing it (only processes running from its own folder). */
async function closeRunning(dir) {
  if (!dir || dir.length < 8 || process.platform !== "win32") return;
  const self = process.execPath.replace(/'/g, "''");
  const cmd = `Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith(${psq(dir.replace(/[\\/]+$/, "") + "\\")}, 'OrdinalIgnoreCase') -and $_.Path -ne '${self}' } | Stop-Process -Force -ErrorAction SilentlyContinue`;
  await powershell(cmd).catch(() => {});
  await new Promise((r) => setTimeout(r, 800));
}

/** Short check after the installer has finished: does Windows now list the new version? */
async function confirmInstalled(a, target, seconds = 30, before = null) {
  const end = Date.now() + seconds * 1000;
  let inst = null;
  do {
    installed = await readInstalled();
    if (before) learnFrom(a, before);
    inst = installedFor(a);
    if (inst && core.compareVersions(inst.version, target) !== -1) { rememberVer(a, target, inst); return true; }
    await new Promise((r) => setTimeout(r, 3000));
  } while (Date.now() < end);
  if (inst) { rememberVer(a, target, inst); return true; } // program says an older number inside, but this release is installed
  return false;
}

function rememberVer(a, target, inst) {
  gotVer[a.repo] = { tag: String(target || ""), display: inst.version || "", at: Date.now() };
  saveJSON("got-versions.json", gotVer);
}

const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";

function powershell(cmd) {
  return new Promise((resolve, reject) => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", cmd],
    { windowsHide: true, timeout: 10 * 60 * 1000 }, (e, out) => (e ? reject(e) : resolve(out))));
}

function findExes(dir, depth = 0) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 3) out = out.concat(findExes(p, depth + 1));
    else if (/\.exe$/i.test(e.name) && !/uninst|crash|update|helper|vc_?redist|dxsetup/i.test(e.name)) out.push(p);
  }
  return out;
}

async function installPortable(a, srcDir, version) {
  const dir = path.join(APPS_DIR, a.repo);
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.mkdir(path.dirname(dir), { recursive: true });
  await fsp.cp(srcDir, dir, { recursive: true });
  const exes = findExes(dir);
  if (!exes.length) throw new Error("ما لكيت ملف تشغيل داخل البرنامج");
  const key = core.norm(a.name);
  exes.sort((x, y) => (core.norm(path.basename(y)).includes(key) ? 1 : 0) - (core.norm(path.basename(x)).includes(key) ? 1 : 0)
    || fs.statSync(y).size - fs.statSync(x).size);
  const exe = exes[0];
  const shortcut = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "IBRA PROGRAM", a.name.replace(/[\\/:*?"<>|]/g, "") + ".lnk");
  try { fs.mkdirSync(path.dirname(shortcut), { recursive: true }); shell.writeShortcutLink(shortcut, { target: exe, cwd: path.dirname(exe), description: a.description || a.name }); } catch {}
  portable[a.repo] = { version, exe, dir, shortcut };
  saveJSON("portable.json", portable);
}

async function runInstaller(a, file, existing, background) {
  const kind = await sniffInstaller(file);
  const args = core.silentArgs(kind, existing && existing.location);
  if (!args) {
    // installer we can't run quietly: in the background leave it for the person, otherwise open it and wait
    if (background) return { skipped: true };
    setTask(a.repo, { phase: "installing", interactive: true });
    return run(file, [], { minutes: 30 });
  }
  return run(file, args, { minutes: 15 });
}

async function installApp(repo, { silent = false } = {}) {
  const background = silent;
  if (tasks[repo] && ["downloading", "installing", "uninstalling"].includes(tasks[repo].phase)) return;
  const a0 = (catalog && catalog.all.find((x) => x.repo === repo));
  if (!a0) return;
  const a = withLive(a0);
  const f = core.pickFile(a.files);
  if (!f) return setTask(repo, { phase: "failed", message: "ماكو ملف ويندوز لهذا البرنامج" });
  const ver = a.versionName || a.version;
  const existing = installedFor(a);
  const before = installed.slice();
  const ctl = new AbortController();
  jobs[repo] = ctl;
  let failMsg = null;
  try {
    await fsp.mkdir(DL_DIR, { recursive: true });
    const dest = path.join(DL_DIR, `${repo}-${ver}-${f.name}`.replace(/[\\/:*?"<>|]/g, "_"));
    let have = false;
    try { have = (await fsp.stat(dest)).size === f.size && f.size > 0; } catch {}
    if (!have) {
      setTask(repo, { phase: "downloading", progress: 0 });
      await download(f.url, dest, (p) => setTask(repo, { phase: "downloading", progress: p }), ctl.signal);
    }
    setTask(repo, { phase: "installing" });
    delete jobs[repo]; // can't cancel from here on
    if (existing) await closeRunning(existing.location || (existing.exe && path.dirname(existing.exe)));

    let r = { ok: true };
    if (f.type === "msi") {
      r = await run("msiexec.exe", ["/i", dest, "/passive", "/norestart"], { minutes: 15 });
    } else if (f.type === "zip") {
      const tmp = path.join(os.tmpdir(), "ibra-" + repo + "-" + Date.now());
      await powershell(`Expand-Archive -LiteralPath ${psq(dest)} -DestinationPath ${psq(tmp)} -Force`);
      let setup = null;
      for (const e of findExes(tmp)) if (/setup|install|تنصيب/i.test(path.basename(e)) || await sniffInstaller(e)) { setup = e; break; }
      if (setup) r = await runInstaller(a, setup, existing, background);
      else await installPortable(a, tmp, ver);
      fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    } else if (f.type === "exe" && !(await sniffInstaller(dest))) {
      // a single-file program with no installer: keep it in our apps folder
      const tmp = path.join(os.tmpdir(), "ibra-" + repo + "-" + Date.now());
      await fsp.mkdir(tmp, { recursive: true });
      await fsp.copyFile(dest, path.join(tmp, f.name));
      await installPortable(a, tmp, ver);
      fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    } else {
      r = await runInstaller(a, dest, existing, background);
    }

    if (r.skipped) { setTask(repo, null); return; }
    if (r.error === "cancelled-uac") failMsg = "انلغى التثبيت (ما تمت الموافقة على صلاحيات المسؤول)";
    else if (r.timeout) failMsg = "التثبيت طوّل أكثر من اللازم — جرّب مرة ثانية";
    else if (r.error) failMsg = r.error;
    else if (r.ok === false && r.code) failMsg = "المثبّت ما كمّل (رمز " + r.code + ")";

    const ok = !failMsg && await confirmInstalled(a, ver, 30, before);
    if (ok) {
      delete live[repo];
      notify(`تم ${existing ? "تحديث" : "تثبيت"} ${a.name} ✓`, ver);
      fsp.rm(dest, { force: true }).catch(() => {});
    }
    setTask(repo, failMsg ? { phase: "failed", message: failMsg } : null);
  } catch (e) {
    if (e.message === "cancelled") setTask(repo, null);
    else setTask(repo, { phase: "failed", message: e.message || "ما تم التثبيت" });
  } finally {
    delete jobs[repo];
    installed = await readInstalled();
    send("state", rows());
  }
}

/* ---------------- files for other devices (download only, no install) ---------------- */
async function downloadDeviceFile(repo, url) {
  const a = catalog && catalog.all.find((x) => x.repo === repo);
  const f = a && (a.deviceFiles || []).find((x) => x.url === url);   // only files listed in the catalog
  if (!f || !/^https:\/\/github\.com\//.test(f.url)) return { ok: false };
  const key = repo + "::" + f.name;
  if (jobs[key]) return { ok: false };
  const dir = path.join(app.getPath("downloads"), "IBRA PROGRAM");
  const dest = path.join(dir, f.name.replace(/[\\/:*?"<>|]/g, "_"));
  const ctl = new AbortController();
  jobs[key] = ctl;
  try {
    await fsp.mkdir(dir, { recursive: true });
    setTask(key, { phase: "downloading", progress: 0 });
    await download(f.url, dest, (p) => setTask(key, { phase: "downloading", progress: p }), ctl.signal);
    setTask(key, { phase: "done", path: dest });
    shell.showItemInFolder(dest);
    return { ok: true, path: dest };
  } catch (e) {
    setTask(key, e.message === "cancelled" ? null : { phase: "failed", message: e.message });
    return { ok: false };
  } finally { delete jobs[key]; }
}

/** Shortcut files (.lnk) on the Desktop and in the Start Menu, a couple of folders deep. */
function shortcutFiles() {
  const roots = [
    app.getPath("desktop"),
    process.env.PUBLIC && path.join(process.env.PUBLIC, "Desktop"),
    path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs"),
    process.env.ProgramData && path.join(process.env.ProgramData, "Microsoft", "Windows", "Start Menu", "Programs"),
  ].filter(Boolean);
  const out = [];
  const walk = (dir, depth) => {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 2) walk(p, depth + 1);
      else if (/\.lnk$/i.test(e.name)) out.push(p);
    }
  };
  roots.forEach((r) => walk(r, 0));
  return out;
}

/** Picks the program's own .exe in a folder (the one named like it, else the biggest). */
function mainExeIn(dir, keys) {
  let exes = [];
  try { exes = findExes(dir); } catch { return null; }
  if (!exes.length) return null;
  const score = (f) => {
    const n = core.coreName(path.basename(f, ".exe"));
    let s = 0;
    for (const k of keys) { if (n === k) s = Math.max(s, 3); else if (n.startsWith(k) || k.startsWith(n)) s = Math.max(s, 2); }
    if (path.dirname(f) === dir) s += 1;           // top-level exe beats helpers in sub-folders
    return s;
  };
  exes.sort((x, y) => score(y) - score(x) || fs.statSync(y).size - fs.statSync(x).size);
  return exes[0];
}

async function openApp(repo) {
  const a = catalog && catalog.all.find((x) => x.repo === repo);
  if (!a) return false;
  const inst = installedFor(a);
  if (!inst) return false;
  const keys = core.appKeys(a, learned[a.repo]).map((x) => x.k).concat(core.coreName(inst.name).length >= 3 ? [core.coreName(inst.name)] : []);
  const tries = [];
  const add = (f) => { if (f && !tries.includes(f)) tries.push(f); };

  // 1) what worked last time, then what Windows recorded for it
  if (learnedExe[a.repo]) add(learnedExe[a.repo]);
  if (inst.exe) add(inst.exe);
  if (inst.icon && /\.exe$/i.test(inst.icon) && !/uninst/i.test(path.basename(inst.icon))) add(inst.icon);
  // 2) its install folder, or the folder its uninstaller lives in, or the folder of its icon
  const dirs = [inst.location];
  const un = core.splitCommand(inst.quietUninstall || inst.uninstall);
  if (un && /\.exe$/i.test(un.file) && !/msiexec/i.test(un.file)) dirs.push(path.dirname(un.file));
  if (inst.icon) dirs.push(path.dirname(inst.icon));
  for (const d of dirs) if (d && fs.existsSync(d)) add(mainExeIn(d, keys));
  // 3) the Desktop / Start Menu shortcut — the same thing the person double-clicks
  for (const lnk of shortcutFiles()) {
    const n = core.coreName(path.basename(lnk, ".lnk"));
    if (n && keys.some((k) => n === k || (Math.min(n.length, k.length) >= 4 && (n.startsWith(k) || k.startsWith(n))))) {
      if (!/uninst/i.test(lnk)) add(lnk);
    }
  }

  for (const t of tries) {
    if (!fs.existsSync(t)) continue;
    const err = await shell.openPath(t);
    if (!err) {
      if (/\.exe$/i.test(t)) { learnedExe[a.repo] = t; saveJSON("learned-exe.json", learnedExe); }
      return true;
    }
  }
  const remembered = learnedExe[a.repo];
  if (remembered && fs.existsSync(remembered) && !(await shell.openPath(remembered))) return true;
  return false;
}

async function uninstallApp(repo) {
  const a = catalog && catalog.all.find((x) => x.repo === repo);
  if (!a || (tasks[repo] && tasks[repo].phase !== "failed")) return;
  const inst = installedFor(a);
  if (!inst) return;
  const { response } = await dialog.showMessageBox(win, {
    type: "question", buttons: ["حذف", "إلغاء"], defaultId: 1, cancelId: 1,
    title: "IBRA PROGRAM", message: `حذف ${a.name} من الحاسبة؟`,
  });
  if (response !== 0) return;
  setTask(repo, { phase: "uninstalling" });
  let failMsg = null;
  try {
    await closeRunning(inst.location || (inst.exe && path.dirname(inst.exe)));
    if (inst.portable) {
      const p = portable[repo];
      await fsp.rm(p.dir, { recursive: true, force: true });
      if (p.shortcut) await fsp.rm(p.shortcut, { force: true }).catch(() => {});
      delete portable[repo];
      saveJSON("portable.json", portable);
    } else {
      let kind = null;
      const first = core.splitCommand(inst.quietUninstall || inst.uninstall);
      if (first && /\.exe$/i.test(first.file) && fs.existsSync(first.file)) kind = await sniffInstaller(first.file).catch(() => null);
      const plan = core.uninstallPlan(inst, kind);
      if (!plan) throw new Error("ما لكيت طريقة حذف لهذا البرنامج");
      const r = await run(plan.file, plan.args, { minutes: 10 });
      if (r.error === "cancelled-uac") throw new Error("انلغى الحذف");
      // uninstallers often hand over to a copy of themselves and exit early — wait until Windows drops the entry
      const end = Date.now() + 90 * 1000;
      let gone = false;
      while (Date.now() < end) {
        installed = await readInstalled();
        if (!installedFor(a)) { gone = true; break; }
        await new Promise((res) => setTimeout(res, 3000));
      }
      if (!gone) failMsg = "ما انحذف — سكّر البرنامج إذا مفتوح وجرّب مرة ثانية";
    }
  } catch (e) {
    failMsg = e.message || "ما انحذف";
  }
  setTask(repo, failMsg ? { phase: "failed", message: failMsg } : null);
  installed = await readInstalled();
  send("state", rows());
  if (!failMsg) notify(`تم حذف ${a.name}`, "");
}

/* ---------------- "البحث عن تحديثات للتطبيقات" ---------------- */
// Reads the newest release from the normal GitHub pages (not the API, which allows
// only 60 questions an hour without an account and then answers every check with an error).
async function fetchPage(url, timeout = 15000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await net.fetch(url, { signal: ctl.signal, headers: { "user-agent": "Mozilla/5.0 IBRA-PROGRAM/" + app.getVersion() } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return { url: r.url, text: await r.text() };
  } finally { clearTimeout(timer); }
}

/** null = nothing newer than the catalog (or no release). */
async function latestRelease(repo, knownTag) {
  const base = `https://github.com/${core.SOURCE_OWNER}/${repo}/releases`;
  const page = await fetchPage(base + "/latest");
  const m = page.url.match(/\/releases\/tag\/([^/?#]+)/);
  if (!m) return null;
  const tag = decodeURIComponent(m[1]);
  if (knownTag && tag.replace(/^[vV]/, "") === String(knownTag).replace(/^[vV]/, "")) return null;
  const assets = await fetchPage(`${base}/expanded_assets/${encodeURIComponent(tag)}`);
  const seen = new Set();
  const files = [];
  const re = /href="(\/[^"]+\/releases\/download\/[^"]+)"/g;
  let x;
  while ((x = re.exec(assets.text))) {
    const url = "https://github.com" + x[1].replace(/&amp;/g, "&");
    if (seen.has(url)) continue;
    seen.add(url);
    const name = decodeURIComponent(url.split("/").pop());
    const type = core.winType(name);
    if (type) files.push({ name, url, size: 0, type });
  }
  if (!files.length) return null;
  const when = (page.text.match(/<relative-time[^>]*datetime="([^"]+)"/) || [])[1] || new Date().toISOString();
  return { version: tag, versionName: tag.replace(/^[vV]/, ""), files, size: 0, releaseNotes: "", releasedAt: when };
}

async function checkLive() {
  await fullRefresh();
  if (!catalog) return { updates: 0, failed: true };
  const targets = catalog.all.filter((a) => a.kind === "windows" && !a.self && installedFor(a));
  let failed = 0;
  const queue = [...targets];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let a; (a = queue.shift());) {
      try {
        const l = await latestRelease(a.repo, a.version);
        if (l && core.compareVersions(l.versionName, a.versionName || a.version) === 1) live[a.repo] = l;
        else delete live[a.repo];
      } catch { failed++; }
    }
  }));
  if (autoUpdater && app.isPackaged) autoUpdater.checkForUpdates().catch(() => {});
  const r = rows();
  send("state", r);
  const updates = r.apps.filter((x) => x.status === "update").length;
  // "no internet" only when nothing at all could be reached
  return { updates, failed: offline && targets.length > 0 && failed === targets.length };
}

/* ---------------- background ---------------- */
let lastNotified = "";
async function backgroundCheck() {
  try {
    await checkLive();
    const all = catalog ? catalog.all.map((a0) => { const a = withLive(a0); return { a, inst: installedFor(a) }; }) : [];
    const ups = all.filter(({ a, inst }) => !a.self && core.statusOf(a, inst, gotVer[a.repo]) === "update").map((x) => x.a);
    if (!ups.length) return;
    const leftover = [];
    for (const a of ups) {
      const f = core.pickFile(a.files);
      // silent background update only for installers we know how to run quietly
      if (settings.autoUpdate && f) {
        await installApp(a.repo, { silent: true });
        const inst = installedFor(withLive(a));
        if (core.statusOf(withLive(a), inst, gotVer[a.repo]) === "update") leftover.push(a);
      } else leftover.push(a);
    }
    const key = leftover.map((a) => a.repo + a.version).join(",");
    if (settings.notify && leftover.length && key !== lastNotified) {
      lastNotified = key;
      notify(leftover.length === 1 ? "تحديث جديد متوفر" : `${leftover.length} تحديثات جديدة متوفرة`, leftover.map((a) => a.name).join("، "), "updates");
    }
  } catch {}
}

function notify(title, body, tab) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body: body || "", icon: path.join(__dirname, "..", "build", "icon.png"), silent: false });
  n.on("click", () => { showWindow(); if (tab) send("navigate", tab); });
  n.show();
}

function trayTip(r) {
  const n = r ? r.apps.filter((x) => x.status === "update").length : 0;
  return n ? `IBRA PROGRAM — ${n} تحديث متوفر` : "IBRA PROGRAM";
}

/* ---------------- self update ---------------- */
function setupSelfUpdate() {
  if (!autoUpdater || !app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  const upd = (s) => { selfUpdate = s; send("self-update", s); };
  autoUpdater.on("checking-for-update", () => upd({ state: "checking" }));
  autoUpdater.on("update-not-available", () => upd({ state: "idle" }));
  autoUpdater.on("update-available", (i) => upd({ state: "downloading", version: i.version, progress: 0 }));
  autoUpdater.on("download-progress", (p) => upd({ ...selfUpdate, state: "downloading", progress: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", (i) => {
    upd({ state: "ready", version: i.version });
    notify("نسخة جديدة من IBRA PROGRAM جاهزة", `الإصدار ${i.version} — يتحدث عند إعادة التشغيل`);
  });
  autoUpdater.on("error", () => upd({ state: "idle" }));
  autoUpdater.checkForUpdates().catch(() => {});
}

/* ---------------- window & tray ---------------- */
function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 760, minHeight: 540,
    title: "IBRA PROGRAM",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    backgroundColor: "#f6f4f5",
    show: false,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.once("ready-to-show", () => { if (!startHidden) win.show(); });
  win.on("close", (e) => {
    if (!quitting && settings.runInBackground) { e.preventDefault(); win.hide(); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith("file:")) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, "..", "build", "icon.png")).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip("IBRA PROGRAM");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "فتح IBRA PROGRAM", click: showWindow },
    { label: "البحث عن تحديثات للتطبيقات", click: () => { showWindow(); send("check-now"); } },
    { type: "separator" },
    { label: "خروج", click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on("click", showWindow);
}

function applyStartup() {
  if (process.platform !== "win32" || !app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!settings.startWithWindows, args: ["--hidden"] });
}

/* ---------------- IPC ---------------- */
ipcMain.handle("load", async () => {
  if (!catalog) {
    const raw = loadJSON("catalog.json", null);
    if (raw) catalog = core.applyControl(raw, loadJSON("control.json", null));
  }
  return rows();
});
ipcMain.handle("refresh", () => fullRefresh());
ipcMain.handle("check-live", () => checkLive());
ipcMain.handle("install", (_e, repo) => { installApp(repo); return true; });
ipcMain.handle("install-many", (_e, repos) => { (async () => { for (const r of repos) await installApp(r); })(); return true; });
ipcMain.handle("cancel", (_e, repo) => { jobs[repo]?.abort(); setTask(repo, null); return true; });
ipcMain.handle("download-file", (_e, repo, url) => downloadDeviceFile(repo, url));
ipcMain.handle("show-file", (_e, p) => { const dir = path.join(app.getPath("downloads"), "IBRA PROGRAM"); if (typeof p === "string" && path.resolve(p).startsWith(dir)) shell.showItemInFolder(p); });
ipcMain.handle("open", (_e, repo) => openApp(repo));
ipcMain.handle("uninstall", (_e, repo) => uninstallApp(repo));
ipcMain.handle("tasks", () => ({ ...tasks }));
ipcMain.handle("settings:get", () => ({ ...settings, version: app.getVersion() }));
ipcMain.handle("settings:set", (_e, patch) => {
  settings = { ...settings, ...patch };
  saveJSON("settings.json", settings);
  applyStartup();
  return settings;
});
ipcMain.handle("external", (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });
ipcMain.handle("self-restart", () => { if (autoUpdater && selfUpdate.state === "ready") { quitting = true; autoUpdater.quitAndInstall(false, true); } });

/* ---------------- start ---------------- */
app.on("second-instance", showWindow);
app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => { if (!settings.runInBackground) app.quit(); });

app.whenReady().then(async () => {
  settings = { ...DEFAULT_SETTINGS, ...loadJSON("settings.json", {}) };
  portable = loadJSON("portable.json", {});
  learned = loadJSON("learned.json", {});
  learnedExe = loadJSON("learned-exe.json", {});
  gotVer = loadJSON("got-versions.json", {});
  createWindow();
  createTray();
  applyStartup();
  setupSelfUpdate();
  fullRefresh().catch(() => {});
  // a first look shortly after start, then every 4 hours
  setTimeout(backgroundCheck, 2 * 60 * 1000);
  setInterval(backgroundCheck, 4 * 60 * 60 * 1000);
  setInterval(() => { if (autoUpdater && app.isPackaged) autoUpdater.checkForUpdates().catch(() => {}); }, 4 * 60 * 60 * 1000);
});
