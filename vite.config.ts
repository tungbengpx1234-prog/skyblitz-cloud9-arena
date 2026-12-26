import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        leaderboard: resolve(__dirname, "leaderboard.html"),
        calloutShooter: resolve(__dirname, "callout-shooter.html"),
        calloutCaller: resolve(__dirname, "callout-caller.html"),
      },
    },
  },
});
