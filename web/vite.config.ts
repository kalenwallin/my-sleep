import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { bridge } from "./bridge";
export default defineConfig({
  server: { host: "127.0.0.1", cors: false, fs: { allow: [".", "../mobile/src"] } },
  plugins: [bridge(), tanstackStart(), react()],
});
