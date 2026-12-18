import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// GRAPHY-Next は plugin.json の `ui` の 1 ファイルだけを配る。カタログ（catalog.json）もここへ束ねる。
const pkg = JSON.parse(readFileSync(resolve(__dirname, "package.json"), "utf8"));

export default defineConfig({
  define: { __PLUGIN_VERSION__: JSON.stringify(pkg.version) },
  build: {
    target: "es2022",
    lib: { entry: resolve(__dirname, "src/ui.ts"), formats: ["es"], fileName: () => "ui.js" },
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: { output: { inlineDynamicImports: true } },
    sourcemap: false,
    minify: false,
  },
  test: { environment: "node", include: ["test/**/*.test.ts"] },
} as Parameters<typeof defineConfig>[0]);
