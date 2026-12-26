import { expect, test } from "@playwright/test";
import type { BestSellersReport } from "../../src/services/transactions.service";

test.use({ timezoneId: "Pacific/Honolulu" });

const copy = {
  en: {
    mode: "Best sellers",
    from: "From business date",
    to: "Through business date",
    warehouse: "Warehouse",
    rankBy: "Rank by",
    netSales: "Net sales before tax",
    pieces: "pieces",
    unreachable: "Unable to load the settlement report",
    retry: "Try again",
    missing: /no identifiable product, currency or verifiable amount/,
    invalid: /The end date must be on or after the start date/,
    empty: "No products to rank for these dates and site",
    amount: "-10.1250",
  },
  es: {
    mode: "Productos más vendidos",
    from: "Desde la fecha comercial",
    to: "Hasta la fecha comercial",
    warehouse: "Almacén",
    rankBy: "Ordenar por",
    netSales: "Ventas netas antes de impuestos",
    pieces: "piezas",
    unreachable: "No se pudo cargar el informe de liquidación",
    retry: "Reintentar",
    missing: /sin un producto, una moneda o un importe verificable/,
    invalid: /La fecha final debe ser igual o posterior a la inicial/,
    empty: "No hay productos para clasificar en estas fechas y almacén",
    amount: "-10,1250",
  },
};

for (const language of ["en", "es"] as const) {
  test(`filters and retries the ${language} best-seller rankings`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date("2026-08-11T04:00:00Z"));
    await page.addInitScript(() => {
      sessionStorage.setItem("prodwatch:access-token", "test-session");
      localStorage.setItem("prodwatch:app-mode", "selling");
    });
    const local = copy[language];
    const site = { id: "caracas", name: "Tienda Caracas", location: "Caracas" };
    const timeZone = "America/Caracas";
    const apple = { productId: "apple", name: "Manzana ácida", sku: "MZA-LARGA-0001" };
    const bread = { productId: "bread", name: "Pan", sku: "PAN-001" };
    const rice = { productId: "rice", name: "Arroz", sku: "ARR-001" };
    const report: BestSellersReport = {
      timeZone,
      startsAt: "2026-08-01T04:00:00Z",
      endsBefore: "2026-08-12T04:00:00Z",
      undatedCorrections: 0,
      unitsIncomplete: false,
      netSalesIncomplete: true,
      byUnits: [
        {
          denomination: "PIECE",
          rows: [
            { ...apple, total: "5" },
            { ...bread, total: "2" },
          ],
        },
        { denomination: "KG", rows: [{ ...rice, total: "1.250" }] },
      ],
      byNetSales: [
        { denomination: "USD", rows: [{ ...bread, total: "10.00" }] },
        { denomination: "CLF", rows: [{ ...apple, total: "-10.1250" }] },
      ],
    };
    const responses: Record<string, unknown> = {
      "/users/me": {
        id: "cashier",
        ecosystemId: "fixture",
        role: "cashier",
        active: true,
        language,
        name: "Fixture",
      },
      "/warehouses": [site],
      "/settings": { businessTimeZone: timeZone, businessMode: "single", salesEnabled: true },
      "/transactions": [],
      "/transactions/settlement": { ...report, sales: [], rows: [] },
      "/health": { status: "ok", database: "connected" },
    };
    let unavailable = true;
    await page.route("**/api/v1/**", (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace("/api/v1", "");
      if (path !== "/transactions/settlement/best-sellers") {
        return route.fulfill({ json: responses[path] ?? [] });
      }
      if (unavailable)
        return route.fulfill({ status: 503, json: { error: "fixture unavailable" } });
      const warehouseId = url.searchParams.get("warehouseId");
      const to = url.searchParams.get("to");
      expect(url.searchParams.get("from")).toBe("2026-08-01");
      if (to === "2026-08-02") {
        expect(warehouseId).toBe(site.id);
        return route.fulfill({
          json: { ...report, byUnits: [], byNetSales: [], netSalesIncomplete: false },
        });
      }
      expect(to).toBe("2026-08-11");
      return route.fulfill({
        json: warehouseId ? { ...report, byNetSales: report.byNetSales.slice(1) } : report,
      });
    });

    await page.goto("/transactions");
    await page.getByRole("button", { name: local.mode }).click();
    await expect(page.getByLabel(local.from)).toHaveValue("2026-08-01");
    await expect(page.getByLabel(local.to)).toHaveValue("2026-08-11");
    await expect(page.getByRole("alert")).toContainText(local.unreachable);
    unavailable = false;
    await page.getByRole("button", { name: local.retry }).click();
    const pieces = page.getByRole("table", { name: local.pieces });
    await expect(pieces.getByRole("row").nth(1)).toContainText(apple.name);
    await expect(pieces.getByRole("row").nth(2)).toContainText(bread.name);
    await expect(page.getByRole("table", { name: "kg" })).toBeVisible();

    await page.getByLabel(local.rankBy).selectOption("netSales");
    await expect(page.getByRole("columnheader", { name: local.netSales }).first()).toBeVisible();
    await expect(page.getByRole("status")).toContainText(local.missing);
    await expect(page.getByRole("table", { name: "CLF" })).toContainText(local.amount);
    await expect(page.getByRole("table", { name: "USD" })).toBeVisible();
    await page.getByLabel(local.warehouse, { exact: true }).selectOption(site.id);
    await expect(page.getByRole("table", { name: "USD" })).toHaveCount(0);
    await expect(page.getByRole("table", { name: "CLF" })).toContainText(local.amount);

    await page.getByLabel(local.to).fill("2026-07-31");
    await expect(page.getByText(local.invalid)).toBeVisible();
    await page.getByLabel(local.to).fill("2026-08-02");
    await expect(page.getByText(local.empty)).toBeVisible();
  });
}
