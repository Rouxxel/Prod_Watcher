import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join } from "node:path";

const { PRODWATCH_DEMO_FIXTURE_API: api, PRODWATCH_DEMO_FIXTURE_FRONTEND: frontend,
  PRODWATCH_DEMO_FIXTURE_PASSWORD: password } = process.env;
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/);
assert.ok(frontend && password);
const { chromium } = createRequire(join(frontend, "package.json"))("playwright");
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
await new Promise((resolve) => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const vite = spawn(process.execPath, [
  join(frontend, "node_modules", "vite", "bin", "vite.js"),
  "dev", "--host", "127.0.0.1", "--port", String(port), "--strictPort",
], {
  cwd: frontend,
  env: {
    ...process.env,
    VERCEL: "1",
    VITE_API_BASE_URL: `${origin}/api/v1`,
    VITE_SUPABASE_URL: origin,
    VITE_SUPABASE_ANON_KEY: "local-browser-fixture",
  },
  stdio: ["ignore", "inherit", "inherit"],
  windowsHide: true,
});
let browser;
try {
  const readyBy = Date.now() + 90_000;
  while (true) {
    assert.ok(vite.exitCode === null, "The isolated Vite server exited");
    try {
      if ((await fetch(origin + "/login", { signal: AbortSignal.timeout(1500) })).ok) break;
    } catch {
      // Wait for Vite to finish starting.
    }
    assert.ok(Date.now() < readyBy, "The isolated Vite server did not become ready");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const { expect } = createRequire(join(frontend, "package.json"))("@playwright/test");
  browser = await chromium.launch();
  const output = process.env.PRODWATCH_DEMO_BROWSER_OUTPUT;
  if (output) await mkdir(output, { recursive: true });

  async function signIn(email, language, testIP) {
    const page = await browser.newPage({ locale: language, viewport: { width: 1280, height: 800 } });
    const spanish = language === "es";
    await page.route(origin + "/api/v1/**", async (route) => {
      const initial = route.request();
      const url = new URL(initial.url());
      const target = api + url.pathname.slice("/api/v1".length) + url.search;
      const response = await fetch(target, {
        method: initial.method(),
        headers: {
          ...((await initial.headerValue("authorization")) ?
            { Authorization: await initial.headerValue("authorization") } : {}),
          "Content-Type": "application/json",
          "X-Forwarded-For": testIP,
        },
        body: initial.postDataBuffer(),
        redirect: "manual",
      });
      if (response.status >= 400) {
        console.error(`${initial.method()} ${url.pathname} returned ${response.status}`);
      }
      await route.fulfill({
        status: response.status,
        contentType: response.headers.get("content-type") ?? "application/json",
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    await page.goto(origin + "/login");
    await page.getByLabel(spanish ? "Correo electrónico" : "Email").fill(email);
    await page.getByLabel(spanish ? "Contraseña" : "Password", { exact: true }).fill(password);
    await page.locator('form button[type="submit"]').click();
    await page.getByRole("button", { name: /^(Inventory Mode|Modo inventario)/i }).click({ timeout: 30_000 });
    return page;
  }

  const alex = await signIn("alex@acme.co", "en", "192.0.2.171");
  await alex.locator('a[href="/warehouses"]').first().click();
  await expect(alex.getByRole("heading", { name: "Warehouses", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(alex.getByText("Central Depot", { exact: true }).first()).toBeVisible();
  await expect(alex.getByText("North Hub", { exact: true }).first()).toBeVisible();
  if (output) await alex.screenshot({ path: join(output, "owner-warehouses.png") });
  await alex.locator('a[href="/products"]').first().click();
  await expect(alex.getByRole("heading", { name: "Products", exact: true })).toBeVisible({ timeout: 30_000 });
  if (output) await alex.screenshot({ path: join(output, "owner-products.png") });
  await alex.close();

  const sam = await signIn("sam@acme.co", "es", "192.0.2.172");
  await sam.locator('a[href="/warehouses"]').first().click();
  await expect(sam.getByRole("heading", { name: "Almacenes", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(sam.getByText("North Hub", { exact: true }).first()).toBeVisible();
  await expect(sam.getByText("Central Depot", { exact: true })).toHaveCount(0);
  if (output) await sam.screenshot({ path: join(output, "staff-almacenes.png") });
  await sam.locator('a[href="/stock-movements"]').first().click();
  await expect(sam.getByRole("heading", { name: "Movimientos de inventario", exact: true })).toBeVisible({ timeout: 30_000 });
  if (output) await sam.screenshot({ path: join(output, "staff-movimientos.png") });
  await sam.close();
  console.log("Chromium verified English owner and Spanish North Hub staff using real seed accounts and API data.");
} finally {
  try {
    await browser?.close();
  } finally {
    if (vite.exitCode === null) {
      vite.kill();
      await once(vite, "exit");
    }
  }
}
