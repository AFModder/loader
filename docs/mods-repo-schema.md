# AFModder/mods repository layout (v1)

This document defines how the mod index repository at `AFModder/mods` is structured so the Alchemy Factory Modloader can list, describe, and install mods reliably.

## Repository structure

Each top-level folder in the repo is a mod folder:

```
SomeModFolder/
  mod.json
  README.md
  Scripts/...
  dlls/...
```

### Required files
- `<ModFolderName>/mod.json`: Machine-readable metadata for the loader.
- `<ModFolderName>/README.md`: Human-readable description rendered in the loader UI.

### UE4SS mod contents
The loader does **not** rewrite mod contents. It copies the entire `<ModFolderName>` folder into the game’s UE4SS mods directory:

`<GamePath>/AlchemyFactory/Binaries/Win64/ue4ss/Mods/<ModFolderName>`

Your mod folder must already follow UE4SS conventions (e.g., Lua scripts in `Scripts/`, C++ mod DLLs in `dlls/`, etc.).

## `mod.json` schema (v1)

`mod.json` must be valid JSON with the following fields:

- `id` (string, required): Stable unique identifier (recommended: reverse-DNS or org-prefixed slug).
- `name` (string, required): Display name.
- `version` (string, required): Human version string (recommended: SemVer).
- `author` (string, required): Author name/handle.
- `description` (string, required): Short one-line description for list view.
- `type` (string, required): One of `lua`, `cpp`, `mixed`.
- `tags` (string[], optional): Tags for filtering/search.
- `homepage` (string, optional): Project URL.

### Folder naming rules
- `<ModFolderName>` must be unique within the repo.
- Recommended: `<ModFolderName>` matches `id` or a short slug derived from `id` (stable over time).

## Enable/disable behavior in the loader

The loader considers a mod **enabled** when this file exists:

`<GameWin64>/ue4ss/Mods/<ModFolderName>/enabled.txt`

The loader enables/disables mods by creating/removing `enabled.txt` (it does not edit scripts).

