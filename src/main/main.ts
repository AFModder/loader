import { app, BrowserWindow } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { registerIpcHandlers } from "./ipc.js";

const isDev = !app.isPackaged;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function writeLog(line: string) {
  try {
    const logDir = path.join(app.getPath("userData"), "logs");
    const logPath = path.join(logDir, "main.log");
    await fs.mkdir(logDir, { recursive: true });
    await fs.appendFile(logPath, `[${new Date().toISOString()}] ${line}\n`, "utf8");
  } catch {
    // ignore logging failures
  }
}

function createWindow() {
  const preloadPath = isDev
    ? path.join(process.cwd(), "src", "main", "preload.cjs")
    : path.join(__dirname, "preload.cjs");

  const width = 1100;
  const height = 750;

  const win = new BrowserWindow({
    width,
    height,
    minWidth: width,
    maxWidth: width,
    minHeight: height,
    maxHeight: height,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: preloadPath,
    },
  });

  // Diagnostics for "white window" issues in packaged builds.
  win.webContents.on("did-fail-load", (_evt, errorCode, errorDescription, validatedURL, isMainFrame) => {
    void writeLog(
      `did-fail-load mainFrame=${isMainFrame} code=${errorCode} desc=${errorDescription} url=${validatedURL}`,
    );
  });
  win.webContents.on("render-process-gone", (_evt, details) => {
    void writeLog(`render-process-gone reason=${details.reason} exitCode=${details.exitCode ?? "?"}`);
  });
  win.webContents.on("unresponsive", () => {
    void writeLog("webContents unresponsive");
  });
  win.webContents.on("console-message", (_evt, level, message, line, sourceId) => {
    void writeLog(`renderer console[level=${level}] ${sourceId}:${line} ${message}`);
  });

  if (isDev) {
    win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(path.join(__dirname, "..", "..", "dist", "index.html"));
  }
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

