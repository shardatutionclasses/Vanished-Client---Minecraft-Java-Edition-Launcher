const { app, BrowserWindow, ipcMain, safeStorage, dialog } = require("electron");
const path = require("path");
const fs = require("fs/promises");
const crypto = require("crypto");
const { Client } = require("minecraft-launcher-core");
const { execFile } = require("child_process");
const { promisify } = require("util");
const { PublicClientApplication } = require("@azure/msal-node");

const MICROSOFT_CLIENT_ID = "02adf6e5-1ade-4a30-b9fc-6d4eca5f694b";
let microsoftAuth = null;
const microsoftCachePath = path.join(app.getPath("userData"), "microsoft-auth-cache.bin");

function createMicrosoftAuth() {
  const cachePlugin = {
    beforeCacheAccess: async (context) => {
      try {
        const encrypted = await fs.readFile(microsoftCachePath);
        if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable.");
        context.tokenCache.deserialize(safeStorage.decryptString(encrypted));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    },
    afterCacheAccess: async (context) => {
      if (!context.cacheHasChanged) return;
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable; Microsoft login cache was not saved.");
      const encrypted = safeStorage.encryptString(context.tokenCache.serialize());
      await fs.mkdir(path.dirname(microsoftCachePath), { recursive: true });
      const temporary = microsoftCachePath + ".tmp";
      await fs.writeFile(temporary, encrypted, { mode: 0o600 });
      await fs.rename(temporary, microsoftCachePath);
    }
  };
  return new PublicClientApplication({
    auth: { clientId: MICROSOFT_CLIENT_ID, authority: "https://login.microsoftonline.com/common" },
    cache: { cachePlugin }
  });
}
let minecraftSession = null;
let microsoftRestorePromise = Promise.resolve();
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

// Download and verify Mojang's official Java runtime for the selected Minecraft version.
async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Download failed (" + response.status + "): " + url);
  return response.json();
}

function javaRequirement(version, versionInfo) {
  if (versionInfo.javaVersion?.component && versionInfo.javaVersion?.majorVersion) {
    return {
      component: versionInfo.javaVersion.component,
      major: Number(versionInfo.javaVersion.majorVersion)
    };
  }

  const match = version.match(/^1\.(\d+)(?:\.(\d+))?$/);
  if (!match) throw new Error("Minecraft metadata did not specify the required Java runtime.");

  const minor = Number(match[1]);
  const patch = Number(match[2] || 0);

  if (minor <= 16) return { component: "jre-legacy", major: 8 };
  if (minor === 17) return { component: "java-runtime-alpha", major: 16 };
  if (minor <= 19) return { component: "java-runtime-beta", major: 17 };
  if (minor === 20 && patch <= 4) return { component: "java-runtime-gamma", major: 17 };
  return { component: "java-runtime-delta", major: 21 };
}

function safeRuntimePath(root, relativeName) {
  const destination = path.resolve(root, relativeName);
  if (destination !== root && !destination.startsWith(root + path.sep)) {
    throw new Error("Invalid path in Mojang runtime manifest.");
  }
  return destination;
}

async function installMojangRuntime(component, platform, event) {
  const runtimeIndexUrl = "https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";
  const runtimeIndex = await fetchJson(runtimeIndexUrl);
  const builds = runtimeIndex[platform]?.[component];

  if (!Array.isArray(builds) || builds.length === 0) {
    throw new Error("Mojang has no Java runtime for " + component + " on " + platform + ".");
  }

  const selectedBuild = builds[0];
  const runtimeManifest = await fetchJson(selectedBuild.manifest.url);
  const runtimeName = String(selectedBuild.version?.name || "current").replace(/[^A-Za-z0-9._-]/g, "_");
  const runtimeRoot = path.join(app.getPath("userData"), "runtimes", component, platform, runtimeName);
  const javaExecutable = path.join(runtimeRoot, "bin", "java.exe");
  const completionMarker = path.join(runtimeRoot, ".vanished-runtime-ready");

  try {
    await fs.access(javaExecutable);
    await fs.access(completionMarker);
    return javaExecutable;
  } catch {
    // Install or repair an incomplete runtime.
  }

  await fs.mkdir(runtimeRoot, { recursive: true });
  const entries = Object.entries(runtimeManifest.files || {});
  const regularFiles = entries.filter(([, item]) => item.type === "file");
  const links = entries.filter(([, item]) => item.type === "link");
  let completed = 0;

  for (const [name, item] of entries) {
    if (item.type === "directory") {
      await fs.mkdir(safeRuntimePath(runtimeRoot, name), { recursive: true });
    }
  }

  for (const [name, item] of regularFiles) {
    const raw = item.downloads?.raw;
    if (!raw?.url) throw new Error("A Java runtime file is missing its official download URL.");

    const destination = safeRuntimePath(runtimeRoot, name);
    await fs.mkdir(path.dirname(destination), { recursive: true });

    let existingIsValid = false;
    if (raw.sha1) {
      try {
        const existing = await fs.readFile(destination);
        existingIsValid = crypto.createHash("sha1").update(existing).digest("hex") === raw.sha1;
      } catch {
        existingIsValid = false;
      }
    }

    if (!existingIsValid) {
      const response = await fetch(raw.url);
      if (!response.ok) throw new Error("Could not download Java runtime file: " + name);
      const bytes = Buffer.from(await response.arrayBuffer());

      if (raw.sha1) {
        const actualHash = crypto.createHash("sha1").update(bytes).digest("hex");
        if (actualHash !== raw.sha1) throw new Error("Java runtime file failed SHA-1 verification: " + name);
      }

      const temporaryPath = destination + ".vanished-download";
      await fs.writeFile(temporaryPath, bytes);
      await fs.rename(temporaryPath, destination);
    }

    completed++;
    if (event?.sender && !event.sender.isDestroyed()) {
      event.sender.send("minecraft-launch-status", {
        type: "progress",
        message: "Installing Java runtime... " + completed + "/" + regularFiles.length
      });
    }
  }

  for (const [name, item] of links) {
    const destination = safeRuntimePath(runtimeRoot, name);
    const target = safeRuntimePath(runtimeRoot, item.target || "");
    await fs.mkdir(path.dirname(destination), { recursive: true });
    try {
      const stat = await fs.stat(target);
      await fs.symlink(target, destination, stat.isDirectory() ? "junction" : "file");
    } catch {
      const stat = await fs.stat(target);
      if (stat.isDirectory()) {
        await fs.cp(target, destination, { recursive: true, force: true });
      } else {
        await fs.copyFile(target, destination);
      }
    }
  }

  await fs.access(javaExecutable);
  await fs.writeFile(completionMarker, selectedBuild.manifest.sha1 || "verified");
  return javaExecutable;
}

async function findInstalledJava(requiredMajor) {
  let paths;
  try {
    const result = await execFileAsync("where.exe", ["java"]);
    paths = [...new Set(result.stdout.split(/\r?\n/).map(p => p.trim()).filter(Boolean))];
  } catch {
    return null;
  }

  for (const javaPath of paths) {
    try {
      const result = await execFileAsync(javaPath, ["-version"]);
      const output = (result.stderr || "") + (result.stdout || "");
      const match = output.match(/version "(?:1\.)?(\d+)/i) || output.match(/openjdk (\d+)/i);
      if (match && Number(match[1]) === requiredMajor) return javaPath;
    } catch {
      // Check the next Java installation.
    }
  }
  return null;
}

async function resolveJavaRuntime(version, event) {
  const versionManifest = await fetchJson("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json");
  const versionEntry = versionManifest.versions.find(item => item.id === version);
  if (!versionEntry) throw new Error("This Minecraft version is not in Mojang's official version list.");

  const versionInfo = await fetchJson(versionEntry.url);
  const requirement = javaRequirement(version, versionInfo);
  const platform = process.arch === "arm64" ? "windows-arm64" : "windows-x64";

  if (event?.sender && !event.sender.isDestroyed()) {
    event.sender.send("minecraft-launch-status", {
      type: "progress",
      message: "Checking official Java " + requirement.major + " runtime..."
    });
  }

  try {
    return await installMojangRuntime(requirement.component, platform, event);
  } catch (runtimeError) {
    const installedJava = await findInstalledJava(requirement.major);
    if (installedJava) return installedJava;
    throw new Error("Could not install the official Java " + requirement.major + " runtime. " + runtimeError.message);
  }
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


async function finishMinecraftAuthentication(msalAccessToken, event = null, msalAccount = null) {
    const xboxResponse = await fetch("https://user.auth.xboxlive.com/user/authenticate", {
      method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ Properties: { AuthMethod: "RPS", SiteName: "user.auth.xboxlive.com", RpsTicket: "d=" + msalAccessToken }, RelyingParty: "http://auth.xboxlive.com", TokenType: "JWT" })
    });
    const xboxData = await xboxResponse.json();
    if (!xboxResponse.ok) throw new Error(xboxData?.XErr ? "Xbox authentication error: " + xboxData.XErr : "Xbox authentication failed.");

    const xstsResponse = await fetch("https://xsts.auth.xboxlive.com/xsts/authorize", {
      method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ Properties: { SandboxId: "RETAIL", UserTokens: [xboxData.Token] }, RelyingParty: "rp://api.minecraftservices.com/", TokenType: "JWT" })
    });
    const xstsData = await xstsResponse.json();
    if (!xstsResponse.ok) throw new Error(xstsData?.XErr ? "Xbox security error: " + xstsData.XErr : "Xbox security-token authentication failed.");

    const userHash = xstsData.DisplayClaims?.xui?.[0]?.uhs;
    if (!userHash || !xstsData.Token) throw new Error("Microsoft did not return a valid Xbox security token.");

    const minecraftResponse = await fetch("https://api.minecraftservices.com/authentication/login_with_xbox", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identityToken: "XBL3.0 x=" + userHash + ";" + xstsData.Token })
    });
    const minecraftData = await minecraftResponse.json();
    if (!minecraftResponse.ok || !minecraftData.access_token) throw new Error(minecraftData?.errorMessage || "Could not authenticate with Minecraft services.");

    const entitlementResponse = await fetch("https://api.minecraftservices.com/entitlements/mcstore", {
      headers: { Authorization: "Bearer " + minecraftData.access_token }
    });
    const entitlements = await entitlementResponse.json();
    if (!entitlementResponse.ok) {
      throw new Error("Could not verify Minecraft ownership. Please try signing in again.");
    }
    const ownsJava = Array.isArray(entitlements.items) &&
      entitlements.items.some(item => ["game_minecraft", "product_minecraft"].includes(item.name));
    if (!ownsJava) {
      throw new Error("This Microsoft account does not show a Minecraft Java license. Check that you signed into the account that owns Minecraft Java.");
    }

    const profileResponse = await fetch("https://api.minecraftservices.com/minecraft/profile", {
      headers: { Authorization: "Bearer " + minecraftData.access_token }
    });
    const profile = await profileResponse.json();
    if (!profileResponse.ok || !profile.id || !profile.name) throw new Error("This Microsoft account does not have an active Minecraft Java profile.");

    minecraftSession = {
      accessToken: minecraftData.access_token,
      uuid: profile.id,
      username: profile.name,
      xuid: xstsData.DisplayClaims?.xui?.[0]?.xid || "",
      msalAccount
    };

  if (event?.sender && !event.sender.isDestroyed()) {
    event.sender.send("minecraft-launch-status", { type: "success", message: "Signed in as " + profile.name });
  }
  return { success: true, username: profile.name, uuid: profile.id };
}

ipcMain.handle("microsoft-login", async (event) => {
  minecraftSession = null;
  try {
    event.sender.send("minecraft-launch-status", { type: "progress", message: "Connecting to Microsoft sign-in..." });
    const tokenResult = await microsoftAuth.acquireTokenByDeviceCode({
      scopes: ["XboxLive.signin", "offline_access"],
      deviceCodeCallback: (deviceCode) => {
        if (!event.sender.isDestroyed()) event.sender.send("microsoft-device-code", {
          message: deviceCode.message, userCode: deviceCode.userCode,
          verificationUri: deviceCode.verificationUri, expiresIn: deviceCode.expiresIn
        });
      }
    });

    return await finishMinecraftAuthentication(tokenResult.accessToken, event, tokenResult.account);
  } catch (error) {
    console.error("[Microsoft Login Failed]", error);
    return { success: false, error: error.message || "Microsoft sign-in failed." };
  }
});

ipcMain.handle("sign-out", async () => {
  minecraftSession = null;
  try {
    if (microsoftAuth) {
      const accounts = await microsoftAuth.getTokenCache().getAllAccounts();
      for (const account of accounts) await microsoftAuth.getTokenCache().removeAccount(account);
    }
    await fs.unlink(microsoftCachePath).catch(error => { if (error.code !== "ENOENT") throw error; });
    return { success: true };
  } catch (error) {
    return { success: false, error: "Could not clear the saved Microsoft session: " + error.message };
  }
});

ipcMain.handle("get-microsoft-account-status", async () => {
  await microsoftRestorePromise;
  return { signedIn: Boolean(minecraftSession), username: minecraftSession?.username || null };
});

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

async function downloadVerifiedFile(url, destination, expectedHashes = {}) {
  const response = await fetch(url, { headers: { "User-Agent": "VanishedClient/1.0" } });
  if (!response.ok) throw new Error("Download failed (" + response.status + "): " + url);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (expectedHashes.sha512) {
    const actual = crypto.createHash("sha512").update(buffer).digest("hex");
    if (actual.toLowerCase() !== expectedHashes.sha512.toLowerCase()) {
      throw new Error("Downloaded file failed SHA-512 verification.");
    }
  } else if (expectedHashes.sha1) {
    const actual = crypto.createHash("sha1").update(buffer).digest("hex");
    if (actual.toLowerCase() !== expectedHashes.sha1.toLowerCase()) {
      throw new Error("Downloaded file failed SHA-1 verification.");
    }
  }
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const temporary = destination + ".tmp";
  await fs.writeFile(temporary, buffer);
  await fs.rename(temporary, destination);
}

async function installFabricFpsModpack(gameRoot, minecraftVersion, javaPath, event, modpackType = "fabric-fps") {
  const status = message => {
    if (event?.sender && !event.sender.isDestroyed()) {
      event.sender.send("minecraft-launch-status", { type: "progress", message });
    }
  };

  status("Finding a compatible Fabric Loader...");
  const loaderVersions = await fetchJson(
    "https://meta.fabricmc.net/v2/versions/loader/" + encodeURIComponent(minecraftVersion)
  );
  const selectedLoader = loaderVersions.find(item => item.loader?.stable) || loaderVersions[0];
  if (!selectedLoader?.loader?.version) {
    throw new Error("Fabric does not currently support Minecraft " + minecraftVersion + ".");
  }
  const loaderVersion = selectedLoader.loader.version;
  const fabricId = "fabric-loader-" + loaderVersion + "-" + minecraftVersion;

  const installerVersions = await fetchJson("https://meta.fabricmc.net/v2/versions/installer");
  const installer = installerVersions.find(item => item.stable) || installerVersions[0];
  if (!installer?.url) throw new Error("Could not find the official Fabric installer.");

  const installerPath = path.join(app.getPath("userData"), "downloads", "fabric-installer-" + installer.version + ".jar");
  try {
    await fs.access(installerPath);
  } catch {
    status("Downloading official Fabric installer...");
    await downloadVerifiedFile(installer.url, installerPath);
  }

  await fs.mkdir(gameRoot, { recursive: true });
  const profilePath = path.join(gameRoot, "versions", fabricId, fabricId + ".json");
  try {
    await fs.access(profilePath);
  } catch {
    status("Installing Fabric Loader " + loaderVersion + "...");
    await execFileAsync(javaPath, [
      "-jar", installerPath, "client", "-dir", gameRoot,
      "-mcversion", minecraftVersion, "-loader", loaderVersion, "-noprofile"
    ], { timeout: 180000, maxBuffer: 10 * 1024 * 1024 });
    try {
      await fs.access(profilePath);
    } catch {
      throw new Error("Fabric installer finished but its version profile was not created.");
    }
  }

  const modsDirectory = path.join(gameRoot, "mods");
  await fs.mkdir(modsDirectory, { recursive: true });
  const markerPath = path.join(gameRoot, ".vanished-" + modpackType + "-modpack.json");
  try {
    const marker = JSON.parse(await fs.readFile(markerPath, "utf8"));
    const sodiumName = (marker.files || []).find(name => name.toLowerCase().startsWith("sodium") && name.toLowerCase().endsWith(".jar"));
    const offlineSkinsName = (marker.files || []).find(name => name.toLowerCase().startsWith("offlineskins") && name.toLowerCase().endsWith(".jar"));
    const clickGuiName = (marker.files || []).find(name => name.toLowerCase().startsWith("vanished-clickgui-") && name.toLowerCase().endsWith(".jar"));
    if (marker.minecraftVersion === minecraftVersion && sodiumName && offlineSkinsName && (minecraftVersion !== "26.4.1" || clickGuiName)) {
      await fs.access(path.join(modsDirectory, sodiumName));
      await fs.access(path.join(modsDirectory, offlineSkinsName));
      if (minecraftVersion === "26.4.1") await fs.access(path.join(modsDirectory, clickGuiName));
      status(modpackType === "pvp-fabric" ? "Fabric PvP Modpack is ready." : "Fabric FPS Modpack is ready.");
      return { versionId: fabricId, installed: marker.installed || [], skipped: marker.skipped || [] };
    }
  } catch {
    // Missing or outdated marker: verify and install the modpack again.
  }

  status(modpackType === "pvp-fabric" ? "Downloading compatible PvP HUD and performance mods..." : "Downloading compatible FPS mods...");
  const projects = modpackType === "pvp-fabric"
    ? ["sodium", "lithium", "ferrite-core", "immediatelyfast", "entityculling", "fabric-api", "modmenu", "keycps", "offlineskins"]
    : ["sodium", "lithium", "ferrite-core", "immediatelyfast", "entityculling", "fabric-api", "offlineskins"];
  const installed = [];
  const skipped = [];

  for (const slug of projects) {
    try {
      const endpoint = "https://api.modrinth.com/v2/project/" + slug +
        "/version?game_versions=" + encodeURIComponent(JSON.stringify([minecraftVersion])) +
        "&loaders=" + encodeURIComponent(JSON.stringify(["fabric"]));
      const versionsResponse = await fetch(endpoint, {
        headers: { "User-Agent": "VanishedClient/1.0 (https://github.com/shardatutionclasses/Vanished-Client---Minecraft-Java-Edition-Launcher)" }
      });
      if (!versionsResponse.ok) throw new Error("Modrinth returned " + versionsResponse.status);
      const versions = await versionsResponse.json();
      const compatible = versions.find(item => item.version_type === "release" && Array.isArray(item.files) && item.files.length);
      if (!compatible) {
        skipped.push(slug);
        continue;
      }
      const file = compatible.files.find(item => item.primary) || compatible.files[0];
      const safeName = path.basename(String(file.filename || ""));
      if (!safeName || safeName === "." || safeName === ".." || !safeName.toLowerCase().endsWith(".jar")) {
        skipped.push(slug);
        continue;
      }
      await downloadVerifiedFile(file.url, path.join(modsDirectory, safeName), file.hashes || {});
      installed.push(slug);
    } catch (error) {
      console.warn("[Vanished Modpack] Skipped " + slug + ":", error.message);
      skipped.push(slug);
    }
  }

  if (minecraftVersion === "26.4.1") {
    const clickGuiFile = "vanished-clickgui-1.0.0.jar";
    const clickGuiPath = path.join(modsDirectory, clickGuiFile);
    status("Installing Vanished in-game menu (Right Shift)...");
    await downloadVerifiedFile(
      "https://github.com/shardatutionclasses/Vanished-Client---Minecraft-Java-Edition-Launcher/releases/download/vanished-clickgui-26.4.1/" + clickGuiFile,
      clickGuiPath
    );
    installed.push("vanished-clickgui");
  } else {
    skipped.push("vanished-clickgui (currently supports Minecraft 26.4.1)");
  }

  if (!installed.includes("sodium")) {
    throw new Error("No compatible Sodium release was found for Minecraft " + minecraftVersion + ". Try another Minecraft version.");
  }
  const files = (await fs.readdir(modsDirectory)).filter(name => name.toLowerCase().endsWith(".jar"));
  await fs.writeFile(markerPath, JSON.stringify({
    minecraftVersion, fabricLoader: loaderVersion, installed, skipped, files
  }, null, 2), "utf8");
  status((modpackType === "pvp-fabric" ? "Fabric PvP Modpack" : "Fabric FPS Modpack") + " ready (" + installed.length + " mods installed).");
  return { versionId: fabricId, installed, skipped };
}

// Apply a small set of supported Minecraft video options before launch.
async function applyPerformancePreset(gameRoot, requestedPreset) {
  const presets = {
    fps: {
      graphics: "fast", renderDistance: "8", simulationDistance: "5",
      entityDistanceScaling: "0.5", particles: "2", clouds: "fast",
      biomeBlendRadius: "0", mipmapLevels: "0", entityShadows: "false",
      ao: "0", enableVsync: "false", maxFps: "260"
    },
    balanced: {
      graphics: "fancy", renderDistance: "12", simulationDistance: "8",
      entityDistanceScaling: "0.75", particles: "1", clouds: "fast",
      biomeBlendRadius: "2", mipmapLevels: "2", entityShadows: "true",
      ao: "1", enableVsync: "false", maxFps: "165"
    },
    quality: {
      graphics: "fancy", renderDistance: "16", simulationDistance: "12",
      entityDistanceScaling: "1.0", particles: "0", clouds: "fancy",
      biomeBlendRadius: "5", mipmapLevels: "4", entityShadows: "true",
      ao: "2", enableVsync: "true", maxFps: "260"
    }
  };
  const preset = presets[requestedPreset] || presets.fps;
  const optionsPath = path.join(gameRoot, "options.txt");
  let existing = "";
  try {
    existing = await fs.readFile(optionsPath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const lines = existing.split(/\r?\n/).filter(Boolean);
  const updatedKeys = new Set();
  const output = lines.map(line => {
    const separator = line.indexOf(":");
    if (separator < 0) return line;
    const key = line.slice(0, separator);
    if (!Object.prototype.hasOwnProperty.call(preset, key)) return line;
    updatedKeys.add(key);
    return key + ":" + preset[key];
  });
  for (const [key, value] of Object.entries(preset)) {
    if (!updatedKeys.has(key)) output.push(key + ":" + value);
  }
  await fs.mkdir(gameRoot, { recursive: true });
  await fs.writeFile(optionsPath, output.join("\n") + "\n", "utf8");
}


function getCustomModsDirectory(data) {
  const version = String(data?.version || "");
  const modpack = String(data?.modpack || "");
  if (!/^\\d+\\.\\d+(?:\\.\\d+)?$/.test(version)) throw new Error("Select a valid Minecraft version.");
  if (!["fabric-fps", "pvp-fabric"].includes(modpack)) throw new Error("Choose a Fabric modpack.");
  const prefix = modpack === "pvp-fabric" ? "pvp-fabric-" : "fabric-";
  return path.join(app.getPath("userData"), "minecraft", "instances", prefix + version, "mods");
}

ipcMain.handle("list-custom-mods", async (_event, data) => {
  try {
    const directory = getCustomModsDirectory(data);
    await fs.mkdir(directory, { recursive: true });
    const mods = (await fs.readdir(directory)).filter(name => name.toLowerCase().endsWith(".jar")).sort();
    return { success: true, mods };
  } catch (error) { return { success: false, error: error.message }; }
});

ipcMain.handle("add-custom-mod", async (event, data) => {
  try {
    const directory = getCustomModsDirectory(data);
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
      title: "Select Fabric mod (.jar)", properties: ["openFile"],
      filters: [{ name: "Minecraft mods", extensions: ["jar"] }]
    });
    if (result.canceled || !result.filePaths[0]) return { success: false, cancelled: true };
    const source = result.filePaths[0];
    const filename = path.basename(source);
    if (path.extname(filename).toLowerCase() !== ".jar") throw new Error("Only .jar mod files are allowed.");
    await fs.mkdir(directory, { recursive: true });
    const destination = path.join(directory, filename);
    try { await fs.access(destination); throw new Error("A mod with this filename already exists."); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    return { success: true, filename };
  } catch (error) { return { success: false, error: error.message }; }
});

ipcMain.handle("remove-custom-mod", async (_event, data) => {
  try {
    const directory = getCustomModsDirectory(data);
    const filename = String(data?.filename || "");
    if (!filename || path.basename(filename) !== filename || path.extname(filename).toLowerCase() !== ".jar") {
      throw new Error("Invalid mod filename.");
    }
    await fs.unlink(path.join(directory, filename));
    return { success: true };
  } catch (error) { return { success: false, error: error.message }; }
});


function validateSkinPng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24 || buffer.length > 2 * 1024 * 1024) {
    throw new Error("Skin PNG must be smaller than 2 MB.");
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buffer.subarray(0, 8).equals(signature) || buffer.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("Selected file is not a valid PNG image.");
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!((width === 64 && height === 64) || (width === 64 && height === 32))) {
    throw new Error("Minecraft skin must be exactly 64×64 or 64×32 pixels.");
  }
  return { width, height };
}

ipcMain.handle("choose-skin-file", async (event) => {
  try {
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
      title: "Choose Minecraft skin PNG", properties: ["openFile"],
      filters: [{ name: "PNG skin", extensions: ["png"] }]
    });
    if (result.canceled || !result.filePaths[0]) return { success: false, cancelled: true };
    const filePath = result.filePaths[0];
    const buffer = await fs.readFile(filePath);
    const dimensions = validateSkinPng(buffer);
    return {
      success: true, filename: path.basename(filePath),
      base64: buffer.toString("base64"),
      dataUrl: "data:image/png;base64," + buffer.toString("base64"),
      ...dimensions
    };
  } catch (error) { return { success: false, error: error.message }; }
});

ipcMain.handle("save-local-skin", async (_event, data) => {
  try {
    const username = String(data?.username || "").trim();
    const version = String(data?.version || "").trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) throw new Error("Save a valid local username first.");
    if (!/^\d+\.\d+(?:\.\d+)?$/.test(version)) throw new Error("Choose a valid Minecraft version first.");
    const buffer = Buffer.from(String(data?.base64 || ""), "base64");
    const dimensions = validateSkinPng(buffer);
    const instancesRoot = path.join(app.getPath("userData"), "minecraft", "instances");
    const destinations = [
      path.join(instancesRoot, "fabric-" + version, "config", "offlineskins", username + ".png"),
      path.join(instancesRoot, "pvp-fabric-" + version, "config", "offlineskins", username + ".png")
    ];
    for (const destination of destinations) {
      await fs.mkdir(path.dirname(destination), { recursive: true });
      const temporary = destination + ".tmp";
      await fs.writeFile(temporary, buffer);
      await fs.rename(temporary, destination);
    }
    return { success: true, username, width: dimensions.width, height: dimensions.height };
  } catch (error) { return { success: false, error: error.message || "Could not save local skin." }; }
});

ipcMain.handle("apply-minecraft-skin", async (_event, data) => {
  try {
    if (!minecraftSession?.msalAccount) throw new Error("Sign in with your Microsoft account first.");
    const refreshed = await microsoftAuth.acquireTokenSilent({
      account: minecraftSession.msalAccount,
      scopes: ["XboxLive.signin", "offline_access"]
    });
    await finishMinecraftAuthentication(refreshed.accessToken, null, refreshed.account);
    const variant = ["classic", "slim"].includes(data?.variant) ? data.variant : "classic";
    const buffer = Buffer.from(String(data?.base64 || ""), "base64");
    validateSkinPng(buffer);
    const form = new FormData();
    form.append("variant", variant);
    form.append("file", new Blob([buffer], { type: "image/png" }), "skin.png");
    const response = await fetch("https://api.minecraftservices.com/minecraft/profile/skins", {
      method: "POST",
      headers: { Authorization: "Bearer " + minecraftSession.accessToken },
      body: form
    });
    const responseText = await response.text();
    if (!response.ok) throw new Error("Minecraft rejected the skin (" + response.status + "): " + (responseText.slice(0, 240) || "Please try again."));
    return { success: true, username: minecraftSession.username };
  } catch (error) { return { success: false, error: error.message || "Could not apply skin." }; }
});

ipcMain.handle("reset-minecraft-skin", async () => {
  try {
    if (!minecraftSession?.msalAccount) throw new Error("Sign in with your Microsoft account first.");
    const refreshed = await microsoftAuth.acquireTokenSilent({
      account: minecraftSession.msalAccount,
      scopes: ["XboxLive.signin", "offline_access"]
    });
    await finishMinecraftAuthentication(refreshed.accessToken, null, refreshed.account);
    const response = await fetch("https://api.minecraftservices.com/minecraft/profile/skins/active", {
      method: "DELETE",
      headers: { Authorization: "Bearer " + minecraftSession.accessToken }
    });
    const responseText = await response.text();
    if (!response.ok) throw new Error("Could not reset skin (" + response.status + "): " + responseText.slice(0, 200));
    return { success: true };
  } catch (error) { return { success: false, error: error.message || "Could not reset skin." }; }
});

ipcMain.handle("launch-minecraft", async (event, data) => {
  try {
    if (minecraftSession?.msalAccount) {
      const refreshed = await microsoftAuth.acquireTokenSilent({
        account: minecraftSession.msalAccount,
        scopes: ["XboxLive.signin", "offline_access"]
      });
      await finishMinecraftAuthentication(refreshed.accessToken, event, refreshed.account);
    }
    const localUsername = String(data?.username || "").trim();
    const version = String(data?.version || "").trim();
    const useMicrosoftAccount = Boolean(minecraftSession);
    const username = useMicrosoftAccount ? minecraftSession.username : localUsername;

    if (!useMicrosoftAccount && !/^[A-Za-z0-9_]{3,16}$/.test(localUsername)) {
      throw new Error("Please sign in with Microsoft or save a valid local username first.");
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

    const javaPath = await resolveJavaRuntime(version, event);
    const selectedModpack = ["fabric-fps", "pvp-fabric"].includes(data?.modpack) ? data.modpack : "vanilla";
    const gameRoot = selectedModpack !== "vanilla"
      ? path.join(app.getPath("userData"), "minecraft", "instances", (selectedModpack === "pvp-fabric" ? "pvp-fabric-" : "fabric-") + version)
      : path.join(app.getPath("userData"), "minecraft");
    const fpsPreset = ["fps", "balanced", "quality"].includes(data?.fpsPreset)
      ? data.fpsPreset : "fps";

    let launchVersion = { number: version, type: "release" };
    if (selectedModpack !== "vanilla") {
      const fabricResult = await installFabricFpsModpack(gameRoot, version, javaPath, event, selectedModpack);
      launchVersion = { number: version, type: "release", custom: fabricResult.versionId };
    }
    await applyPerformancePreset(gameRoot, fpsPreset);

    const options = {
      javaPath,
      authorization: useMicrosoftAccount
        ? {
            access_token: minecraftSession.accessToken,
            client_token: crypto.randomUUID(),
            uuid: minecraftSession.uuid,
            name: minecraftSession.username,
            user_properties: "{}",
            meta: {
              type: "msa",
              xuid: minecraftSession.xuid,
              clientId: MICROSOFT_CLIENT_ID
            }
          }
        : {
            access_token: "",
            client_token: crypto.randomUUID(),
            uuid: offlineUUID(username),
            name: username,
            user_properties: "{}",
            meta: { type: "mojang" }
          },
      root: gameRoot,
      version: launchVersion,
      memory: {
        min: "1G",
        max: (() => {
          const requested = Number(data?.memoryGb);
          const safeGb = Number.isInteger(requested) ? Math.min(12, Math.max(2, requested)) : 3;
          return safeGb + "G";
        })()
      }
    };

    event.sender.send("minecraft-launch-status", {
      type: "progress",
      message: "Preparing Minecraft " + version + (useMicrosoftAccount ? " with Microsoft account..." : " with local account...")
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

app.whenReady().then(async () => {
  microsoftAuth = createMicrosoftAuth();
  createWindow();
  microsoftRestorePromise = (async () => {
    try {
      if (!safeStorage.isEncryptionAvailable()) return;
      const accounts = await microsoftAuth.getTokenCache().getAllAccounts();
      if (!accounts.length) return;
      const tokenResult = await microsoftAuth.acquireTokenSilent({
        account: accounts[0],
        scopes: ["XboxLive.signin", "offline_access"]
      });
      await finishMinecraftAuthentication(tokenResult.accessToken, null, tokenResult.account);
    } catch (error) {
      console.warn("[Microsoft Session Restore] Sign-in required again:", error.message);
      minecraftSession = null;
    }
  })();
  await microsoftRestorePromise;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
