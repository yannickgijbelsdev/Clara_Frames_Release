// The pages of frontend/src/clara-studio, as files for the window of the program: ../clara_playout/web
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const out = here("../clara_playout/web");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: { app: here("../../../frontend/src/clara-studio/window.jsx") }, outdir: out, bundle: true, minify: true, jsx: "automatic", target: "chrome110",
  alias: { "@": here("../../../frontend/src") }, nodePaths: [here("node_modules")], assetNames: "[name]", define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".png": "file", ".woff2": "file", ".js": "jsx" }, legalComments: "linked",
});
writeFileSync(`${out}/index.html`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clara Studio</title><meta name="viewport" content="width=device-width"><link rel="icon" href="mark.png"><link rel="stylesheet" href="app.css"><style>body{margin:0;background:#141516}</style></head><body><div id="root"></div><script src="app.js"></script></body></html>`);
