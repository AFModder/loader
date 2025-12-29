const { contextBridge, ipcRenderer } = require("electron");

// Keep this file CommonJS: Electron preload execution is most reliable with CJS.
contextBridge.exposeInMainWorld("afLoader", {
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    set: (patch) => ipcRenderer.invoke("settings:set", patch),
  },
  game: {
    autoDetectGamePath: () => ipcRenderer.invoke("game:autoDetectGamePath"),
    pickGamePath: () => ipcRenderer.invoke("game:pickGamePath"),
    validateGamePath: (gamePath) => ipcRenderer.invoke("game:validateGamePath", gamePath),
  },
  ue4ss: {
    status: () => ipcRenderer.invoke("ue4ss:status"),
    install: (opts) => ipcRenderer.invoke("ue4ss:install", opts),
    uninstall: () => ipcRenderer.invoke("ue4ss:uninstall"),
  },
  mods: {
    listAvailable: () => ipcRenderer.invoke("mods:listAvailable"),
    refreshAvailable: () => ipcRenderer.invoke("mods:refreshAvailable"),
    readme: (folderName) => ipcRenderer.invoke("mods:readme", folderName),
    listInstalled: () => ipcRenderer.invoke("mods:listInstalled"),
    install: (folderName) => ipcRenderer.invoke("mods:install", folderName),
    uninstall: (folderName) => ipcRenderer.invoke("mods:uninstall", folderName),
    setEnabled: (folderName, enabled) => ipcRenderer.invoke("mods:setEnabled", folderName, enabled),
  },
});

