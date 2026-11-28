import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";

const API_TARGET = process.env.VITE_API_TARGET ?? "http://localhost:4000";
const root = path.dirname(fileURLToPath(import.meta.url));

/** Public shell files (from /public) the service worker precaches alongside the hashed build assets. */
const PUBLIC_SHELL = ["/manifest.webmanifest", "/favicon.svg", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png", "/icons/apple-touch-icon.png"];

/**
 * Emits dist/sw.js from sw/sw.js with the build's static asset list and a content-hash version.
 * No plugin dependency. The worker caches static assets only — never API or Socket.IO traffic.
 */
function genixServiceWorker() {
  return {
    name: "genix-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle)
        .filter((file) => file.startsWith("assets/") && /\.(js|css|woff2?|svg|png|webp)$/.test(file))
        .map((file) => `/${file}`)
        .sort();
      const precache = [...assets, ...PUBLIC_SHELL];
      const version = createHash("sha256").update(precache.join("\n")).digest("hex").slice(0, 12);
      const source = readFileSync(path.join(root, "sw/sw.js"), "utf8")
        .replace('"__GENIX_BUILD__"', JSON.stringify(version))
        .replace("self.__GENIX_PRECACHE__ || []", JSON.stringify(precache));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig(({ command, mode }) => {
  // Production builds bake VITE_API_TARGET into the bundle (src/lib/config.js).
  // Without it the client calls its own origin, which only works when Express serves client/dist.
  if (command === "build" && !loadEnv(mode, process.cwd(), "VITE_").VITE_API_TARGET) {
    console.warn(
      "\n[genix] VITE_API_TARGET is not set: the build will call /api on its own origin. " +
        "Set it to the backend URL when the frontend is hosted separately (e.g. Vercel).\n",
    );
  }

  return {
    plugins: [react(), tailwindcss(), genixServiceWorker()],
    server: {
      port: 5173,
      // Same-origin in development: cookies and websockets go through the Vite proxy.
      proxy: {
        "/api": { target: API_TARGET, changeOrigin: false },
        "/socket.io": { target: API_TARGET, ws: true, changeOrigin: false },
      },
    },
    build: { sourcemap: false },
  };
});
