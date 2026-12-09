import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

// Reads VITE_SUPABASE_* from the parent app's .env.local so both apps share
// the same local Supabase stack without duplicating keys.
export default defineConfig({
  envDir: "..",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { port: 3002, strictPort: true },
  preview: { port: 3002 },
});
