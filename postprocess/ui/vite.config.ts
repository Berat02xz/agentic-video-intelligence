import { fileURLToPath, URL } from "node:url"
import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8000",
      "/data": {
        target: "http://127.0.0.1:8000",
        configure(proxy) {
          proxy.on("proxyRes", (response, request) => {
            // Match production preview caching even while an older server owns a running job.
            if (response.statusCode === 200 && request.url?.includes("/.preview/v1/")) response.headers["cache-control"] = "private, max-age=3600"
          })
        },
      },
    },
  },
  test: { environment: "jsdom", restoreMocks: true },
})
