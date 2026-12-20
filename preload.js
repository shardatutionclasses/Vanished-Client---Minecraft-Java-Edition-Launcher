const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vanished", {
  getMinecraftVersions: () =>
    ipcRenderer.invoke("get-minecraft-versions"),

  saveLocalAccount: (username) =>
    ipcRenderer.invoke("save-local-account", username)
});
