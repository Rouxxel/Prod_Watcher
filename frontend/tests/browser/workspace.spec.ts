import { expect, test, type Page } from "@playwright/test";
import type {
  Product,
  StockMovement,
  Transaction,
  TransactionCreateInput,
  Warehouse,
  WorkspaceSettings,
} from "../../src/types";

const operator = {
  id: "user-1",
  name: "Ana Prueba",
  email: "ana@example.test",
  role: "admin",
  active: true,
};
const warehouse = { id: "warehouse-1", name: "Depósito Norte", location: "Local de prueba" };
const timestamp = "2025-08-12T12:30:00Z";
const settings = {
  businessName: "Tienda de prueba",
  contactEmail: operator.email,
  taxRate: 0.1,
  taxLabel: "IVA",
  receiptFooter: null,
  receiptLogoUrl: null,
  businessMode: "multi",
  updatedAt: timestamp,
};

async function mockWorkspace(
  page: Page,
  mode: "inventory" | "selling",
  role = "admin",
  locations = [warehouse],
  regionalSettings: Partial<WorkspaceSettings> = {},
) {
  await page.addInitScript((initialMode) => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", initialMode);
  }, mode);
  const product: Product = {
    id: "product-1",
    name: "Café",
    sku: "CAFE-1",
    category: "Bebidas",
    price: 10,
    priceCurrency: "USD",
    stock: 0,
    warehouseId: warehouse.id,
    lowStockThreshold: 1,
    images: [],
  };
  const catalog = [product];
  const visible = [product];
  const scans: { code: string | null; location: string | null }[] = [];
  const account = { ...operator, role, language: "es" };
  const movements: StockMovement[] = [];
  const transactions: Transaction[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (path === "/products/by-barcode" && request.method() === "GET") {
      const query = new URL(request.url()).searchParams;
      const code = query.get("barcode");
      scans.push({ code, location: query.get("warehouseId") });
      const matches = catalog.flatMap((p) =>
        (["BASE", "CASE"] as const)
          .filter(
            (kind) =>
              code && code === (kind === "BASE" ? p.units?.baseBarcode : p.units?.caseBarcode),
          )
          .map((kind) => ({
            product: p,
            kind,
            baseUnitsPerScan: kind === "BASE" ? 1 : p.units?.unitsPerCase,
          })),
      );
      return matches.length === 1
        ? route.fulfill({ json: matches[0] })
        : route.fulfill({
            status: matches.length ? 409 : 404,
            json: { message: "Barcode lookup failed" },
          });
    }
    if (request.method() === "PATCH" && path === "/users/me/language") {
      account.language = request.postDataJSON().language;
      return route.fulfill({ json: account });
    }
    if (request.method() === "POST" && (path === "/warehouses/first" || path === "/warehouses")) {
      if (path.endsWith("/first") && locations.length) return route.fulfill({ json: locations[0] });
      const added: Warehouse = {
        ...request.postDataJSON(),
        id: "warehouse-" + (locations.length + 1),
      };
      locations.push(added);
      return route.fulfill({ status: path.endsWith("/first") ? 200 : 201, json: added });
    }
    if (request.method() === "POST" && path === "/stock-movements") {
      const movement: StockMovement = {
        ...request.postDataJSON(),
        id: "move-1",
        productName: product.name,
        userId: operator.id,
        userName: operator.name,
        timestamp,
      };
      product.stock += movement.qty;
      movements.push(movement);
      return route.fulfill({ status: 201, json: movement });
    }
    if (request.method() === "POST" && path === "/transactions") {
      const sale: TransactionCreateInput = request.postDataJSON();
      const transaction: Transaction = {
        ...sale,
        id: "sale-1",
        cashierId: operator.id,
        cashierName: operator.name,
        status: "completed",
        timestamp,
      };
      transactions.push(transaction);
      return route.fulfill({ status: 201, json: transaction });
    }
    const responses: Record<string, unknown> = {
      "/users/me": account,
      "/users": [operator],
      "/products": visible,
      "/warehouses": locations,
      "/settings": { ...settings, ...regionalSettings },
      "/settings/currencies": [
        { code: "USD", minorUnits: 2 },
        { code: "VES", minorUnits: 2 },
        { code: "EUR", minorUnits: 2 },
        { code: "JPY", minorUnits: 0 },
        { code: "KWD", minorUnits: 3 },
      ],
      "/audit": [],
      "/transactions": transactions,
      "/stock-movements": movements,
      "/health": { status: "ok", database: "connected" },
      "/auth/bootstrap-status": { signupAllowed: false },
    };
    if (request.method() === "GET" && path in responses) {
      return route.fulfill({ json: responses[path] });
    }
    throw new Error(`Unexpected workspace API request: ${request.method()} ${path}`);
  });
  return { movements, locations, transactions, product, catalog, visible, scans };
}

const routes = [
  ["/", "inventory", "Panel de control", "Dashboard"],
  ["/products", "inventory", "Productos", "Products"],
  ["/warehouses", "inventory", "Almacenes", "Warehouses"],
  ["/stock-movements", "inventory", "Movimientos de inventario", "Stock Movements"],
  ["/audit", "inventory", "Auditoría de inventario", "Inventory Audit"],
  ["/users", "inventory", "Usuarios y roles", "Users & Roles"],
  ["/settings", "inventory", "Configuración", "Settings"],
  ["/cashier", "selling", "Caja", "Cashier"],
  ["/cart", "selling", "Carrito", "Cart"],
  ["/transactions", "selling", "Transacciones", "Transactions"],
] as const;

for (const [path, mode, spanish, english] of routes) {
  test(`switches the ${path} workspace page from Spanish to English`, async ({ page }) => {
    await mockWorkspace(page, mode);
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(spanish, { timeout: 15000 });
    await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(english);
    await expect(page.getByRole("combobox", { name: "Language", exact: true })).toHaveValue("en");
    expect(new URL(page.url()).pathname).toBe(path);
  });
}

test("sets up a named location and keeps it when a second location is added", async ({ page }) => {
  const { locations } = await mockWorkspace(page, "inventory", "admin", []);
  await page.goto("/warehouses");
  await page.getByRole("button", { name: "Agregar primera sede" }).click();
  const setup = page.getByRole("dialog", { name: "Agregar primera sede" });
  await setup.getByLabel("Nombre", { exact: true }).fill("Tienda principal");
  await setup.getByLabel("Ubicación", { exact: true }).fill("Local uno");
  await setup.getByRole("button", { name: "Crear sede" }).click();
  await expect(setup).toBeHidden();
  await expect(page.getByRole("heading", { name: "Tienda principal" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Agregar primera sede" })).toHaveCount(0);

  await page.getByRole("button", { name: "Agregar almacén" }).click();
  const warehouseDialog = page.getByRole("dialog", { name: "Agregar almacén" });
  await warehouseDialog.getByLabel("Nombre", { exact: true }).fill("Anexo");
  await warehouseDialog.getByLabel("Ubicación", { exact: true }).fill("Local dos");
  await warehouseDialog.getByRole("button", { name: "Crear almacén" }).click();
  await expect(warehouseDialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Anexo" })).toBeVisible();
  expect(locations.map(({ id }) => id)).toEqual(["warehouse-1", "warehouse-2"]);

  await page.reload();
  const location = page.getByRole("combobox", { name: "Sede de trabajo" });
  await expect(location).toHaveText("Tienda principal");
  await location.click();
  await page.getByRole("option", { name: "Anexo" }).click();
  await page.getByRole("link", { name: "Movimientos de inventario", exact: true }).click();
  await page.getByRole("button", { name: "Registrar movimiento", exact: true }).first().click();
  const movement = page.getByRole("dialog");
  await expect(movement.getByRole("combobox", { name: "Almacén de destino" })).toHaveText("Anexo");
});

test("clears a revoked working location before posting and keeps the movement draft", async ({
  page,
}) => {
  const annex = { id: "warehouse-2", name: "Anexo", location: "Local dos" };
  const { locations, movements } = await mockWorkspace(page, "inventory", "admin", [
    warehouse,
    annex,
  ]);
  await page.goto("/warehouses");
  await page.getByRole("combobox", { name: "Sede de trabajo" }).click();
  await page.getByRole("option", { name: "Anexo" }).click();
  await page.goto("/stock-movements");
  await page.getByRole("button", { name: "Registrar movimiento", exact: true }).first().click();
  const form = page.getByRole("dialog");
  const destination = form.getByRole("combobox", { name: "Almacén de destino" });
  await expect(destination).toHaveText("Anexo");
  await form.getByLabel("Cantidad", { exact: true }).fill("5");
  await form.getByLabel("Proveedor", { exact: true }).fill("Proveedor de prueba");
  locations.pop();
  const check = page.waitForResponse(
    (response) => new URL(response.url()).search === "?fresh=true",
  );
  await form.getByRole("button", { name: "Registrar movimiento", exact: true }).click();
  await check;
  await expect(form.getByRole("alert")).toHaveText(
    "Esta sede ya no está disponible. Selecciona una sede disponible.",
  );
  expect(movements).toHaveLength(0);
  expect(
    await page.evaluate(() => localStorage.getItem("prodwatch:working-location::user-1")),
  ).toBeNull();
  await expect(form.getByLabel("Cantidad", { exact: true })).toHaveValue("5");
  await expect(form.getByLabel("Proveedor", { exact: true })).toHaveValue("Proveedor de prueba");
  await expect(destination).toHaveText("Selecciona un almacén");

  await destination.click();
  await page.getByRole("option", { name: warehouse.name }).click();
  await form.getByRole("button", { name: "Registrar movimiento", exact: true }).click();
  await expect(form).toBeHidden();
  expect(movements).toMatchObject([{ qty: 5, toWarehouseId: warehouse.id }]);
});

test("retries an unacknowledged receipt with its original operation key after reload", async ({
  page,
}) => {
  await mockWorkspace(page, "inventory");
  const keys: string[] = [];
  await page.route("**/api/v1/stock-movements", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    keys.push(route.request().headers()["idempotency-key"]);
    if (keys.length === 1) return route.abort();
    return route.fallback();
  });
  await page.goto("/stock-movements");
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.getByRole("button", { name: "Registrar movimiento", exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Cantidad", { exact: true }).fill("5");
    await dialog.getByLabel("Proveedor", { exact: true }).fill("Proveedor");
    await dialog.getByRole("button", { name: "Registrar movimiento", exact: true }).click();
    await expect.poll(() => keys.length).toBe(attempt);
    if (attempt === 1) await page.reload();
    else await expect(dialog).toBeHidden();
  }
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});

test("receives inventory, switches a populated cart, and completes a sale in Spanish", async ({
  page,
}) => {
  await mockWorkspace(page, "inventory");
  await page.goto("/stock-movements");
  await page.getByRole("button", { name: "Registrar movimiento", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "Registrar movimiento de inventario" });
  await form.getByLabel("Cantidad", { exact: true }).fill("5");
  await form.getByLabel("Proveedor", { exact: true }).fill("Proveedor de prueba");
  await form.getByRole("button", { name: "Registrar movimiento", exact: true }).click();
  const movement = page.getByRole("row").filter({ hasText: "Café" });
  await expect(movement).toContainText("+5");
  await page.getByRole("combobox", { name: "Cambiar de modo" }).click();
  await page.getByRole("option", { name: "Modo ventas" }).click();
  const availableProduct = page.getByRole("button", { name: /Café.*CAFE-1/ });
  await expect(availableProduct).toContainText("En existencia: 5");
  await availableProduct.click();
  await page.getByRole("button", { name: "Aumentar la cantidad de Café" }).click();
  await page.getByRole("link", { name: /Ver carrito/ }).click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByRole("heading", { name: "Carrito", exact: true })).toBeVisible();
  const amount = (locale: string) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(22);
  for (const [language, locale] of [
    ["en", "en-US"],
    ["es", "es-VE"],
  ] as const) {
    await page
      .getByRole("combobox", { name: language === "en" ? "Idioma" : "Language", exact: true })
      .selectOption(language);
    await expect(page.getByText("Café", { exact: true })).toBeVisible();
    await expect(page.getByText("2", { exact: true })).toBeVisible();
    await expect(page.getByText(amount(locale), { exact: true })).toBeVisible();
  }
  await page.getByRole("link", { name: "Continuar al cobro" }).click();
  const checkout = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/transactions"),
  );
  await page.getByRole("button", { name: "Cobrar", exact: true }).click();
  expect((await checkout).headers()["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  const receipt = page.getByRole("dialog", { name: "Recibo" });
  await expect(receipt).toContainText("Café");
  await expect(receipt).toContainText(amount("es-VE"));
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute("data-printed", "yes");
  });
  await receipt.getByRole("button", { name: "Imprimir recibo" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await page.emulateMedia({ media: "print" });
  await expect(receipt.getByRole("listitem").filter({ hasText: "Café" })).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await receipt.getByRole("button", { name: "Listo" }).click();
  await page.getByRole("link", { name: "Transacciones", exact: true }).click();
  const sale = page.getByRole("row").filter({ hasText: "#sale-1" });
  await expect(sale).toContainText("Completada");
  await expect(sale.getByRole("cell", { name: "2", exact: true })).toBeVisible();
  await expect(sale).toContainText(amount("es-VE"));
});

for (const [role, mode, path, heading] of [
  ["warehouse_worker", "inventory", "/stock-movements", "Movimientos de inventario"],
  ["cashier", "selling", "/cashier", "Caja"],
] as const) {
  test(`a ${role} can navigate and keep a language preference on mobile`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockWorkspace(page, mode, role);
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    const control = page.getByRole("combobox", { name: "Idioma", exact: true });
    await expect(control).toBeInViewport();
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" &&
        response.url().endsWith("/users/me/language") &&
        response.ok(),
    );
    await control.selectOption("en");
    await saved;
    await context.clearCookies();
    await page.reload();
    await expect(page.getByRole("combobox", { name: "Language", exact: true })).toHaveValue("en");
  });
}

for (const language of ["en", "es"] as const) {
  test(`shows localized API failures in ${language} after submitting a movement`, async ({
    page,
  }) => {
    await mockWorkspace(page, "inventory");
    await page.goto("/stock-movements");
    const languageSelector = page.getByRole("combobox", { name: "Idioma", exact: true });
    await expect(languageSelector).toHaveValue("es");
    if (language === "en") await languageSelector.selectOption("en");

    const english = language === "en";
    const record = english ? "Record movement" : "Registrar movimiento";
    await page.getByRole("button", { name: record, exact: true }).first().click();
    const form = page.getByRole("dialog");
    await form.getByLabel(english ? "Quantity" : "Cantidad", { exact: true }).fill("5");
    await form.getByLabel(english ? "Provider" : "Proveedor", { exact: true }).fill("Test");
    const message = "internal details must remain hidden";
    const cases = [
      {
        status: 409,
        body: { code: "INSUFFICIENT_STOCK", params: { requested: 5, available: 2 } },
        expected: english ? "Requested 5, available 2." : "Cantidad solicitada: 5. Disponible: 2.",
      },
      {
        status: 409,
        body: { code: "INSUFFICIENT_STOCK", params: { requested: 0.75, available: 0.25 } },
        expected: english
          ? "Requested 0.75, available 0.25."
          : "Cantidad solicitada: 0,75. Disponible: 0,25.",
      },
      {
        status: 400,
        body: { code: "INVALID_QUANTITY" },
        expected: english
          ? "Quantity must be greater than zero."
          : "La cantidad debe ser mayor que cero.",
      },
      {
        status: 409,
        body: { code: "INSUFFICIENT_STOCK", params: { requested: 5, available: message } },
        expected: english
          ? "Refresh the data and check the available stock."
          : "Actualiza los datos y revisa las existencias disponibles.",
      },
      {
        status: 400,
        body: {},
        expected: english ? "Please check the information entered" : "Revisa los datos ingresados",
      },
      {
        status: 409,
        body: { code: "UNKNOWN_ERROR" },
        expected: english ? "If the problem persists" : "Si el problema continúa",
      },
    ];
    for (const { status, body, expected } of cases) {
      await page.route(
        "**/api/v1/stock-movements",
        (route) =>
          route.fulfill({ status, json: { status, error: message, detail: message, ...body } }),
        { times: 1 },
      );
      await form.getByRole("button", { name: record, exact: true }).click();
      await expect(page.getByText(expected, { exact: false }).last()).toBeVisible();
      await expect(page.getByText(message, { exact: false })).toHaveCount(0);
    }
  });
}

test.describe("synthetic regional shops", () => {
  test.use({ timezoneId: "Pacific/Honolulu" });

  for (const shop of [
    {
      country: "DE",
      site: "Berlin Fixture Shop",
      city: "Berlin",
      timeZone: "Europe/Berlin",
      baseCurrency: "EUR",
      currency: "EUR",
      beforeMidnight: "2026-03-29T21:59:59Z",
      midnight: "2026-03-29T22:00:00Z",
      total: 22.6,
      tax: 2.6,
    },
    {
      country: "VE",
      site: "Tienda de prueba Caracas",
      city: "Caracas",
      timeZone: "America/Caracas",
      baseCurrency: "VES",
      currency: "USD",
      beforeMidnight: "2026-12-25T03:59:59Z",
      midnight: "2026-12-25T04:00:00Z",
      total: 10,
      tax: 0,
    },
  ] as const) {
    test(`${shop.country} shop names its first site and reports sales by business day`, async ({
      page,
    }) => {
      const { locations, transactions } = await mockWorkspace(page, "inventory", "admin", [], {
        businessCountry: shop.country,
        businessTimeZone: shop.timeZone,
        baseCurrency: shop.baseCurrency,
      });
      await page.goto("/warehouses");
      await page.getByRole("button", { name: "Agregar primera sede" }).click();
      const setup = page.getByRole("dialog", { name: "Agregar primera sede" });
      await setup.getByLabel("Nombre", { exact: true }).fill(shop.site);
      await setup.getByLabel("Ubicación", { exact: true }).fill(shop.city);
      await setup.getByRole("button", { name: "Crear sede" }).click();
      await expect(page.getByRole("heading", { name: shop.site })).toBeVisible();
      await expect(page.getByText("Sede de trabajo", { exact: true }).locator("..")).toContainText(
        shop.site,
      );
      expect(locations).toEqual([{ id: "warehouse-1", name: shop.site, location: shop.city }]);

      for (const [id, time, amount, tax] of [
        ["previous-day", shop.beforeMidnight, 5, 0],
        ["new-day", shop.midnight, shop.total, shop.tax],
      ] as const) {
        transactions.push({
          id,
          timestamp: time,
          currency: shop.currency,
          subtotal: amount - tax,
          tax,
          total: amount,
          items: [],
          cashierId: operator.id,
          status: "completed",
        });
      }
      const formatted = (total: number, locale: string) =>
        new Intl.NumberFormat(locale, { style: "currency", currency: shop.currency }).format(total);
      const dailyTotal = (label: string) => page.getByText(label, { exact: true }).locator("..");

      await page.clock.setFixedTime(new Date(shop.beforeMidnight));
      await page.goto("/");
      await expect(dailyTotal("Ventas de hoy")).toContainText(formatted(5, "es-VE"));
      await page.clock.setFixedTime(new Date(shop.midnight));
      await page.reload();
      await expect(dailyTotal("Ventas de hoy")).toContainText(formatted(shop.total, "es-VE"));
      await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
      await expect(dailyTotal("Sales Today")).toContainText(formatted(shop.total, "en-US"));
    });
  }
});

test("resolves leading-zero case scans and requires a unique match before receiving", async ({
  page,
}) => {
  const { product, catalog, movements, visible, scans } = await mockWorkspace(page, "inventory");
  product.units = {
    baseUnit: "PIECE",
    quantityPrecision: 0,
    unitsPerCase: 24,
    baseBarcode: "00021",
    caseBarcode: "00024",
  };
  catalog.push({
    ...product,
    id: "other",
    name: "Otro",
    sku: "OTRO",
    units: { ...product.units, caseBarcode: "999" },
  });
  visible.splice(0, 1, catalog[1]);
  await page.goto("/stock-movements");
  await page.getByRole("button", { name: "Registrar movimiento", exact: true }).first().click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Proveedor", { exact: true }).fill("Proveedor de prueba");
  const barcode = form.getByLabel("Escanear o escribir código de barras");
  for (const value of ["24", "00021"]) {
    await barcode.fill(value);
    await barcode.press("Enter");
    await expect(form.getByRole("alert")).toContainText("No hay una coincidencia única");
    await expect(
      form.getByRole("button", { name: "Registrar movimiento", exact: true }),
    ).toBeDisabled();
    expect(movements).toHaveLength(0);
  }
  await barcode.fill("00024");
  await barcode.press("Enter");
  await expect(form.getByRole("status")).toHaveText("24 piezas en total");
  await form.getByLabel("Cantidad", { exact: true }).fill("2");
  await expect(form.getByRole("status")).toHaveText("48 piezas en total");
  await form.getByRole("button", { name: "Registrar movimiento", exact: true }).click();
  await expect(form).toBeHidden();
  expect(movements).toMatchObject([{ qty: 48, productId: product.id }]);
  expect(scans.map((scan) => scan.code)).toEqual(["24", "00021", "00024"]);
});

test("sells measured quantities and edits a Spanish decimal in the cart", async ({ page }) => {
  const { product, transactions, visible, scans } = await mockWorkspace(page, "selling");
  visible.length = 0;
  product.stock = 2;
  product.units = { baseUnit: "KG", quantityPrecision: 3, baseBarcode: "000750" };
  await page.goto("/cashier");
  const input = page.getByLabel("Escanear o escribir código de barras");
  await input.fill("000750");
  await input.press("Enter");
  const form = page.getByRole("dialog", { name: "Café" });
  await form.getByLabel("Cantidad", { exact: true }).fill("0,500");
  await form.getByRole("button", { name: "Aplicar cantidad" }).click();
  await page.getByRole("link", { name: /Ver carrito/ }).click();
  const edit = page.getByRole("button", { name: "Editar cantidad de Café" });
  await expect(edit).toHaveText("0,5 kg");
  await edit.click();
  await form.getByLabel("Cantidad", { exact: true }).fill("0,750");
  await form.getByRole("button", { name: "Aplicar cantidad" }).click();
  await expect(edit).toHaveText("0,75 kg");
  await page.getByRole("link", { name: "Continuar al cobro" }).click();
  await page.getByRole("button", { name: "Cobrar", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Recibo" })).toBeVisible();
  expect(transactions).toMatchObject([{ items: [{ qty: 0.75 }], subtotal: 7.5 }]);
  expect(scans).toEqual([{ code: "000750", location: warehouse.id }]);
});

for (const lang of ["es", "en"] as const) {
  test(
    "reviews intervening movements and finalizes a physical count in " + lang,
    async ({ page }) => {
      const es = lang === "es";
      await mockWorkspace(page, "inventory", "admin", [warehouse], {
        businessMode: "single",
        salesEnabled: false,
      });
      const started = {
        id: "count-1",
        productId: "product-1",
        sku: "CAFE-1",
        productName: "Café",
        baseUnit: "KG",
        quantityPrecision: 3,
        warehouseName: warehouse.name,
        startedBy: operator.id,
        startedByName: operator.name,
        startedAt: timestamp,
        baselineQuantity: 1,
        baselineCutoff: 10,
        finishedBy: null,
        finishedAt: null,
        expectedQuantity: null,
        countedQuantity: null,
        reason: null,
        adjustmentId: null,
      };
      const completed = {
        ...started,
        finishedBy: operator.id,
        finishedByName: operator.name,
        finishedAt: timestamp,
        expectedQuantity: 1.5,
        countedQuantity: 1.25,
        reason: "Damaged bag",
        adjustmentId: "move-17",
      };
      let created = false,
        stale = false,
        done = false;
      await page.route(/\/api\/v1\/stock-counts(?:[/?].*)?$/, async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        const detail = () => ({
          count: done ? completed : started,
          review: { quantity: stale ? 1.5 : 1, cutoff: stale ? 11 : 10 },
        });
        if (path.endsWith("/movements"))
          return route.fulfill({
            json: {
              content: [
                {
                  movementId: "receipt",
                  userName: "José",
                  type: "IN",
                  change: 0.5,
                  createdAt: timestamp,
                },
              ],
              size: 25,
              total: 1,
            },
          });
        if (path.endsWith("/finalize")) {
          if (!stale) {
            stale = true;
            return route.fulfill({
              status: 409,
              json: { code: "STALE_STOCK_COUNT", message: "Review changed" },
            });
          }
          expect(req.postDataJSON()).toEqual({
            reviewedCutoff: 11,
            countedQuantity: 1.25,
            reason: "Damaged bag",
          });
          done = true;
          return route.fulfill({ json: detail() });
        }
        if (path.endsWith("/count-1")) return route.fulfill({ json: detail() });
        if (req.method() === "POST") {
          expect(req.postDataJSON()).toEqual({ productId: "product-1", warehouseId: warehouse.id });
          created = true;
          return route.fulfill({ json: detail() });
        }
        return route.fulfill({
          json: {
            content: created ? [done ? completed : started] : [],
            size: 25,
            total: created ? 1 : 0,
          },
        });
      });
      await page.goto("/stock-movements");
      const language = page.getByRole("combobox", { name: "Idioma", exact: true });
      await expect(language).toHaveValue("es");
      if (!es) await language.selectOption("en");
      await page.getByRole("button", { name: es ? "Conteos físicos" : "Physical counts" }).click();
      const dialog = page.getByRole("dialog");
      await dialog
        .getByRole("combobox", { name: es ? "Producto" : "Product", exact: true })
        .selectOption("product-1");
      await dialog
        .getByRole("combobox", { name: es ? "Sede" : "Location", exact: true })
        .selectOption(warehouse.id);
      await dialog.getByRole("button", { name: es ? "Iniciar conteo" : "Start count" }).click();
      const observed = dialog.getByLabel(es ? "Cantidad observada" : "Observed quantity", {
        exact: false,
      });
      const finish = dialog.getByRole("button", {
        name: es ? "Finalizar conteo" : "Finalize count",
      });
      await observed.fill("0");
      await dialog.getByLabel(es ? "Motivo" : "Reason", { exact: true }).fill("Damaged bag");
      await finish.click();
      await dialog
        .getByRole("button", { name: es ? "Actualizar conteo" : "Refresh count" })
        .click();
      await expect(observed).toHaveValue("");
      await expect(dialog.getByText(/José/)).toBeVisible();
      await observed.fill(es ? "1,250" : "1.250");
      await dialog.getByLabel(es ? "Motivo" : "Reason", { exact: true }).fill("Damaged bag");
      await expect(finish).toBeDisabled();
      await dialog.getByRole("checkbox").check();
      await finish.click();
      await expect(
        dialog.getByText(es ? "Diferencia: -0,25 kg" : "Variance: -0.25 kg"),
      ).toBeVisible();
      await dialog
        .getByRole("button", { name: es ? "Historial de conteos" : "Count history" })
        .click();
      await dialog.getByRole("button", { name: /Café/ }).click();
      await expect(dialog.getByText(/move-17/)).toBeVisible();
      await expect(
        dialog.getByText(es ? /Registrado por Ana Prueba/ : /Recorded by Ana Prueba/),
      ).toBeVisible();
    },
  );
}

for (const language of ["en", "es"] as const) {
  test(
    "imports opening stock in " + language + " with sales disabled and recovers a lost response",
    async ({ page }) => {
      const es = language === "es";
      await mockWorkspace(page, "inventory", "admin", [warehouse], {
        businessMode: "single",
        salesEnabled: false,
      });
      const keys: string[] = [];
      let quantity = "",
        previewSheet = "";
      let posted: { importKey: string; previewId: string; postedRows: number } | null = null;
      await page.route("**/opening-imports/**", async (route) => {
        const req = route.request();
        if (req.url().endsWith("/preview")) {
          const data = req.postDataJSON();
          expect(data.columns).toEqual({
            sku: "Código",
            warehouseId: "Lugar",
            unit: "Unidad",
            quantity: "Cantidad",
          });
          previewSheet = data.sheet;
          quantity = previewSheet.split("\t").at(-1)!;
          const valid = quantity === "2";
          return route.fulfill({
            json: {
              previewId: valid ? "approved" : "invalid",
              valid,
              rows: [
                {
                  rowNumber: 3,
                  sku: "0007",
                  barcode: "",
                  warehouse: warehouse.id,
                  unit: "PIECE",
                  quantity,
                  resolvedSku: "0007",
                  warehouseId: warehouse.id,
                  warehouseName: warehouse.name,
                  baseUnit: "PIECE",
                  baseQuantity: valid ? 2 : null,
                  errors: valid ? [] : ["INVALID_QUANTITY"],
                },
              ],
            },
          });
        }
        if (req.url().endsWith("/apply")) {
          const data = req.postDataJSON();
          expect(data.source.sheet).toBe(previewSheet);
          keys.push(data.importKey);
          posted = { importKey: data.importKey, previewId: "approved", postedRows: 1 };
          if (keys.length === 1) return route.abort("failed");
          return route.fulfill({ json: posted });
        }
        expect(req.url()).toContain(posted!.importKey);
        return route.fulfill({ json: posted });
      });
      await page.goto("/products");
      if (!es) await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
      const title = es ? "Importar inventario inicial" : "Import opening stock";
      await page.getByRole("button", { name: title }).click();
      const dialog = page.getByRole("dialog");
      const download = page.waitForEvent("download");
      await dialog
        .getByRole("button", { name: es ? "Descargar plantilla" : "Download template" })
        .click();
      expect((await download).suggestedFilename()).toBe("opening-stock.tsv");
      const sheet = "Código\tLugar\tUnidad\tCantidad\n\n0007\t" + warehouse.id + "\tPIECE\t";
      await dialog.getByLabel(es ? "Cargar archivo TSV" : "Upload TSV file").setInputFiles({
        name: "shop.tsv",
        mimeType: "text/tab-separated-values",
        buffer: Buffer.from(sheet + "0"),
      });
      for (const [name, header] of [
        ["SKU", "Código"],
        [es ? "Sede" : "Location", "Lugar"],
        [es ? "Unidad" : "Unit", "Unidad"],
        [es ? "Cantidad" : "Quantity", "Cantidad"],
      ]) {
        await dialog.getByRole("combobox", { name, exact: true }).selectOption(header);
      }
      const preview = dialog.getByRole("button", {
        name: es ? "Revisar inventario" : "Preview stock",
      });
      await preview.click();
      await expect(dialog.getByRole("row").filter({ hasText: "0007" })).toContainText(
        es ? "Revisa la cantidad" : "Check the quantity",
      );
      await expect(dialog.getByRole("cell", { name: "3", exact: true })).toBeVisible();
      const apply = dialog.getByRole("button", {
        name: es ? "Registrar inventario inicial" : "Post opening stock",
      });
      await expect(apply).toHaveCount(0);
      await dialog
        .getByRole("textbox", { name: es ? "Pegar o editar hoja" : "Paste or edit spreadsheet" })
        .fill(sheet + "2");
      await preview.click();
      await expect(apply).toBeDisabled();
      await dialog.getByRole("checkbox", { name: /Depósito Norte/ }).check();
      await apply.click();
      await expect(dialog.getByRole("alert")).toContainText(
        es ? "No se pudo confirmar" : "could not be confirmed",
      );
      if (es) {
        await apply.click();
        expect(keys[1]).toBe(keys[0]);
      } else {
        await page.reload();
        await page.getByRole("button", { name: title }).click();
        await dialog.getByRole("button", { name: "Check last import receipt" }).click();
      }
      await expect(dialog.getByRole("status")).toContainText(
        es ? "Filas registradas: 1" : "Rows posted: 1",
      );
      const stored = await page.evaluate(() =>
        Object.entries(sessionStorage).filter(([k]) => k.startsWith("prodwatch:opening-import:")),
      );
      expect(stored).toHaveLength(1);
      expect(JSON.parse(stored[0][1])).toEqual({ importKey: keys[0], previewId: "approved" });
    },
  );
}

for (const lang of ["en", "es"] as const) {
  test(`admin assigns multiple employee locations in ${lang}`, async ({ page }) => {
    const south = { ...warehouse, id: "warehouse-2", name: "Sur" };
    await mockWorkspace(page, "inventory", "admin", [warehouse, south]);
    const manager = { ...operator, role: "warehouse_manager", id: "manager-1", name: "Sol" };
    await page.route("**/api/v1/users", (route) => route.fulfill({ json: [operator, manager] }));
    let saved: string[] = [];
    await page.route("**/api/v1/users/manager-1/warehouse-assignments", async (route) => {
      if (route.request().method() === "PATCH") {
        const request = route.request().postDataJSON();
        expect(request.expectedWarehouseIds).toEqual(saved);
        saved = request.warehouseIds;
      }
      await route.fulfill({ json: { workspaceWide: false, warehouseIds: saved } });
    });
    await page.goto("/users");
    if (lang === "en")
      await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    const title = lang === "en" ? "Assigned locations" : "Ubicaciones asignadas";
    await page.getByRole("button", { name: title }).click();
    const modal = page.getByRole("dialog");
    await modal.getByRole("checkbox", { name: warehouse.name }).check();
    await modal.getByRole("checkbox", { name: south.name }).check();
    await modal
      .getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios" })
      .click();
    await expect(modal).toBeHidden();
    expect(saved).toEqual([warehouse.id, south.id]);
    await page.getByRole("button", { name: title }).click();
    await expect(modal.getByRole("checkbox", { name: south.name })).toBeChecked();
  });
}

test("employees without assignments see administrator guidance in both languages", async ({
  page,
}) => {
  await mockWorkspace(page, "inventory", "warehouse_manager", []);
  await page.goto("/warehouses");
  await expect(
    page.getByText("Pide a tu administrador que te asigne un almacén en Usuarios y roles."),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
  await expect(
    page.getByText("Ask your administrator to assign a warehouse in Users & Roles."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add first location" })).toHaveCount(0);
});

for (const language of ["en", "es"] as const) {
  test(`worker switches active location and loses revoked actions after refresh in ${language}`, async ({
    page,
  }) => {
    const annex = { ...warehouse, id: "warehouse-2", name: "Anexo" };
    const { locations } = await mockWorkspace(page, "inventory", "warehouse_worker", [
      warehouse,
      annex,
    ]);
    await page.goto("/stock-movements");
    if (language === "en")
      await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    const label = language === "en" ? "Working location" : "Sede de trabajo";
    const record = language === "en" ? "Record movement" : "Registrar movimiento";
    const chooser = page.getByRole("banner").getByRole("combobox", { name: label });
    await chooser.click();
    await page.getByRole("option", { name: annex.name }).click();
    await page.getByRole("button", { name: record, exact: true }).first().click();
    await expect(
      page.getByRole("dialog").getByRole("combobox", {
        name: language === "en" ? "To warehouse" : "Almacén de destino",
      }),
    ).toHaveText(annex.name);
    await page.keyboard.press("Escape");
    locations.pop();
    await page.reload();
    await expect(page.getByRole("banner")).toContainText(warehouse.name);
    expect(
      await page.evaluate(() => localStorage.getItem("prodwatch:working-location::user-1")),
    ).toBeNull();
    locations.pop();
    await page.reload();
    await expect(page.getByRole("banner")).toContainText(
      language === "en" ? "No assigned location" : "Sin sede asignada",
    );
    await expect(page.getByRole("button", { name: record, exact: true }).first()).toBeDisabled();
  });
}

test("owner retains shared catalog and consolidated dashboard when switching sites", async ({
  page,
}) => {
  const annex = { ...warehouse, id: "warehouse-2", name: "Anexo" };
  const { product } = await mockWorkspace(page, "inventory", "admin", [warehouse, annex]);
  product.stockByWarehouse = { [warehouse.id]: 4, [annex.id]: 6 };
  await page.goto("/");
  await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
  await page.getByRole("banner").getByRole("combobox", { name: "Working location" }).click();
  await page.getByRole("option", { name: annex.name }).click();
  await expect(page.getByText("$100.00", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Products", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: product.sku })).toHaveCount(1);
  await expect(page.getByRole("banner")).toContainText(annex.name);
});

for (const lang of ["en", "es"] as const) {
  test(`dispatches ten and reconciles a partial shipment in ${lang}`, async ({ page }) => {
    const es = lang === "es";
    const destination = { id: "warehouse-2", name: "Anexo", location: "Sur" };
    const { product, locations, movements } = await mockWorkspace(
      page,
      "inventory",
      es ? "warehouse_worker" : "admin",
      es ? [warehouse] : [warehouse, destination],
    );
    product.stockByWarehouse = { [warehouse.id]: 15, [destination.id]: 0 };
    product.stock = 15;
    const shipment = {
      id: "shipment-1",
      productId: product.id,
      productName: product.name,
      fromWarehouseId: warehouse.id,
      fromWarehouseName: warehouse.name,
      toWarehouseId: destination.id,
      toWarehouseName: destination.name,
      dispatchedQty: 10,
      receivedQty: 0,
      lostQty: 0,
      inTransitQty: 10,
      dispatchedAt: timestamp,
    };
    const events: {
      id: string;
      type: string;
      qty: number;
      reason: string | null;
      actorId: string;
      createdAt: string;
      movementId: string | null;
    }[] = [];
    const keys: string[] = [];
    await page.route(/\/api\/v1\/shipments(?:[/?].*)?$/, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === "GET") {
        if (url.pathname.endsWith("/destinations")) {
          expect(url.searchParams.get("fromWarehouseId")).toBe(warehouse.id);
          return route.fulfill({ json: [destination] });
        }
        if (url.pathname.endsWith("/shipments"))
          return route.fulfill({ json: events.length ? [shipment] : [] });
        return route.fulfill({ json: { shipment, events } });
      }
      const key = req.headers()["idempotency-key"];
      expect(key).toMatch(/^[0-9a-f-]{36}$/);
      keys.push(key);
      const body = req.postDataJSON();
      if (url.pathname.endsWith("/shipments")) {
        expect(body).toEqual({
          productId: product.id,
          fromWarehouseId: warehouse.id,
          toWarehouseId: destination.id,
          qty: 10,
          reason: null,
        });
        if (!events.length) {
          product.stockByWarehouse![warehouse.id] -= 10;
          product.stock = 5;
          events.push({
            id: "dispatch",
            type: "DISPATCH",
            qty: 10,
            reason: null,
            actorId: "dispatch-employee",
            createdAt: timestamp,
            movementId: "dispatch",
          });
          return route.abort();
        }
        expect(key).toBe(keys[0]);
      } else {
        expect(keys.slice(0, -1)).not.toContain(key);
        const receipt = url.pathname.endsWith("/receipts");
        const qty = body.qty;
        expect(qty).toBe(events.length === 1 ? 8 : 2);
        expect(body.reason).toBe(events.length === 1 ? null : "Caja 2");
        if (receipt) {
          shipment.receivedQty += qty;
          product.stockByWarehouse![destination.id] += qty;
        } else shipment.lostQty += qty;
        shipment.inTransitQty -= qty;
        events.push({
          id: "event-" + events.length,
          type: receipt ? "RECEIPT" : "LOSS",
          qty,
          reason: body.reason,
          actorId: operator.id,
          createdAt: timestamp,
          movementId: receipt ? "received" : null,
        });
      }
      return route.fulfill({ status: 201, json: { shipment, events } });
    });
    await page.goto("/stock-movements");
    if (!es) await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    const record = es ? "Registrar movimiento" : "Record movement";
    await page.getByRole("button", { name: record, exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: es ? "Tipo" : "Type", exact: true }).click();
    await expect(
      page.getByRole("option", { name: es ? "Traslado inmediato" : "Immediate transfer" }),
    ).toBeVisible();
    await page
      .getByRole("option", {
        name: es ? "Enviar para recepción posterior" : "Ship for later receipt",
      })
      .click();
    if (!es) {
      await dialog.getByRole("combobox", { name: "From warehouse" }).click();
      await page.getByRole("option", { name: warehouse.name }).click();
    }
    await dialog
      .getByRole("combobox", { name: es ? "Almacén de destino" : "To warehouse" })
      .click();
    await page.getByRole("option", { name: destination.name }).click();
    await dialog.getByLabel(es ? "Cantidad" : "Quantity", { exact: true }).fill("10");
    await dialog.getByRole("button", { name: es ? "Revisar envío" : "Review dispatch" }).click();
    await expect(dialog.getByRole("status")).toContainText(warehouse.name);
    expect(keys).toHaveLength(0);
    const confirm = dialog.getByRole("button", {
      name: es ? "Confirmar envío" : "Confirm dispatch",
    });
    await confirm.click();
    await expect(dialog.getByRole("alert")).toContainText(
      es ? "No se pudo confirmar" : "could not be confirmed",
    );
    await confirm.click();
    await expect(dialog.getByText("dispatch-employee", { exact: false })).toBeVisible();
    const receive = es ? "Registrar recepción" : "Record receipt";
    if (es) {
      await expect(dialog.getByRole("button", { name: receive })).toHaveCount(0);
      locations.splice(0, 1, destination);
      await page.reload();
      await page.getByRole("button", { name: "Envíos", exact: true }).click();
      await dialog.getByRole("button", { name: /Café.*Anexo/ }).click();
    }
    const quantity = dialog.getByRole("textbox", { name: es ? /Cantidad/ : /Quantity/ });
    await quantity.fill("8");
    await dialog.getByRole("button", { name: receive }).click();
    const remainder = dialog
      .locator("dl > div")
      .filter({ has: page.locator("dt", { hasText: es ? "En tránsito" : "In transit" }) })
      .locator("dd");
    await expect(remainder).toHaveText(/^2 /);
    await expect(
      dialog.getByText(es ? /Existencias en Anexo: 8/ : /On hand at Anexo: 8/),
    ).toBeVisible();
    if (!es) await expect(dialog.getByText(/13 .* on hand \+ 2 .* in transit = 15/)).toBeVisible();
    if (es) await dialog.getByLabel("Conciliar envío").selectOption("losses");
    await quantity.fill("3");
    const submit = dialog.getByRole("button", {
      name: es ? "Registrar pérdida" : receive,
      exact: true,
    });
    await expect(submit).toBeDisabled();
    await quantity.fill("2");
    await expect(submit).toBeDisabled();
    await dialog.getByLabel(es ? "Motivo (obligatorio)" : "Reason (required)").fill("Caja 2");
    await submit.click();
    await expect(remainder).toHaveText(/^0 /);
    await expect(dialog.getByText("Caja 2", { exact: true })).toBeVisible();
    await expect(dialog.locator("time")).toHaveCount(3);
    await expect(
      dialog.getByText(es ? /Existencias en Anexo: 8/ : /On hand at Anexo: 10/),
    ).toBeVisible();
    expect(shipment.receivedQty + shipment.lostQty).toBe(10);
    expect(movements).toHaveLength(0);
  });
}
