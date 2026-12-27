import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const exact = "9007199254740993.125";
const locations = [
  { id: "north", name: "North", location: "Berlin" },
  { id: "south", name: "South", location: "Hamburg" },
];

async function mockEnterprise(page: Page, language: "en" | "es") {
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", "inventory");
    localStorage.setItem("prodwatch:working-location:shop:manager", "south");
  });
  const requests: URL[] = [];
  const catalog = Array.from({ length: 51 }, (_, n) => ({
    id: `product-${n}`,
    sku: `SKU-${String(n).padStart(2, "0")}`,
    name: `Product ${String(n).padStart(2, "0")}`,
    category: n === 50 ? "Coffee" : "Other",
    price: 1,
    priceCurrency: "EUR",
    stock: n === 50 ? 5 : 10,
    lowStockThreshold: 1,
    warehouseId: "south",
    stockByWarehouse: { north: n === 50 ? 3 : undefined, south: n === 50 ? 2 : 10 },
    images: [],
    ...(n === 50 ? { tax: { categoryCode: "reduced", priceConvention: "GROSS" } } : {}),
  }));
  const quantities = {
    baseUnit: "KG",
    opening: "9007199254740993.000",
    movement: "0.125",
    closing: exact,
    inTransit: "2.500",
  };
  const row = {
    ...quantities,
    productId: "product-50",
    sku: "SKU-50",
    productName: "Product 50",
    warehouseId: "north",
    warehouseName: "North",
  };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push(url);
    const path = url.pathname.slice("/api/v1".length);
    const q = url.searchParams;
    const index = Number(q.get("page") ?? 0);
    const size = Number(q.get("size") ?? 50);
    if (path === "/products/search") {
      const north = q.get("warehouseId") === "north";
      const scopedCatalog = catalog
        .filter((product) => !north || product.stockByWarehouse.north !== undefined)
        .map((product) => ({
          ...product,
          stock: north
            ? (product.stockByWarehouse.north ?? 0)
            : q.get("warehouseId") === "south"
              ? product.stockByWarehouse.south
              : product.stock,
        }));
      const matches = scopedCatalog.filter(
        (product) =>
          (!q.get("search") ||
            product.sku.toLowerCase().includes(q.get("search")!.toLowerCase())) &&
          (!q.get("category") || product.category === q.get("category")) &&
          (q.get("lowStock") !== "true" || product.stock <= product.lowStockThreshold),
      );
      return route.fulfill({
        json: {
          content: matches.slice(index * size, (index + 1) * size),
          page: index,
          size,
          total: matches.length,
        },
      });
    }
    if (path.startsWith("/stock-movements/report")) {
      const snapshot = {
        cutoff: "pinned",
        businessDay: q.get("businessDay") ?? "2030-01-02",
        businessTimeZone: "Europe/Berlin",
        asOf: `${q.get("businessDay") ?? "2030-01-02"}T15:30:00Z`,
        page: index,
        size,
      };
      const filtered = q.get("warehouseId") === "north";
      if (path.endsWith("/export.csv")) {
        return route.fulfill({
          contentType: "text/csv",
          headers: { "X-Report-Cutoff": snapshot.cutoff },
          body:
            [
              "productId,sku,productName,warehouseId,warehouseName,baseUnit,opening,movement,closing,inTransit",
              `${row.productId},"${row.sku}","${row.productName}",${row.warehouseId},"${row.warehouseName}",${row.baseUnit},${row.opening},${row.movement},${row.closing},${row.inTransit}`,
            ].join("\r\n") + "\r\n",
        });
      }
      if (path.endsWith("/movements")) {
        return route.fulfill({
          json: {
            ...snapshot,
            total: 1,
            items: [
              {
                id: "movement",
                warehouseId: "north",
                kind: "RECEIPT",
                occurredAt: "2030-01-02T15:00:00Z",
                onHandDelta: "0.125",
                inTransitDelta: "-0.125",
              },
            ],
          },
        });
      }
      return route.fulfill({
        json: {
          ...snapshot,
          items: [
            index === 0 || filtered
              ? row
              : { ...row, warehouseName: "South", warehouseId: "south" },
          ],
          total: filtered ? 1 : 51,
          totals: [quantities],
        },
      });
    }
    const samples: Record<string, unknown> = {
      "/users/me": {
        id: "manager",
        ecosystemId: "shop",
        name: "Manager",
        role: "warehouse_manager",
        language,
        active: true,
      },
      "/warehouses": locations,
      "/settings": {
        businessName: "Shop",
        businessMode: "multi",
        baseCurrency: "EUR",
        taxRate: 0,
        taxLabel: "Tax",
        businessTimeZone: "Europe/Berlin",
        salesEnabled: true,
      },
      "/settings/currencies": [{ code: "EUR", minorUnits: 2 }],
      "/health": { status: "ok", database: "connected" },
    };
    return route.fulfill({ json: samples[path] ?? [] });
  });
  return requests;
}

test("the Spanish catalog filters and changes pages on the server", async ({ page }) => {
  const requests = await mockEnterprise(page, "es");
  await page.goto("/products");
  await expect(page.getByText("Página 1 de 2 · 51 resultados")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await expect(page.getByText("Página 2 de 2 · 51 resultados")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Product 50", exact: true })).toBeVisible();
  await page.getByPlaceholder("Buscar por nombre, SKU o código del proveedor…").fill("sku-50");
  await page.getByPlaceholder("Categoría exacta").fill("Coffee");
  await expect(page.getByText("Página 1 de 1 · 1 resultado")).toBeVisible();
  await expect
    .poll(() =>
      requests.some(
        (url) =>
          url.pathname.endsWith("/products/search") &&
          url.searchParams.get("search") === "sku-50" &&
          url.searchParams.get("category") === "Coffee" &&
          url.searchParams.get("page") === "0",
      ),
    )
    .toBe(true);
  expect(requests.some((url) => url.pathname.endsWith("/products"))).toBe(false);
});

for (const language of ["en", "es"] as const) {
  test(`catalog stock follows the filter and editing uses the default site (${language})`, async ({
    page,
  }) => {
    const english = language === "en";
    const warehouse = english ? "Warehouse" : "Almacén";
    const all = english ? "All warehouses" : "Todos los almacenes";
    await mockEnterprise(page, language);
    await page.goto("/products");
    await page.getByRole("button", { name: english ? "Next" : "Siguiente", exact: true }).click();
    const row = page.getByRole("row").filter({ has: page.getByRole("cell", { name: "SKU-50" }) });
    await expect(row.getByRole("cell", { name: "5", exact: true })).toBeVisible();
    await expect(row.getByRole("cell", { name: all, exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: warehouse, exact: true }).click();
    await page.getByRole("option", { name: "North", exact: true }).click();
    await expect(row.getByRole("cell", { name: "3", exact: true })).toBeVisible();
    await expect(row.getByRole("cell", { name: "North", exact: true })).toBeVisible();
    await expect(
      row.getByRole("button", { name: /^(Delete|Eliminar) Product 50$/ }),
    ).toBeDisabled();
    await row.getByRole("button", { name: /^(Edit|Editar) Product 50$/ }).click();
    const dialog = page.getByRole("dialog");
    const editWarehouse = dialog.getByRole("combobox", { name: warehouse });
    const stock = dialog.getByLabel(english ? "Stock" : "Existencias", { exact: true });
    const taxCategory = dialog.getByLabel(english ? "Tax category" : "Categoría fiscal", {
      exact: true,
    });
    await expect(editWarehouse).toHaveText("South");
    await expect(stock).toHaveValue("2");
    await expect(taxCategory).toHaveValue("reduced");
    await expect(taxCategory).toBeDisabled();
    await editWarehouse.click();
    await page.getByRole("option", { name: "North", exact: true }).click();
    await expect(stock).toHaveValue("3");
    await editWarehouse.click();
    await page.getByRole("option", { name: "South", exact: true }).click();
    await expect(stock).toHaveValue("2");
    const saved = page.waitForRequest(
      (request) =>
        request.method() === "PATCH" &&
        new URL(request.url()).pathname.endsWith("/products/product-50"),
    );
    await dialog
      .getByRole("button", { name: english ? "Save changes" : "Guardar cambios", exact: true })
      .click();
    const payload = (await saved).postDataJSON();
    expect(payload.warehouseId).toBe("south");
    expect(payload).not.toHaveProperty("stock");
    expect(payload).not.toHaveProperty("tax");
  });
}

for (const language of ["en", "es"] as const) {
  test(`workbook downloads the scoped report in employee language (${language})`, async ({
    page,
  }) => {
    await mockEnterprise(page, language);
    await page.route("**/report/export.xlsx?**", (route) =>
      route.fulfill({
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        body: "fixture workbook bytes",
      }),
    );
    await page.goto("/warehouses?cutoff=pinned&reportWarehouseId=south");
    const requested = page.waitForRequest("**/report/export.xlsx?**");
    const file = page.waitForEvent("download");
    await page.getByRole("button", { name: /Download workbook|Descargar libro/ }).click();
    const params = new URL((await requested).url()).searchParams;
    expect(Object.fromEntries(params)).toEqual({
      cutoff: "pinned",
      warehouseId: "south",
      language,
    });
    expect((await file).suggestedFilename()).toBe(
      language === "es" ? "inventario-2030-01-02.xlsx" : "inventory-2030-01-02.xlsx",
    );
  });

  test(`explains the warehouse failure when downloading a report (${language})`, async ({
    page,
  }) => {
    await mockEnterprise(page, language);
    let finishExport!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishExport = resolve;
    });
    await page.route("**/report/export.xlsx?**", async (route) => {
      await pending;
      await route.fulfill({
        status: 404,
        json: { code: "REPORT_WAREHOUSE_NOT_FOUND", detail: "Private report failure details" },
      });
    });
    await page.goto("/warehouses?cutoff=pinned&reportWarehouseId=south");
    const button = page.getByRole("button", { name: /Download workbook|Descargar libro/ });
    await button.click();
    const progress = page
      .getByRole("status")
      .filter({ hasText: /Preparing download|Preparando la descarga/ });
    try {
      await expect(progress).toBeVisible();
      await expect(button).toBeDisabled();
    } finally {
      finishExport();
    }
    const toast = page.locator('[data-sonner-toast][data-type="error"]');
    const en = language === "en";
    await expect(toast).toContainText(
      en
        ? "Could not download the inventory workbook."
        : "No se pudo descargar el libro de inventario.",
    );
    await expect(toast).toContainText(
      en
        ? "The selected warehouse is unavailable for this report."
        : "El almacén seleccionado no está disponible para este informe.",
    );
    await expect(toast).not.toContainText("Private report failure details");
    await expect(progress).toHaveCount(0);
    await expect(button).toBeEnabled();
  });

  test(`a pending CSV keeps its original business day (${language})`, async ({ page }) => {
    await mockEnterprise(page, language);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/report/export.csv?**", async (route) => {
      await pending;
      await route.fallback();
    });
    await page.goto("/");
    const download = page.waitForEvent("download");
    const requested = page.waitForRequest("**/report/export.csv?**");
    await page.getByRole("button", { name: /Download CSV|Descargar CSV/ }).click();
    await requested;
    try {
      await expect(
        page.getByRole("status").filter({ hasText: /Preparing download|Preparando la descarga/ }),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: /Download CSV|Descargar CSV/ })).toBeDisabled();
      const day = page.locator("#inventory-report-day");
      await day.fill("2025-03-01");
      await page
        .getByRole("button", { name: language === "en" ? "Run report" : "Generar informe" })
        .click();
      await expect(
        page.getByRole("button", { name: language === "en" ? "Run report" : "Generar informe" }),
      ).toBeEnabled();
      await expect(day).toHaveValue("2025-03-01");
    } finally {
      release();
    }
    expect((await download).suggestedFilename()).toBe("inventory-2030-01-02.csv");
    await expect(
      page.getByRole("status").filter({ hasText: /Preparing download|Preparando la descarga/ }),
    ).toHaveCount(0);
  });

  test(`PDF controls download selected sections with the displayed scope (${language})`, async ({
    page,
  }) => {
    const en = language === "en";
    await mockEnterprise(page, language);
    await page.route("**/report/export.pdf?**", (route) =>
      route.fulfill({ contentType: "application/pdf", body: "%PDF fixture" }),
    );
    await page.goto("/warehouses?cutoff=pinned&reportWarehouseId=south");
    const menu = page.getByRole("button", {
      name: en ? "Download section PDF" : "Descargar sección en PDF",
    });
    const full = page.getByRole("button", {
      name: en ? "Download inventory PDF" : "Descargar inventario en PDF",
    });
    const reports = [
      ["full", "", en ? "inventory" : "inventario"],
      ["products", en ? "Products" : "Productos", en ? "products" : "productos"],
      ["warehouses", en ? "Warehouses" : "Almacenes", en ? "warehouses" : "almacenes"],
      [
        "stock-movements",
        en ? "Stock Movements" : "Movimientos de inventario",
        en ? "stock-movements" : "movimientos-de-inventario",
      ],
      [
        "inventory-audit",
        en ? "Inventory Audit" : "Auditoría de inventario",
        en ? "inventory-audit" : "auditoria-de-inventario",
      ],
    ] as const;
    for (const [section, label, filename] of reports) {
      if (label) await menu.click();
      const download = page.waitForEvent("download");
      const request = page.waitForRequest("**/report/export.pdf?**");
      await (label ? page.getByRole("menuitem", { name: label, exact: true }) : full).click();
      expect(Object.fromEntries(new URL((await request).url()).searchParams)).toEqual({
        cutoff: "pinned",
        warehouseId: "south",
        language,
        section,
      });
      expect((await download).suggestedFilename()).toBe(`${filename}-2030-01-02.pdf`);
    }

    await page.route("**/report/export.pdf?**", (route) =>
      route.fulfill({
        status: 422,
        json: { code: "REPORT_PDF_LIMIT", message: "PDF is too large" },
      }),
    );
    await full.click();
    await expect(
      page.getByText(en ? /^This PDF is too large\./ : /^Este PDF es demasiado grande\./),
    ).toBeVisible();
    await expect(full).toBeEnabled();
  });

  test(`an expired report page retains the business day and site on retry (${language})`, async ({
    page,
  }) => {
    const requests = await mockEnterprise(page, language);
    await page.route("**/stock-movements/report?**", (route) => {
      const query = new URL(route.request().url()).searchParams;
      return query.get("page") === "1"
        ? route.fulfill({ status: 404, json: { message: "Report unavailable" } })
        : route.fallback();
    });
    await page.goto("/warehouses?cutoff=pinned&reportWarehouseId=south");
    const day = page.locator("#inventory-report-day");
    await expect(day).toHaveValue("2030-01-02");
    await page.getByRole("button", { name: language === "en" ? "Next" : "Siguiente" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: /unavailable|disponible/ }),
    ).toBeVisible();
    await expect(day).toHaveValue("2030-01-02");
    await page
      .getByRole("button", { name: language === "en" ? "Run report" : "Generar informe" })
      .click();
    await expect
      .poll(() =>
        requests.some(
          (url) =>
            url.pathname.endsWith("/report") &&
            url.searchParams.get("businessDay") === "2030-01-02" &&
            url.searchParams.get("warehouseId") === "south" &&
            !url.searchParams.has("cutoff"),
        ),
      )
      .toBe(true);
  });
}

test("dashboard, report pages, warehouse drill-down and CSV use the same cutoff", async ({
  page,
}) => {
  const requests = await mockEnterprise(page, "en");
  await page.goto("/");
  const totals = page.getByRole("table", { name: "Totals by base unit" });
  await expect(totals.getByRole("cell", { name: exact, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Page 2 of 2 · 51 results")).toBeVisible();
  await expect(totals.getByRole("cell", { name: exact, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  await page.getByRole("link", { name: "North", exact: true }).click();
  await expect(page).toHaveURL(/cutoff=pinned.*reportWarehouseId=north/);
  await expect(page.locator("#inventory-report-warehouse")).toHaveValue("north");
  await expect(totals.getByRole("cell", { name: exact, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "View movements" }).click();
  const detail = page.getByRole("dialog");
  await expect(detail.getByText("Shipment receipt")).toBeVisible();
  await expect(detail.getByRole("cell", { name: "-0.125", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();

  const exportEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const exported = await exportEvent;
  expect(await readFile(await exported.path(), "utf8")).toContain(
    `"SKU-50","Product 50",north,"North",KG,9007199254740993.000,0.125,${exact},2.500`,
  );
  const reportRequests = requests.filter((url) => url.pathname.includes("/stock-movements/report"));
  expect(reportRequests.filter((url) => !url.searchParams.has("cutoff"))).toHaveLength(1);
  for (const path of ["/report", "/report/movements", "/report/export.csv"]) {
    expect(
      reportRequests
        .filter((url) => url.pathname.endsWith(path))
        .map((url) => [url.searchParams.get("warehouseId"), url.searchParams.get("cutoff")]),
      path,
    ).toContainEqual(["north", "pinned"]);
  }
  expect(
    await page.evaluate(() => localStorage.getItem("prodwatch:working-location:shop:manager")),
  ).toBe("south");
});
