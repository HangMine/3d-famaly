import { defineConfig } from "vite";
export default defineConfig({
  server: {
    // The same checkout also holds the private family database and media.
    fs: { allow: ["index.html", "web", "public", "node_modules"] },
    proxy: { "/api": "http://127.0.0.1:4386" },
  },
  build: { target: "es2022" },
});
