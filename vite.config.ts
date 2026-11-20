import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],

  // Keep Rust compiler errors visible in the `tauri dev` terminal
  clearScreen: false,
  server: {
    // Tauri's devUrl expects this exact port
    port: 1620,
    strictPort: true,
    host: "127.0.0.1",
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
