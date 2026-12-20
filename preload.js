const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vanished", {
  getMinecraftVersions: () =>
    ipcRenderer.invoke("get-minecraft-versions"),

  saveLocalAccount: (username) =>
    ipcRenderer.invoke("save-local-account", username),

  launchMinecraft: (data) =>
    ipcRenderer.invoke("launch-minecraft", data),

  microsoftLogin: () => ipcRenderer.invoke("microsoft-login"),

  getMicrosoftAccountStatus: () => ipcRenderer.invoke("get-microsoft-account-status"),

  signOut: () => ipcRenderer.invoke("sign-out"),

  onMicrosoftDeviceCode: (callback) => {
    const listener = (_event, details) => callback(details);
    ipcRenderer.on("microsoft-device-code", listener);
    return () => ipcRenderer.removeListener("microsoft-device-code", listener);
  },

  onMinecraftLaunchStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("minecraft-launch-status", listener);
    return () => ipcRenderer.removeListener("minecraft-launch-status", listener);
  }
});
