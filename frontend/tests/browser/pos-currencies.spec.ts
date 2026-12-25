import { expect, test, type Page } from "@playwright/test";

async function openWorkspace(page: Page, mode: "selling" | "inventory") {
  await page.addInitScript((appMode) => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", appMode);
  }, mode);
  const warehouse = { id: "warehouse-1", name: "North", location: "Berlin" };
  const product = {
    id: "product-1",
    sku: "COFFEE",
    name: "Coffee",
    category: "Drinks",
    stock: 10,
    warehouseId: warehouse.id,
    lowStockThreshold: 1,
    images: [],
    price: 10.05,
    priceCurrency: "USD",
  };
  const responses: Record<string, unknown> = {
    "/users/me": { id: "operator", name: "Operator", role: "admin", language: "en", active: true },
    "/warehouses": [warehouse],
    "/products": [
      product,
      { ...product, id: "product-2", name: "Tea", sku: "TEA", price: 0.005, priceCurrency: "KWD" },
    ],
    "/settings": {
      businessName: "Test shop",
      taxRate: 0.1,
      taxLabel: "Tax",
      baseCurrency: "EUR",
      businessTimeZone: "Europe/Berlin",
      salesEnabled: true,
      businessMode: "multi",
    },
    "/settings/currencies": [
      { code: "USD", minorUnits: 2 },
      { code: "EUR", minorUnits: 2 },
      { code: "JPY", minorUnits: 0 },
      { code: "KWD", minorUnits: 3 },
    ],
    "/health": { status: "ok", database: "connected" },
  };
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
    if (route.request().method() === "GET" && path in responses)
      return route.fulfill({ json: responses[path] });
    throw new Error(`Unexpected workspace request ${route.request().method()} ${path}`);
  });
  await page.goto(mode === "selling" ? "/cashier" : "/products");
  return product;
}

test("keeps a single sale currency, preserves a rejected cart, and rechecks the new price", async ({
  page,
}) => {
  const product = await openWorkspace(page, "selling");
  const coffee = page.getByRole("button", { name: /Coffee.*COFFEE/ });
  await coffee.click();
  await page.getByRole("button", { name: /Tea.*TEA/ }).click();
  await expect(page.getByText(/This cart uses USD/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Tea" })).toHaveCount(0);

  const checkout = page.getByRole("button", { name: "Checkout", exact: true });
  await page.route(
    "**/api/v1/transactions",
    async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({
        currency: "USD",
        items: [{ productId: product.id, priceCurrency: "USD" }],
        subtotal: 10.05,
        tax: 1.01,
        total: 11.06,
      });
      product.priceCurrency = "JPY";
      product.price = 25;
      return route.fulfill({ status: 422, json: { code: "CART_PRICE_CHANGED" } });
    },
    { times: 1 },
  );
  await checkout.click();
  await expect(page.getByText(/A catalog price or currency changed/)).toBeVisible();
  const remove = page.getByRole("button", { name: "Remove Coffee" });
  await expect(remove).toBeVisible();
  await expect(coffee).toContainText("25");
  await remove.click();
  await coffee.click();
  const charged = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().endsWith("/transactions"),
  );
  await page.route("**/api/v1/transactions", (route) =>
    route.fulfill({
      status: 201,
      json: {
        ...route.request().postDataJSON(),
        id: "receipt",
        cashierId: "operator",
        status: "completed",
        timestamp: "2026-01-01T10:00:00Z",
      },
    }),
  );
  await checkout.click();
  expect((await charged).postDataJSON()).toMatchObject({
    currency: "JPY",
    items: [{ priceCurrency: "JPY", unitPrice: 25 }],
    tax: 3,
    total: 28,
  });
  await expect(page.getByRole("dialog")).toContainText("28");
});

test("editing an existing price retains its currency and changing currency requires a new amount", async ({
  page,
}) => {
  await openWorkspace(page, "inventory");
  await page.getByRole("button", { name: "Edit Coffee" }).click();
  const dialog = page.getByRole("dialog");
  const denomination = dialog.getByLabel("Price currency");
  const price = dialog.locator("#price");
  await expect(denomination).toHaveValue("USD");
  await expect(price).toHaveValue("10.05");
  await expect(dialog.getByLabel("Base unit", { exact: true })).toBeDisabled();
  await dialog.getByLabel("Base units per case").fill("24");
  await dialog.getByLabel("Unit barcode", { exact: true }).fill("00001");
  await dialog.getByLabel("Case barcode", { exact: true }).fill("00024");
  await denomination.selectOption("KWD");
  await expect(price).toHaveValue("");
  await expect(price).toHaveAttribute("step", "0.001");
  await price.fill("1.2345");
  expect(await price.evaluate((input: HTMLInputElement) => input.validity.stepMismatch)).toBe(true);
  await price.fill("1.234");
  const updated = page.waitForRequest(
    (request) => request.method() === "PATCH" && request.url().endsWith("/products/product-1"),
  );
  await page.route("**/api/v1/products/product-1", (route) =>
    route.fulfill({ json: { ...route.request().postDataJSON(), id: "product-1" } }),
  );
  await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
  expect((await updated).postDataJSON()).toMatchObject({
    price: 1.234,
    priceCurrency: "KWD",
    units: {
      baseUnit: "PIECE",
      quantityPrecision: 0,
      unitsPerCase: 24,
      baseBarcode: "00001",
      caseBarcode: "00024",
    },
  });
});
