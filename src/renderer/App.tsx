import React, { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type Tab = "settings" | "mods";

export function App() {
  const appIconUrl = useMemo(() => new URL("../../build/icon.png", import.meta.url).toString(), []);
  const [tab, setTab] = useState<Tab>("settings");
  const [error, setError] = useState<string | null>(null);

  const [settings, setSettings] = useState<{ gamePath: string } | null>(null);
  const [gamePathInput, setGamePathInput] = useState("");
  const [gamePathValid, setGamePathValid] = useState<boolean | null>(null);
  const [ue4ssInstalled, setUe4ssInstalled] = useState<boolean>(false);
  const [ue4ssDevBuild, setUe4ssDevBuild] = useState<boolean>(false);

  const api = useMemo(() => window.afLoader ?? null, []);

  useEffect(() => {
    if (!api) return;
    (async () => {
      try {
        const s = await api.settings.get();
        setSettings({
          gamePath: s.gamePath ?? "",
        });
        setGamePathInput(s.gamePath ?? "");
        setUe4ssDevBuild(Boolean(s.ue4ssDevBuild));

        const gp = (s.gamePath ?? "").trim();
        if (!gp) {
          setGamePathValid(false);
          setTab("settings");
          return;
        }

        const validation = await api.game.validateGamePath(gp);
        if (!validation.ok) {
          setGamePathValid(false);
          setTab("settings");
          return;
        }

        setGamePathValid(true);

        // Default tab when game path is valid:
        // - Mods if UE4SS already installed
        // - otherwise Settings (which includes the UE4SS installer)
        const ue4ss = await api.ue4ss.status();
        setUe4ssInstalled(ue4ss.installed);
        setTab(ue4ss.installed ? "mods" : "settings");
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [api]);

  const showGameTabs = gamePathValid === true;
  const activeTab: Tab = showGameTabs ? tab : "settings";
  const isReady = showGameTabs && ue4ssInstalled;
  const isWarn = showGameTabs && !ue4ssInstalled;

  if (!api) {
    return (
      <div className="app">
        <header className="header">
          <div className="title">
            <img className="appIcon" src={appIconUrl} alt="Alchemy Factory Modloader" />
          </div>
        </header>
        <main className="main">
          <section className="card">
            <h2>Preload not available</h2>
            <div className="muted">
              The app API was not injected. This usually means the Electron preload script failed to load. Restart the
              app after rebuilding `dist-electron`.
            </div>
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="header">
        <div className="title">
          <img className="appIcon" src={appIconUrl} alt="Alchemy Factory Modloader" />
        </div>
        <nav className="tabs">
          {showGameTabs ? (
            <button className={activeTab === "mods" ? "active" : ""} onClick={() => setTab("mods")}>
              Mods
            </button>
          ) : null}
          <button className={activeTab === "settings" ? "active" : ""} onClick={() => setTab("settings")}>
            Settings
          </button>
        </nav>
        <div className="headerSpacer" />
        {isReady ? (
          <div className="readyBadge" title="Game path configured and UE4SS installed">
            <span className="readyCheck" aria-hidden="true">
              ✓
            </span>
            Ready
          </div>
        ) : isWarn ? (
          <div className="warnBadge" title="Game path configured, but UE4SS is not installed">
            <span className="warnIcon" aria-hidden="true">
              !
            </span>
            UE4SS not installed
          </div>
        ) : null}
      </header>

      {error ? <div className="error">{error}</div> : null}

      <main className="main">
        {activeTab === "settings" ? (
          <>
            <SettingsTab
              api={api}
              settings={settings}
              gamePathInput={gamePathInput}
              setGamePathInput={setGamePathInput}
              onSaved={async (s) => {
                setSettings(s);

                const gp = s.gamePath.trim();
                if (!gp) {
                  setGamePathValid(false);
                  setUe4ssInstalled(false);
                  setTab("settings");
                  return;
                }

                const validation = await api.game.validateGamePath(gp);
                if (!validation.ok) {
                  setGamePathValid(false);
                  setUe4ssInstalled(false);
                  setTab("settings");
                  return;
                }

                setGamePathValid(true);
                const ue4ss = await api.ue4ss.status();
                setUe4ssInstalled(ue4ss.installed);
                setTab(ue4ss.installed ? "mods" : "settings");
              }}
              onError={setError}
            />

            {showGameTabs ? (
              <UE4SSTab
                api={api}
                devBuild={ue4ssDevBuild}
                setDevBuild={setUe4ssDevBuild}
                onError={setError}
                onInstalledChange={setUe4ssInstalled}
              />
            ) : null}
          </>
        ) : null}
        {showGameTabs && activeTab === "mods" ? <ModsTab api={api} onError={setError} /> : null}
      </main>
    </div>
  );
}

function SettingsTab(props: {
  api: NonNullable<typeof window.afLoader>;
  settings: { gamePath: string } | null;
  gamePathInput: string;
  setGamePathInput: (v: string) => void;
  onSaved: (s: { gamePath: string }) => void;
  onError: (e: string | null) => void;
}) {
  const { api } = props;
  const [validation, setValidation] = useState<string>("Validating…");

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      const gamePath = props.gamePathInput.trim();
      if (!gamePath) {
        setValidation("Game path is empty");
        return;
      }

      setValidation("Validating…");
      try {
        const res = await api.game.validateGamePath(gamePath);
        if (cancelled) return;
        setValidation(res.ok ? `OK: ${res.win64Path}` : `Invalid: ${res.error}`);
      } catch (e) {
        if (cancelled) return;
        setValidation(`Invalid: ${e instanceof Error ? e.message : String(e)}`);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api.game, props.gamePathInput]);

  async function autoDetect() {
    props.onError(null);
    const detected = await api.game.autoDetectGamePath();
    if (!detected) {
      setValidation("Auto-detect failed (not found).");
      return;
    }
    props.setGamePathInput(detected);
    setValidation(`Detected: ${detected}`);
  }

  async function browse() {
    props.onError(null);
    const picked = await api.game.pickGamePath();
    if (!picked) return;
    props.setGamePathInput(picked);
    setValidation(`Picked: ${picked}`);
  }

  async function save() {
    props.onError(null);
    const next = await api.settings.set({
      gamePath: props.gamePathInput.trim() || null,
    });
    props.onSaved({ gamePath: next.gamePath ?? "" });
    setValidation("Saved");
  }

  return (
    <section className="card">
      <h2>Game Installation</h2>
      <div className="settingsRow">
        <div className="field settingsField">
          <label className="label" htmlFor="gamePathInput">
            Game path (Steam common folder)
          </label>
          <input
            id="gamePathInput"
            className="pathInput"
            value={props.gamePathInput}
            onChange={(e) => props.setGamePathInput(e.target.value)}
          />
          <div className="hint muted">Tip: paste the game’s install folder (the one containing the `Binaries` folder).</div>
        </div>

        <div className="settingsActions">
          <button onClick={autoDetect}>Auto-detect</button>
          <button onClick={browse}>Browse…</button>
          <button onClick={save}>Save</button>
        </div>
      </div>

      <div className="muted settingsStatus">
        <div>
          <b>Current:</b> {props.settings ? "loaded" : "loading..."}
        </div>
        <div>
          <b>Status:</b> {validation}
        </div>
      </div>
    </section>
  );
}

function UE4SSTab(props: {
  api: NonNullable<typeof window.afLoader>;
  devBuild: boolean;
  setDevBuild: (v: boolean) => void;
  onError: (e: string | null) => void;
  onInstalledChange: (installed: boolean) => void;
}) {
  const { api, onError, onInstalledChange } = props;
  const [status, setStatus] = useState<string>("Loading...");
  const [folderPresent, setFolderPresent] = useState<boolean>(false);

  useEffect(() => {
    (async () => {
      try {
        const s = await api.ue4ss.status();
        onInstalledChange(s.installed);
        // If it's not installed because dwmapi.dll is missing, the ue4ss folder is still present.
        setFolderPresent(s.installed || s.reason !== "ue4ss folder missing");
        setStatus(s.installed ? `Installed: ${s.ue4ssDir}` : `Not installed: ${s.reason ?? ""}`);
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [api.ue4ss, onError, onInstalledChange]);

  async function setDevBuildSetting(next: boolean) {
    onError(null);
    const prev = props.devBuild;
    props.setDevBuild(next);
    try {
      await api.settings.set({ ue4ssDevBuild: next });
    } catch (e) {
      // Revert on failure so the UI matches persisted settings.
      props.setDevBuild(prev);
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  async function install(force: boolean) {
    onError(null);
    const res = await api.ue4ss.install({ force, devBuild: props.devBuild });
    if (!res.ok) onError(res.error);
    const s = await api.ue4ss.status();
    onInstalledChange(s.installed);
    setFolderPresent(s.installed || s.reason !== "ue4ss folder missing");
    setStatus(s.installed ? `Installed: ${s.ue4ssDir}` : `Not installed: ${s.reason ?? ""}`);
  }

  async function uninstall() {
    if (!folderPresent) return;
    const ok = window.confirm("Uninstall UE4SS? This will delete the 'ue4ss' folder and 'dwmapi.dll' from the game Win64 directory.");
    if (!ok) return;

    onError(null);
    const res = await api.ue4ss.uninstall();
    if (!res.ok) onError(res.error);
    const s = await api.ue4ss.status();
    onInstalledChange(s.installed);
    setFolderPresent(s.installed || s.reason !== "ue4ss folder missing");
    setStatus(s.installed ? `Installed: ${s.ue4ssDir}` : `Not installed: ${s.reason ?? ""}`);
  }

  return (
    <section className="card">
      <h2>UE4SS</h2>
      <div className="muted">
        <div>
          <b>Status:</b> {status}
        </div>
      </div>
      <div className="row">
        <button onClick={() => install(true)}>{folderPresent ? "Force reinstall" : "Install UE4SS"}</button>
        {folderPresent ? (
          <button onClick={uninstall}>
            Uninstall
          </button>
        ) : null}
      </div>

      <label className="toggle">
        <input
          type="checkbox"
          checked={props.devBuild}
          onChange={(e) => setDevBuildSetting(e.target.checked)}
          role="switch"
          aria-label="Use development UE4SS build (zDEV)"
        />
        <span className="toggleTrack" aria-hidden="true">
          <span className="toggleThumb" />
        </span>
        <span className="toggleText">Use development build (zDEV)</span>
      </label>
    </section>
  );
}

function ModsTab(props: { api: NonNullable<typeof window.afLoader>; onError: (e: string | null) => void }) {
  const [available, setAvailable] = useState<
    Array<{
      id: string;
      folderName: string;
      name: string;
      version: string;
      author: string;
      description: string;
      type: "lua" | "cpp" | "mixed";
      tags?: string[];
      homepage?: string;
    }>
  >([]);
  const [installed, setInstalled] = useState<
    Array<{ folderName: string; enabled: boolean; installPath: string }>
  >([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [readme, setReadme] = useState<string>("");
  const [loadingReadme, setLoadingReadme] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [installedOnly, setInstalledOnly] = useState(false);

  const installedByFolder = useMemo(() => {
    const m = new Map<string, { folderName: string; enabled: boolean; installPath: string }>();
    for (const it of installed) m.set(it.folderName, it);
    return m;
  }, [installed]);

  async function refresh() {
    props.onError(null);
    try {
      console.debug("[mods] refresh: start");
      const [a, i] = await Promise.all([props.api.mods.refreshAvailable(), props.api.mods.listInstalled()]);
      setAvailable(a);
      setInstalled(i);
      console.debug(`[mods] refresh: done (available=${a.length}, installed=${i.length})`);
    } catch (e) {
      console.debug("[mods] refresh: failed", e);
      props.onError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selected) return;
    setLoadingReadme(true);
    setReadme("");
    props.onError(null);
    props.api.mods
      .readme(selected)
      .then((txt) => setReadme(txt))
      .catch((e) => props.onError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoadingReadme(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const rows = available.filter((m) => {
      if (installedOnly && !installedByFolder.has(m.folderName)) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.folderName.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.author.toLowerCase().includes(q) ||
        (m.tags ?? []).some((t) => t.toLowerCase().includes(q))
      );
    });
    return rows;
  }, [available, filter, installedOnly, installedByFolder]);

  const selectedAvail = selected ? available.find((m) => m.folderName === selected) : null;
  const selectedInstalled = selected ? installedByFolder.get(selected) ?? null : null;

  async function installSelected() {
    if (!selected) return;
    setBusy(`install:${selected}`);
    props.onError(null);
    try {
      const res = await props.api.mods.install(selected);
      if (!res.ok) throw new Error(res.error);
      await refresh();
    } catch (e) {
      props.onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function uninstallSelected() {
    if (!selected) return;
    setBusy(`uninstall:${selected}`);
    props.onError(null);
    try {
      const res = await props.api.mods.uninstall(selected);
      if (!res.ok) throw new Error(res.error);
      await refresh();
    } catch (e) {
      props.onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function setEnabled(enabled: boolean) {
    if (!selected) return;
    setBusy(`enable:${selected}`);
    props.onError(null);
    try {
      const res = await props.api.mods.setEnabled(selected, enabled);
      if (!res.ok) throw new Error(res.error);
      await refresh();
    } catch (e) {
      props.onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card card--fill">
      <h2>Mods</h2>
      <div className="row modsToolbar">
        <input
          placeholder="Search mods…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          style={{ flex: 1 }}
        />
        <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={installedOnly} onChange={(e) => setInstalledOnly(e.target.checked)} />
          installed
        </label>
        <button onClick={refresh}>Refresh</button>
      </div>

      <div className="modsGrid">
        <div className="modsList">
          {visible.length === 0 ? (
            <div className="muted" style={{ padding: 12 }}>
              No mods found (repo might not exist yet).
            </div>
          ) : null}
          {visible.map((m) => {
            const inst = installedByFolder.get(m.folderName);
            const isSelected = selected === m.folderName;
            return (
              <button
                key={m.folderName}
                className={"modRow" + (isSelected ? " selected" : "")}
                onClick={() => setSelected(m.folderName)}
              >
                <div className="modRowTitle">
                  <span>{m.name}</span>
                  {inst ? <span className={"pill " + (inst.enabled ? "on" : "off")}>{inst.enabled ? "ON" : "OFF"}</span> : null}
                </div>
                <div className="modRowMeta">{m.description}</div>
              </button>
            );
          })}
        </div>

        <div className="modsDetail">
          {!selected ? (
            <div className="muted">Select a mod to view details.</div>
          ) : (
            <>
              <div className="detailHeader">
                <div>
                  <div style={{ fontWeight: 700 }}>{selectedAvail?.name ?? selected}</div>
                  <div className="muted">
                    {selectedAvail
                      ? `${selectedAvail.author} • v${selectedAvail.version} • ${selectedAvail.type}`
                      : "Unknown (not in repo list)"}
                  </div>
                </div>
                <div className="row">
                  {selectedInstalled ? (
                    <>
                      <button disabled={busy !== null} onClick={uninstallSelected}>
                        {busy === `uninstall:${selected}` ? "Uninstalling…" : "Uninstall"}
                      </button>
                      <button disabled={busy !== null} onClick={() => setEnabled(!selectedInstalled.enabled)}>
                        {busy === `enable:${selected}` ? "Updating…" : selectedInstalled.enabled ? "Disable" : "Enable"}
                      </button>
                    </>
                  ) : (
                    <button disabled={busy !== null} onClick={installSelected}>
                      {busy === `install:${selected}` ? "Installing…" : "Install"}
                    </button>
                  )}
                </div>
              </div>

              <div className="readme">
                {loadingReadme ? (
                  <div className="muted">Loading README…</div>
                ) : (
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{readme || "README is empty."}</ReactMarkdown>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

