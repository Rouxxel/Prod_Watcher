import { expect, test } from "@playwright/test";

test("reviews the configured Venezuelan exchange and change and retries the same payment after reload", async ({
  page,
}) => {
  const location = { id: "caracas", name: "Tienda Caracas", location: "Caracas" };
  const operator = {
    id: "cashier",
    ecosystemId: "caracas-fixture",
    name: "Ana Prueba",
    email: "ana@example.test",
    role: "admin",
    language: "es",
    active: true,
  };
  const product = {
    id: "rice",
    warehouseId: location.id,
    name: "Arroz",
    sku: "ARROZ",
    category: "Alimentos",
    price: 10,
    priceCurrency: "USD",
    stock: 5,
    images: [],
  };
  const rate = {
    fromCurrency: "USD",
    toCurrency: "VES",
    rate: "50",
    source: "Referencia de prueba",
    asOf: new Date().toISOString(),
  };
  const settings = {
    baseCurrency: "USD",
    businessCountry: "VE",
    businessTimeZone: "America/Caracas",
    salesEnabled: true,
    businessMode: "single",
    taxRate: 0.16,
    taxLabel: "IVA",
    businessName: location.name,
    acceptedTenderCurrencies: ["VES"],
    tenderExchangePolicy: { maxRateAgeSeconds: 3600, rates: [rate] },
  };
  const quote = {
    currency: "USD",
    subtotal: 10,
    tax: 0,
    total: 10,
    quoteToken: "caracas-quote",
    items: [
      {
        productId: product.id,
        name: product.name,
        sku: product.sku,
        warehouseId: location.id,
        qty: 1,
        unitPrice: 10,
        amounts: { bookingPrecision: 2, net: 10, tax: 0, gross: 10 },
      },
    ],
  };
  const responses = new Map<string, unknown>([
    ["/users/me", operator],
    ["/warehouses", [location]],
    ["/products", [product]],
    ["/settings", settings],
    [
      "/settings/currencies",
      [
        { code: "USD", minorUnits: 2 },
        { code: "VES", minorUnits: 2 },
      ],
    ],
    ["/health", { status: "ok", database: "connected" }],
  ]);
  const orders: { body: unknown; key: string }[] = [];
  let quotes = 0;
  let bookCount = 0;
  const receipt = {
    ...quote,
    id: "canceled-response-sale",
    cashierId: operator.id,
    status: "completed",
    timestamp: "2026-01-01T10:00:00Z",
    tenders: [
      { method: "CARD", currency: "USD", amount: 4, currencyMinorUnits: 2, saleAmount: 4 },
      {
        method: "CASH",
        currency: "VES",
        amount: 350,
        currencyMinorUnits: 2,
        saleAmount: 7,
        exchangeRate: rate,
      },
    ],
    change: {
      currency: "VES",
      amount: 50,
      currencyMinorUnits: 2,
      saleAmount: 1,
      exchangeRate: rate,
    },
  };
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", "selling");
  });
  await page.route("**/api/v1/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (path === "/transactions/quote" && request.method() === "POST") {
      quotes++;
      expect(request.postDataJSON()).toEqual({
        items: [{ productId: product.id, warehouseId: location.id, qty: 1 }],
      });
      return route.fulfill({ json: quote });
    }
    if (path === "/transactions" && request.method() === "POST") {
      const key = request.headers()["idempotency-key"];
      orders.push({ key, body: request.postDataJSON() });
      if (orders.length === 1) {
        bookCount++;
        product.stock--;
        return route.abort("connectionreset");
      }
      expect(orders[1]).toEqual(orders[0]);
      return route.fulfill({ status: 201, json: receipt });
    }
    const data = responses.get(path);
    if (request.method() === "GET" && data !== undefined) return route.fulfill({ json: data });
    throw new Error("Unexpected request: " + request.method() + " " + path);
  });
  const format = (amount: number, code: string) =>
    new Intl.NumberFormat("es-VE", {
      style: "currency",
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/cashier");
  const productButton = page.getByRole("button", { name: /Arroz.*ARROZ/ });
  await productButton.click();
  await page.getByRole("button", { name: "Cobrar", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Revisar pago" });
  await expect(review).toContainText(format(10, "USD"));
  await expect(review.getByText("Tienda Caracas", { exact: true })).toBeVisible();
  await review.getByLabel("Método de pago").selectOption("CARD");
  await review.getByLabel("Importe", { exact: true }).fill("4,00");
  const confirm = review.getByRole("button", { name: "Confirmar venta" });
  await expect(confirm).toBeDisabled();
  await review.getByRole("button", { name: "Agregar pago" }).click();
  await review.getByRole("combobox", { name: "Moneda", exact: true }).nth(1).selectOption("VES");
  await review.getByLabel("Importe", { exact: true }).nth(1).fill("350,00");
  await expect(review).toContainText("1 USD = 50 VES");
  await expect(confirm).toBeDisabled();
  await review
    .getByRole("combobox", { name: "Moneda del vuelto", exact: true })
    .selectOption("VES");
  await expect(review).toContainText(format(50, "VES"));
  await confirm.click();
  await expect(review.getByRole("status")).toContainText(
    "Es posible que la venta ya esté registrada",
  );
  expect(orders[0]).toMatchObject({
    key: expect.stringMatching(/^[0-9a-f-]{36}$/),
    body: {
      quoteToken: "caracas-quote",
      changeCurrency: "VES",
      tenders: [
        { currency: "USD", amount: "4.00", method: "CARD" },
        { currency: "VES", amount: "350.00", method: "CASH", exchangeRate: rate },
      ],
    },
  });
  await page.reload();
  await expect(review).toContainText("Arroz");
  await review.getByRole("button", { name: "Reintentar pago" }).click();
  await expect(page.getByRole("dialog", { name: "Recibo" })).toContainText(format(50, "VES"));
  await expect(page.getByRole("dialog", { name: "Recibo" })).toContainText(format(350, "VES"));
  expect(orders).toHaveLength(2);
  expect(quotes).toBe(1);
  expect(bookCount).toBe(1);
  expect(product.stock).toBe(4);
  expect(
    await page.evaluate(() =>
      Object.keys(sessionStorage).filter((key) => key.startsWith("prodwatch:checkout:")),
    ),
  ).toEqual([]);
});
