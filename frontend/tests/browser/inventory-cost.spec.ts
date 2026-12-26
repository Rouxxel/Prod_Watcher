import { expect, test } from "@playwright/test";
import type { GrossMargin, StockCost } from "../../src/services/inventory-cost.service";

test("shows stock and comparable margin in both languages and recovers from a report request failure", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    if (!localStorage.getItem("prodwatch:app-mode")) {
      localStorage.setItem("prodwatch:app-mode", "inventory");
    }
  });
  await page
    .context()
    .addCookies([{ name: "prodwatch-language", value: "en", domain: "127.0.0.1", path: "/" }]);
  const operator = {
    id: "admin",
    role: "admin",
    ecosystemId: "costing",
    active: true,
    language: "en",
    name: "Fixture user",
  };
  const site = { id: "site", name: "Central", location: "Main" };
  const stock: StockCost = {
    costing: { method: "WEIGHTED_AVERAGE", locked: true },
    unknownRows: 1,
    knownCost: [
      { currency: "EUR", amount: "14.50" },
      { currency: "USD", amount: "3" },
    ],
    rows: [
      {
        warehouseId: site.id,
        warehouseName: site.name,
        productName: "Café",
        productId: "coffee",
        sku: "CAFE-01",
        baseUnit: "KG",
        quantity: "2.5",
        unknownQuantity: "1.25",
        knownCost: [
          { currency: "EUR", amount: "14.50" },
          { currency: "USD", amount: "3" },
        ],
      },
    ],
    hasNext: false,
  };
  const margin: GrossMargin = {
    timeZone: "UTC",
    undatedCorrections: 0,
    rows: [
      {
        currency: "EUR",
        netRevenue: "100",
        coveredNetRevenue: "60",
        coveredCogs: "9.85",
        coveredMargin: "50.15",
        missingCostEvents: 1,
        currencyMismatchEvents: 1,
        unknownCurrencyEvents: 0,
      },
    ],
    nativeCogs: [
      { currency: "EUR", amount: "9.85" },
      { currency: "USD", amount: "3" },
    ],
  };
  let failStock = true;
  const mocks: Record<string, unknown> = {
    "/users/me": operator,
    "/warehouses": [site],
    "/health": { status: "ok", database: "connected" },
    "/products/search": { content: [], total: 0, size: 100, page: 0 },
    "/stock-movements/report": {
      cutoff: "snapshot",
      businessDay: "2026-12-26",
      businessTimeZone: "UTC",
      asOf: "2026-12-26T22:00:00Z",
      items: [],
      total: 0,
      totals: [],
      page: 0,
      size: 50,
    },
    "/settings": { businessMode: "single", salesEnabled: true, businessTimeZone: "UTC" },
    "/transactions/settlement": { undatedCorrections: 0, rows: [], sales: [] },
  };
  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice("/api/v1".length);
    if (path === "/users/me/language") {
      operator.language = route.request().postDataJSON().language;
      return route.fulfill({ json: operator });
    }
    if (path === "/stock-movements/cost/stock") {
      if (failStock) {
        failStock = false;
        return route.fulfill({ status: 503, json: { code: "TEMPORARY" } });
      }
      return route.fulfill({ json: stock });
    }
    if (path === "/stock-movements/cost/margin") return route.fulfill({ json: margin });
    return route.fulfill({ json: mocks[path] ?? [] });
  });

  await page.goto("/");
  await page.locator("summary").getByText("Stock at cost").click();
  await expect(page.getByRole("alert")).toContainText("Could not load the cost report");
  await page.getByRole("alert").getByRole("button", { name: "Try again" }).click();
  const stockTable = page.getByRole("table", { name: "Stock at cost" });
  await expect(stockTable.getByRole("cell", { name: "1.25", exact: true })).toBeVisible();
  await expect(
    stockTable.getByRole("cell", { name: "14.5 EUR · 3 USD", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Moving weighted average", { exact: false }).first()).toBeVisible();
  await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("es");
  await expect(page.getByRole("table", { name: "Inventario a costo" })).toContainText(
    "14,5 EUR · 3 USD",
  );

  await page.getByRole("combobox", { name: "Cambiar de modo" }).click();
  await page.getByRole("option", { name: "Modo ventas" }).click();
  await page.goto("/transactions");
  await page.locator("summary").getByText("Margen bruto realizado").click();
  const marginTable = page.getByRole("table", { name: "Margen bruto realizado" });
  await expect(marginTable).toContainText("50,15");
  await expect(marginTable).toContainText("1 operación con costo en otra moneda");
  await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
  await expect(page.getByRole("table", { name: "Realized gross margin" })).toContainText("50.15");
});
