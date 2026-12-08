"use strict";
const { contextBridge, ipcRenderer } = require("electron");

const on = (ch) => (fn) => { const h = (_e, d) => fn(d); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

contextBridge.exposeInMainWorld("ibra", {
  load: () => ipcRenderer.invoke("load"),
  refresh: () => ipcRenderer.invoke("refresh"),
  checkLive: () => ipcRenderer.invoke("check-live"),
  install: (repo) => ipcRenderer.invoke("install", repo),
  installMany: (repos) => ipcRenderer.invoke("install-many", repos),
  cancel: (repo) => ipcRenderer.invoke("cancel", repo),
  downloadFile: (repo, url) => ipcRenderer.invoke("download-file", repo, url),
  showFile: (p) => ipcRenderer.invoke("show-file", p),
  open: (repo) => ipcRenderer.invoke("open", repo),
  uninstall: (repo) => ipcRenderer.invoke("uninstall", repo),
  tasks: () => ipcRenderer.invoke("tasks"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (p) => ipcRenderer.invoke("settings:set", p),
  external: (url) => ipcRenderer.invoke("external", url),
  selfRestart: () => ipcRenderer.invoke("self-restart"),
  onState: on("state"),
  onTasks: on("tasks"),
  onSelfUpdate: on("self-update"),
  onNavigate: on("navigate"),
  onCheckNow: on("check-now"),
});
