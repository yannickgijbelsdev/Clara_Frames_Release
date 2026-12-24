// Makes the files that people install: bin/plugin.js and the icons.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { keyImage, listIcon } from "./src/icons.js";

const out = new URL("./com.koodh.clara-frames.sdPlugin/", import.meta.url);
const write = (path, text) => writeFileSync(new URL(path, out), text);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", out), "utf8"));

rmSync(new URL("bin", out), { recursive: true, force: true });
await build({
  entryPoints: [new URL("src/plugin.js", import.meta.url).pathname],
  outfile: new URL("bin/plugin.js", out).pathname,
  bundle: true, minify: true, platform: "node", format: "esm", target: "node24",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  external: ["bufferutil", "utf-8-validate"], // optional parts of ws
});
write("bin/package.json", '{ "type": "module" }\n');
write("bin/LICENSES.txt", ["@elgato/streamdeck", "ws"].map((name) =>
  `${name}\n\n${readFileSync(new URL(`node_modules/${name}/LICENSE`, import.meta.url), "utf8").trim()}\n`).join("\n\n"));

mkdirSync(new URL("imgs", out), { recursive: true });
for (const { UUID, Icon, States } of manifest.Actions) {
  const kind = UUID.split(".").pop();
  const icon = { mix: "fade", output: "stream", flow: "next" }[kind] || kind;
  write(`${Icon}.svg`, listIcon(icon));
  write(`${States[0].Image}.svg`, keyImage({ icon }));
}
// The mark of Clara, in white.
write("imgs/category.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="-32 0 256 256"><path fill="#fff" d="M124 8h35L41 106l142 142h-34L8 106z"/></svg>');
