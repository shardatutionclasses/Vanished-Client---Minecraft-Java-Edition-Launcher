
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vanished", {
  getMinecraftVersions: () =>
    ipcRenderer.invoke("get-minecraft-versions")
});
