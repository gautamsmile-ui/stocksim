import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // On GitHub Pages the site lives under /<repo>/; VITE_BASE is set by the deploy workflow.
  base: process.env.VITE_BASE ?? "/",
  plugins: [react()],
  build: {
    rollupOptions: { output: { manualChunks: { recharts: ["recharts"], vendor: ["react", "react-dom", "react-router-dom", "@tanstack/react-query"] } } },
  },
  server: {
    port: 5173,
    host: true,
    proxy: { "/api": { target: process.env.VITE_API_PROXY ?? "http://localhost:8000", changeOrigin: true } },
  },
});
