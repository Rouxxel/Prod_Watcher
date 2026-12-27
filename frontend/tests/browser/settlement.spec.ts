import { expect, test } from "@playwright/test";
import type { SettlementRow } from "../../src/services/transactions.service";

test.use({ timezoneId: "Pacific/Honolulu" });

test("shows Caracas settlement by native tender and keeps the date and site when switching language", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-08-11T04:00:00Z"));
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", "selling");
  });
  const site = { id: "caracas", name: "Tienda Caracas", location: "Caracas" };
  const defaults = {
    attribution: "SINGLE_SITE",
    change: "0.00",
    corrections: "0.00",
  } as const;
  const rows: SettlementRow[] = [
    {
      ...defaults,
      warehouseIds: [site.id],
      currency: "USD",
      method: "CARD",
      received: "4.00",
      net: "4.00",
    },
    {
      ...defaults,
      warehouseIds: [site.id],
      currency: "VES",
      method: "CASH",
      received: "350.00",
      change: "50.00",
      net: "300.00",
    },
    {
      ...defaults,
      warehouseIds: [site.id],
      currency: "CLF",
      method: "TRANSFER",
      received: "9007199254740991.0001",
      net: "9007199254740991.0001",
    },
    {
      ...defaults,
      attribution: "UNKNOWN_SITE",
      warehouseIds: [],
      currency: null,
      method: "UNCLASSIFIED",
      received: "1.00",
      net: "1.00",
    },
  ];
  const settings = {
    businessCountry: "VE",
    businessTimeZone: "America/Caracas",
    baseCurrency: "USD",
    businessName: site.name,
    businessMode: "single",
    salesEnabled: true,
    taxRate: 0.16,
    taxLabel: "IVA",
  };
  const operator = {
    id: "cashier",
    ecosystemId: "fixture",
    role: "admin",
    active: true,
    language: "es",
    name: "Ana Prueba",
  };
  const responses: Record<string, unknown> = {
    "/users/me": operator,
    "/warehouses": [site],
    "/settings": settings,
    "/settings/currencies": [],
    "/transactions": [],
    "/health": { status: "ok", database: "connected" },
  };
  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/v1", "");
    if (path === "/transactions/settlement") {
      const businessDate = url.searchParams.get("businessDate");
      const siteFilter = url.searchParams.get("warehouseId");
      return route.fulfill({
        json: {
          businessDate,
          timeZone: settings.businessTimeZone,
          startsAt: "2026-08-11T04:00:00Z",
          endsBefore: "2026-08-12T04:00:00Z",
          undatedCorrections: businessDate === "2026-08-11" && !siteFilter ? 1 : 0,
          sales: [],
          rows:
            businessDate !== "2026-08-11" ? [] : siteFilter === site.id ? rows.slice(0, 3) : rows,
        },
      });
    }
    if (path === "/users/me/language") {
      operator.language = route.request().postDataJSON().language;
      return route.fulfill({ json: operator });
    }
    return route.fulfill({ json: responses[path] ?? [] });
  });

  await page.goto("/transactions");
  const settlement = page.getByRole("region", { name: "Liquidación diaria" });
  await expect(settlement.getByLabel("Fecha comercial")).toHaveValue("2026-08-11", {
    timeout: 30_000,
  });
  await expect(
    settlement
      .getByRole("row", { name: /USD.*Tarjeta/ })
      .getByRole("cell")
      .last(),
  ).toHaveText("4,00");
  const cash = settlement.getByRole("row", { name: /VES.*Efectivo/ }).getByRole("cell");
  await expect(cash.nth(3)).toHaveText("350,00");
  await expect(cash.nth(4)).toHaveText("50,00");
  await expect(cash.last()).toHaveText("300,00");
  await expect(settlement.getByRole("row", { name: /CLF/ }).getByRole("cell").last()).toHaveText(
    "9.007.199.254.740.991,0001",
  );
  await expect(settlement.getByRole("row", { name: /Sin clasificar/ })).toContainText(
    "Moneda sin registrar",
  );
  await expect(settlement.getByRole("status")).toContainText(
    "sin fecha de corrección registrada: 1",
  );

  await settlement.getByLabel("Almacén", { exact: true }).selectOption(site.id);
  await expect(settlement.getByRole("row", { name: /Sin clasificar/ })).toHaveCount(0);
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
  const english = page.getByRole("region", { name: "Daily settlement" });
  await expect(english.getByLabel("Business date")).toHaveValue("2026-08-11");
  await expect(english.getByLabel("Warehouse", { exact: true })).toHaveValue(site.id);
  await expect(
    english
      .getByRole("row", { name: /VES.*Cash/ })
      .getByRole("cell")
      .last(),
  ).toHaveText("300.00");
  await english.getByLabel("Warehouse", { exact: true }).selectOption("");
  await expect(english.getByRole("row", { name: /Unclassified/ })).toContainText(
    "Currency unrecorded",
  );
  await english.getByLabel("Business date").fill("2026-08-10");
  await expect(english.getByText("No settlement activity for this date and site")).toBeVisible();
});

const reportCopy = {
  en: {
    daily: "Running X report",
    monthly: "Monthly summary",
    close: "Z report",
    month: "Business month",
    day: "Business date",
    retry: "Try again",
    days: "Breakdown by business day",
    sales: "Sales and tax totals",
    tax: "Net tax collected",
    save: "Save Z report",
    print: "Print saved report",
    history: "No transactions yet",
    loadError: "Unable to load the settlement report",
    saveError: "Unable to save the close",
    open: "You can save a Z report after the business day ends.",
    amount: "11.90",
    refund: "-11.90",
  },
  es: {
    daily: "Informe X en curso",
    monthly: "Resumen mensual",
    close: "Informe Z",
    month: "Mes comercial",
    day: "Fecha comercial",
    retry: "Reintentar",
    days: "Desglose por día comercial",
    sales: "Totales de ventas e impuestos",
    tax: "Impuesto neto recaudado",
    save: "Guardar informe Z",
    print: "Imprimir informe guardado",
    history: "Todavía no hay transacciones",
    loadError: "No se pudo cargar el informe de liquidación",
    saveError: "No se pudo guardar el cierre",
    open: "Puedes guardar un informe Z cuando termine el día comercial.",
    amount: "11,90",
    refund: "-11,90",
  },
};

for (const language of ["en", "es"] as const) {
  test(`reviews ${language} X and monthly reports and reprints a saved Z after a later refund`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const copy = reportCopy[language];
    await page.clock.setFixedTime(new Date("2026-04-01T22:30:00Z"));
    await page.addInitScript(() => {
      sessionStorage.setItem("prodwatch:access-token", "test-session");
      localStorage.setItem("prodwatch:app-mode", "selling");
      window.print = () => document.documentElement.setAttribute("data-print-called", "true");
    });
    const firstDay = "2026-04-01";
    const secondDay = "2026-04-02";
    const timeZone = "Europe/Berlin";
    const site = { id: "berlin", name: "Berlin Original", location: "Berlin" };
    const sales = [
      {
        attribution: "SINGLE_SITE",
        warehouseIds: [site.id],
        currency: "EUR",
        sales: "11.90",
        refunds: "0",
        voids: "0",
        net: "11.90",
        taxCollected: "1.90",
      },
    ];
    const refund = [
      { ...sales[0], sales: "0", refunds: "11.90", net: "-11.90", taxCollected: "-1.90" },
    ];
    const bounds = {
      timeZone,
      startsAt: "2026-04-01T22:00:00Z",
      endsBefore: "2026-04-02T22:00:00Z",
    };
    const firstReport = {
      ...bounds,
      businessDate: firstDay,
      undatedCorrections: 0,
      sales,
      rows: [],
    };
    const close = {
      closedAt: "2026-04-01T22:30:00Z",
      closedBy: "admin",
      warehouseNames: { [site.id]: site.name },
      report: firstReport,
    };
    let monthUnavailable = true;
    let closeAttempts = 0;
    let corrected = false;
    const responses: Record<string, unknown> = {
      "/users/me": {
        id: "admin",
        ecosystemId: "fixture",
        role: "admin",
        active: true,
        language,
        name: "Fixture",
      },
      "/warehouses": [site],
      "/settings": { businessTimeZone: timeZone, businessMode: "single", salesEnabled: true },
      "/transactions": [],
      "/health": { status: "ok", database: "connected" },
    };
    await page.route("**/api/v1/**", (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace("/api/v1", "");
      const businessDate = url.searchParams.get("businessDate");
      if (path === "/transactions/settlement") {
        return route.fulfill({
          json: {
            ...firstReport,
            businessDate,
            sales: businessDate === firstDay ? sales : corrected ? refund : [],
          },
        });
      }
      if (path === "/transactions/settlement/monthly") {
        expect(url.searchParams.get("businessMonth")).toBe("2026-04");
        return monthUnavailable
          ? route.fulfill({ status: 503, json: { error: "fixture unavailable" } })
          : route.fulfill({
              json: {
                ...bounds,
                undatedCorrections: 0,
                rows: sales,
                days: [{ businessDate: firstDay, rows: sales }],
              },
            });
      }
      if (path === "/transactions/settlement/close") {
        if (route.request().method() === "POST") {
          expect(businessDate).toBe(firstDay);
          if (++closeAttempts === 1)
            return route.fulfill({ status: 503, json: { error: "fixture unavailable" } });
          return route.fulfill({ json: close });
        }
        return businessDate === firstDay && closeAttempts > 1
          ? route.fulfill({ json: close })
          : route.fulfill({ status: 404, json: { error: "no close" } });
      }
      return route.fulfill({ json: responses[path] ?? [] });
    });

    await page.goto("/transactions");
    await expect(page.getByRole("button", { name: copy.daily })).toHaveAttribute(
      "aria-pressed",
      "true",
      { timeout: 30_000 },
    );
    await expect(page.getByLabel(copy.day)).toHaveValue(secondDay);
    await page.getByLabel(copy.day).fill(firstDay);
    await expect(
      page.getByRole("table", { name: copy.sales }).getByRole("columnheader", { name: copy.tax }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("table", { name: copy.sales })
        .getByRole("row", { name: /Berlin Original.*EUR/ }),
    ).toContainText(copy.amount);

    await page.getByRole("button", { name: copy.monthly }).click();
    await expect(page.getByLabel(copy.month)).toHaveValue("2026-04");
    await expect(page.getByRole("alert")).toContainText(copy.loadError);
    monthUnavailable = false;
    await page.getByRole("button", { name: copy.retry }).click();
    await expect(page.getByRole("table", { name: copy.sales })).toBeVisible();
    await page.getByText(copy.days, { exact: true }).click();
    await expect(page.getByRole("table", { name: firstDay })).toContainText(copy.amount);

    await page.getByRole("button", { name: copy.close, exact: true }).click();
    await page.getByLabel(copy.day).fill(secondDay);
    await expect(page.getByText(copy.open)).toBeVisible();
    await expect(page.getByRole("button", { name: copy.save })).toHaveCount(0);
    await page.getByLabel(copy.day).fill(firstDay);
    await page.getByRole("button", { name: copy.save }).click();
    await expect(page.getByRole("alert")).toContainText(copy.saveError);
    await page.getByRole("button", { name: copy.save }).click();
    await expect(page.getByRole("button", { name: copy.print })).toBeVisible();

    corrected = true;
    site.name = "Berlin Renamed";
    await page.reload();
    await expect(page.getByRole("table", { name: copy.sales })).toContainText(copy.refund);
    await page.getByRole("button", { name: copy.close, exact: true }).click();
    await page.getByLabel(copy.day).fill(firstDay);
    await expect(page.getByRole("table", { name: copy.sales })).toContainText("Berlin Original");
    await expect(page.getByRole("table", { name: copy.sales })).toContainText(copy.amount);
    await expect(page.getByRole("table", { name: copy.sales })).not.toContainText(copy.refund);
    await page.getByRole("button", { name: copy.print }).click();
    await expect(page.locator("html")).toHaveAttribute("data-print-called", "true");
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("table", { name: copy.sales })).toBeVisible();
    await expect(page.getByRole("button", { name: copy.print })).toBeHidden();
    await expect(page.getByLabel(copy.day)).toBeHidden();
  });
}
