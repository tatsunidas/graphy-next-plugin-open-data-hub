// 本体は plugin.json の `ui` の 1 ファイルだけを配る。ビルドした dist/ui.js を、配布する場所（直下）へ写す。
import { copyFileSync, statSync } from "node:fs";
copyFileSync("dist/ui.js", "ui.js");
console.log(`ui.js ${statSync("ui.js").size} bytes`);
