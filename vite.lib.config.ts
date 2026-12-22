import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const rootDir = import.meta.dirname;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@khr3/c12": resolve(rootDir, "../khr3/packages/c12/src/index.ts"),
      "@khr3/roads": resolve(rootDir, "../khr3/packages/roads/src/index.ts"),
      "@khr3/world": resolve(rootDir, "../khr3/packages/world/src/index.ts")
    }
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    lib: {
      entry: {
        index: resolve(rootDir, "src/index.ts"),
        cad: resolve(rootDir, "src/cad/index.ts"),
        cars: resolve(rootDir, "src/cars/index.ts"),
        craft: resolve(rootDir, "src/craft/index.ts"),
        ecs: resolve(rootDir, "src/ecs/index.ts")
      },
      formats: ["es"]
    },
    rollupOptions: {
      external: [
        /^react(\/.*)?$/,
        /^react-dom(\/.*)?$/,
        /^three(\/.*)?$/,
        /^@react-three\/.*/,
        /^@dimforge\/.*/,
        /^@khr3\/(core|r3f)(\/.*)?$/,
        /^@pinkaphant\/ecctrl(\/.*)?$/,
        /^koota(\/.*)?$/,
        /^maath(\/.*)?$/,
        /^zustand(\/.*)?$/
      ]
    }
  }
});
