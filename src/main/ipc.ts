import { app, dialog, ipcMain } from "electron";
import Store from "electron-store";
import path from "node:path";
import fs from "node:fs/promises";
import cp from "node:child_process";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import extractZip from "extract-zip";
import type { AvailableMod, GamePathStatus, InstalledMod, Settings, UE4SSStatus } from "../shared/ipc.js";

const DEFAULT_UE4SS_ZIP_URL_NON_DEV =
  "https://github.com/UE4SS-RE/RE-UE4SS/releases/download/experimental-latest/UE4SS_v3.0.1-823-g3e2d111.zip";
const DEFAULT_UE4SS_ZIP_URL_DEV =
  "https://github.com/UE4SS-RE/RE-UE4SS/releases/download/experimental-latest/zDEV-UE4SS_v3.0.1-823-g3e2d111.zip";

type StoreShape = Settings;

const store = new Store<StoreShape>({
  name: "settings",
  defaults: {
    gamePath: null,
    ue4ssDevBuild: false,
  },
});

function getUE4SSZipUrl(opts: { devBuild: boolean }): string {
  const fromEnv = process.env.AFLOADER_UE4SS_ZIP_URL?.trim();
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  return opts.devBuild ? DEFAULT_UE4SS_ZIP_URL_DEV : DEFAULT_UE4SS_ZIP_URL_NON_DEV;
}

function win64PathFromGamePath(gamePath: string) {
  return path.join(gamePath, "AlchemyFactory", "Binaries", "Win64");
}

function ue4ssModsPathFromGamePath(gamePath: string) {
  return path.join(win64PathFromGamePath(gamePath), "ue4ss", "Mods");
}

async function pathExists(p: string) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function isErrno(e: unknown): e is NodeJS.ErrnoException {
  return typeof e === "object" && e !== null && "code" in e;
}

function defaultEol() {
  return process.platform === "win32" ? "\r\n" : "\n";
}

function splitLinesPreserveEol(txt: string): { lines: string[]; eol: "\r\n" | "\n"; hadTrailingNewline: boolean } {
  const eol: "\r\n" | "\n" = txt.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailingNewline = txt.endsWith("\n");
  const lines = txt.split(/\r?\n/);
  // If the file ends with a newline, split() gives us a trailing empty string; drop it so edits are easier.
  if (hadTrailingNewline && lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return { lines, eol, hadTrailingNewline };
}

function findKeybindsBlockStart(lines: string[]): number {
  const byComment = lines.findIndex((l) => /^\s*;\s*Built-in keybinds\b/i.test(l));
  if (byComment !== -1) return byComment;
  const byKeybindsLine = lines.findIndex((l) => /^\s*Keybinds\s*:/i.test(l));
  return byKeybindsLine;
}

function findModLineIndex(lines: string[], folderName: string): number {
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith(";")) continue;
    const colon = trimmed.indexOf(":");
    if (colon === -1) continue;
    const left = trimmed.slice(0, colon).trim();
    if (left === folderName) return i;
  }
  return -1;
}

function parseModsTxtModLine(line: string): { name: string; indent: string; comment: string } | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith(";")) return null;
  const colon = trimmed.indexOf(":");
  if (colon === -1) return null;

  const left = trimmed.slice(0, colon).trim();
  if (!left) return null;

  const indent = line.match(/^\s*/)?.[0] ?? "";
  const semicolon = line.indexOf(";");
  const comment = semicolon === -1 ? "" : line.slice(semicolon).trimEnd();
  return { name: left, indent, comment };
}

const AFLOADER_MANAGED_SENTINEL = ".afloader-managed";
const AFLOADER_MODS_TXT_COMMENT = "; managed by AlchemyFactoryModloader";

async function updateUE4SSModsTxt(opts: { gamePath: string; folderName: string; enabled: boolean | null }): Promise<void> {
  const modsDir = ue4ssModsPathFromGamePath(opts.gamePath);
  const modsTxtPath = path.join(modsDir, "mods.txt");
  const modDir = path.join(modsDir, opts.folderName);
  const isManaged = await pathExists(path.join(modDir, AFLOADER_MANAGED_SENTINEL));

  let existing: string | null = null;
  try {
    existing = await fs.readFile(modsTxtPath, "utf8");
  } catch (e) {
    if (isErrno(e) && e.code === "ENOENT") existing = null;
    else throw e;
  }

  const val = opts.enabled === null ? null : opts.enabled ? "1" : "0";

  // If the file doesn't exist, create a minimal file that includes Keybinds at the end.
  if (existing === null) {
    const eol = defaultEol();
    const parts: string[] = [];
    if (val !== null) {
      if (isManaged) parts.push(AFLOADER_MODS_TXT_COMMENT);
      parts.push(`${opts.folderName} : ${val}`);
    }
    parts.push("");
    parts.push("; Built-in keybinds, do not move up!");
    parts.push("Keybinds : 1");
    await fs.mkdir(modsDir, { recursive: true });
    await fs.writeFile(modsTxtPath, parts.join(eol) + eol, "utf8");
    return;
  }

  const { lines, eol } = splitLinesPreserveEol(existing);

  const keybindStart = findKeybindsBlockStart(lines);
  const before = keybindStart === -1 ? lines.slice() : lines.slice(0, keybindStart);
  const after = keybindStart === -1 ? [] : lines.slice(keybindStart);

  // If the mod line somehow exists after the keybinds block, remove it from there.
  const idxAfter = findModLineIndex(after, opts.folderName);
  if (idxAfter !== -1) after.splice(idxAfter, 1);

  // Discover which mods are managed by us (presence of .afloader-managed in the mod folder).
  const managedSet = new Set<string>();
  try {
    const entries = await fs.readdir(modsDir, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (e.name.startsWith(".")) continue;
      if (await pathExists(path.join(modsDir, e.name, AFLOADER_MANAGED_SENTINEL))) managedSet.add(e.name);
    }
  } catch {
    // If Mods dir can't be read, just fall back to current mod's managed-ness.
  }
  if (isManaged) managedSet.add(opts.folderName);

  // Split pre-keybinds lines into: managed mods (we'll always move these to the top)
  // and everything else (preserve original order/spacing/comments as much as possible).
  const managedOrder: string[] = [];
  const managedLines = new Map<string, { indent: string; comment: string; line: string }>();
  const otherLines: string[] = [];

  for (const l of before) {
    const t = l.trim();
    if (t === AFLOADER_MODS_TXT_COMMENT) continue; // we'll re-emit as a single header at the very top

    const parsed = parseModsTxtModLine(l);
    if (parsed && managedSet.has(parsed.name)) {
      if (!managedLines.has(parsed.name)) managedOrder.push(parsed.name);
      managedLines.set(parsed.name, { indent: parsed.indent, comment: parsed.comment, line: l.trimEnd() });
      continue;
    }

    otherLines.push(l);
  }

  // Apply the update: managed mods always go into the managed block; others stay in the "otherLines" section.
  if (isManaged) {
    if (val === null) {
      managedLines.delete(opts.folderName);
    } else {
      const existingManaged = managedLines.get(opts.folderName);
      const indent = existingManaged?.indent ?? "";
      const comment = existingManaged?.comment ?? "";
      const line = `${indent}${opts.folderName} : ${val}${comment ? " " + comment : ""}`;
      managedLines.set(opts.folderName, { indent, comment, line });
      if (!managedOrder.includes(opts.folderName)) managedOrder.push(opts.folderName);
    }
  } else {
    const idxBefore = findModLineIndex(otherLines, opts.folderName);
    if (val === null) {
      if (idxBefore !== -1) otherLines.splice(idxBefore, 1);
    } else {
      if (idxBefore !== -1) {
        const raw = otherLines[idxBefore];
        const indent = raw.match(/^\s*/)?.[0] ?? "";
        const semicolon = raw.indexOf(";");
        const comment = semicolon === -1 ? "" : raw.slice(semicolon).trimEnd();
        otherLines[idxBefore] = `${indent}${opts.folderName} : ${val}${comment ? " " + comment : ""}`;
      } else {
        otherLines.push(`${opts.folderName} : ${val}`);
      }
    }
  }

  // Rebuild pre-keybinds output: managed block at the very top, then the remaining lines.
  const rebuiltBefore: string[] = [];

  const orderedManagedNames = managedOrder.filter((n) => managedLines.has(n));
  for (const n of managedLines.keys()) {
    if (!orderedManagedNames.includes(n)) orderedManagedNames.push(n);
  }

  if (orderedManagedNames.length > 0) {
    rebuiltBefore.push(AFLOADER_MODS_TXT_COMMENT);
    for (const n of orderedManagedNames) rebuiltBefore.push(managedLines.get(n)!.line);
    // Add one blank line after the managed section, unless the next section already starts with one.
    if (otherLines.length === 0) rebuiltBefore.push("");
    else if (otherLines[0].trim() !== "") rebuiltBefore.push("");
  }

  rebuiltBefore.push(...otherLines);

  const nextLines = keybindStart === -1 ? rebuiltBefore : rebuiltBefore.concat(after);
  const out = nextLines.join(eol) + eol;
  await fs.writeFile(modsTxtPath, out, "utf8");
}

async function downloadToFile(url: string, destFile: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  if (!res.body) throw new Error(`Download failed (no body): ${url}`);

  await fs.mkdir(path.dirname(destFile), { recursive: true });
  const handle = await fs.open(destFile, "w");
  try {
    await new Promise<void>((resolve, reject) => {
      const stream = handle.createWriteStream();
      Readable.fromWeb(res.body as unknown as WebReadableStream)
        .pipe(stream)
        .on("finish", resolve)
        .on("error", reject);
    });
  } finally {
    await handle.close();
  }
}

async function copyDirRecursive(srcDir: string, dstDir: string) {
  await fs.mkdir(dstDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const e of entries) {
    const src = path.join(srcDir, e.name);
    const dst = path.join(dstDir, e.name);
    if (e.isDirectory()) await copyDirRecursive(src, dst);
    else if (e.isFile()) await fs.copyFile(src, dst);
  }
}

async function findUE4SSRoot(extractDir: string): Promise<string> {
  if (await pathExists(path.join(extractDir, "ue4ss"))) return extractDir;
  const entries = await fs.readdir(extractDir, { withFileTypes: true });
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const candidate = path.join(extractDir, e.name);
    if (await pathExists(path.join(candidate, "ue4ss"))) return candidate;
  }
  throw new Error("UE4SS root not found in extracted zip (missing 'ue4ss' folder).");
}

async function applyUE4SSDefaults(win64Dir: string, opts: { devBuild: boolean }) {
  const defaultsDir = path.join(app.getAppPath(), "defaults");
  const targetUE4SSDir = path.join(win64Dir, "ue4ss");
  const targetSigsDir = path.join(targetUE4SSDir, "UE4SS_Signatures");
  await fs.mkdir(targetSigsDir, { recursive: true });

  const iniName = opts.devBuild ? "UE4SS-settings.dev.ini" : "UE4SS-settings.ini";
  await fs.copyFile(path.join(defaultsDir, iniName), path.join(targetUE4SSDir, "UE4SS-settings.ini"));
  await fs.copyFile(
    path.join(defaultsDir, "UE4SS_Signatures", "FText_Constructor.lua"),
    path.join(targetSigsDir, "FText_Constructor.lua"),
  );
  await fs.copyFile(
    path.join(defaultsDir, "UE4SS_Signatures", "StaticConstructObject.lua"),
    path.join(targetSigsDir, "StaticConstructObject.lua"),
  );
}

async function disableBundledUE4SSModsOnFreshNonDevInstall(opts: { gamePath: string }) {
  const modsDir = ue4ssModsPathFromGamePath(opts.gamePath);
  if (!(await pathExists(modsDir))) return;

  // UE4SS expects Keybinds to remain enabled (our mods.txt writer also enforces Keybinds : 1).
  const entries = await fs.readdir(modsDir, { withFileTypes: true });
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const name = e.name;
    if (name.startsWith(".")) continue;
    if (name.toLowerCase() === "keybinds") continue;
    await updateUE4SSModsTxt({ gamePath: opts.gamePath, folderName: name, enabled: false });
  }

  // Ensure Keybinds is enabled.
  await updateUE4SSModsTxt({ gamePath: opts.gamePath, folderName: "Keybinds", enabled: true });
}

const GITHUB_OWNER = "AFModder";
const GITHUB_REPO = "mods";

function getModsRepoZipUrl(): string {
  // Avoid the GitHub API entirely (rate-limited heavily). This "codeload" endpoint serves a zip archive without API tokens.
  // Allow override for testing or alternate forks.
  const fromEnv = process.env.AFLOADER_MODS_REPO_ZIP_URL?.trim();
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  return `https://codeload.github.com/${GITHUB_OWNER}/${GITHUB_REPO}/zip/refs/heads/main`;
}

function getModsRepoCacheTtlMs(): number {
  const raw = process.env.AFLOADER_MODS_REPO_CACHE_TTL_MS?.trim();
  const parsed = raw ? Number(raw) : NaN;
  // Default: 10 minutes
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 10 * 60 * 1000;
}

function modsRepoCacheBaseDir(): string {
  return path.join(app.getPath("userData"), "mods-repo-cache");
}

let modsRepoCache: { repoRootDir: string; extractedAtMs: number } | null = null;
let modsRepoExtractInFlight: Promise<string> | null = null;

async function findSingleRootDir(extractDir: string): Promise<string> {
  const entries = await fs.readdir(extractDir, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  if (dirs.length === 0) throw new Error("Mods repo zip did not contain a root folder.");
  // GitHub zipballs usually have exactly 1 root folder: <repo>-<branch>
  return path.join(extractDir, dirs[0]);
}

async function ensureModsRepoExtracted(opts: { force: boolean }): Promise<string> {
  if (modsRepoExtractInFlight) return await modsRepoExtractInFlight;

  const ttl = getModsRepoCacheTtlMs();
  const now = Date.now();
  if (!opts.force && modsRepoCache && now - modsRepoCache.extractedAtMs <= ttl) {
    if (await pathExists(modsRepoCache.repoRootDir)) return modsRepoCache.repoRootDir;
  }

  modsRepoExtractInFlight = (async () => {
    const baseDir = modsRepoCacheBaseDir();
    const zipPath = path.join(baseDir, "mods.zip");
    const extractDir = path.join(baseDir, "extract");

    await fs.mkdir(baseDir, { recursive: true });
    await fs.rm(extractDir, { recursive: true, force: true });
    await fs.rm(zipPath, { force: true });

    await downloadToFile(getModsRepoZipUrl(), zipPath);
    await fs.mkdir(extractDir, { recursive: true });
    await extractZip(zipPath, { dir: extractDir });

    const repoRootDir = await findSingleRootDir(extractDir);
    modsRepoCache = { repoRootDir, extractedAtMs: Date.now() };
    return repoRootDir;
  })();

  try {
    return await modsRepoExtractInFlight;
  } finally {
    modsRepoExtractInFlight = null;
  }
}

async function listAvailableModsFromRepoRoot(repoRootDir: string): Promise<AvailableMod[]> {
  const entries = await fs.readdir(repoRootDir, { withFileTypes: true });
  const folderNames = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((name) => !name.startsWith("."));

  const mods: AvailableMod[] = [];
  for (const folderName of folderNames) {
    const modJsonPath = path.join(repoRootDir, folderName, "mod.json");
    if (!(await pathExists(modJsonPath))) continue;
    try {
      const raw = await fs.readFile(modJsonPath, "utf8");
      const parsed = JSON.parse(raw) as Omit<AvailableMod, "folderName">;
      if (!parsed || typeof parsed !== "object") continue;
      if (!parsed.id || !parsed.name || !parsed.version || !parsed.author || !parsed.description || !parsed.type) continue;
      mods.push({ ...parsed, folderName });
    } catch {
      // ignore bad/invalid mod.json
    }
  }

  mods.sort((a, b) => a.name.localeCompare(b.name));
  return mods;
}

const execFile = promisify(cp.execFile);

async function getSteamInstallPathFromRegistry(): Promise<string | null> {
  const candidates: Array<{ key: string; value: string }> = [
    { key: "HKCU\\Software\\Valve\\Steam", value: "SteamPath" },
    { key: "HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam", value: "InstallPath" },
    { key: "HKLM\\SOFTWARE\\Valve\\Steam", value: "InstallPath" },
  ];

  for (const c of candidates) {
    try {
      const { stdout } = await execFile("reg", ["query", c.key, "/v", c.value], { windowsHide: true });
      // Output example:
      // SteamPath    REG_SZ    C:\Program Files (x86)\Steam
      const match = stdout.match(new RegExp(String.raw`${c.value}\s+REG_\w+\s+(.+)\r?\n`, "i"));
      if (!match) continue;
      const raw = match[1].trim();
      if (!raw) continue;
      // SteamPath may be with forward slashes.
      return raw.replace(/\//g, "\\");
    } catch {
      // ignore and try next
    }
  }
  return null;
}

async function getSteamLibraryFolders(steamPath: string): Promise<string[]> {
  const libraries = new Set<string>();
  libraries.add(steamPath);

  const vdfPath = path.join(steamPath, "steamapps", "libraryfolders.vdf");
  if (!(await pathExists(vdfPath))) return Array.from(libraries);

  const txt = await fs.readFile(vdfPath, "utf8");
  // Look for lines like: "path" "F:\\SteamLibrary"
  const re = /"path"\s+"([^"]+)"/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(txt))) {
    const p = m[1].replace(/\\\\/g, "\\").replace(/\//g, "\\").trim();
    if (p) libraries.add(p);
  }
  return Array.from(libraries);
}

async function findAlchemyFactoryInLibraries(libraries: string[]): Promise<string | null> {
  const folderNames = ["Alchemy Factory", "AlchemyFactory"];
  for (const lib of libraries) {
    const commonDir = path.join(lib, "steamapps", "common");
    if (!(await pathExists(commonDir))) continue;

    // First try known folder names.
    for (const name of folderNames) {
      const candidate = path.join(commonDir, name);
      const win64 = win64PathFromGamePath(candidate);
      if (await pathExists(win64)) return candidate;
    }

    // Fallback: scan common dir for likely match.
    try {
      const entries = await fs.readdir(commonDir, { withFileTypes: true });
      const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
      for (const d of dirs) {
        const lower = d.toLowerCase();
        if (!lower.includes("alchemy") || !lower.includes("factory")) continue;
        const candidate = path.join(commonDir, d);
        const win64 = win64PathFromGamePath(candidate);
        if (await pathExists(win64)) return candidate;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function registerIpcHandlers() {
  ipcMain.handle("settings:get", async (): Promise<Settings> => store.store);

  ipcMain.handle("settings:set", async (_evt, patch: Partial<Settings>): Promise<Settings> => {
    const next: Settings = { ...store.store, ...patch };
    store.store = next;
    return store.store;
  });

  ipcMain.handle("game:autoDetectGamePath", async (): Promise<string | null> => {
    const steamPath = await getSteamInstallPathFromRegistry();
    if (!steamPath) return null;
    const libs = await getSteamLibraryFolders(steamPath);
    return await findAlchemyFactoryInLibraries(libs);
  });

  ipcMain.handle("game:pickGamePath", async (): Promise<string | null> => {
    const res = await dialog.showOpenDialog({
      title: "Select Alchemy Factory install folder",
      properties: ["openDirectory"],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle("game:validateGamePath", async (_evt, gamePath: string): Promise<GamePathStatus> => {
    const win64 = win64PathFromGamePath(gamePath);
    if (!(await pathExists(win64))) return { ok: false, error: `Win64 path not found: ${win64}` };
    return { ok: true, win64Path: win64 };
  });

  // Stub for now (filled in under ue4ss-install todo)
  ipcMain.handle("ue4ss:status", async (): Promise<UE4SSStatus> => {
    const settings = store.store;
    if (!settings.gamePath) return { installed: false, reason: "Game path not set" };
    const win64Dir = win64PathFromGamePath(settings.gamePath);
    const ue4ssDir = path.join(win64Dir, "ue4ss");
    if (!(await pathExists(ue4ssDir))) {
      return { installed: false, reason: "ue4ss folder missing" };
    }
    // Also check for dwmapi.dll next to the ue4ss folder (i.e., in win64Dir)
    const dwmapiPath = path.join(win64Dir, "dwmapi.dll");
    if (!(await pathExists(dwmapiPath))) {
      return { installed: false, reason: "dwmapi.dll missing" };
    }
    return { installed: true, ue4ssDir };
  });

  ipcMain.handle("ue4ss:uninstall", async (): Promise<{ ok: true } | { ok: false; error: string }> => {
    try {
      const settings = store.store;
      if (!settings.gamePath) return { ok: false, error: "Game path not set" };

      const win64Dir = win64PathFromGamePath(settings.gamePath);
      if (!(await pathExists(win64Dir))) return { ok: false, error: `Win64 path not found: ${win64Dir}` };

      const ue4ssDir = path.join(win64Dir, "ue4ss");
      const dwmapiPath = path.join(win64Dir, "dwmapi.dll");

      await fs.rm(ue4ssDir, { recursive: true, force: true });
      await fs.rm(dwmapiPath, { force: true });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  ipcMain.handle(
    "ue4ss:install",
    async (
      _evt,
      opts: { force: boolean; devBuild?: boolean },
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const settings = store.store;
        if (!settings.gamePath) return { ok: false, error: "Game path not set" };

        const win64Dir = win64PathFromGamePath(settings.gamePath);
        if (!(await pathExists(win64Dir))) return { ok: false, error: `Win64 path not found: ${win64Dir}` };

        const ue4ssDir = path.join(win64Dir, "ue4ss");
        if (!opts.force) {
          // Non-force is intentionally a lightweight operation: only apply defaults if UE4SS already exists.
          if (await pathExists(ue4ssDir)) {
            const devBuild = opts.devBuild ?? settings.ue4ssDevBuild ?? false;
            await applyUE4SSDefaults(win64Dir, { devBuild });
            return { ok: true };
          }
          return { ok: false, error: "UE4SS folder not found. Use Force reinstall to install UE4SS." };
        }

        // Backup Mods folder if present
        const existingModsDir = path.join(ue4ssDir, "Mods");
        const backupDir = path.join(app.getPath("temp"), "afloader-ue4ss-backup", `${Date.now()}`);
        const modsBackupDir = path.join(backupDir, "Mods");
        const hadExistingModsDir = await pathExists(existingModsDir);
        if (hadExistingModsDir) {
          await copyDirRecursive(existingModsDir, modsBackupDir);
        }

        // Remove old ue4ss folder for a clean install
        await fs.rm(ue4ssDir, { recursive: true, force: true });

        const workDir = path.join(app.getPath("temp"), "afloader-ue4ss-install", `${Date.now()}`);
        const zipPath = path.join(workDir, "ue4ss.zip");
        const extractDir = path.join(workDir, "extract");

        const devBuild = opts.devBuild ?? settings.ue4ssDevBuild ?? false;
        await downloadToFile(getUE4SSZipUrl({ devBuild }), zipPath);
        await fs.mkdir(extractDir, { recursive: true });
        await extractZip(zipPath, { dir: extractDir });

        const ue4ssRoot = await findUE4SSRoot(extractDir);
        await copyDirRecursive(ue4ssRoot, win64Dir);

        // Restore Mods
        if (await pathExists(modsBackupDir)) {
          const newModsDir = path.join(win64Dir, "ue4ss", "Mods");
          await fs.rm(newModsDir, { recursive: true, force: true });
          await copyDirRecursive(modsBackupDir, newModsDir);
        }

        // On a fresh install for non-dev users, disable UE4SS bundled mods by default (keep Keybinds enabled).
        if (!devBuild && !hadExistingModsDir) {
          await disableBundledUE4SSModsOnFreshNonDevInstall({ gamePath: settings.gamePath });
        }

        await applyUE4SSDefaults(win64Dir, { devBuild });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
  );

  // Stub for now (filled in under mods-browse-install todo)
  ipcMain.handle("mods:listAvailable", async (): Promise<AvailableMod[]> => {
    const repoRoot = await ensureModsRepoExtracted({ force: false });
    return await listAvailableModsFromRepoRoot(repoRoot);
  });

  ipcMain.handle("mods:refreshAvailable", async (): Promise<AvailableMod[]> => {
    const repoRoot = await ensureModsRepoExtracted({ force: true });
    return await listAvailableModsFromRepoRoot(repoRoot);
  });

  ipcMain.handle("mods:readme", async (_evt, folderName: string): Promise<string> => {
    try {
      const repoRoot = await ensureModsRepoExtracted({ force: false });
      const readmePath = path.join(repoRoot, folderName, "README.md");
      if (await pathExists(readmePath)) return await fs.readFile(readmePath, "utf8");
      return `# ${folderName}\n\nREADME not found.\n`;
    } catch (e) {
      return `# ${folderName}\n\nREADME not found.\n\n${e instanceof Error ? e.message : String(e)}\n`;
    }
  });

  ipcMain.handle("mods:listInstalled", async (): Promise<InstalledMod[]> => {
    const settings = store.store;
    if (!settings.gamePath) return [];
    const modsDir = ue4ssModsPathFromGamePath(settings.gamePath);
    if (!(await pathExists(modsDir))) return [];

    const entries = await fs.readdir(modsDir, { withFileTypes: true });
    const mods: InstalledMod[] = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const installPath = path.join(modsDir, e.name);
      const enabled = await pathExists(path.join(installPath, "enabled.txt"));
      mods.push({ folderName: e.name, enabled, installPath });
    }
    mods.sort((a, b) => a.folderName.localeCompare(b.folderName));
    return mods;
  });

  ipcMain.handle("mods:install", async (_evt, folderName: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    try {
      const settings = store.store;
      if (!settings.gamePath) return { ok: false, error: "Game path not set" };

      const modsDir = ue4ssModsPathFromGamePath(settings.gamePath);
      await fs.mkdir(modsDir, { recursive: true });

      const dest = path.join(modsDir, folderName);
      await fs.rm(dest, { recursive: true, force: true });

      const repoRoot = await ensureModsRepoExtracted({ force: false });
      const src = path.join(repoRoot, folderName);
      if (!(await pathExists(src))) return { ok: false, error: `Mod folder not found in repo cache: ${folderName}` };
      await copyDirRecursive(src, dest);
      await fs.writeFile(path.join(dest, AFLOADER_MANAGED_SENTINEL), "");
      await fs.writeFile(path.join(dest, "enabled.txt"), "");
      await updateUE4SSModsTxt({ gamePath: settings.gamePath, folderName, enabled: true });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  ipcMain.handle(
    "mods:uninstall",
    async (_evt, folderName: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const settings = store.store;
        if (!settings.gamePath) return { ok: false, error: "Game path not set" };
        const modsDir = ue4ssModsPathFromGamePath(settings.gamePath);
        await fs.rm(path.join(modsDir, folderName), { recursive: true, force: true });
        await updateUE4SSModsTxt({ gamePath: settings.gamePath, folderName, enabled: null });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
  );

  ipcMain.handle(
    "mods:setEnabled",
    async (_evt, folderName: string, enabled: boolean): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const settings = store.store;
        if (!settings.gamePath) return { ok: false, error: "Game path not set" };
        const modDir = path.join(ue4ssModsPathFromGamePath(settings.gamePath), folderName);
        if (!(await pathExists(modDir))) return { ok: false, error: `Mod not installed: ${folderName}` };
        const enabledFile = path.join(modDir, "enabled.txt");
        if (enabled) await fs.writeFile(enabledFile, "");
        else await fs.rm(enabledFile, { force: true });
        await updateUE4SSModsTxt({ gamePath: settings.gamePath, folderName, enabled });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
  );
}

