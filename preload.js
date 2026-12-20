const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vanished", {
  getMinecraftVersions: () =>
    ipcRenderer.invoke("get-minecraft-versions"),

  saveLocalAccount: (username) =>
    ipcRenderer.invoke("save-local-account", username),

  launchMinecraft: (data) =>
    ipcRenderer.invoke("launch-minecraft", data),

  onMinecraftLaunchStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("minecraft-launch-status", listener);
    return () => ipcRenderer.removeListener("minecraft-launch-status", listener);
  }
});
