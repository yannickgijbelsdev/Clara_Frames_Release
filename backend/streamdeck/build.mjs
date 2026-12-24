// Makes the files that people install: bin/plugin.js and the icons.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { strToU8, zipSync } from "fflate";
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
  const icon = { mix: "fade", output: "stream", flow: "next", key: "grid" }[kind] || kind;
  write(`${Icon}.svg`, listIcon(icon));
  write(`${States[0].Image}.svg`, keyImage({ icon }));
}
// The mark of Clara, in white.
write("imgs/category.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="-32 0 256 256"><path fill="#fff" d="M124 8h35L41 106l142 142h-34L8 106z"/></svg>');

// A profile per kind of Stream Deck, with our "key" on every place. The same files as the Stream Deck
// app exports, checked against the profiles in Elgato's own sample plugin "Lights Out".
const uuid = (name) => createHash("sha256").update(`clara-frames ${name}`).digest("hex").slice(0, 32)
  .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12})$/, "$1-$2-4$3-8$4-$5");
const pageFolder = (id) => {
  const bits = BigInt(`0x${id.replaceAll("-", "")}`) << 2n;
  const letters = Array.from({ length: 26 }, (_, i) => "0123456789ABCDEFGHIJKLMNOPQRSTVW"[Number((bits >> BigInt(5 * (25 - i))) & 31n)]);
  return `${letters.join("")}Z`;
};
const DEVICES = {
  sd: ["20GAA9901", 5, 3], mini: ["20GAI9901", 3, 2], xl: ["20GAT9901", 8, 4], mobile: ["VSD2/WiFi", 8, 8],
  neo: ["20GBJ9901", 4, 2, { Neo: 0 }], plus: ["20GBD9901", 4, 2, { Encoder: 4 }],
};
mkdirSync(new URL("profiles", out), { recursive: true });
for (const [name, [model, columns, rows, more = {}]] of Object.entries(DEVICES)) {
  const action = (place) => ({
    ActionID: uuid(`${name} ${place}`), LinkedTitle: true, Name: "Clara Frames key", Settings: {}, State: 0,
    States: [{ FontFamily: "", FontSize: 10, FontStyle: "", FontUnderline: false, OutlineThickness: 2, ShowTitle: true, TitleAlignment: "bottom", TitleColor: "#ffffff" }],
    UUID: `${manifest.UUID}.key`,
  });
  const fill = (type, across, down) => Object.fromEntries(Array.from({ length: across * down }, (_, i) => `${Math.floor(i / down)},${i % down}`).map((place) => [place, action(`${type} ${place}`)]));
  const page = (full) => ({
    Controllers: [{ Actions: full ? fill("Keypad", columns, rows) : {}, Type: "Keypad" },
      ...Object.entries(more).map(([type, count]) => ({ Actions: full ? fill(type, count, 1) : {}, Type: type }))],
    Icon: "", Name: "",
  });
  const root = `${uuid(name).toUpperCase()}.sdProfile/`, main = uuid(`${name} main`), empty = uuid(`${name} default`);
  const files = {
    [`${root}manifest.json`]: { Device: { Model: model, UUID: "" }, Name: "Clara Frames", Pages: { Current: main, Default: empty, Pages: [main] }, Version: "2.0" },
    [`${root}Profiles/${pageFolder(main)}/manifest.json`]: page(true),
    [`${root}Profiles/${pageFolder(empty)}/manifest.json`]: page(false),
  };
  write(`profiles/${name}.streamDeckProfile`, zipSync(
    Object.fromEntries(Object.entries(files).map(([path, json]) => [path, strToU8(JSON.stringify(json))])), { mtime: new Date(2026, 0, 1) }));
}
