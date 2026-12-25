import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:18473";
export default defineConfig({
  outputDir: "./node_modules/.cache/prodwatch-playwright",
  testDir: "./tests/browser",
  use: { baseURL, locale: "es-VE", browserName: "chromium" },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 18473",
    url: baseURL + "/login",
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      VERCEL: "1",
      VITE_API_BASE_URL: baseURL + "/api/v1",
      VITE_SUPABASE_URL: "http://127.0.0.1:18473",
      VITE_SUPABASE_ANON_KEY: "browser-test",
    },
  },
});
