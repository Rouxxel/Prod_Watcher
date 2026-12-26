import { expect, test, type Page } from "@playwright/test";
import type { PurchaseOrder, Suggestion } from "../../src/services/purchase-orders.service";

const now = "2026-12-26T10:00:00Z";
const receivedQty = 0;
const suggestion: Suggestion = {
  supplierId: "fixtures-supplier",
  supplierName: "Taller del Norte",
  productId: "fixtures-product",
  productName: "Café molido",
  sku: "COFFEE-ULTRA-LONG-CATALOG-SKU-00001",
  partNumber: "0012-AB",
  baseUnit: "KG",
  quantityPrecision: 3,
  threshold: 6,
  onHandQty: 1.5,
  outstandingQty: 0,
  suggestedQty: 4.5,
};

async function mockOrders(page: Page, language: "en" | "es", role = "warehouse_worker") {
  await page
    .context()
    .addCookies([{ name: "prodwatch-language", value: language, domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", "inventory");
  });

  let saved: PurchaseOrder | undefined;
  let failedList = false;
  let stale = false;
  const createKeys: string[] = [];
  const requestedSites: string[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice("/api/v1".length);
    if (path === "/users/me") {
      return route.fulfill({
        json: {
          id: "operator",
          ecosystemId: "workspace",
          name: "Clara",
          email: "operator@example.test",
          role,
          active: true,
          language,
        },
      });
    }
    if (path === "/settings") {
      return route.fulfill({ json: { salesEnabled: false, businessMode: "multi" } });
    }
    if (path === "/warehouses") {
      return route.fulfill({
        json: [
          { id: "site", name: "Central" },
          { id: "annex", name: "Anexo" },
        ],
      });
    }
    if (!path.startsWith("/purchase-orders")) return route.fulfill({ json: [] });

    const site = url.searchParams.get("warehouseId") ?? "";
    requestedSites.push(site);
    const pageOf = (content: unknown[]) => ({ content, page: 0, size: 25, total: content.length });
    if (path.endsWith("/suggestions")) {
      const outstandingQty = saved?.lines[0].remainingQty ?? 0;
      return route.fulfill({
        json: pageOf(
          site === "site"
            ? [{ ...suggestion, outstandingQty, suggestedQty: Math.max(4.5 - outstandingQty, 0) }]
            : [],
        ),
      });
    }
    const method = request.method();
    if (path === "/purchase-orders" && method === "GET") {
      if (!failedList) {
        failedList = true;
        return route.fulfill({ status: 503, json: {} });
      }
      return route.fulfill({
        json: pageOf(saved?.order.warehouseId === site ? [saved.order] : []),
      });
    }
    if (path === "/purchase-orders" && method === "POST") {
      const key = request.headers()["idempotency-key"];
      createKeys.push(key);
      if (saved) {
        expect(key).toBe(createKeys[0]);
        return route.fulfill({ status: 201, json: saved });
      }
      const line = request.postDataJSON().lines[0];
      saved = {
        order: {
          id: "PO-A",
          supplierId: suggestion.supplierId,
          supplierName: suggestion.supplierName,
          status: "DRAFT",
          warehouseId: site,
          createdAt: now,
          orderedAt: null,
          version: 0,
        },
        lines: [
          {
            ...suggestion,
            id: "line",
            requestedQty: line.quantity,
            orderedQty: 0,
            receivedQty,
            remainingQty: 0,
          },
        ],
        history: [{ status: "DRAFT", actorId: "operator", eventAt: now }],
      };
      return route.abort("failed");
    }
    if (!saved) throw new Error("Order is missing from the browser fixture");
    if (path.endsWith("/PO-A") && method === "GET") return route.fulfill({ json: saved });
    if (path.endsWith("/PO-A") && method === "PATCH") {
      const { version, lines } = request.postDataJSON();
      expect(version).toBe(saved.order.version);
      expect(request.headers()["idempotency-key"]).toBeTruthy();
      saved.order.version++;
      saved.lines[0].requestedQty = lines[0].quantity;
      return route.fulfill({ json: saved });
    }
    if (path.endsWith("/PO-A/status") && method === "POST") {
      const { status, version } = request.postDataJSON();
      if (!stale && status === "ORDERED") {
        stale = true;
        saved.order.version++;
        return route.fulfill({ status: 422, json: { code: "PURCHASE_ORDER_STALE" } });
      }
      expect(version).toBe(saved.order.version);
      expect(request.headers()["idempotency-key"]).toBeTruthy();
      saved.order.status = status;
      saved.order.version++;
      if (status === "ORDERED") {
        saved.order.orderedAt = now;
        saved.lines[0].orderedQty = saved.lines[0].requestedQty;
      }
      saved.lines[0].remainingQty = status === "ORDERED" ? saved.lines[0].requestedQty : 0;
      saved.history.push({ status, actorId: "operator", eventAt: now });
      return route.fulfill({ json: saved });
    }
    throw new Error(`Unexpected purchase order request: ${method} ${path}`);
  });

  return { createKeys, requestedSites, order: () => saved };
}

const copy = {
  en: {
    title: "Purchase orders",
    warehouse: "Warehouse",
    refresh: "Try again",
    listError: "Could not load purchase orders.",
    start: "Start draft",
    save: "Save draft",
    edit: "Edit draft",
    saveError: "Could not save the draft. Try again.",
    quantity: "Quantity for Café molido",
    invalid: "Enter a positive quantity",
    details: "View order PO-A",
    confirm: "Confirm order",
    close: "Close order",
    cancelled: "Closed",
    stale: "This order changed. Reload it to continue.",
    reload: "Reload order",
    orderQty: "Ordered quantity",
    receivedQty: "Received quantity",
    remainingQty: "Remaining quantity",
    covered: "Covered by open orders",
    empty: "No purchase orders for this warehouse.",
    raw: "5.125",
  },
  es: {
    title: "Órdenes de compra",
    warehouse: "Almacén",
    refresh: "Reintentar",
    listError: "No se pudieron cargar las órdenes de compra.",
    start: "Iniciar borrador",
    save: "Guardar borrador",
    edit: "Editar borrador",
    saveError: "No se pudo guardar el borrador. Inténtalo de nuevo.",
    quantity: "Cantidad de Café molido",
    invalid: "Ingresa una cantidad positiva",
    details: "Ver orden PO-A",
    confirm: "Confirmar orden",
    close: "Cancelar orden",
    cancelled: "Cancelada",
    stale: "Esta orden cambió. Vuelve a cargarla para continuar.",
    reload: "Volver a cargar la orden",
    orderQty: "Cantidad pedida",
    receivedQty: "Cantidad recibida",
    remainingQty: "Cantidad pendiente",
    covered: "Cubierto por órdenes abiertas",
    empty: "No hay órdenes de compra para este almacén.",
    raw: "5,125",
  },
} as const;

for (const language of ["en", "es"] as const) {
  test(`recovers and confirms a warehouse purchase order in ${language}`, async ({ page }) => {
    const labels = copy[language];
    const fixture = await mockOrders(page, language);
    if (language === "es") await page.setViewportSize({ width: 420, height: 900 });
    await page.goto("/purchase-orders");
    await expect(page.getByRole("heading", { name: labels.title, level: 1 })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    if (language === "en")
      await expect(page.getByRole("link", { name: labels.title })).toBeVisible();
    expect(fixture.requestedSites).toEqual([]);
    await page.getByLabel(labels.warehouse, { exact: true }).selectOption("site");
    const error = page.getByRole("alert").filter({ hasText: labels.listError });
    await expect(error).toBeVisible();
    await error.getByRole("button", { name: labels.refresh }).click();
    await expect(page.getByText(labels.empty)).toBeVisible();

    await page.getByRole("button", { name: labels.start }).click();
    const qty = page.getByRole("textbox", { name: labels.quantity });
    await qty.fill("0");
    await page.getByRole("button", { name: labels.save }).click();
    await expect(page.getByRole("alert").filter({ hasText: labels.invalid })).toBeVisible();
    await qty.fill(labels.raw);
    await page.getByRole("button", { name: labels.save }).click();
    await expect(page.getByRole("alert").filter({ hasText: labels.saveError })).toBeVisible();
    await page.getByRole("button", { name: labels.save }).click();
    await expect(page.getByRole("button", { name: labels.edit })).toBeVisible();
    expect(fixture.createKeys).toEqual([fixture.createKeys[0], fixture.createKeys[0]]);
    expect(fixture.createKeys[0]).toBeTruthy();
    expect(fixture.order()?.order.status).toBe("DRAFT");

    await page.reload();
    await page.getByLabel(labels.warehouse, { exact: true }).selectOption("site");
    await page.getByRole("button", { name: labels.details }).click();
    await page.getByRole("button", { name: labels.edit }).click();
    await expect(qty).toHaveValue(labels.raw);
    await qty.fill(language === "es" ? "5,5" : "5.5");
    await page.getByRole("button", { name: labels.save }).click();
    await expect(page.getByRole("button", { name: labels.confirm })).toBeVisible();

    await page.getByRole("button", { name: labels.confirm }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Central");
    await dialog.getByRole("button", { name: labels.confirm }).click();
    await expect(dialog.getByRole("alert")).toContainText(labels.stale);
    await dialog.getByRole("button", { name: labels.reload }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: labels.confirm }).click();
    await dialog.getByRole("button", { name: labels.confirm }).click();
    await expect(page.getByText(labels.covered)).toBeVisible();
    for (const title of [labels.orderQty, labels.receivedQty, labels.remainingQty]) {
      await expect(page.getByRole("columnheader", { name: title })).toBeVisible();
    }
    expect(fixture.order()?.lines[0]).toMatchObject({
      orderedQty: 5.5,
      receivedQty,
      remainingQty: 5.5,
    });
    await page.getByRole("button", { name: labels.close }).click();
    await dialog.getByRole("button", { name: labels.close }).click();
    await expect(page.getByRole("cell", { name: labels.cancelled })).toBeVisible();
    expect(fixture.order()?.lines[0]).toMatchObject({
      orderedQty: 5.5,
      receivedQty,
      remainingQty: 0,
    });
    await page.getByLabel(labels.warehouse, { exact: true }).selectOption("annex");
    await expect(page.getByText(labels.empty)).toBeVisible();
    expect(fixture.requestedSites).toContain("annex");
  });
}

test("inspectors can browse assigned warehouses without editing orders", async ({ page }) => {
  const fixture = await mockOrders(page, "en", "inspector");
  await page.goto("/purchase-orders");
  await page.getByLabel("Warehouse", { exact: true }).selectOption("site");
  await expect(page.getByText(suggestion.partNumber)).toBeVisible();
  await expect(page.getByRole("button", { name: "Start draft" })).toHaveCount(0);
  expect(fixture.requestedSites.every((site) => site === "site")).toBe(true);
});
