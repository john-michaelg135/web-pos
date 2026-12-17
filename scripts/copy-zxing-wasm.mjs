// Issue #168: web-pos serves the QR decoder's WebAssembly itself (public/vendor/zxing), so scanning a PWD ID never
// loads code from a CDN. Runs before `dev` and `build`; the copy is not committed.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const source = require.resolve("zxing-wasm/reader/zxing_reader.wasm");
const target = path.join(import.meta.dirname, "..", "public", "vendor", "zxing", "zxing_reader.wasm");

mkdirSync(path.dirname(target), { recursive: true });
copyFileSync(source, target);
console.log(`copied zxing_reader.wasm to ${path.relative(process.cwd(), target)}`);
