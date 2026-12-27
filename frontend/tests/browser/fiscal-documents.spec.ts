import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { FiscalDocument } from "../../src/services/transactions.service";

const originalId = "9d02f186-fe79-44cd-ba87-88edf45d8c00";
const correctionId = "b79e6f49-54c5-4345-bbcc-fb46268980b2";
const saleId = "797cdbcf-d35f-4fd3-931a-e79ded869ed4";
const legacyId = "01bc812a-7a5e-47e9-8665-784ffb306942";
const originalBytes = Buffer.from([37, 80, 68, 70, 45, 49, 46, 55, 10, 0, 255]);
const title = { en: "Fiscal documents", es: "Documentos fiscales" };
const regions = [
  {
    city: "Berlin",
    site: "berlin",
    country: "DE",
    timeZone: "Europe/Berlin",
    currency: "EUR",
    fiscalLanguage: "de-DE",
    reference: "SYN-DE-42",
    tax: 2.28,
    total: 14.28,
    rate: 0.19,
  },
  {
    city: "Caracas",
    site: "caracas",
    country: "VE",
    timeZone: "America/Caracas",
    currency: "USD",
    fiscalLanguage: "es-VE",
    reference: "SYN-VE-42",
    tax: 1.92,
    total: 13.92,
    rate: 0.16,
  },
] as const;
const scenarios = (["en", "es"] as const).flatMap((language) =>
  regions.map((region) => ({ language, region })),
);

for (const { language, region } of scenarios) {
  test(`${language} ${region.city} fiscal documents preserve original and correction reprints`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      sessionStorage.setItem("prodwatch:access-token", "test-session");
      localStorage.setItem("prodwatch:app-mode", "selling");
    });

    const issuedBytes = Buffer.concat([originalBytes, Buffer.from(region.reference)]);
    const correctionReference = `${region.reference}-CORR`;
    const correctionBytes = Buffer.concat([originalBytes, Buffer.from(correctionReference)]);
    const documents: FiscalDocument[] = [
      {
        operationId: originalId,
        kind: "SALE",
        status: "ISSUED",
        language: region.fiscalLanguage,
        originalOperationId: null,
        providerReference: region.reference,
      },
      {
        operationId: correctionId,
        kind: "CORRECTION",
        status: "PENDING_RECONCILIATION",
        language: region.fiscalLanguage,
        originalOperationId: originalId,
        providerReference: null,
      },
    ];
    const sale = {
      items: [],
      currency: region.currency,
      subtotal: 12,
      tax: region.tax,
      total: region.total,
      cashierId: "fixture-cashier",
      cashierName: "Pilot cashier",
      status: "completed",
      timestamp: "2026-08-11T08:00:00Z",
    };
    const documentsPath = `/transactions/${saleId}/fiscal-documents`;
    const saleActions: string[] = [];
    const downloads: string[] = [];
    const fixtures: Record<string, unknown> = {
      "/health": { status: "ok", database: "connected" },
      "/users/me": {
        id: sale.cashierId,
        ecosystemId: "fixture",
        role: "admin",
        active: true,
        language,
        name: sale.cashierName,
      },
      "/warehouses": [{ id: region.site, name: region.city, location: region.city }],
      "/settings": {
        businessCountry: region.country,
        businessTimeZone: region.timeZone,
        baseCurrency: region.currency,
        businessName: `Synthetic ${region.city}`,
        businessMode: "single",
        salesEnabled: true,
        taxRate: region.rate,
        taxLabel: "Tax",
      },
      "/settings/currencies": [{ code: region.currency, minorUnits: 2 }],
      "/transactions": [
        { ...sale, id: saleId },
        { ...sale, id: legacyId },
      ],
      [documentsPath]: documents,
    };

    await page.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace("/api/v1", "");
      if (path === documentsPath) saleActions.push(request.method());
      if (path.endsWith("/reprint")) {
        downloads.push(path);
        const bytes = path.endsWith(`/${correctionId}/reprint`) ? correctionBytes : issuedBytes;
        return route.fulfill({ contentType: "application/pdf", body: bytes });
      }
      return route.fulfill({ json: fixtures[path] ?? [] });
    });

    await page.goto("/transactions");
    const saleRow = page.getByRole("row", { name: /797CDBCF/ });
    const open = saleRow.getByRole("button", { name: new RegExp(title[language]) });
    await expect(open).toBeVisible({ timeout: 30_000 });
    expect(saleActions).toEqual([]);
    await open.click();
    const dialog = page.getByRole("dialog", { name: title[language] });
    const original = dialog.getByRole("listitem").filter({ hasText: region.reference }).first();
    const pending = dialog.getByRole("listitem").filter({
      hasText: language === "en" ? "Pending reconciliation" : "Pendiente de conciliación",
    });
    await expect(original).toContainText(language === "en" ? "Issued" : "Emitido");
    await expect(original).toContainText(region.fiscalLanguage);
    await expect(pending).toContainText(
      language === "en" ? `Corrects: ${region.reference}` : `Corrige: ${region.reference}`,
    );
    await expect(pending.getByRole("button")).toHaveCount(0);
    await dialog.screenshot({ path: testInfo.outputPath("fiscal-documents.png") });

    const download = page.waitForEvent("download");
    await original
      .getByRole("button", {
        name: language === "en" ? "Download for reprint" : "Descargar para reimprimir",
      })
      .click();
    const artifact = await download;
    expect(artifact.suggestedFilename()).toBe(`fiscal-document-${originalId}.pdf`);
    expect(await readFile(await artifact.path())).toEqual(issuedBytes);

    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    documents[1] = {
      operationId: correctionId,
      kind: "CORRECTION",
      status: "ISSUED",
      language: region.fiscalLanguage,
      originalOperationId: originalId,
      providerReference: correctionReference,
    };
    await open.click();
    const correction = dialog.getByRole("listitem").filter({ hasText: correctionReference });
    await expect(correction).toContainText(region.fiscalLanguage);
    const correctionDownload = page.waitForEvent("download");
    await correction.getByRole("button").click();
    const correctionFile = await correctionDownload;
    expect(correctionFile.suggestedFilename()).toBe(`fiscal-document-${correctionId}.pdf`);
    expect(await readFile(await correctionFile.path())).toEqual(correctionBytes);
    expect(downloads).toEqual([
      `${documentsPath}/${originalId}/reprint`,
      `${documentsPath}/${correctionId}/reprint`,
    ]);

    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await page
      .getByRole("row", { name: /01BC812A/ })
      .getByRole("button", { name: new RegExp(title[language]) })
      .click();
    await expect(dialog).toContainText(
      language === "en"
        ? "No fiscal documents for this transaction."
        : "Esta transacción no tiene documentos fiscales.",
    );
  });
}
