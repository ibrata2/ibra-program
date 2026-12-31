"use strict";
const test = require("node:test");
const assert = require("node:assert");
const c = require("../src/lib/core");

test("versions", () => {
  assert.strictEqual(c.compareVersions("v1.0.9", "1.0.10"), -1);
  assert.strictEqual(c.compareVersions("2.0", "2.0.0"), 0);
  assert.strictEqual(c.compareVersions("1.18.1", "v1.18.0"), 1);
  assert.strictEqual(c.compareVersions("", "1.0"), null);
});

test("uninstall list and matching", () => {
  const json = JSON.stringify([
    { DisplayName: "IBRA VPN 4.1.0", DisplayVersion: "4.1.0", DisplayIcon: '"C:\\Users\\a\\IBRA VPN\\IBRA VPN.exe",0', UninstallString: '"C:\\x\\Uninstall IBRA VPN.exe" /currentuser' },
    { DisplayName: "Microsoft Edge", SystemComponent: 1 },
    { DisplayName: "ابرا جامعي", DisplayVersion: "1.0.0" },
  ]);
  const list = c.mapUninstallEntries(json);
  assert.strictEqual(list.length, 2);
  assert.ok(list[0].icon.endsWith("IBRA VPN.exe"));
  const app = { repo: "IBRA-VPN", name: "IBRA VPN", kind: "windows", versionName: "4.2.0" };
  const m = c.matchInstalled(app, list);
  assert.ok(m);
  assert.strictEqual(c.statusOf(app, m), "update");
  assert.strictEqual(c.matchInstalled({ repo: "ibra-lens", name: "IBRA LENS" }, list), null);
  assert.ok(c.matchInstalled({ repo: "ibra-jamii", name: "ابرا جامعي" }, list));
  assert.strictEqual(c.mapUninstallEntries('{"DisplayName":"One"}').length, 1);
});

test("installer engines", () => {
  assert.strictEqual(c.installerKind(Buffer.from("xx Nullsoft.NSIS.exehead yy")), "nsis");
  assert.strictEqual(c.installerKind(Buffer.from("Inno Setup Setup Data")), "inno");
  assert.strictEqual(c.installerKind(Buffer.from("plain app")), null);
  assert.deepStrictEqual(c.silentArgs("nsis"), ["/S"]);
});

test("file choice and types", () => {
  assert.strictEqual(c.winType("IBRA-Setup-1.0.exe"), "installer");
  assert.strictEqual(c.winType("app.exe.blockmap"), null);
  assert.strictEqual(c.winType("android.apk"), null);
  const f = c.pickFile([{ name: "a.zip", type: "zip" }, { name: "a-setup.exe", type: "installer" }]);
  assert.strictEqual(f.type, "installer");
});

test("control panel", () => {
  const cat = { apps: [{ repo: "a", kind: "windows", name: "A" }, { repo: "b", kind: "other", name: "B" }, { repo: "c", kind: "windows", name: "C" }] };
  const r = c.applyControl(cat, { updatedAt: "x", showOther: false, autoPublish: false,
    apps: { a: { visible: true, order: 2 }, b: { visible: true }, c: { visible: true, featured: true, name: "سي" } } });
  assert.deepStrictEqual(r.apps.map((x) => x.repo), ["c", "a"]);
  assert.strictEqual(r.apps[0].name, "سي");
  assert.strictEqual(r.all.length, 3);
  assert.strictEqual(c.applyControl(cat, { apps: {} }).apps.length, 3);
});

test("uninstall commands", () => {
  const sc = c.splitCommand('"C:\\Users\\a\\AppData\\Local\\Programs\\IBRA ZOMBIE\\Uninstall IBRA ZOMBIE.exe" /currentuser');
  assert.strictEqual(sc.file, "C:\\Users\\a\\AppData\\Local\\Programs\\IBRA ZOMBIE\\Uninstall IBRA ZOMBIE.exe");
  assert.deepStrictEqual(sc.args, ["/currentuser"]);
  const nsis = c.uninstallPlan({ uninstall: '"C:\\p q\\Uninstall IBRA ZOMBIE.exe" /currentuser' }, null);
  assert.deepStrictEqual(nsis.args, ["/currentuser", "/S"]);
  const inno = c.uninstallPlan({ uninstall: '"C:\\Program Files\\Game\\unins000.exe"' }, null);
  assert.ok(inno.args.includes("/VERYSILENT"));
  const msi = c.uninstallPlan({ uninstall: "MsiExec.exe /I{12345678-1234-1234-1234-123456789ABC}" }, null);
  assert.deepStrictEqual(msi.args, ["/x", "{12345678-1234-1234-1234-123456789ABC}", "/passive", "/norestart"]);
  const q = c.uninstallPlan({ uninstall: "x", quietUninstall: '"C:\\a\\u.exe" /S /currentuser' }, null);
  assert.deepStrictEqual(q.args, ["/S", "/currentuser"]);
  const plain = c.splitCommand("C:\\Games\\My Game\\uninstall.exe /x");
  assert.strictEqual(plain.file, "C:\\Games\\My Game\\uninstall.exe");
  assert.deepStrictEqual(c.silentArgs("nsis", "C:\\Program Files\\IBRA X"), ["/S", "/allusers"]);
  assert.deepStrictEqual(c.silentArgs("nsis", "C:\\Users\\a\\AppData"), ["/S"]);
});

test("matching by product name, exe and folder", () => {
  assert.strictEqual(c.aliasFromFile("IBRA-Download-Manager-Setup-1.0.117.exe"), "IBRA Download Manager");
  assert.strictEqual(c.aliasFromFile("iBRA.PLAYER.Setup.1.0.10.exe"), "iBRA PLAYER");
  assert.strictEqual(c.aliasFromFile("IBMC-Setup-x64.exe"), "IBMC");
  assert.strictEqual(c.aliasFromFile("IBRA_DRIVE_Setup_2.8.1.exe"), "IBRA DRIVE");
  const installed = c.mapUninstallEntries(JSON.stringify([
    { DisplayName: "IBMC 2.0.58", DisplayVersion: "2.0.58" },
    { DisplayName: "IBRA Download Manager 1.0.116", DisplayVersion: "1.0.116" },
    { DisplayName: "IBDM Pro", DisplayVersion: "1.0.12" },
    { DisplayName: "لعبة", DisplayVersion: "1.0", DisplayIcon: "C:\\Users\\a\\AppData\\Local\\Programs\\ibra-penguins\\IBRA PENGUINS.exe" },
    { DisplayName: "IBRA HUMAN", DisplayVersion: "2.0.0" },
    { DisplayName: "Google Drive", DisplayVersion: "90" },
  ]));
  const apps = [
    { repo: "ibra-adawat", kind: "windows", name: "IBRA ADAWAT", files: [{ name: "IBMC-Setup-x64.exe" }] },
    { repo: "ibdm-pro", kind: "windows", name: "IBDM PRO", files: [{ name: "IBRA-Download-Manager-Setup-1.0.117.exe" }] },
    { repo: "ibdm-pro-plus", kind: "windows", name: "IBDM PRO PLUS", files: [{ name: "IBDM-Pro-Setup.exe" }] },
    { repo: "ibra-penguins", kind: "windows", name: "IBRA PENGUINS", files: [{ name: "IBRA-PENGUINS-Setup-1.1.1.exe" }] },
    { repo: "ibra-humanvsAI", kind: "windows", name: "IBRA HUMANVSAI", files: [{ name: "IBRA-HUMAN-Setup-2.0.0.exe" }] },
    { repo: "ibra-drive", kind: "windows", name: "IBRA DRIVE", files: [{ name: "IBRA_DRIVE_Setup_2.8.1.exe" }] },
  ];
  const m = c.assignInstalled(apps, installed);
  assert.strictEqual(m.get("ibra-adawat").name, "IBMC 2.0.58");
  assert.strictEqual(m.get("ibdm-pro").name, "IBRA Download Manager 1.0.116");
  assert.strictEqual(m.get("ibdm-pro-plus").name, "IBDM Pro");
  assert.strictEqual(m.get("ibra-penguins").version, "1.0");
  assert.strictEqual(m.get("ibra-humanvsAI").name, "IBRA HUMAN");
  assert.strictEqual(m.get("ibra-drive"), undefined); // not "Google Drive"
});

test("updates when the program keeps an old number inside", () => {
  const app = { kind: "windows", version: "v1.0.12", versionName: "1.0.12", releasedAt: "2026-12-20T10:00:00Z" };
  // installed by the store at 1.0.10, Windows still shows 1.0.0
  assert.strictEqual(c.statusOf(app, { version: "1.0.0" }, { tag: "1.0.10", display: "1.0.0" }), "update");
  assert.strictEqual(c.statusOf(app, { version: "1.0.0" }, { tag: "1.0.12", display: "1.0.0" }), "open");
  // no record: installed number is higher than the tag, but release is newer than the install date
  assert.strictEqual(c.statusOf(app, { version: "2.0.0", installDate: "20261101" }), "update");
  assert.strictEqual(c.statusOf(app, { version: "2.0.0", installDate: "20261221" }), "open");
  // unknown installed number
  assert.strictEqual(c.statusOf(app, { version: "", installDate: "20261101" }), "update");
  assert.strictEqual(c.statusOf(app, { version: "1.0.11" }), "update");
});
