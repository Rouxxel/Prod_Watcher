import { expect, test, type Page } from "@playwright/test";
import type { PurchaseOrder } from "../../src/services/purchase-orders.service";
import type { Receipt } from "../../src/services/supplier-receipts.service";

const now = "2026-12-26T10:00:00Z";
const supplier = { id: "fixture-supplier", name: "Proveedor de prueba" };
const product = {
  productId: "fixture-product",
  productName: "Café de prueba",
  partNumber: "0012-AB",
  baseUnit: "PIECE" as const,
  quantityPrecision: 0,
};
const invoice =
  "Part Number,Quantity,Unit,Supplier,Reference,Date\n0012-AB,20,piece,Proveedor de prueba,INV-20,2026-12-26\n";

async function prepare(page: Page, language: "en" | "es", linked: boolean) {
  await page
    .context()
    .addCookies([{ name: "prodwatch-language", value: language, domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", "inventory");
  });

  const order: PurchaseOrder = {
    order: {
      id: "PO-FIXTURE",
      supplierId: supplier.id,
      supplierName: supplier.name,
      status: "ORDERED",
      warehouseId: "site",
      createdAt: now,
      orderedAt: now,
      version: 1,
    },
    lines: [
      {
        ...product,
        id: "po-line",
        sku: "SKU-001",
        requestedQty: 20,
        orderedQty: 20,
        receivedQty: 0,
        remainingQty: 20,
      },
    ],
    history: [{ status: "ORDERED", actorId: "operator", eventAt: now }],
  };
  const postKeys: string[] = [];
  let receipt: Receipt | undefined;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice("/api/v1".length);
    if (path === "/users/me")
      return route.fulfill({
        json: {
          id: "operator",
          ecosystemId: "workspace",
          name: "Fixture operator",
          email: "operator@example.test",
          role: linked ? "warehouse_worker" : "admin",
          active: true,
          language,
        },
      });
    if (path === "/settings")
      return route.fulfill({ json: { salesEnabled: false, businessMode: "multi" } });
    if (path === "/settings/currencies")
      return route.fulfill({ json: [{ code: "EUR", minorUnits: 2 }] });
    if (path === "/warehouses") return route.fulfill({ json: [{ id: "site", name: "Central" }] });
    if (path === "/suppliers") return route.fulfill({ json: [supplier] });
    if (path.endsWith("/receiving-preview/matches")) {
      expect(url.searchParams.get("orderId")).toBe(linked ? order.order.id : null);
      expect(url.searchParams.get("warehouseId")).toBe(linked ? "site" : null);
      return route.fulfill({ json: { [product.partNumber]: product.productId } });
    }
    if (path === "/purchase-orders/suggestions")
      return route.fulfill({ json: { content: [], total: 0 } });
    if (path === "/purchase-orders")
      return route.fulfill({ json: { content: [order.order], total: 1 } });
    if (path === `/purchase-orders/${order.order.id}`) return route.fulfill({ json: order });
    if (path.startsWith("/supplier-receipts"))
      expect(url.searchParams.get("warehouseId")).toBe("site");
    if (path === "/supplier-receipts/matches") return route.fulfill({ json: [product] });
    if (path === "/supplier-receipts" && request.method() === "POST") {
      const key = request.headers()["idempotency-key"];
      expect(key).toBeTruthy();
      postKeys.push(key);
      const input = request.postDataJSON();
      expect(Buffer.from(input.sourceBytes, "base64").toString()).toBe(invoice);
      expect(input.documentReference).toBe("INV-20");
      expect(input.orderId).toBe(linked ? order.order.id : undefined);
      expect(input.lines).toEqual([
        {
          productId: product.productId,
          partNumber: product.partNumber,
          ...(linked && { orderLineId: "po-line" }),
          quantity: 18,
          unitCost: "2.375",
          costCurrency: "EUR",
          lotCode: "0007-A",
          expiryDate: "2028-02-29",
        },
      ]);
      if (receipt) {
        if (key === postKeys[0]) return route.fulfill({ status: 201, json: receipt });
        return route.fulfill({
          status: 422,
          json: { code: "SUPPLIER_RECEIPT_DUPLICATE_DOCUMENT" },
        });
      }
      receipt = {
        receipt: {
          id: "receipt",
          warehouseId: "site",
          supplierId: supplier.id,
          supplierName: supplier.name,
          orderId: linked ? order.order.id : null,
          actorId: "operator",
          documentKind: "INVOICE",
          documentReference: "INV-20",
          documentDate: "2026-12-26",
          sourceName: "fixture.csv",
          confirmedAt: now,
        },
        lines: [
          {
            ...product,
            confirmedQty: 18,
            orderLineId: linked ? "po-line" : null,
            movementId: "movement-fixture",
            unitCost: "2.375000",
            costCurrency: "EUR",
            lotCode: input.lines[0].lotCode,
            expiryDate: input.lines[0].expiryDate,
          },
        ],
      };
      if (linked) {
        order.order.version++;
        order.lines[0].receivedQty = 18;
        order.lines[0].remainingQty = 2;
        return route.abort("failed");
      }
      return route.fulfill({ status: 201, json: receipt });
    }
    if (path === "/supplier-receipts")
      return route.fulfill({ json: { content: [receipt?.receipt], hasNext: false } });
    if (path === "/supplier-receipts/receipt") return route.fulfill({ json: receipt });
    if (path === "/supplier-receipts/receipt/source") {
      expect(request.headers().authorization).toBe("Bearer test-session");
      return route.fulfill({ body: invoice, contentType: "application/octet-stream" });
    }
    return route.fulfill({ json: [] });
  });
  return postKeys;
}

async function openInvoice(page: Page, language: "en" | "es") {
  const english = language === "en";
  await page.getByLabel(english ? "Document type" : "Tipo de documento").selectOption("invoice");
  await page
    .getByLabel(english ? "Supplier document" : "Documento del proveedor", { exact: true })
    .setInputFiles({
      name: "fixture.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(invoice),
    });
  await page
    .getByRole("button", { name: english ? "Load lines for review" : "Cargar líneas para revisar" })
    .click();
  await page
    .getByRole("button", {
      name: english ? "Check part matches" : "Buscar coincidencias de piezas",
    })
    .click();
  await page
    .getByRole("button", {
      name: english ? "Enter actual quantities" : "Ingresar cantidades recibidas",
    })
    .click();
}

test("English assigned worker confirms 18 of 20 against an order and resumes a lost response", async ({
  page,
}) => {
  const keys = await prepare(page, "en", true);
  await page.goto("/purchase-orders");
  await page.getByRole("button", { name: /View order PO-FIXTU/ }).click();
  await page.getByRole("button", { name: "Receive against this order" }).click();
  await openInvoice(page, "en");
  await expect(page.getByText("On document: 20 piece")).toBeVisible();
  const actual = page.getByLabel(/Actual quantity received/);
  const review = page.getByRole("button", { name: "Review receipt posting" });
  await expect(actual).toHaveValue("");
  await page.getByLabel("Lot code (optional)").fill("0007-A");
  await page.getByLabel("Expiry date (optional)").fill("2028-02-29");
  await expect(
    page.getByText("Enter the quantity received to record a lot or expiry date."),
  ).toBeVisible();
  await expect(review).toBeDisabled();
  await actual.fill("21");
  await expect(review).toBeDisabled();
  await actual.fill("18");
  await page.getByLabel(/Purchase cost per/).fill("2.375");
  await expect(review).toBeDisabled();
  await page.getByLabel("Cost currency").selectOption("EUR");
  await review.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Central");
  expect(keys).toHaveLength(0);
  await dialog.getByRole("button", { name: "Post receipt" }).click();
  await expect(page.getByRole("alert")).toContainText("We could not confirm the result");
  await expect(actual).toHaveValue("18");
  await page.getByRole("button", { name: "Review and retry receipt" }).click();
  await dialog.getByRole("button", { name: "Post receipt" }).click();
  await expect(page.getByRole("heading", { name: "Supplier receipt posted" })).toBeVisible();
  await expect(page.getByText("movement-fixture")).toBeVisible();
  await expect(page.getByText("2.375 EUR")).toBeVisible();
  await expect(page.getByText("Lot 0007-A")).toBeVisible();
  await expect(page.getByText("Expires 2028-02-29")).toBeVisible();
  expect(keys).toEqual([keys[0], keys[0]]);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("row").filter({ hasText: product.productName })).toContainText(
    /20.*18.*2/,
  );
});

test("Spanish admin posts a direct receipt, sees duplicate recovery and downloads the private original", async ({
  page,
}) => {
  const keys = await prepare(page, "es", false);
  await page.goto("/suppliers");
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByRole("button", { name: "Vista previa de recepción" }).click();
    await page.getByLabel("Proveedor del directorio").selectOption(supplier.id);
    await openInvoice(page, "es");
    await page.getByLabel(/Cantidad recibida/).fill("18");
    await page.getByLabel(/Costo de compra por/).fill("2,375");
    await page.getByLabel("Moneda del costo").selectOption("EUR");
    await page.getByLabel("Código de lote (opcional)").fill("0007-A");
    await page.getByLabel("Fecha de vencimiento (opcional)").fill("2028-02-29");
    await page.getByRole("button", { name: "Revisar el registro de la recepción" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Registrar recepción" })
      .click();
    if (attempt === 0) {
      await expect(
        page.getByRole("heading", { name: "Recepción de proveedor registrada" }),
      ).toBeVisible();
      await expect(page.getByText("2,375 EUR")).toBeVisible();
      await page.getByRole("button", { name: "Listo" }).click();
    }
  }
  await expect(page.getByRole("alert")).toContainText(
    "Ya hay una recepción con este archivo o referencia",
  );
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe(keys[1]);

  await page.goto("/purchase-orders");
  await page.getByRole("button", { name: "Historial de recepciones de proveedores" }).click();
  await page.getByRole("button", { name: "Abrir recepción INV-20" }).click();
  await expect(page.getByText("Lote 0007-A")).toBeVisible();
  await expect(page.getByText("Vence el 2028-02-29")).toBeVisible();
  let finishDownload!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishDownload = resolve;
  });
  await page.route("**/supplier-receipts/receipt/source*", async (route) => {
    await pending;
    await route.fallback();
  });
  const waitForDownload = page.waitForEvent("download");
  const button = page.getByRole("button", { name: "Descargar documento original" });
  await button.click();
  const progress = page.getByRole("status").filter({ hasText: "Preparando la descarga" });
  try {
    await expect(progress).toBeVisible();
    await expect(button).toBeDisabled();
  } finally {
    finishDownload();
  }
  expect((await waitForDownload).suggestedFilename()).toBe("fixture.csv");
  await expect(progress).toHaveCount(0);
  await expect(button).toBeEnabled();
});
