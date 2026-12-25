import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/**", (route) =>
    route.fulfill({ json: { status: "ok", database: "connected", signupAllowed: true } }),
  );
});
test("a Spanish-speaking visitor can change languages without losing sign-in input", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  const email = page.getByLabel("Correo electrónico", { exact: true });
  await email.fill("trabajadora@example.test");
  await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#email")).toHaveValue("trabajadora@example.test");
  await expect(page.getByLabel("Show password")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Language", exact: true })).toHaveValue("en");
  await page.goto("/signup");
  await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("es");
  await expect(page.getByLabel("Correo electrónico", { exact: true })).toBeVisible();
  await page.goto("/confirm-email");
  await expect(page.getByRole("combobox", { name: "Idioma", exact: true })).toHaveValue("es");
});
test("server-rendered recovery pages isolate concurrent language preferences", async ({
  request,
}) => {
  const [spanish, english] = await Promise.all([
    request.get("/missing-page", {
      headers: { "Accept-Language": "de;q=1, es-VE;q=0.9, en;q=0.5" },
    }),
    request.get("/missing-page", {
      headers: { "Accept-Language": "es-VE", Cookie: "prodwatch-language=en" },
    }),
  ]);
  expect(await spanish.text()).toContain('lang="es"');
  expect(await english.text()).toContain('lang="en"');
  expect(await spanish.text()).toContain("Página no encontrada");
  expect(await english.text()).toContain("Page not found");
});
