import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

export default defineConfig(({ command }) => ({
  base: process.env.VITE_BASE_PATH ?? (command === "build" ? "/ui/" : "./"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "path-browserify": fileURLToPath(
        new URL("./src/pathBrowserifyEsm.ts", import.meta.url),
      ),
    },
  },
  build: {
    outDir: "out",
    emptyOutDir: true,
    reportCompressedSize: false,
    sourcemap: false,
    chunkSizeWarningLimit: 5000,
  },
  // ── 仅开发环境生效（vite build 产物不含 proxy）────────────────────────────
  // 生产环境由 nginx 处理，对应规则：
  //   /agent-api/ → proxy_pass http://127.0.0.1:50001/  (nginx 末尾 / 自动去掉前缀)
  //   /guard/     → proxy_pass http://127.0.0.1:50001/guard/
  //   /           → proxy_pass http://127.0.0.1:15000    (保留完整路径)
  server: {
    port: 19000,
    strictPort: false,
    proxy: {
      // /agent-api/xxx → 127.0.0.1:50001/xxx (nginx 等效: 末尾 / 去掉前缀)
      "/agent-api": {
        target: "http://127.0.0.1:50001",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/agent-api/, ""),
      },
      // /guard/xxx → 127.0.0.1:50001/guard/xxx (nginx 等效: 保留前缀)
      "/guard": {
        target: "http://127.0.0.1:50001",
        changeOrigin: true,
      },
      // /api/xxx → 127.0.0.1:15000/api/xxx (nginx 等效: 保留完整路径)
      "/api": {
        target: "http://127.0.0.1:15000",
        changeOrigin: true,
      },
    },
  },
}));
