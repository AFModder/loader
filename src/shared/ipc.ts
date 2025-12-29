export type Settings = {
  gamePath: string | null;
  /**
   * Opt-in: install the "zDEV-..." UE4SS experimental build instead of the normal experimental build.
   * Defaults to false.
   */
  ue4ssDevBuild?: boolean;
};

export type GamePathStatus =
  | { ok: true; win64Path: string }
  | { ok: false; error: string };

export type UE4SSStatus =
  | { installed: true; ue4ssDir: string }
  | { installed: false; reason?: string };

export type AvailableMod = {
  id: string;
  folderName: string;
  name: string;
  version: string;
  author: string;
  description: string;
  type: "lua" | "cpp" | "mixed";
  tags?: string[];
  homepage?: string;
};

export type InstalledMod = {
  folderName: string;
  enabled: boolean;
  installPath: string;
};

export type IPC = {
  settings: {
    get(): Promise<Settings>;
    set(patch: Partial<Settings>): Promise<Settings>;
  };
  game: {
    autoDetectGamePath(): Promise<string | null>;
    pickGamePath(): Promise<string | null>;
    validateGamePath(gamePath: string): Promise<GamePathStatus>;
  };
  ue4ss: {
    status(): Promise<UE4SSStatus>;
    install(opts: { force: boolean; devBuild?: boolean }): Promise<{ ok: true } | { ok: false; error: string }>;
    uninstall(): Promise<{ ok: true } | { ok: false; error: string }>;
  };
  mods: {
    listAvailable(): Promise<AvailableMod[]>;
    refreshAvailable(): Promise<AvailableMod[]>;
    readme(folderName: string): Promise<string>;
    listInstalled(): Promise<InstalledMod[]>;
    install(folderName: string): Promise<{ ok: true } | { ok: false; error: string }>;
    uninstall(folderName: string): Promise<{ ok: true } | { ok: false; error: string }>;
    setEnabled(folderName: string, enabled: boolean): Promise<{ ok: true } | { ok: false; error: string }>;
  };
};

