import fs from "node:fs/promises";
import path from "node:path";

const src = path.resolve("src/main/preload.cjs");
const dst = path.resolve("dist-electron/main/preload.cjs");

await fs.mkdir(path.dirname(dst), { recursive: true });
await fs.copyFile(src, dst);

