const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("minecraft-launcher-core");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);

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

// Find an installed Java runtime compatible with the selected Minecraft release.
function requiredJavaMajor(version) {
  const parts = version.split(".").map(Number);
  const minor = parts[1] || 0;
  const patch = parts[2] || 0;

  if (parts[0] >= 26) return 25;
  if (parts[0] > 1) return 25;
  if (minor >= 20 && (minor > 20 || patch >= 5)) return 21;
  if (minor >= 18) return 17;
  if (minor === 17) return 16;
  return 8;
}

async function findCompatibleJava(version) {
  const required = requiredJavaMajor(version);
  let paths;

  try {
    const result = await execFileAsync("where.exe", ["java"]);
    paths = [...new Set(result.stdout.split(/\\r?\\n/).map(p => p.trim()).filter(Boolean))];
  } catch {
    throw new Error("Java " + required + " or newer is required. Java was not found on this PC.");
  }

  for (const javaPath of paths) {
    try {
      const result = await execFileAsync(javaPath, ["-version"]);
      const output = (result.stderr || "") + (result.stdout || "");
      const match = output.match(/version "(?:1\\.)?(\\d+)/i) || output.match(/openjdk (\\d+)/i);
      if (match && Number(match[1]) >= required) return javaPath;
    } catch {
      // Try the next Java installation found on PATH.
    }
  }

  throw new Error("Minecraft " + version + " requires Java " + required + " or newer. No compatible Java installation was found.");
}

// Minecraft-compatible UUID for a username-only offline profile.
function offlineUUID(username) {
  const hash = crypto
    .createHash("md5")
    .update("OfflinePlayer:" + username, "utf8")
    .digest();

  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;

  const hex = hash.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32)
  ].join("-");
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
    return { success: false, error: error.message };
  }
});

ipcMain.handle("save-local-account", async (event, username) => {
  if (typeof username !== "string" ||
      !/^[A-Za-z0-9_]{3,16}$/.test(username)) {
    return {
      success: false,
      error: "Username must be 3-16 characters (letters, numbers, underscore)."
    };
  }

  return { success: true, username };
});

ipcMain.handle("launch-minecraft", async (event, data) => {
  try {
    const username = String(data?.username || "").trim();
    const version = String(data?.version || "").trim();

    if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
      throw new Error("Please save a valid local username first.");
    }

    if (!/^\d+\.\d+(?:\.\d+)?$/.test(version)) {
      throw new Error("Please select a valid Minecraft release.");
    }

    const launcher = new Client();

    launcher.on("debug", message => {
      console.log("[Vanished Debug]", message);
    });

    launcher.on("progress", progress => {
      event.sender.send("minecraft-launch-status", {
        type: "progress",
        message: "Downloading Minecraft files..."
      });
      console.log("[Vanished Progress]", progress);
    });

    launcher.on("data", data => {
      console.log("[Minecraft]", data.toString());
    });

    launcher.on("close", code => {
      event.sender.send("minecraft-launch-status", {
        type: "close",
        message: "Minecraft closed (exit code " + code + ")."
      });
    });

    launcher.on("error", error => {
      console.error("[Minecraft Error]", error);
      event.sender.send("minecraft-launch-status", {
        type: "error",
        message: error.message || "Minecraft encountered an error."
      });
    });

    const javaPath = await findCompatibleJava(version);

    const options = {
      javaPath,
      authorization: {
        access_token: "",
        client_token: crypto.randomUUID(),
        uuid: offlineUUID(username),
        name: username,
        user_properties: "{}",
        meta: { type: "mojang" }
      },
      root: path.join(app.getPath("userData"), "minecraft"),
      version: {
        number: version,
        type: "release"
      },
      memory: {
        min: "1G",
        max: "3G"
      }
    };

    event.sender.send("minecraft-launch-status", {
      type: "progress",
      message: "Preparing Minecraft " + version + "..."
    });

    await launcher.launch(options);

    return {
      success: true,
      message: "Minecraft is starting in its own window."
    };
  } catch (error) {
    console.error("[Vanished Launch Failed]", error);
    return {
      success: false,
      error: error.message || "Minecraft could not start."
    };
  }
});

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
