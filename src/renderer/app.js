"use strict";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const api = window.ibra;

let state = null, tasks = {}, tab = "all", query = "", current = null, settings = {}, viewer = { list: [], i: 0 };

/* ---------- English (Arabic is the default) ---------- */
const EN = {
  "كل برامج IBRA PROGRAM بمكان واحد": "All IBRA PROGRAM software in one place",
  "ابحث عن برنامج…": "Search programs…",
  "البحث عن تحديثات للتطبيقات": "Check apps for updates",
  "جاري البحث عن تحديثات…": "Checking for updates…",
  "الكل": "All", "التحديثات": "Updates", "المثبتة": "Installed", "الألعاب": "Games",
  "تطبيقات الأندرويد والآيفون": "Android & iPhone apps",
  "نسخة جديدة من IBRA PROGRAM": "New IBRA PROGRAM version", "إعادة التشغيل للتحديث": "Restart to update",
  "تحديث الكل": "Update all", "صور البرنامج": "Screenshots", "شرح عن البرنامج": "About this program",
  "ما الجديد بهذه النسخة": "What's new", "معلومات": "Information", "حذف": "Uninstall",
  "الإعدادات": "Settings", "تحديث تلقائي": "Auto-update", "ينزّل النسخ الجديدة ويثبتها بالخلفية": "Downloads and installs new versions in the background",
  "إشعار عند وجود تحديث": "Notify about updates", "يبقى شغال بالخلفية جنب الساعة": "Keep running in the tray",
  "حتى يفحص التحديثات حتى لو سكرت النافذة": "So updates are checked even when the window is closed",
  "يشتغل مع تشغيل الويندوز": "Start with Windows", "المظهر": "Theme", "حسب الويندوز": "Windows default", "فاتح": "Light", "داكن": "Dark",
  "اللغة": "Language", "إغلاق": "Close", "برمجة وتطوير ابراهيم الخزرجي": "Developed by Ibrahim Al-Khazraji",
  "موقع تطبيقاتي": "My apps site", "تليكرام": "Telegram", "تيك توك": "TikTok",
  "متجر برامج IBRA PROGRAM للويندوز: كل برامجي بمكان واحد مع الاسم والصورة والشرح، تثبيت بضغطة، وتحديث تلقائي من تنزل نسخة جديدة.": "The IBRA PROGRAM store for Windows: all my programs in one place with name, picture and description, one-click install and automatic updates.",
  "تثبيت": "Install", "تحديث": "Update", "فتح": "Open", "عرض": "View", "إلغاء": "Cancel", "إعادة": "Retry", "بالانتظار…": "Waiting…",
  "مثبّت": "Installed", "جاري التثبيت… أكمل خطوات التثبيت إذا طلعتلك": "Installing… finish the installer steps if they appear",
  "جاري التثبيت…": "Installing…", "جاري الحذف…": "Removing…", "يثبّت…": "Installing…", "يحذف…": "Removing…",
  "فتح في موقع IBRA PROGRAM": "Open on the IBRA PROGRAM site",
  "ماكو برامج هنا": "No programs here", "كل برامجك محدّثة ✓": "All your programs are up to date ✓",
  "جاري تحميل البرامج…": "Loading programs…", "ماكو اتصال بالإنترنت": "No internet connection",
  "معروض من آخر نسخة محفوظة": "Showing the last saved list", "ماكو تحديثات جديدة": "No new updates",
  "الإصدار": "Version", "الحجم": "Size", "تاريخ النشر": "Released", "نوع الملف": "File type", "المثبت عندك": "Installed here",
  "متوفر لـ": "Available for", "لا يوجد شرح بعد.": "No description yet.",
  "تحميل لأجهزة ثانية": "Download for other devices", "تحميل": "Download", "تم التنزيل": "Downloaded", "إظهار بالمجلد": "Show in folder",
  "ينحفظ الملف بمجلد التنزيلات (بدون تنصيب) — بعدها انقله لجهازك بالكيبل أو البلوتوث.": "The file is saved to your Downloads folder (not installed) — then move it to your device by cable or Bluetooth.",
};
const T = (s) => (settings.lang === "en" && EN[s]) || s;
function translateStatic() {
  if (settings.lang !== "en") return;
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
  const walk = (n) => {
    if (n.nodeType === 3) { const t = n.nodeValue.trim(); if (t && EN[t]) n.nodeValue = n.nodeValue.replace(t, EN[t]); }
    else if (n.nodeType === 1 && !["SCRIPT", "STYLE"].includes(n.tagName)) { n.childNodes.forEach(walk); if (n.placeholder && EN[n.placeholder]) n.placeholder = EN[n.placeholder]; if (n.title && EN[n.title]) n.title = EN[n.title]; }
  };
  walk(document.body);
}

/* ---------- helpers ---------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const size = (b) => !b ? "" : b > 1e9 ? (b / 1e9).toFixed(1) + " GB" : b > 1e6 ? Math.round(b / 1e6) + " MB" : Math.max(1, Math.round(b / 1e3)) + " KB";
const PLAT = { android: "أندرويد", windows: "ويندوز", ios: "آيفون", mac: "ماك", linux: "لينكس" };
const PLAT_EN = { android: "Android", windows: "Windows", ios: "iPhone", mac: "Mac", linux: "Linux" };
const plats = (l) => (l || []).map((p) => (settings.lang === "en" ? PLAT_EN : PLAT)[p] || p).join(settings.lang === "en" ? ", " : "، ");
const iconHTML = (a) => `<div class="ic">${esc((a.name || "?").trim()[0] || "?")}${a.icon ? `<img src="${esc(a.icon)}" alt="">` : ""}</div>`;
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3200); }
function fmtDate(iso) { try { return new Date(iso).toLocaleDateString(settings.lang === "en" ? "en-GB" : "ar-IQ", { year: "numeric", month: "long", day: "numeric" }); } catch { return ""; } }

function label(row, task) {
  if (task?.phase === "downloading") return T("إلغاء");
  if (task?.phase === "installing") return T("يثبّت…");
  if (task?.phase === "uninstalling") return T("يحذف…");
  if (task?.phase === "failed") return T("إعادة");
  if (row.status === "other") return T((row.app.deviceFiles || []).length ? "تحميل" : "عرض");
  return T({ install: "تثبيت", update: "تحديث", open: "فتح", self: "مثبّت" }[row.status] || "عرض");
}
const btnClass = (row) => (row.status === "open" || row.status === "other" ? "btn tonal" : row.status === "self" ? "btn muted" : "btn");
function statusLine(task) {
  if (!task) return "";
  if (task.phase === "downloading") return (settings.lang === "en" ? "Downloading " : "جاري التحميل ") + (task.progress || 0) + "%";
  if (task.phase === "installing") return T(task.interactive ? "جاري التثبيت… أكمل خطوات التثبيت إذا طلعتلك" : "جاري التثبيت…");
  if (task.phase === "uninstalling") return T("جاري الحذف…");
  if (task.phase === "failed") return task.message || "";
  return "";
}
function barHTML(task) {
  if (!task || task.phase === "failed") return "";
  const ind = task.phase === "installing" || task.phase === "uninstalling";
  return `<div class="bar ${ind ? "ind" : ""}"><i style="width:${ind ? "" : (task.progress || 0) + "%"}"></i></div>`;
}

/* ---------- list ---------- */
function filtered() {
  if (!state) return [];
  const q = query.toLowerCase();
  return state.apps.filter((r) => {
    const a = r.app;
    const okTab = tab === "updates" ? r.status === "update"
      : tab === "installed" ? ["open", "update", "self"].includes(r.status)
      : tab === "games" ? r.status !== "other" && /ألعاب|لعبة|game/i.test(a.category || "")
      : tab === "other" ? r.status === "other"
      : r.status !== "other";
    const okQ = !q || [a.name, a.description, a.repo, a.category].some((x) => String(x || "").toLowerCase().includes(q));
    return okTab && okQ;
  });
}

function render() {
  const grid = $("#grid"), empty = $("#empty");
  if (!state) { grid.innerHTML = ""; empty.hidden = false; empty.textContent = T("جاري تحميل البرامج…"); return; }
  const ups = state.apps.filter((r) => r.status === "update");
  const c = $("#upCount"); c.hidden = !ups.length; c.textContent = ups.length;
  $("#otherTab").hidden = !state.showOther || !state.apps.some((r) => r.status === "other");
  $("#updAll").hidden = !(ups.length >= 2 || (tab === "updates" && ups.length));
  $("#updAllText").textContent = settings.lang === "en" ? `${ups.length} programs need an update` : `${ups.length} برنامج يحتاج تحديث`;
  const n = $("#notice"); n.hidden = !state.offline; n.textContent = T("معروض من آخر نسخة محفوظة");
  renderSelf();

  const list = filtered();
  empty.hidden = list.length > 0;
  empty.textContent = tab === "updates" && !query ? T("كل برامجك محدّثة ✓") : T("ماكو برامج هنا");
  grid.innerHTML = list.map((r) => {
    const a = r.app, t = tasks[a.repo];
    const meta = r.status === "other"
      ? `${T("متوفر لـ")}: ${plats(a.platforms)}`
      : [a.versionName || a.version, size(a.size), r.status === "update" && r.installedVersion ? (settings.lang === "en" ? "installed " : "مثبّت ") + r.installedVersion : ""].filter(Boolean).join("  •  ");
    return `<article class="card" data-repo="${esc(a.repo)}">
      <div class="row1">${iconHTML(a)}
        <div class="nm"><b>${esc(a.name)}</b><p>${esc(a.description || a.about || "")}</p><div class="meta">${esc(meta)}</div></div>
        <button class="${btnClass(r)}" data-act="${esc(a.repo)}" ${r.status === "self" || t?.phase === "installing" || t?.phase === "uninstalling" ? "disabled" : ""}>${label(r, t)}</button>
      </div>${barHTML(t)}${t ? `<div class="status ${t.phase === "failed" ? "bad" : ""}">${esc(statusLine(t))}</div>` : ""}</article>`;
  }).join("");
  if (current) renderPage();
}

function renderSelf() {
  const s = state?.self?.update || {};
  const b = $("#selfBanner");
  b.hidden = !(s.state === "ready" || s.state === "downloading");
  $("#selfBtn").hidden = s.state !== "ready";
  $("#selfText").textContent = s.state === "ready"
    ? (settings.lang === "en" ? `Version ${s.version} is ready` : `الإصدار ${s.version} جاهز`)
    : (settings.lang === "en" ? `Downloading version ${s.version || ""}… ${s.progress || 0}%` : `جاري تنزيل الإصدار ${s.version || ""}… ${s.progress || 0}%`);
}

/* ---------- actions ---------- */
async function act(repo) {
  const r = state.apps.find((x) => x.app.repo === repo);
  if (!r) return;
  const t = tasks[repo];
  if (t?.phase === "downloading") return api.cancel(repo);
  if (t?.phase === "installing" || t?.phase === "uninstalling") return;
  if (r.status === "install" || r.status === "update") return api.install(repo);
  if (r.status === "open") { const ok = await api.open(repo); if (!ok) toast(settings.lang === "en" ? "Couldn't open this program" : "ما گدرت أفتح البرنامج"); return; }
  if (r.status === "other") {
    const f = (r.app.deviceFiles || [])[0];
    if (!f || (r.app.deviceFiles || []).length > 1) return openPage(repo);
    return downloadFile(repo, f.url);
  }
}

async function downloadFile(repo, url) {
  const res = await api.downloadFile(repo, url);
  if (res && res.ok) toast(settings.lang === "en" ? "Downloaded — move it to your device by cable or Bluetooth" : "تم التنزيل ✓ — انقله لجهازك بالكيبل أو البلوتوث");
}

async function checkNow() {
  const b = $("#checkBtn");
  if (b.disabled) return;
  b.disabled = true;
  b.querySelector("span").textContent = T("جاري البحث عن تحديثات…");
  try {
    const r = await api.checkLive();
    if (r.failed) toast(T("ماكو اتصال بالإنترنت"));
    else if (!r.updates) toast(T("ماكو تحديثات جديدة"));
    else { toast(settings.lang === "en" ? `${r.updates} updates found` : `لكيت ${r.updates} تحديث`); setTab("updates"); }
  } finally {
    b.disabled = false;
    b.querySelector("span").textContent = T("البحث عن تحديثات للتطبيقات");
  }
}

function setTab(t) {
  tab = t;
  $$("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
  render();
}

/* ---------- program page ---------- */
function openPage(repo) { current = repo; $("#page").hidden = false; $("#page").scrollTop = 0; renderPage(); }
function closePage() { current = null; $("#page").hidden = true; }
function renderPage() {
  const r = state && state.apps.find((x) => x.app.repo === current);
  if (!r) return closePage();
  const a = r.app, t = tasks[a.repo];
  $("#pIcon").innerHTML = iconHTML(a);
  $("#pName").textContent = a.name;
  $("#pSub").textContent = [a.category, r.status === "other" ? plats(a.platforms) : a.versionName || a.version, size(a.size)].filter(Boolean).join("  •  ");
  $("#pDesc").textContent = a.description || "";
  const btn = $("#pAction");
  const devFiles = a.deviceFiles || [];
  btn.hidden = r.status === "other" && devFiles.length > 0;
  btn.textContent = r.status === "other" ? T("فتح في موقع IBRA PROGRAM") : label(r, t);
  btn.className = btnClass(r) + " big";
  btn.disabled = r.status === "self" || t?.phase === "installing" || t?.phase === "uninstalling";
  btn.onclick = () => (r.status === "other" ? api.external(state.site) : act(a.repo));
  $("#pUninstall").hidden = !(["open", "update"].includes(r.status) && (!t || t.phase === "failed"));
  $("#pUninstall").onclick = () => api.uninstall(a.repo);
  const bar = $("#pBar");
  if (t && t.phase !== "failed") { bar.hidden = false; const busy = t.phase === "installing" || t.phase === "uninstalling"; bar.classList.toggle("ind", busy); bar.querySelector("i").style.width = busy ? "" : (t.progress || 0) + "%"; }
  else bar.hidden = true;
  const st = $("#pStatus"); st.hidden = !t; st.textContent = statusLine(t); st.className = "status" + (t?.phase === "failed" ? " bad" : "");

  $("#pFilesBox").hidden = !devFiles.length;
  const platName = (p) => (settings.lang === "en" ? PLAT_EN : PLAT)[p] || p;
  $("#pFiles").innerHTML = devFiles.map((f) => {
    const ft = tasks[a.repo + "::" + f.name];
    const btnTxt = ft?.phase === "downloading" ? T("إلغاء") : ft?.phase === "done" ? T("إظهار بالمجلد") : T("تحميل");
    return `<div class="file"><div class="fi"><b><span class="plat">${esc(platName(f.platform))}</span>${esc(f.name)}</b>
      <small>${esc([f.version, size(f.size)].filter(Boolean).join("  •  "))}${ft?.phase === "done" ? "  •  " + T("تم التنزيل") + " ✓" : ""}${ft?.phase === "failed" ? "  •  " + esc(ft.message || "") : ""}</small>
      ${ft?.phase === "downloading" ? `<div class="bar"><i style="width:${ft.progress || 0}%"></i></div>` : ""}</div>
      <button class="btn ${ft?.phase === "done" ? "tonal" : ""}" data-file="${esc(f.url)}">${btnTxt}</button></div>`;
  }).join("");

  const shots = a.screenshots || [];
  $("#pShotsT").hidden = !shots.length;
  $("#pShots").innerHTML = shots.map((u, i) => `<img src="${esc(u)}" data-shot="${i}" alt="">`).join("");
  $("#pAbout").textContent = a.about || a.description || T("لا يوجد شرح بعد.");
  $("#pNewsT").hidden = !a.releaseNotes;
  $("#pNews").hidden = !a.releaseNotes;
  $("#pNews").textContent = a.releaseNotes || "";
  const f = (a.files || [])[0];
  const info = [
    [T("الإصدار"), a.versionName || a.version],
    [T("الحجم"), size(a.size)],
    [T("تاريخ النشر"), a.releasedAt ? fmtDate(a.releasedAt) : ""],
    [T("المثبت عندك"), r.installedVersion || ""],
    [T("متوفر لـ"), plats(a.platforms)],
  ].filter(([, v]) => v);
  $("#pInfo").innerHTML = info.map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`).join("");
}

function openViewer(i) {
  const a = state.apps.find((x) => x.app.repo === current)?.app;
  viewer = { list: a?.screenshots || [], i };
  if (!viewer.list.length) return;
  $("#viewerImg").src = viewer.list[i];
  $("#viewer").hidden = false;
}
function stepViewer(d) { if (!viewer.list.length) return; viewer.i = (viewer.i + d + viewer.list.length) % viewer.list.length; $("#viewerImg").src = viewer.list[viewer.i]; }

/* ---------- settings & theme ---------- */
function applyTheme() {
  const dark = settings.theme === "dark" || (settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}
async function openSettings() {
  const d = $("#setDlg");
  $("#sAuto").checked = !!settings.autoUpdate;
  $("#sNotify").checked = !!settings.notify;
  $("#sBg").checked = !!settings.runInBackground;
  $("#sStart").checked = !!settings.startWithWindows;
  $("#sTheme").value = settings.theme || "system";
  $("#sLang").value = settings.lang || "ar";
  d.showModal();
}
async function saveSetting(patch) {
  settings = { ...settings, ...(await api.setSettings(patch)) };
  if ("theme" in patch) applyTheme();
  if ("lang" in patch) location.reload();
}

/* ---------- wire up ---------- */
$("#tabs").onclick = (e) => { const b = e.target.closest("button[data-tab]"); if (b) setTab(b.dataset.tab); };
$("#q").oninput = (e) => { query = e.target.value.trim(); render(); };
$("#q").onkeydown = (e) => { if (e.key === "Escape") { e.target.value = ""; query = ""; e.target.blur(); render(); } };
$("#grid").onclick = (e) => {
  const b = e.target.closest("[data-act]");
  if (b) { e.stopPropagation(); act(b.dataset.act); return; }
  const c = e.target.closest(".card");
  if (c) openPage(c.dataset.repo);
};
$("#checkBtn").onclick = checkNow;
$("#setBtn").onclick = openSettings;
$("#aboutBtn").onclick = async () => { $("#aVer").textContent = (settings.lang === "en" ? "Version " : "الإصدار ") + (settings.version || ""); $("#aboutDlg").showModal(); };
$("#aClose").onclick = () => $("#aboutDlg").close();
$("#sClose").onclick = () => $("#setDlg").close();
$$("[data-url]").forEach((b) => (b.onclick = () => api.external(b.dataset.url)));
$("#sAuto").onchange = (e) => saveSetting({ autoUpdate: e.target.checked });
$("#sNotify").onchange = (e) => saveSetting({ notify: e.target.checked });
$("#sBg").onchange = (e) => saveSetting({ runInBackground: e.target.checked });
$("#sStart").onchange = (e) => saveSetting({ startWithWindows: e.target.checked });
$("#sTheme").onchange = (e) => saveSetting({ theme: e.target.value });
$("#sLang").onchange = (e) => saveSetting({ lang: e.target.value });
$("#backBtn").onclick = closePage;
$("#pFiles").onclick = (e) => {
  const b = e.target.closest("[data-file]"); if (!b || !current) return;
  const a = state.apps.find((x) => x.app.repo === current)?.app; if (!a) return;
  const f = (a.deviceFiles || []).find((x) => x.url === b.dataset.file); if (!f) return;
  const ft = tasks[a.repo + "::" + f.name];
  if (ft?.phase === "downloading") return api.cancel(a.repo + "::" + f.name);
  if (ft?.phase === "done") return api.showFile(ft.path);
  downloadFile(a.repo, f.url);
};
$("#pShots").onclick = (e) => { const i = e.target.closest("[data-shot]"); if (i) openViewer(+i.dataset.shot); };
$("#viewer").onclick = (e) => { if (e.target.id === "vPrev") stepViewer(settings.lang === "en" ? -1 : 1); else if (e.target.id === "vNext") stepViewer(settings.lang === "en" ? 1 : -1); else $("#viewer").hidden = true; };
$("#selfBtn").onclick = () => api.selfRestart();
$("#updAllBtn").onclick = () => api.installMany(state.apps.filter((r) => r.status === "update").map((r) => r.app.repo));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (!$("#viewer").hidden) $("#viewer").hidden = true; else if (current) closePage(); }
  if (!$("#viewer").hidden && (e.key === "ArrowLeft" || e.key === "ArrowRight")) stepViewer(e.key === "ArrowLeft" ? 1 : -1);
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
// pictures that fail to load are removed (the letter behind the icon shows instead)
document.addEventListener("error", (e) => { if (e.target && e.target.tagName === "IMG" && e.target.id !== "viewerImg") e.target.remove(); }, true);

api.onState((s) => { if (s) { state = s; render(); } });
api.onTasks((t) => { tasks = t || {}; render(); });
api.onSelfUpdate((u) => { if (state) { state.self.update = u; renderSelf(); } });
api.onNavigate((t) => { closePage(); setTab(t); });
api.onCheckNow(() => checkNow());

(async () => {
  settings = await api.getSettings();
  applyTheme();
  translateStatic();
  tasks = await api.tasks();
  const s = await api.load();
  if (s) state = s;
  render();
  try { const r = await api.refresh(); if (r) { state = r; render(); } } catch {}
})();
