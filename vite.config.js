import { statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { rulesOnly } from "./src/contracts/check.js";

// The schema's titles and descriptions are for people. The browser gets the rules alone.
const slimContracts = {
  name: "slim-contracts",
  async load(file) {
    if (!/[\\/]src[\\/]contracts[\\/]schema\.js$/.test(file)) return null;
    const { default: schema } = await import(`${pathToFileURL(file)}?${statSync(file).mtimeMs}`);
    return `export default ${JSON.stringify(rulesOnly(schema))};`;
  },
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "CLIPR_");
  return {
    plugins: [react(), slimContracts],
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      proxy: {
        "/api": {
          target: env.CLIPR_API_PROXY_TARGET || "http://127.0.0.1:8000",
          changeOrigin: true,
          rewrite: (path) => path.startsWith("/api/v1/") ? path : path.replace(/^\/api(?=\/|$)/, ""),
        },
      },
    },
    preview: { host: "127.0.0.1" },
  };
});
