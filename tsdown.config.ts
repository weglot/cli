import { defineConfig } from "tsdown";

export default defineConfig({
  clean: true,
  entry: ["src/index.ts"],
  outDir: "build",
  format: ["esm"],
  platform: "node",
  target: "node22",
});
