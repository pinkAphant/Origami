import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const rootDir = import.meta.dirname;

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "three",
      "@react-three/fiber",
      "@react-three/drei",
      "@react-three/rapier",
      "@dimforge/rapier3d-compat",
      "koota",
      "zustand"
    ],
    alias: {
      "@pinkaphant/origami/cad": resolve(rootDir, "src/cad/index.ts"),
      "@pinkaphant/origami/cars": resolve(rootDir, "src/cars/index.ts"),
      "@pinkaphant/origami/craft": resolve(rootDir, "src/craft/index.ts"),
      "@pinkaphant/origami/ecs": resolve(rootDir, "src/ecs/index.ts"),
      "@pinkaphant/origami": resolve(rootDir, "src/index.ts"),
      "@khr3/c12": resolve(rootDir, "../khr3/packages/c12/src/index.ts"),
      "@khr3/roads": resolve(rootDir, "../khr3/packages/roads/src/index.ts"),
      "@khr3/world": resolve(rootDir, "../khr3/packages/world/src/index.ts")
    }
  },
  build: {
    outDir: "site-dist",
    emptyOutDir: true
  }
});
