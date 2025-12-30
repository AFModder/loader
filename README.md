# Alchemy Factory Modloader

Modloader for **Alchemy Factory**. It installs/configures **UE4SS**, and browses/install/enables mods from a GitHub repo (no separate mod hosting required).

![Mods screen](docs/assets/mods-screen.png)

## Features
- Configure the game install folder (Steam auto-detect + manual browse).
- Download/install UE4SS into:
  - `<GamePath>/AlchemyFactory/Binaries/Win64`
- Apply a known-good UE4SS config and signature files from this repo’s [`defaults/`](defaults).
- Browse mods from `AFModder/mods`:
  - View each mod’s `README.md` (rendered markdown)
  - Install / uninstall
  - Enable / disable

## Requirements
- Windows 10/11
- Alchemy Factory installed (Steam auto-detect works for common setups; manual selection always works)

## How it works (paths)
- **GamePath**: the game’s install folder, e.g. `F:\SteamLibrary\steamapps\common\Alchemy Factory`
- **UE4SS target**: `<GamePath>/AlchemyFactory/Binaries/Win64`
- **UE4SS mods**: `<GamePath>/AlchemyFactory/Binaries/Win64/ue4ss/Mods`
- **Enable/disable**: the loader toggles `<ModFolder>/enabled.txt`

## UE4SS download URL
By default the loader installs UE4SS from:

`https://github.com/UE4SS-RE/RE-UE4SS/releases/download/experimental-latest/UE4SS_v3.0.1-823-g3e2d111.zip`

In the UI you can opt-in to the **development** UE4SS build (the `zDEV-...` zip) from **Settings → UE4SS**.
This toggle also controls which **UE4SS defaults** get applied:
- **Non-dev**: consoles disabled, and on fresh installs UE4SS bundled mods are disabled (Keybinds kept enabled).
- **Dev**: consoles enabled and UE4SS bundled defaults are left as-is.

For internal testing/updates you can override the download URL by setting the environment variable `AFLOADER_UE4SS_ZIP_URL` when launching the app.

## Mods repository format
The loader expects a repo at `AFModder/mods` where each top-level folder is a mod, with a `mod.json` + `README.md` per mod folder.

See:
- [`docs/mods-repo-schema.md`](docs/mods-repo-schema.md)
- [`schemas/mod.schema.json`](schemas/mod.schema.json)

## Development
Install deps:

```bash
npm ci
```

Run in dev (Vite + TypeScript watch + Electron):

```bash
npm run dev
```

Build production bundles:

```bash
npm run build
```

Package a Windows installer + zip:

```bash
npm run dist
```

## CI / Release
- PRs and non-`main` pushes: build + test only (no release) via [`.github/workflows/ci.yml`](.github/workflows/ci.yml)
- `main` pushes: build + test + publish a rolling `latest` GitHub Release with artifacts named `YYYY.MM.DD+<sha>` via [`.github/workflows/release.yml`](.github/workflows/release.yml)

## Safety note
UE4SS injects into the game process and can affect game stability. Use at your own risk and keep backups of saves/configs.

