import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import type {
  Product,
  ProductInput,
  StockMovement,
  Transaction,
  TransactionCreateInput,
  Warehouse,
  WarehouseAddress,
  WarehouseAddressOutcome,
  WarehouseCountry,
  WarehouseInput,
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
const countries: WarehouseCountry[] = JSON.parse(
  readFileSync(
    new URL("../../../backend/src/main/resources/warehouse-geography/lookup.json", import.meta.url),
    "utf8",
  ),
);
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
  locations: Warehouse[] = [warehouse],
  regionalSettings: Partial<WorkspaceSettings> = {},
  checkAddress: (address: WarehouseAddress) => WarehouseAddressOutcome = () => "UNVERIFIED",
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
  const productWrites: ProductInput[] = [];
  const transactions: Transaction[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    const detail = catalog.find(({ id }) => path === `/products/${id}`);
    if (request.method() === "GET" && detail) {
      return route.fulfill({
        json: { ...detail, supplierReferences: detail.supplierReferences ?? [] },
      });
    }
    if (
      (request.method() === "POST" && path === "/products") ||
      (request.method() === "PATCH" && detail)
    ) {
      const input: ProductInput = request.postDataJSON();
      productWrites.push(input);
      const { supplierReferences, ...fields } = input;
      const saved: Product = detail ?? {
        ...product,
        id: `product-${catalog.length + 1}`,
        sku: input.sku ?? "GENERATED",
      };
      Object.assign(saved, fields);
      if (supplierReferences !== undefined) {
        saved.supplierReferences = supplierReferences.map((ref) => ({
          ...ref,
          supplierId: ref.supplierName,
        }));
      }
      if (!detail) {
        catalog.push(saved);
        visible.push(saved);
      }
      return route.fulfill({ status: detail ? 200 : 201, json: saved });
    }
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
    if (request.method() === "POST" && path === "/warehouses/address-check") {
      return route.fulfill({ json: { outcome: checkAddress(request.postDataJSON()) } });
    }
    if (request.method() === "POST" && (path === "/warehouses/first" || path === "/warehouses")) {
      if (path.endsWith("/first") && locations.length) return route.fulfill({ json: locations[0] });
      const input: WarehouseInput = request.postDataJSON();
      const outcome = input.address ? checkAddress(input.address) : "UNVERIFIED";
      if (outcome === "COUNTRY_MISMATCH" || outcome === "REGION_MISMATCH") {
        return route.fulfill({ status: 422, json: { code: `WAREHOUSE_ADDRESS_${outcome}` } });
      }
      const added: Warehouse = {
        name: input.name,
        address: input.address,
        addressStatus:
          outcome === "MATCHED"
            ? "VERIFIED"
            : input.reviewAddress
              ? "REVIEW_REQUESTED"
              : "UNVERIFIED",
        location: input.address?.streetAddress ?? "",
        id: "warehouse-" + (locations.length + 1),
      };
      locations.push(added);
      return route.fulfill({ status: path.endsWith("/first") ? 200 : 201, json: added });
    }
    if (request.method() === "PATCH" && path.startsWith("/warehouses/")) {
      const location = locations.find((item) => item.id === path.split("/").at(-1));
      if (!location)
        return route.fulfill({ status: 404, json: { message: "Warehouse not found" } });
      const input: WarehouseInput = request.postDataJSON();
      location.name = input.name;
      if (input.address) {
        const outcome = checkAddress(input.address);
        if (outcome === "COUNTRY_MISMATCH" || outcome === "REGION_MISMATCH") {
          return route.fulfill({ status: 422, json: { code: `WAREHOUSE_ADDRESS_${outcome}` } });
        }
        location.address = input.address;
        location.addressStatus =
          outcome === "MATCHED"
            ? "VERIFIED"
            : input.reviewAddress
              ? "REVIEW_REQUESTED"
              : "UNVERIFIED";
        location.location = input.address.streetAddress;
      }
      return route.fulfill({ json: location });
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
    if (request.method() === "POST" && path === "/transactions/quote") {
      const { items }: { items: TransactionCreateInput["items"] } = request.postDataJSON();
      const quoted = items.map((item) => ({
        ...item,
        name: product.name,
        sku: product.sku,
        unitPrice: product.price,
      }));
      const subtotal = quoted.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
      const tax = Math.round(subtotal * settings.taxRate * 100) / 100;
      return route.fulfill({
        json: {
          items: quoted,
          subtotal,
          tax,
          total: subtotal + tax,
          currency: "USD",
          quoteToken: "quote",
        },
      });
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
    if (request.method() === "GET" && path === "/transactions/settlement") {
      const businessDate = new URL(request.url()).searchParams.get("businessDate");
      if (!businessDate) throw new Error("Missing business date in settlement request");
      const start = new Date(`${businessDate}T00:00:00Z`);
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 1);
      return route.fulfill({
        json: {
          businessDate,
          timeZone: "UTC",
          startsAt: start.toISOString(),
          endsBefore: end.toISOString(),
          undatedCorrections: 0,
          rows: [],
          sales: [],
        },
      });
    }
    if (request.method() === "GET" && path === "/products/stock-summary") {
      const rows = new Map<string, { currency: string; value: number; lowStock: number }>();
      for (const item of catalog) {
        if (!locations.length) break;
        const currency = item.priceCurrency ?? "USD";
        const row = rows.get(currency) ?? { currency, value: 0, lowStock: 0 };
        const onHand = item.stockByWarehouse
          ? locations.reduce((total, site) => total + (item.stockByWarehouse?.[site.id] ?? 0), 0)
          : item.stock;
        row.value += item.price * onHand;
        if (onHand <= item.lowStockThreshold) row.lowStock++;
        rows.set(currency, row);
      }
      return route.fulfill({ json: [...rows.values()] });
    }
    if (request.method() === "GET" && path === "/products/search") {
      const query = new URL(request.url()).searchParams;
      const page = Number(query.get("page") ?? 0);
      const size = Number(query.get("size") ?? 50);
      const term = query.get("search")?.toLowerCase() ?? "";
      const matches = visible.flatMap(({ supplierReferences, ...row }) => {
        const matchedSupplierReferences = term
          ? supplierReferences?.filter(({ partNumber }) => partNumber.toLowerCase().includes(term))
          : undefined;
        return row.name.toLowerCase().includes(term) ||
          row.sku.toLowerCase().includes(term) ||
          matchedSupplierReferences?.length
          ? [{ ...row, matchedSupplierReferences }]
          : [];
      });
      return route.fulfill({
        json: {
          content: matches.slice(page * size, (page + 1) * size),
          page,
          size,
          total: matches.length,
        },
      });
    }
    if (request.method() === "GET" && path === "/stock-movements/report") {
      return route.fulfill({
        json: {
          cutoff: "snapshot",
          businessDay: timestamp.slice(0, 10),
          businessTimeZone: regionalSettings.businessTimeZone ?? "UTC",
          asOf: timestamp,
          items: [],
          total: 0,
          totals: [],
          page: 0,
          size: 50,
        },
      });
    }
    const responses: Record<string, unknown> = {
      "/users/me": account,
      "/users": [operator],
      "/products": visible,
      "/products/categories": [...new Set(visible.map(({ category }) => category))],
      "/warehouses": locations,
      "/warehouses/countries": countries,
      "/settings": { ...settings, ...regionalSettings },
      "/settings/tax-rates": [],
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
  return { movements, locations, transactions, product, catalog, visible, scans, productWrites };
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
    if (path === "/transactions") {
      await expect(page.getByRole("region", { name: "Liquidación diaria" })).toContainText(
        "No hay movimientos de liquidación para esta fecha y sede",
      );
    }
    await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(english);
    if (path === "/transactions") {
      await expect(page.getByRole("region", { name: "Daily settlement" })).toContainText(
        "No settlement activity for this date and site",
      );
    }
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
  await setup.getByLabel("País o territorio").selectOption("VE");
  await setup.getByLabel("Estado o región").selectOption("VE-A");
  await setup.getByLabel("Dirección de calle").fill("Local uno");
  await setup.getByRole("button", { name: "Crear sede" }).click();
  await expect(setup).toBeHidden();
  await expect(page.getByRole("heading", { name: "Tienda principal" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Agregar primera sede" })).toHaveCount(0);

  await page.getByRole("button", { name: "Agregar almacén" }).click();
  const warehouseDialog = page.getByRole("dialog", { name: "Agregar almacén" });
  await warehouseDialog.getByLabel("Nombre", { exact: true }).fill("Anexo");
  await warehouseDialog.getByLabel("País o territorio").selectOption("VA");
  await expect(warehouseDialog.getByLabel("Estado o región")).toHaveCount(0);
  await warehouseDialog.getByLabel("Dirección de calle").fill("Local dos");
  await warehouseDialog.getByRole("button", { name: "Crear almacén" }).click();
  await expect(warehouseDialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Anexo" })).toBeVisible();
  expect(locations.map(({ id }) => id)).toEqual(["warehouse-1", "warehouse-2"]);
  expect(locations[1].address).toEqual({
    countryCode: "VA",
    regionCode: null,
    streetAddress: "Local dos",
  });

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

for (const copy of [
  {
    language: "en",
    countryCode: "DE",
    regionCode: "DE-BE",
    wrongRegion: "DE-BY",
    add: "Add first location",
    create: "Create location",
    name: "Name",
    country: "Country or territory",
    region: "State or region",
    street: "Street address",
    check: "Check address",
    mismatch: "The street address matches a different region.",
    matched: "The street address matches the selected country and region.",
    verified: "Street address verified",
    unverified: "Could not verify this street address.",
    review: "Flag address for review",
    flagged: "Street address pending review",
    hint: "Enter the street and number, or nearby cross streets. Add the postal code if known.",
    reviewAction: "Review address",
    approve: "Approve address",
    approved: "Street address approved by a reviewer",
    conflict: "The address or review status changed.",
    cancel: "Cancel",
    edit: "Edit Verification fixture",
    save: "Save changes",
  },
  {
    language: "es",
    countryCode: "VE",
    regionCode: "VE-A",
    wrongRegion: "VE-B",
    add: "Agregar primera sede",
    create: "Crear sede",
    name: "Nombre",
    country: "País o territorio",
    region: "Estado o región",
    street: "Dirección de calle",
    check: "Verificar dirección",
    mismatch: "La dirección coincide con otra región.",
    matched: "La dirección coincide con el país y la región seleccionados.",
    verified: "Dirección verificada",
    unverified: "No se pudo verificar la dirección.",
    review: "Marcar la dirección para revisión",
    flagged: "Dirección pendiente de revisión",
    hint: "Indica la calle y el número o las calles cercanas. Agrega el código postal si lo conoces.",
    reviewAction: "Revisar dirección",
    approve: "Aprobar dirección",
    approved: "Dirección aprobada tras la revisión",
    conflict: "Cambió la dirección o el estado de revisión.",
    cancel: "Cancelar",
    edit: "Editar Verification fixture",
    save: "Guardar cambios",
  },
]) {
  test(`warehouse verification and administrator review in ${copy.language}`, async ({ page }) => {
    const { locations } = await mockWorkspace(page, "inventory", "admin", [], {}, (address) => {
      if (address.streetAddress !== "Fixture Street 17") return "UNVERIFIED";
      return address.regionCode === copy.regionCode ? "MATCHED" : "REGION_MISMATCH";
    });
    await page.goto("/warehouses");
    if (copy.language === "en") {
      await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    }
    await page.getByRole("button", { name: copy.add, exact: true }).click();
    const dialog = page.getByRole("dialog");
    const check = dialog.getByRole("button", { name: copy.check, exact: true });
    const submit = dialog.getByRole("button", { name: copy.create, exact: true });
    await dialog.getByLabel(copy.name, { exact: true }).fill("Verification fixture");
    await dialog.getByLabel(copy.country).selectOption(copy.countryCode);
    await dialog.getByLabel(copy.region).selectOption(copy.wrongRegion);
    await expect(dialog.getByLabel(copy.street)).toHaveAccessibleDescription(copy.hint);
    await dialog.getByLabel(copy.street).fill("Fixture Street 17");
    await check.click();
    await expect(dialog.getByRole("alert")).toContainText(copy.mismatch);
    await expect(submit).toBeDisabled();
    expect(locations).toHaveLength(0);

    await dialog.getByLabel(copy.region).selectOption(copy.regionCode);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await check.click();
    await expect(dialog.getByText(copy.matched)).toBeVisible();
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(copy.verified)).toBeVisible();

    await page.getByRole("button", { name: copy.edit, exact: true }).click();
    await expect(dialog.getByText(copy.verified)).toBeVisible();
    await dialog.getByLabel(copy.street).fill("Fixture Street 19");
    await expect(dialog.getByText(copy.verified)).toHaveCount(0);
    await check.click();
    await expect(dialog.getByRole("status")).toContainText(copy.unverified);
    await dialog.getByRole("checkbox", { name: copy.review }).check();
    await dialog.getByRole("button", { name: copy.save, exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await expect(page.getByText(copy.flagged)).toBeVisible();
    expect(locations[0].addressStatus).toBe("REVIEW_REQUESTED");

    const location = locations[0];
    const savedAddress = location.address!;
    let attempts = 0;
    await page.route("**/warehouses/*/address-review/approve", async (route) => {
      const input = route.request().postDataJSON();
      expect(route.request().method()).toBe("POST");
      if (++attempts === 1) {
        expect(input).toEqual(savedAddress);
        location.address = { ...savedAddress, streetAddress: "Fixture Street 21" };
        return route.fulfill({ status: 409, json: { code: "WAREHOUSE_ADDRESS_REVIEW_CONFLICT" } });
      }
      expect(input).toEqual(location.address);
      location.addressStatus = "REVIEW_APPROVED";
      return route.fulfill({ json: location });
    });
    const reviewAction = page.getByRole("button", { name: copy.reviewAction, exact: true });
    const approval = page.getByRole("alertdialog");
    const approve = approval.getByRole("button", { name: copy.approve, exact: true });
    await reviewAction.click();
    await expect(approval).toContainText("Fixture Street 19");
    await approve.click();
    await expect(approval.getByRole("alert")).toContainText(copy.conflict);
    await expect(approve).toBeDisabled();
    await approval.getByRole("button", { name: copy.cancel, exact: true }).click();
    await reviewAction.click();
    await expect(approval).toContainText("Fixture Street 21");
    await approve.click();
    await expect(approval).toBeHidden();
    await expect(page.getByText(copy.approved)).toBeVisible();
    await expect(reviewAction).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(copy.approved)).toBeVisible();
  });
}

test("warehouse manager sees pending review but cannot approve the address", async ({ page }) => {
  await mockWorkspace(page, "inventory", "warehouse_manager", [
    {
      ...warehouse,
      address: { countryCode: "VE", regionCode: "VE-A", streetAddress: "Fixture Street 19" },
      addressStatus: "REVIEW_REQUESTED",
    },
  ]);
  await page.goto("/warehouses");
  await expect(page.getByText("Dirección pendiente de revisión")).toBeVisible();
  await expect(page.getByRole("button", { name: "Revisar dirección", exact: true })).toHaveCount(0);
});

test("completes a legacy warehouse address and reloads localized regions", async ({ page }) => {
  const { locations } = await mockWorkspace(page, "inventory", "admin", [{ ...warehouse }]);
  await page.goto("/warehouses");
  await expect(page.getByText(warehouse.location, { exact: true })).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: `Editar ${warehouse.name}` }).click();
  const dialog = page.getByRole("dialog", { name: "Editar almacén" });
  await expect(dialog.getByText(warehouse.location, { exact: true })).toBeVisible();
  const country = dialog.getByLabel("País o territorio");
  const region = dialog.getByLabel("Estado o región");
  await country.selectOption({ label: "Alemania" });
  await region.selectOption({ label: "Berlín" });
  await dialog.getByLabel("Dirección de calle").fill("Alexanderplatz 1");
  await country.selectOption({ label: "Venezuela" });
  await expect(region).toHaveValue("");
  await expect(region.getByRole("option", { name: "Berlín" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Guardar cambios" })).toBeDisabled();
  await region.selectOption({ label: "Distrito Capital" });
  await dialog.getByLabel("Dirección de calle").fill("Avenida Urdaneta 12");
  await dialog.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByText("Avenida Urdaneta 12, Distrito Capital, Venezuela")).toBeVisible({
    timeout: 15000,
  });
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/users/me/language") && response.request().method() === "PATCH",
    ),
    page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en"),
  ]);
  await page.reload();
  await expect(page.getByText("Avenida Urdaneta 12, Capital, Venezuela")).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole("button", { name: `Edit ${warehouse.name}` }).click();
  await expect(page.getByLabel("Country or territory")).toHaveValue("VE");
  await expect(page.getByLabel("State or region")).toHaveValue("VE-A");
  expect(locations[0].id).toBe(warehouse.id);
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
  const cart = page.getByRole("main");
  await expect(cart.getByRole("heading", { name: "Carrito", level: 1, exact: true })).toBeVisible();
  const amount = (locale: string, value = 22) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(value);
  for (const [language, locale] of [
    ["en", "en-US"],
    ["es", "es-VE"],
  ] as const) {
    await page
      .getByRole("combobox", { name: language === "en" ? "Idioma" : "Language", exact: true })
      .selectOption(language);
    await expect(cart.getByText("Café", { exact: true })).toBeVisible();
    await expect(cart.getByText("2", { exact: true })).toBeVisible();
    await expect(cart.getByText(`CAFE-1 · ${amount(locale, 10)}`, { exact: true })).toBeVisible();
  }
  await page.getByRole("link", { name: "Continuar al cobro" }).click();
  const checkout = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/transactions"),
  );
  await page.getByRole("button", { name: "Confirmar venta", exact: true }).click();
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
  test(`explains why saving the account language failed (${language})`, async ({ page }) => {
    await mockWorkspace(page, "inventory");
    if (language === "es") {
      await page.route("**/api/v1/users/me", (route) =>
        route.fulfill({ json: { ...operator, language: "en" } }),
      );
    }
    await page.route("**/api/v1/users/me/language", (route) =>
      route.fulfill({
        status: 403,
        json: { detail: "Private language failure details" },
      }),
    );
    await page.goto("/products");
    const english = language === "en";
    await page
      .getByRole("combobox", { name: english ? "Idioma" : "Language", exact: true })
      .selectOption(language);
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    const toast = page.locator('[data-sonner-toast][data-type="warning"]');
    await expect(toast).toContainText(
      english
        ? "Language saved on this device. Your account could not be updated."
        : "Se guardó el idioma en este dispositivo. No se pudo actualizar tu cuenta.",
    );
    await expect(toast).toContainText(
      english
        ? "You don't have permission to perform this action."
        : "No tienes permiso para realizar esta acción.",
    );
    await expect(toast).not.toContainText("Private language failure details");
  });

  test(`explains a settings save failure once (${language})`, async ({ page }) => {
    await mockWorkspace(page, "inventory");
    await page.route("**/api/v1/users/me", (route) =>
      route.fulfill({ json: { ...operator, language } }),
    );
    await page.route("**/api/v1/settings", (route) =>
      route.request().method() === "PATCH" ? route.abort() : route.fallback(),
    );
    await page.goto("/settings");
    const english = language === "en";
    const businessName = page.getByLabel(english ? "Business name" : "Nombre del negocio");
    await businessName.fill("Fixture name");
    await page.getByRole("button", { name: english ? "Save changes" : "Guardar cambios" }).click();
    const toast = page.locator('[data-sonner-toast][data-type="error"]');
    await expect(toast).toHaveCount(1);
    await expect(toast).toContainText(
      english ? "Could not save settings" : "No se pudo guardar la configuración",
    );
    await expect(toast).toContainText(
      english ? "Could not reach the server." : "No se pudo conectar con el servidor.",
    );
    await expect(businessName).toHaveValue("Fixture name");
  });

  test(`explains rejected settings fields without showing private details (${language})`, async ({
    page,
  }) => {
    await mockWorkspace(page, "inventory");
    await page.route("**/api/v1/users/me", (route) =>
      route.fulfill({ json: { ...operator, language } }),
    );
    await page.route("**/api/v1/settings", (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({
            status: 400,
            json: {
              code: "VALIDATION_FAILED",
              detail: "Private server detail",
              validationIssues: [
                { field: "email", reason: "format" },
                { field: "privateField", reason: "required" },
              ],
            },
          })
        : route.fallback(),
    );
    await page.goto("/settings");
    const english = language === "en";
    await page.getByLabel(english ? "Business name" : "Nombre del negocio").fill("Fixture name");
    await page.getByRole("button", { name: english ? "Save changes" : "Guardar cambios" }).click();
    const toast = page.locator('[data-sonner-toast][data-type="error"]');
    await expect(toast).toContainText(
      english
        ? "Email has an invalid format."
        : "El campo «Correo electrónico» tiene un formato no válido.",
    );
    await expect(toast).not.toContainText(/Private server detail|privateField/);
  });

  test(`explains why storage refused a product photo (${language})`, async ({ page }) => {
    await mockWorkspace(page, "inventory");
    await page.route("**/api/v1/users/me", (route) =>
      route.fulfill({
        json: { ...operator, language, ecosystemId: "12345678-1234-4123-8123-123456789abc" },
      }),
    );
    await page.route("**/storage/v1/object/product-images/**", (route) =>
      route.fulfill({ status: 403, json: { message: "Private storage failure details" } }),
    );
    await page.goto("/products");
    const english = language === "en";
    await page.getByRole("button", { name: english ? "Add product" : "Agregar producto" }).click();
    const product = page.getByRole("dialog");
    const name = product.getByLabel(english ? "Name" : "Nombre", { exact: true });
    await name.fill("Fixture product");
    await product.locator('input[type="file"]').setInputFiles({
      name: "fixture.png",
      mimeType: "image/png",
      buffer: Buffer.from("fixture"),
    });
    const toast = page.locator('[data-sonner-toast][data-type="error"]');
    await expect(toast).toContainText(
      english
        ? "You don't have permission to upload product photos."
        : "No tienes permiso para subir fotos de productos.",
    );
    await expect(toast).not.toContainText("Private storage failure details");
    await expect(name).toHaveValue("Fixture product");
  });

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
          ? "There isn’t enough stock at the selected warehouse."
          : "No hay suficiente inventario en el almacén seleccionado.",
      },
      {
        status: 400,
        body: {},
        expected: english ? "Please check the information entered" : "Revisa los datos ingresados",
      },
      {
        status: 409,
        body: { code: "UNKNOWN_ERROR" },
        expected: english
          ? "The request conflicts with the current data."
          : "La solicitud entra en conflicto con los datos actuales.",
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
      region: "DE-BE",
      street: "Alexanderplatz 1",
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
      region: "VE-A",
      street: "Avenida Urdaneta 12",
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
      await setup.getByLabel("País o territorio").selectOption(shop.country);
      await setup.getByLabel("Estado o región").selectOption(shop.region);
      await setup.getByLabel("Dirección de calle").fill(shop.street);
      await setup.getByRole("button", { name: "Crear sede" }).click();
      await expect(page.getByRole("heading", { name: shop.site })).toBeVisible();
      await expect(page.getByText("Sede de trabajo", { exact: true }).locator("..")).toContainText(
        shop.site,
      );
      expect(locations).toEqual([
        {
          id: "warehouse-1",
          name: shop.site,
          location: shop.street,
          addressStatus: "UNVERIFIED",
          address: {
            countryCode: shop.country,
            regionCode: shop.region,
            streetAddress: shop.street,
          },
        },
      ]);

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

type CameraMode = "ready" | "unsupported" | "denied" | "missing" | "waiting";

declare global {
  interface Window {
    movementCamera: {
      mode: CameraMode;
      requests: MediaStreamConstraints[];
      stops: number;
      detects: number;
      deliver: (barcode: string) => void;
      grant: () => void;
    };
  }
}

async function mockMovementCamera(page: Page) {
  await page.addInitScript(() => {
    const fixture: Window["movementCamera"] = {
      mode: "ready",
      requests: [],
      stops: 0,
      detects: 0,
      deliver: () => {},
      grant: () => {},
    };
    window.movementCamera = fixture;
    Object.defineProperty(window, "BarcodeDetector", {
      configurable: true,
      value: class {
        static async getSupportedFormats() {
          return fixture.mode === "unsupported" ? [] : ["code_128"];
        }

        detect() {
          fixture.detects++;
          return new Promise<{ rawValue: string }[]>((resolve) => {
            fixture.deliver = (rawValue) => resolve([{ rawValue }, { rawValue }]);
          });
        }
      },
    });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async (constraints: MediaStreamConstraints) => {
        fixture.requests.push(constraints);
        if (fixture.mode === "denied") throw new DOMException("", "NotAllowedError");
        if (fixture.mode === "missing") throw new DOMException("", "NotFoundError");
        if (fixture.mode === "waiting") {
          await new Promise<void>((resolve) => {
            fixture.grant = resolve;
          });
        }
        const canvas = document.createElement("canvas");
        const stream = canvas.captureStream();
        const [track] = stream.getVideoTracks();
        const stop = track.stop.bind(track);
        track.stop = () => {
          fixture.stops++;
          stop();
        };
        requestAnimationFrame(() => canvas.getContext("2d")?.fillRect(0, 0, 10, 10));
        return stream;
      },
    });
  });
}

test("catalog camera discards stale captures and allows manual entry", async ({ page }) => {
  await mockMovementCamera(page);
  const { productWrites, scans } = await mockWorkspace(page, "inventory");
  await page.goto("/products");
  const open = () => page.getByRole("button", { name: "Agregar producto" }).click();
  await open();

  const form = page.getByRole("dialog");
  const unit = form.getByLabel("C\u00f3digo de barras de la unidad", { exact: true });
  const box = form.getByLabel("C\u00f3digo de barras de la caja", { exact: true });
  const unitScan = form.getByRole("button", {
    name: "Escanear c\u00f3digo de barras de la unidad con la c\u00e1mara",
  });
  const caseScan = form.getByRole("button", {
    name: "Escanear c\u00f3digo de barras de la caja con la c\u00e1mara",
  });
  const cancel = form.getByRole("button", { name: "Cancelar escaneo con c\u00e1mara" });
  const cameraState = () =>
    page.evaluate(() => ({
      requests: window.movementCamera.requests.length,
      detects: window.movementCamera.detects,
      stops: window.movementCamera.stops,
    }));
  const deliver = (barcode: string) =>
    page.evaluate((value) => window.movementCamera.deliver(value), barcode);
  const mode = (value: CameraMode) =>
    page.evaluate((next) => (window.movementCamera.mode = next), value);

  await mode("denied");
  await unitScan.click();
  await expect(form.getByRole("alert")).toContainText("Se deneg\u00f3 el acceso");
  await unit.fill("00094");
  await expect(form.getByRole("alert")).toHaveCount(0);

  await mode("waiting");
  await unitScan.click();
  await expect.poll(cameraState).toMatchObject({ requests: 2 });
  await cancel.click();
  await expect(unitScan).toBeDisabled();
  await page.evaluate(() => window.movementCamera.grant());
  await expect.poll(cameraState).toEqual({ requests: 2, detects: 0, stops: 1 });

  await mode("ready");
  await unitScan.click();
  await expect.poll(cameraState).toMatchObject({ detects: 1 });
  await mode("waiting");
  await caseScan.click();
  await expect.poll(cameraState).toEqual({ requests: 4, detects: 1, stops: 2 });
  await deliver("00095");
  await expect(unit).toHaveValue("00094");
  await expect(box).toBeEmpty();

  await page.evaluate(() => window.movementCamera.grant());
  await expect.poll(cameraState).toMatchObject({ detects: 2 });
  await deliver("CODE\n");
  await expect(form.getByRole("alert")).toContainText("No se puede guardar");
  await expect(box).toBeEmpty();
  await expect.poll(cameraState).toMatchObject({ stops: 3 });

  await mode("ready");
  await caseScan.click();
  await expect.poll(cameraState).toMatchObject({ detects: 3 });
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await deliver("00024");
  await expect.poll(cameraState).toEqual({ requests: 5, detects: 3, stops: 4 });
  await open();
  await expect(unit).toBeEmpty();
  await expect(box).toBeEmpty();
  expect(productWrites).toHaveLength(0);
  expect(scans).toHaveLength(0);
});

for (const language of ["en", "es"] as const) {
  const en = language === "en";
  const recordName = en ? "Record movement" : "Registrar movimiento";
  const startName = en ? "Scan with camera" : "Escanear con la cámara";
  const cancelName = en ? "Cancel camera scan" : "Cancelar escaneo con cámara";
  const inputName = en ? "Scan or enter barcode" : "Escanear o escribir código de barras";

  test(`catalog camera saves uncatalogued unit and case codes (${language})`, async ({ page }) => {
    await mockMovementCamera(page);
    const { productWrites, scans } = await mockWorkspace(page, "inventory");
    await page.goto("/products");
    if (en) {
      await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    }
    const form = page.getByRole("dialog");
    const unit = form.getByLabel(en ? "Unit barcode" : "C\u00f3digo de barras de la unidad", {
      exact: true,
    });
    const box = form.getByLabel(en ? "Case barcode" : "C\u00f3digo de barras de la caja", {
      exact: true,
    });
    const unitScan = form.getByRole("button", {
      name: en
        ? "Scan unit barcode with camera"
        : "Escanear c\u00f3digo de barras de la unidad con la c\u00e1mara",
    });
    const caseScan = form.getByRole("button", {
      name: en
        ? "Scan case barcode with camera"
        : "Escanear c\u00f3digo de barras de la caja con la c\u00e1mara",
    });
    const cameraState = () =>
      page.evaluate(() => ({
        detects: window.movementCamera.detects,
        stops: window.movementCamera.stops,
      }));
    const deliver = (barcode: string) =>
      page.evaluate((value) => window.movementCamera.deliver(value), barcode);
    const name = "Chocolate Catalog";
    const create = form.getByRole("button", { name: en ? "Create product" : "Crear producto" });

    await page.getByRole("button", { name: en ? "Add product" : "Agregar producto" }).click();
    await form.getByLabel(en ? "Name" : "Nombre", { exact: true }).fill(name);
    await form.getByLabel(en ? "Category" : "Categor\u00eda", { exact: true }).fill("Chocolate");

    await unitScan.click();
    await expect(create).toBeDisabled();
    await expect.poll(cameraState).toMatchObject({ detects: 1 });
    await deliver("00000094");
    await expect(unit).toHaveValue("00000094");
    await expect(box).toBeEmpty();
    await expect.poll(cameraState).toEqual({ detects: 1, stops: 1 });

    await caseScan.click();
    await expect.poll(cameraState).toMatchObject({ detects: 2 });
    await deliver("00000189201234");
    await expect(box).toHaveValue("00000189201234");
    await expect(create).toBeDisabled();
    await form.getByLabel(en ? "Base units per case" : "Unidades base por caja").fill("20");
    await create.click();
    await expect(form).toBeHidden();
    expect(productWrites[0].units).toMatchObject({
      baseBarcode: "00000094",
      caseBarcode: "00000189201234",
      unitsPerCase: 20,
    });

    await page.getByRole("button", { name: `${en ? "Edit" : "Editar"} ${name}` }).click();
    await expect(unit).toHaveValue("00000094");
    await expect(box).toHaveValue("00000189201234");
    await unitScan.click();
    await expect.poll(cameraState).toMatchObject({ detects: 3 });
    await deliver("00000095");
    await expect(unit).toHaveValue("00000095");
    await expect(box).toHaveValue("00000189201234");
    await form.getByRole("button", { name: en ? "Save changes" : "Guardar cambios" }).click();
    await expect(form).toBeHidden();
    expect(productWrites[1].units).toMatchObject({
      baseBarcode: "00000095",
      caseBarcode: "00000189201234",
      unitsPerCase: 20,
    });
    await expect.poll(cameraState).toEqual({ detects: 3, stops: 3 });
    expect(scans).toHaveLength(0);
  });

  test(`explains product save conflicts and keeps the form open (${language})`, async ({
    page,
  }) => {
    await mockWorkspace(page, "inventory");
    const conflicts = ["BARCODE_ALREADY_EXISTS", "SUPPLIER_PART_ALREADY_ASSIGNED"];
    await page.route("**/api/v1/products", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const code = conflicts.shift();
      expect(code).toBeTruthy();
      return route.fulfill({ status: 422, json: { code } });
    });
    await page.goto("/products");
    if (en) {
      await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    }
    await page.getByRole("button", { name: en ? "Add product" : "Agregar producto" }).click();
    const form = page.getByRole("dialog");
    const productName = form.getByLabel(en ? "Name" : "Nombre", { exact: true });
    await productName.fill("Bujia L87Y Champion");
    await form.getByLabel(en ? "Category" : "Categoría", { exact: true }).fill("Bujias");
    await form.getByLabel(en ? "Base units per case" : "Unidades base por caja").fill("10");
    const caseCode = form.getByRole("textbox", {
      name: en ? "Case barcode" : "Código de barras de la caja",
      exact: true,
    });
    await caseCode.fill("987654321");
    const create = form.getByRole("button", { name: en ? "Create product" : "Crear producto" });

    await create.click();
    await expect(
      page.getByText(
        en
          ? "A barcode you entered is already assigned to a product in this workspace. Enter a different barcode."
          : "Uno de los códigos de barras ingresados ya está asignado a un producto de este espacio de trabajo. Ingresa otro código.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(caseCode).toHaveValue("987654321");

    await caseCode.fill("987654322");
    await form
      .getByRole("button", {
        name: en ? "Add supplier reference" : "Añadir referencia de proveedor",
      })
      .click();
    await form.getByLabel(en ? "Supplier name" : "Nombre del proveedor").fill("Empi");
    const part = form.getByLabel(en ? "Supplier part number" : "Código del proveedor");
    await part.fill("3ERFD12432");
    await create.click();
    await expect(
      page.getByText(
        en
          ? "This supplier and part number combination is already assigned to another product."
          : "Este proveedor y código ya están asignados a otro producto.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(part).toHaveValue("3ERFD12432");
    await expect(productName).toHaveValue("Bujia L87Y Champion");
    expect(conflicts).toHaveLength(0);
  });

  test(`maintains supplier references through product create and edit (${language})`, async ({
    page,
  }) => {
    const { productWrites } = await mockWorkspace(page, "inventory");
    await page.goto("/products");
    if (en) {
      await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    }
    const form = page.getByRole("dialog");
    const addReference = form.getByRole("button", {
      name: en ? "Add supplier reference" : "Añadir referencia de proveedor",
    });
    const supplier = form.getByLabel(en ? "Supplier name" : "Nombre del proveedor");
    const part = form.getByLabel(en ? "Supplier part number" : "Código del proveedor");
    const create = form.getByRole("button", { name: en ? "Create product" : "Crear producto" });
    const save = form.getByRole("button", { name: en ? "Save changes" : "Guardar cambios" });
    const title = "Invoice Adapter";
    const edit = () =>
      page.getByRole("button", { name: `${en ? "Edit" : "Editar"} ${title}` }).click();

    await page.getByRole("button", { name: en ? "Add product" : "Agregar producto" }).click();
    await form.getByLabel(en ? "Name" : "Nombre", { exact: true }).fill(title);
    await form.getByLabel("SKU", { exact: true }).fill("INVOICE-01");
    await form.getByLabel(en ? "Category" : "Categoría", { exact: true }).fill("Parts");
    await form
      .getByRole("textbox", {
        name: en ? "Unit barcode" : "Código de barras de la unidad",
        exact: true,
      })
      .fill("00094");
    await addReference.click();
    await expect(create).toBeDisabled();
    await supplier.fill("EMPI");
    await part.fill("00094-a_%");
    await addReference.click();
    await supplier.nth(1).fill("Otro");
    await part.nth(1).fill("00094-a_%");
    await create.click();
    await expect(form).toBeHidden();
    expect(productWrites[0].supplierReferences).toEqual([
      { supplierName: "EMPI", partNumber: "00094-a_%" },
      { supplierName: "Otro", partNumber: "00094-a_%" },
    ]);

    await edit();
    await expect(supplier.first()).toHaveValue("EMPI");
    await expect(part.first()).toHaveValue("00094-a_%");
    await part.first().fill("00094-Ab_%  ");
    await save.click();
    await expect(form).toBeHidden();

    await edit();
    await expect(part.first()).toHaveValue("00094-Ab_%  ");
    await expect(part.nth(1)).toHaveValue("00094-a_%");
    await form.getByLabel(en ? "Price" : "Precio", { exact: true }).fill("12");
    await save.click();
    await expect(form).toBeHidden();
    expect(productWrites[2]).not.toHaveProperty("supplierReferences");
    expect(productWrites[2]).not.toHaveProperty("sku");
    expect(productWrites[2].units?.baseBarcode).toBe("00094");

    const search = page.getByPlaceholder(
      en
        ? "Search by name, SKU or supplier part number…"
        : "Buscar por nombre, SKU o código del proveedor…",
    );
    await search.fill("00094-");
    const row = page.getByRole("row").filter({ hasText: "INVOICE-01" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("EMPI · 00094-Ab_%");
    await expect(row).toContainText("Otro · 00094-a_%");
    await search.fill("00094-Ab_%");
    await expect(row).toContainText("EMPI · 00094-Ab_%");
    await expect(row).not.toContainText("Otro");
    await edit();
    await expect(part.first()).toHaveValue("00094-Ab_%  ");
    await expect(form.getByLabel("SKU", { exact: true })).toHaveValue("INVOICE-01");
    const remove = form.getByRole("button", {
      name: en ? "Remove supplier reference 1" : "Quitar referencia de proveedor 1",
    });
    await remove.click();
    await remove.click();
    await save.click();
    await expect(form).toBeHidden();
    expect(productWrites[3].supplierReferences).toEqual([]);
    await expect(row).toHaveCount(0);
  });

  async function prepareMovementCamera(page: Page) {
    await mockMovementCamera(page);
    const workspace = await mockWorkspace(page, "inventory");
    const { product, visible, catalog } = workspace;
    product.units = {
      baseUnit: "PIECE",
      quantityPrecision: 0,
      unitsPerCase: 24,
      baseBarcode: "00021",
      caseBarcode: "00024",
    };
    const other = { ...product, id: "other-product", sku: "OTHER", units: undefined };
    catalog.push(other);
    visible.splice(0, 1, other);
    await page.goto("/products");
    if (en) {
      await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    }
    await page
      .getByRole("link", {
        name: en ? "Stock Movements" : "Movimientos de inventario",
        exact: true,
      })
      .click();
    const open = () => page.getByRole("button", { name: recordName, exact: true }).first().click();
    await open();
    const form = page.getByRole("dialog");
    const start = form.getByRole("button", { name: startName });
    const cancel = form.getByRole("button", { name: cancelName });
    const input = form.getByLabel(inputName);
    const productField = form.getByLabel(en ? "Product" : "Producto", { exact: true });
    const post = form.getByRole("button", { name: recordName, exact: true });
    const counts = () =>
      page.evaluate(() => {
        const camera = window.movementCamera;
        return { requests: camera.requests.length, detects: camera.detects, stops: camera.stops };
      });
    const deliver = (barcode: string) =>
      page.evaluate((value) => window.movementCamera.deliver(value), barcode);
    const mode = (value: CameraMode) =>
      page.evaluate((next) => (window.movementCamera.mode = next), value);
    return {
      ...workspace,
      open,
      form,
      start,
      cancel,
      input,
      productField,
      post,
      counts,
      deliver,
      mode,
    };
  }

  test(`movement camera selects base and case barcodes only once (${language})`, async ({
    page,
  }) => {
    const { start, form, productField, post, counts, deliver, product, scans, movements } =
      await prepareMovementCamera(page);
    expect(await counts()).toEqual({ requests: 0, detects: 0, stops: 0 });
    await form.getByLabel(en ? "Provider" : "Proveedor", { exact: true }).fill("Test supply");

    const unit = form.getByLabel(en ? "Quantity unit" : "Unidad de cantidad");
    await start.click();
    await expect(post).toBeDisabled();
    await expect.poll(counts).toMatchObject({ requests: 1, detects: 1 });
    expect(await page.evaluate(() => window.movementCamera.requests)).toEqual([
      { video: { facingMode: { ideal: "environment" } }, audio: false },
    ]);
    await deliver("00024");
    await expect(productField).toHaveValue(`${product.name} (${product.sku})`);
    await expect(unit).toHaveValue("CASE");
    await expect(form.getByRole("status")).toHaveText(
      en ? "24 pieces in total" : "24 piezas en total",
    );
    await expect.poll(counts).toEqual({ requests: 1, detects: 1, stops: 1 });

    await start.click();
    await expect.poll(counts).toMatchObject({ requests: 2, detects: 2 });
    await deliver("00021");
    await expect(unit).toHaveValue("BASE");
    await expect.poll(counts).toEqual({ requests: 2, detects: 2, stops: 2 });
    expect(scans).toEqual([
      { code: "00024", location: null },
      { code: "00021", location: null },
    ]);
    expect(movements).toHaveLength(0);
  });

  test(`movement camera cancellation discards late results and releases tracks (${language})`, async ({
    page,
  }) => {
    const { open, form, start, cancel, input, counts, mode, deliver, scans, movements } =
      await prepareMovementCamera(page);
    await mode("waiting");
    await start.click();
    await expect.poll(counts).toMatchObject({ requests: 1 });
    await cancel.click();
    await expect(start).toBeDisabled();
    await page.evaluate(() => window.movementCamera.grant());
    await expect.poll(counts).toEqual({ requests: 1, detects: 0, stops: 1 });
    await expect(start).toBeEnabled();

    await mode("ready");
    await start.click();
    await expect.poll(counts).toMatchObject({ detects: 1 });
    await cancel.click();
    await deliver("00024");
    await expect(input).toBeEmpty();
    await expect.poll(counts).toMatchObject({ stops: 2 });

    await start.click();
    await expect.poll(counts).toMatchObject({ detects: 2 });
    await page.keyboard.press("Escape");
    await expect(form).toBeHidden();
    await deliver("00024");
    await expect.poll(counts).toMatchObject({ stops: 3 });

    await open();
    await start.click();
    await expect.poll(counts).toMatchObject({ detects: 3 });
    await page.goBack();
    await expect(page).toHaveURL(/\/products$/);
    await expect.poll(counts).toEqual({ requests: 4, detects: 3, stops: 4 });
    await deliver("00021");
    expect(scans).toHaveLength(0);
    expect(movements).toHaveLength(0);
  });

  test(`movement camera fallbacks preserve keyboard scanners (${language})`, async ({ page }) => {
    const {
      form,
      start,
      input,
      productField,
      post,
      counts,
      mode,
      deliver,
      product,
      scans,
      movements,
    } = await prepareMovementCamera(page);
    const alert = form.getByRole("alert");
    const failures = [
      ["unsupported", en ? "unavailable in this browser" : "Este navegador no puede escanear"],
      ["denied", en ? "Camera access was denied" : "Se denegó el acceso a la cámara"],
      ["missing", en ? "Could not open a camera" : "No se pudo abrir la cámara"],
    ] as const;
    for (const [failure, message] of failures) {
      await mode(failure);
      await start.click();
      await expect(alert).toContainText(message);
      await expect(input).toBeEditable();
      if (failure === "unsupported") {
        expect(await counts()).toEqual({ requests: 0, detects: 0, stops: 0 });
      }
    }

    await mode("ready");
    await start.click();
    await expect.poll(counts).toMatchObject({ detects: 1 });
    await deliver("00000");
    await expect(alert).toContainText(en ? "No unique match" : "No hay una coincidencia única");
    await expect(post).toBeDisabled();
    await expect(input).toHaveValue("00000");
    await expect.poll(counts).toEqual({ requests: 3, detects: 1, stops: 1 });

    await input.clear();
    await input.pressSequentially("00024");
    await input.press("Enter");
    await expect(productField).toHaveValue(`${product.name} (${product.sku})`);
    await expect(form.getByRole("status")).toHaveText(
      en ? "24 pieces in total" : "24 piezas en total",
    );
    expect(scans.map(({ code }) => code)).toEqual(["00000", "00024"]);
    expect(movements).toHaveLength(0);
  });

  test.describe(`movement product search (${language})`, () => {
    test.use({ hasTouch: true });

    test("pages by supplier part and retains movement and barcode units", async ({ page }) => {
      const { form, product, productField, input, visible, movements, post } =
        await prepareMovementCamera(page);
      const code = "00071-Ab";
      product.supplierReferences = [
        { supplierId: "empi", supplierName: "EMPI", partNumber: code },
        { supplierId: "empi", supplierName: "EMPI", partNumber: code + "-2" },
      ];
      visible.splice(
        0,
        1,
        ...Array.from({ length: 20 }, (_, index) => ({
          ...visible[0],
          id: `supplier-part-${index}`,
          sku: `ALT-${index}`,
          supplierReferences: [{ supplierId: "other", supplierName: "Otro", partNumber: code }],
        })),
        product,
      );
      await form.getByLabel(en ? "Provider" : "Proveedor", { exact: true }).fill("EMPI");
      await productField.fill("071-ab");
      const results = form.getByRole("listbox");
      await expect(results.getByRole("option")).toHaveCount(20);
      await expect(results.getByRole("option").first()).toContainText("Otro · 00071-Ab");
      await form.getByRole("button", { name: en ? "Next" : "Siguiente", exact: true }).tap();
      const empi = results.getByRole("option");
      await expect(empi).toHaveCount(1);
      await expect(empi).toContainText(product.sku);
      await expect(empi).toContainText("EMPI · 00071-Ab");
      await expect(empi).toContainText("EMPI · 00071-Ab-2");
      await empi.tap();
      const qty = form.getByLabel(en ? "Quantity" : "Cantidad", { exact: true });
      const unit = form.getByLabel(en ? "Quantity unit" : "Unidad de cantidad");
      await expect(productField).toHaveValue(`${product.name} (${product.sku})`);
      await expect(unit).toHaveValue("BASE");
      await expect(qty).toHaveValue("1");
      await input.fill("00021");
      await input.press("Enter");
      await expect(unit).toHaveValue("BASE");
      await input.fill("00024");
      await input.press("Enter");
      await expect(form.getByRole("status")).toHaveText(
        en ? "24 pieces in total" : "24 piezas en total",
      );
      await post.click();
      await expect(form).toBeHidden();
      expect(movements).toMatchObject([{ productId: product.id, qty: 24 }]);
    });

    test("browses pages and selects by name or SKU using touch and keyboard", async ({ page }) => {
      const { form, productField, post, visible, movements } = await prepareMovementCamera(page);
      const results = form.getByRole("listbox");
      const { units: _units, ...seed } = visible[0];
      const measured = {
        ...seed,
        id: "bulk-1",
        name: "Café molido",
        sku: "BULK-01",
        units: { baseUnit: "KG", quantityPrecision: 3 },
      } satisfies Product;
      const boxed = {
        ...measured,
        id: "bulk-2",
        sku: "BULK-02",
        units: { baseUnit: "PIECE", quantityPrecision: 0, unitsPerCase: 12 },
      } satisfies Product;
      visible.push(
        ...Array.from({ length: 21 }, (_, index) => ({
          ...seed,
          id: `filler-${index}`,
          sku: `FILLER-${index}`,
        })),
        measured,
        boxed,
      );
      await form.getByLabel(en ? "Provider" : "Proveedor", { exact: true }).fill("Demo");
      await productField.tap();
      await expect(results.getByRole("option")).toHaveCount(20);
      await expect(results.getByRole("option", { name: /BULK/ })).toHaveCount(0);
      await form.getByRole("button", { name: en ? "Next" : "Siguiente", exact: true }).tap();
      await expect(results.getByRole("option", { name: "Café molido (BULK-01)" })).toBeVisible();
      await form.getByRole("button", { name: en ? "Previous" : "Anterior", exact: true }).tap();
      await expect(results.getByRole("option", { name: /BULK/ })).toHaveCount(0);

      const nameSearch = page.waitForRequest((request) => {
        const url = new URL(request.url());
        return (
          url.pathname.endsWith("/products/search") && url.searchParams.get("search") === "mol"
        );
      });
      await productField.fill("mol");
      expect(new URL((await nameSearch).url()).searchParams.get("page")).toBe("0");
      await expect(results.getByRole("option")).toHaveText([
        "Café molido (BULK-01)",
        "Café molido (BULK-02)",
      ]);
      await results.getByRole("option", { name: "Café molido (BULK-01)" }).tap();
      await expect(productField).toHaveValue("Café molido (BULK-01)");
      const quantity = form.getByLabel(en ? "Quantity" : "Cantidad", { exact: true });
      await quantity.fill(en ? "0.750" : "0,750");
      await expect(post).toBeEnabled();

      await productField.fill("LK-02");
      await expect(results.getByRole("option")).toHaveText("Café molido (BULK-02)");
      await productField.press("ArrowDown");
      await productField.press("Enter");
      await expect(results).toBeHidden();
      await expect(productField).toHaveValue("Café molido (BULK-02)");
      await expect(form.getByLabel(en ? "Quantity unit" : "Unidad de cantidad")).toHaveValue(
        "BASE",
      );
      await expect(quantity).toHaveValue("1");

      await form.getByRole("button", { name: en ? "Clear product" : "Borrar producto" }).tap();
      await expect(productField).toBeEmpty();
      await expect(post).toBeDisabled();
      await productField.fill("UNMATCHED-PRODUCT");
      await expect(form.getByRole("status")).toHaveText(
        en ? "No matching products" : "No hay productos que coincidan",
      );
      await productField.press("Enter");
      await expect(post).toBeDisabled();
      await productField.press("Escape");
      await expect(results).toBeHidden();
      await expect(form).toBeVisible();
      expect(movements).toHaveLength(0);

      await productField.fill("BULK-01");
      await expect(results.getByRole("option")).toHaveText("Café molido (BULK-01)");
      await productField.press("ArrowDown");
      await productField.press("Enter");
      await quantity.fill(en ? "0.750" : "0,750");
      await post.click();
      await expect(form).toBeHidden();
      expect(movements).toMatchObject([
        { productId: measured.id, qty: 0.75, toWarehouseId: warehouse.id },
      ]);
    });

    test("ignores late catalog and barcode results when switching entry methods", async ({
      page,
    }) => {
      const { form, product, productField, start, deliver, counts, visible, input, movements } =
        await prepareMovementCamera(page);
      const results = form.getByRole("listbox");
      async function holdResponse(path: string, param: string, value: string) {
        const matches = (rawUrl: string) => {
          const url = new URL(rawUrl);
          return url.pathname.endsWith(path) && url.searchParams.get(param) === value;
        };
        const request = page.waitForRequest((request) => matches(request.url()));
        const response = page.waitForResponse((response) => matches(response.url()));
        const { promise, resolve } = Promise.withResolvers<void>();
        await page.route(
          (url) => matches(url.href),
          async (route) => {
            await promise;
            await route.fallback();
          },
        );
        return {
          request,
          async release() {
            resolve();
            await (await response).finished();
          },
        };
      }

      const oldQuery = await holdResponse("/products/search", "search", "OTH");
      await productField.fill("OTH");
      await oldQuery.request;
      await productField.fill("no product here");
      await expect(form.getByRole("status")).toHaveText(
        en ? "No matching products" : "No hay productos que coincidan",
      );
      await oldQuery.release();
      await expect(results.getByRole("option")).toHaveCount(0);
      await expect(productField).toHaveValue("no product here");

      const catalogDuringScan = await holdResponse("/products/search", "search", "OTHER");
      await productField.fill("OTHER");
      await catalogDuringScan.request;
      await start.click();
      await expect.poll(counts).toMatchObject({ detects: 1 });
      await deliver("00024");
      await expect(productField).toHaveValue(`${product.name} (${product.sku})`);
      await catalogDuringScan.release();
      await expect(results).toBeHidden();
      await expect(form.getByLabel(en ? "Quantity unit" : "Unidad de cantidad")).toHaveValue(
        "CASE",
      );

      const lateBarcode = await holdResponse("/products/by-barcode", "barcode", "00021");
      await input.fill("00021");
      await input.press("Enter");
      await lateBarcode.request;
      await productField.fill("OTHER");
      const typed = visible[0];
      await results.getByRole("option", { name: `${typed.name} (${typed.sku})` }).tap();
      await lateBarcode.release();
      await expect(productField).toHaveValue(`${typed.name} (${typed.sku})`);
      await expect(input).toBeEmpty();
      expect(movements).toHaveLength(0);
    });
  });
}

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
  await page.getByRole("button", { name: "Confirmar venta", exact: true }).click();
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
  const { product, catalog, visible } = await mockWorkspace(page, "inventory", "admin", [
    warehouse,
    annex,
  ]);
  product.stockByWarehouse = { [warehouse.id]: 4, [annex.id]: 6 };
  const second = { ...product, id: "second", sku: "SECOND", stockByWarehouse: {} };
  catalog.push(second);
  visible.push(second);
  await page.goto("/");
  await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
  await page.getByRole("banner").getByRole("combobox", { name: "Working location" }).click();
  await page.getByRole("option", { name: annex.name }).click();
  await expect(page.getByText("Stock Value", { exact: true })).toBeVisible();
  await expect(page.getByText("$100.00", { exact: true })).toBeVisible();
  await expect(page.getByText("Low Stock Alerts", { exact: true }).locator("..")).toContainText(
    "1",
  );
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
