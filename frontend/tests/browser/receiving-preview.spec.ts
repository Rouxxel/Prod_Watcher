import { expect, test, type Page } from "@playwright/test";

const suppliers = [
  { id: "empi", name: "EMPI" },
  { id: "northstar", name: "Northstar Components" },
];
const empiCsv = [
  "Part Number,Qty,Unit,Unit Price,Currency,Supplier,Reference,Date,Notes",
  '0012-AB,2.50,pcs,12.30,USD,EMPI,EM-SYN-001,2026-12-20,"Wrapped, synthetic"',
  "0012-ab,1,pcs,,,EMPI,EM-SYN-001,2026-12-20,",
].join("\r\n");
const northstarTsv = [
  "Northstar Components",
  "Item ref\tCount ordered\tPack basis\tTrade amount\tISO\tSlip ID\tPrinted on",
  "0012-AB\t3,50\tbox\t7,25\tEUR\tNS-SYN-001\t2026-12-21",
  "Subtotal\t\t\t\t\t\t",
].join("\n");

const labels = {
  en: {
    title: "Receiving preview",
    back: "Back to suppliers",
    supplier: "Supplier in directory",
    source: "Supplier document",
    part: "Supplier part number",
    quantity: "Quantity",
    unit: "Unit",
    price: "Unit purchase price",
    currency: "Currency",
    reference: "Document reference",
    date: "Document date",
    header: "Header row",
    last: "Last line row",
    apply: "Load lines for review",
    check: "Check part matches",
    add: "Add line manually",
    line: "Line 1",
    absent: "No exact part match for the selected supplier.",
    retry: "Could not check part matches. Check again to retry.",
    unreadable: "No usable text or image was found.",
    manual: "Read the photo or scan and enter the document details and lines manually.",
    match: "Matched product ID",
    amountError: "Enter a positive quantity",
    photo: "Supplier document photo",
  },
  es: {
    title: "Vista previa de recepción",
    back: "Volver a proveedores",
    supplier: "Proveedor del directorio",
    source: "Documento del proveedor",
    part: "Número de pieza del proveedor",
    quantity: "Cantidad",
    unit: "Unidad",
    price: "Precio unitario de compra",
    currency: "Moneda",
    reference: "Referencia del documento",
    date: "Fecha del documento",
    header: "Fila de encabezados",
    last: "Fila de la última línea",
    apply: "Cargar líneas para revisar",
    check: "Buscar coincidencias de piezas",
    add: "Agregar línea manualmente",
    line: "Línea 1",
    absent: "No hay una coincidencia exacta para el proveedor seleccionado.",
    retry: "No se pudieron buscar las coincidencias. Vuelve a buscar para reintentar.",
    unreadable: "No se encontró texto ni una imagen que se pueda leer.",
    manual: "Lee la foto o el escaneo e ingresa los datos del documento y las líneas manualmente.",
    match: "ID del producto coincidente",
    amountError: "Ingresa una cantidad positiva",
    photo: "Foto del documento del proveedor",
  },
};

async function setup(page: Page, language: "en" | "es") {
  const submissions: { supplier: string; parts: string[] }[] = [];
  const writes: string[] = [];
  let pdfs = 0;
  let failMatch = true;
  await page
    .context()
    .addCookies([{ name: "prodwatch-language", value: language, domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", "inventory");
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice("/api/v1".length);
    if (request.method() !== "GET") writes.push(path);
    if (path === "/users/me")
      return route.fulfill({
        json: {
          id: "operator",
          ecosystemId: "workspace",
          name: "Test Operator",
          email: "operator@example.test",
          role: "admin",
          active: true,
          language,
        },
      });
    if (path === "/settings")
      return route.fulfill({ json: { salesEnabled: false, businessMode: "multi" } });
    if (path === "/warehouses") return route.fulfill({ json: [{ id: "site", name: "Main" }] });
    if (path === "/suppliers") return route.fulfill({ json: suppliers });
    if (path.endsWith("/matches")) {
      const body = request.postDataJSON();
      expect(Object.keys(body)).toEqual(["partNumbers"]);
      const supplier = path.split("/")[2];
      submissions.push({ supplier, parts: body.partNumbers });
      if (failMatch) {
        failMatch = false;
        return route.fulfill({ status: 503, json: {} });
      }
      return route.fulfill({ json: { "0012-AB": `product-${supplier}` } });
    }
    if (path.endsWith("/pdf")) {
      expect(request.headers()["content-type"]).toBe("application/pdf");
      pdfs++;
      return route.fulfill({ status: 422, json: { code: "RECEIVING_DOCUMENT_UNREADABLE" } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/suppliers");
  await page.getByRole("button", { name: labels[language].title }).click();
  await expect(page.getByRole("heading", { name: labels[language].title })).toBeVisible();
  return { submissions, writes, pdfCount: () => pdfs };
}

for (const language of ["en", "es"] as const) {
  test(`${language} receiving preview maps two supplier layouts and recovers without posting`, async ({
    page,
  }) => {
    const label = labels[language];
    const { submissions, writes, pdfCount } = await setup(page, language);
    const supplier = page.getByLabel(label.supplier);
    const file = page.getByLabel(label.source, { exact: true });
    const line = page.getByRole("group", { name: label.line, exact: true });
    await expect(file).toBeDisabled();
    await supplier.selectOption("empi");
    await file.setInputFiles({
      name: "empi-synthetic.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(empiCsv),
    });
    await page.getByRole("button", { name: label.apply }).click();
    await expect(line.getByLabel(label.part)).toHaveValue("0012-AB");
    await expect(line.getByLabel(label.quantity)).toHaveValue("2.50");
    await expect(line.getByLabel(label.price)).toHaveValue("12.30");
    await expect(page.getByLabel(label.reference, { exact: true }).last()).toHaveValue(
      "EM-SYN-001",
    );
    await page.getByRole("button", { name: label.check }).click();
    await expect(page.getByRole("alert")).toContainText(label.retry);
    await page.getByRole("button", { name: label.check }).click();
    await expect(line.getByText(`${label.match} product-empi`)).toBeVisible();
    await expect(page.getByText(label.absent)).toBeVisible();
    expect(submissions).toEqual([
      { supplier: "empi", parts: ["0012-AB", "0012-ab"] },
      { supplier: "empi", parts: ["0012-AB", "0012-ab"] },
    ]);

    await supplier.selectOption("northstar");
    await file.setInputFiles({
      name: "northstar-synthetic.tsv",
      mimeType: "text/tab-separated-values",
      buffer: Buffer.from(northstarTsv),
    });
    await page.getByLabel(label.header).fill("2");
    await page.getByLabel(label.last).fill("3");
    for (const [field, column] of [
      label.part,
      label.quantity,
      label.unit,
      label.price,
      label.currency,
      label.reference,
      label.date,
    ].map((field, index) => [field, String(index)])) {
      await page.getByRole("combobox", { name: field, exact: true }).selectOption(column);
    }
    await page.getByRole("button", { name: label.apply }).click();
    await expect(line.getByLabel(label.quantity)).toHaveValue("3,50");
    await expect(line.getByLabel(label.unit, { exact: true })).toHaveValue("box");
    await expect(line.getByLabel(label.price)).toHaveValue("7,25");
    await expect(page.getByLabel(label.date, { exact: true }).last()).toHaveValue("2026-12-21");
    await page.getByRole("button", { name: label.check }).click();
    await expect(line.getByText(`${label.match} product-northstar`)).toBeVisible();

    await file.setInputFiles({
      name: "another-northstar.tsv",
      mimeType: "text/tab-separated-values",
      buffer: Buffer.from(northstarTsv),
    });
    await page.getByLabel(label.header).fill("2");
    await expect(page.getByRole("combobox", { name: label.part, exact: true })).toHaveValue("0");
    await file.setInputFiles({
      name: "scan-synthetic.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-synthetic-scan"),
    });
    await expect(page.getByRole("alert")).toContainText(label.unreadable);
    await expect(page.getByText(label.manual)).toBeVisible();
    expect(pdfCount()).toBe(1);

    const photo = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH1sAAAAASUVORK5CYII=",
      "base64",
    );
    await file.setInputFiles({ name: "photo-synthetic.png", mimeType: "image/png", buffer: photo });
    await expect(page.getByRole("img", { name: label.photo })).toBeVisible();
    await page.getByRole("button", { name: label.add }).click();
    await line.getByLabel(label.part).fill("0012-AB");
    await expect(line.getByText(label.amountError, { exact: false })).toBeVisible();
    await line.getByLabel(label.quantity).fill("2");
    await line.getByLabel(label.unit, { exact: true }).fill("pcs");
    await page.getByRole("button", { name: label.check }).click();
    await expect(line.getByText(`${label.match} product-northstar`)).toBeVisible();
    expect(writes).toEqual([
      "/suppliers/empi/receiving-preview/matches",
      "/suppliers/empi/receiving-preview/matches",
      "/suppliers/northstar/receiving-preview/matches",
      "/suppliers/northstar/receiving-preview/pdf",
      "/suppliers/northstar/receiving-preview/matches",
    ]);
    await page.getByRole("button", { name: label.back }).click();
    await expect(page.getByRole("button", { name: label.title })).toBeFocused();
  });
}
