const fs = require("node:fs");
const path = require("node:path");
const {WASI} = require("node:wasi");

async function main() {
  const [, , module, assets, packed, fixtures] = process.argv;
  const wasi = new WASI({
    version: "preview1",
    args: ["grace-render", "/assets", "/packed", "/review/" + path.basename(fixtures)],
    preopens: {"/assets": assets, "/packed": packed, "/review": path.dirname(fixtures)},
    returnOnExit: true
  });
  const {instance} = await WebAssembly.instantiate(fs.readFileSync(module), wasi.getImportObject());
  process.exitCode = wasi.start(instance);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
