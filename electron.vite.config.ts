import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";

const shared = resolve(__dirname, "src/shared");

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { "@shared": shared },
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, "src/main/index.ts"),
          localWhisperWorker: resolve(__dirname, "src/main/stt/localWhisperWorker.ts"),
          localKokoroWorker: resolve(__dirname, "src/main/tts/localKokoroWorker.ts"),
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { "@shared": shared },
    },
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, "src/preload/index.ts") },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, "src/renderer"),
    publicDir: resolve(__dirname, "src/assets"),
    resolve: {
      alias: {
        "@shared": shared,
        "@renderer": resolve(__dirname, "src/renderer/src"),
      },
    },
    plugins: [react()],
    // transformers.js pulls in onnxruntime-web; let Vite ship it as-is instead of
    // pre-bundling (its wasm/worker assets don't survive esbuild pre-bundle well).
    optimizeDeps: {
      exclude: ["@huggingface/transformers"],
    },
    worker: {
      format: "es",
    },
    build: {
      rollupOptions: {
        input: {
          control: resolve(__dirname, "src/renderer/control.html"),
          overlay: resolve(__dirname, "src/renderer/overlay.html"),
        },
      },
    },
  },
});
