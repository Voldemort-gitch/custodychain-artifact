import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The frontend environment variable is REACT_APP_API_BASE_URL, so Vite is
// configured to expose that prefix.
// During `npm run dev`, unset variables fall back to the relative "/api"
// base which this proxy forwards to the local Express backend.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  envPrefix: "REACT_APP_API_",
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
    },
  },
});
