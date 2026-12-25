import { expect, test } from "@playwright/test";
import type { WorkspaceSettings, WorkspaceSettingsUpdate } from "../../src/types";

test("an admin can search a localized currency and save it independently of country", async ({
  page,
}) => {
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "sample");
    localStorage.setItem("prodwatch:app-mode", "inventory");
  });
  const account = {
    id: "1",
    name: "Ana",
    email: "ana@example.test",
    role: "admin",
    active: true,
    language: "es",
  };
  let settings: WorkspaceSettings = {
    businessName: "",
    contactEmail: "",
    businessMode: "multi",
    taxRate: 0.075,
    taxLabel: "Tax",
    receiptFooter: null,
    receiptLogoUrl: null,
    baseCurrency: "JPY",
    businessCountry: "DE",
    businessTimeZone: "Europe/Berlin",
    salesEnabled: true,
    updatedAt: "2026-06-24T21:00:00Z",
  };
  let sent: WorkspaceSettingsUpdate | undefined;
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
    if (path === "/settings" && route.request().method() === "PATCH") {
      sent = route.request().postDataJSON();
      settings = { ...settings, ...sent };
    }
    if (path === "/users/me/language" && route.request().method() === "PATCH") {
      account.language = route.request().postDataJSON().language;
      return route.fulfill({ json: account });
    }
    const samples: Record<string, unknown> = {
      "/settings": settings,
      "/settings/currencies": [
        { code: "VES", minorUnits: 2 },
        { code: "JPY", minorUnits: 0 },
        { code: "KWD", minorUnits: 3 },
      ],
      "/users/me": account,
      "/health": { status: "ok", database: "connected" },
      "/auth/bootstrap-status": { signupAllowed: false },
    };
    await route.fulfill({ json: samples[path] ?? [] });
  });
  await page.goto("/settings");
  const country = page.getByLabel("País del negocio");
  await country.click();
  await page.getByRole("option", { name: "Venezuela", exact: true }).click();
  const chooser = page.getByLabel("Moneda base", { exact: true });
  await expect(chooser).toContainText("JPY");
  await expect(page.getByRole("button", { name: /Usar la moneda sugerida.*VES/ })).toBeVisible();
  await chooser.click();
  const search = page.getByPlaceholder("Buscar monedas por nombre o código");
  await search.fill("jpY");
  await expect(page.getByRole("option", { name: /JPY/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /KWD/ })).toHaveCount(0);
  await search.fill("dinar");
  await page.getByRole("option", { name: /KWD/ }).click();
  await page.getByLabel("Zona horaria del negocio").click();
  await page.getByRole("option", { name: "America/Caracas", exact: true }).click();
  await page.getByRole("switch", { name: "Habilitar ventas" }).click();
  await page.getByRole("button", { name: "Guardar cambios", exact: true }).click();
  await expect
    .poll(() => sent)
    .toEqual({
      businessCountry: "VE",
      baseCurrency: "KWD",
      businessTimeZone: "America/Caracas",
      salesEnabled: false,
    });
  await page.reload();
  await expect(chooser).toContainText("KWD");
  await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
  await expect(page.getByLabel("Base currency", { exact: true })).toContainText(
    "KWD · Kuwaiti Dinar",
  );
  await expect(page.getByLabel("Business country")).toContainText("Venezuela");
  await expect(page.getByLabel("Business time zone")).toContainText("America/Caracas");
  await expect(page.getByRole("switch", { name: "Enable sales" })).not.toBeChecked();
});
