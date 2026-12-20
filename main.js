
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");

function createWindow() {
  const win = new BrowserWindow({
    width: 1250,
    height: 800,
    minWidth: 950,
    minHeight: 650,
    title: "Vanished Client",
    backgroundColor: "#0b0812",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.loadFile("index.html");
}

ipcMain.handle("get-minecraft-versions", async () => {
  try {
    const response = await fetch(
      "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
    );

    if (!response.ok) {
      throw new Error("Could not connect to Minecraft servers");
    }

    const manifest = await response.json();

    const versions = manifest.versions.filter(version => {
      if (version.type !== "release") return false;

      const match = version.id.match(/^(\d+)\.(\d+)(?:\.(\d+))?$/);

      if (!match) return false;

      const major = Number(match[1]);
      const minor = Number(match[2]);

      return major > 1 || (major === 1 && minor >= 16);
    });

    return {
      success: true,
      versions: versions.map(version => ({
        id: version.id,
        type: version.type
      }))
    };

  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
});

app.whenReady().then(() => {
  createWindow();
});
ipcMain.handle("save-local-account", async (event, username) => {
  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
    return {
      success: false,
      error: "Username must be 3-16 characters (letters, numbers, underscore)."
    };
  }

  return {
    success: true,
    username
  };
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
