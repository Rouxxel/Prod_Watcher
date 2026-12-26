import { expect, test, type Page } from "@playwright/test";
import type { Supplier } from "../../src/services/suppliers.service";

async function mockDirectory(page: Page, language: "en" | "es", role = "admin") {
  await page
    .context()
    .addCookies([{ name: "prodwatch-language", value: language, domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", "inventory");
  });

  const suppliers: Supplier[] = [];
  let listFailure = true;
  let saveFailure = true;
  let archiveFailure = true;
  let requests = 0;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice("/api/v1".length);
    if (path === "/users/me")
      return route.fulfill({
        json: {
          id: "operator",
          ecosystemId: "workspace",
          name: "Test Operator",
          email: "operator@example.test",
          role,
          active: true,
          language,
        },
      });
    if (path === "/settings")
      return route.fulfill({ json: { salesEnabled: false, businessMode: "multi" } });
    if (path === "/warehouses") return route.fulfill({ json: [{ id: "site", name: "Main" }] });
    if (!path.startsWith("/suppliers")) return route.fulfill({ json: [] });

    requests++;
    if (path === "/suppliers" && request.method() === "GET") {
      if (listFailure) {
        listFailure = false;
        return route.fulfill({ status: 503, json: {} });
      }
      const search = (url.searchParams.get("search") ?? "").toLowerCase();
      const includeArchived = url.searchParams.get("includeArchived") === "true";
      return route.fulfill({
        json: suppliers.filter(
          (supplier) =>
            (includeArchived || !supplier.archivedAt) &&
            supplier.name.toLowerCase().includes(search),
        ),
      });
    }
    if (path === "/suppliers" && request.method() === "POST") {
      if (saveFailure) {
        saveFailure = false;
        return route.fulfill({ status: 422, json: { code: "SUPPLIER_NAME_ALREADY_EXISTS" } });
      }
      const supplier = { ...request.postDataJSON(), id: "supplier-1", archivedAt: null };
      suppliers.push(supplier);
      return route.fulfill({ status: 201, json: supplier });
    }
    if (path === "/suppliers/supplier-1" && request.method() === "PATCH") {
      Object.assign(suppliers[0], request.postDataJSON());
      return route.fulfill({ json: suppliers[0] });
    }
    if (path === "/suppliers/supplier-1/archive" && request.method() === "POST") {
      if (archiveFailure) {
        archiveFailure = false;
        return route.fulfill({ status: 503, json: {} });
      }
      suppliers[0].archivedAt = "2026-12-26T10:00:00Z";
      return route.fulfill({ json: suppliers[0] });
    }
    throw new Error(`Unexpected supplier request: ${request.method()} ${path}`);
  });
  return { requestCount: () => requests };
}

const messages = {
  en: {
    heading: "Suppliers",
    loadError: "Could not load suppliers",
    retry: "Try again",
    add: "Add supplier",
    name: "Supplier name",
    contact: "Contact name",
    email: "Contact email",
    phone: "Contact phone",
    terms: "Payment terms",
    save: "Save supplier",
    duplicate: "A supplier with this name already exists.",
    edit: "Edit supplier",
    search: "Search",
    searchLabel: "Search by supplier name",
    archive: "Archive supplier",
    archiveError: "Could not archive supplier. Try again.",
    includeArchived: "Include archived suppliers",
    archived: "Archived",
  },
  es: {
    heading: "Proveedores",
    loadError: "No se pudieron cargar los proveedores",
    retry: "Reintentar",
    add: "Agregar proveedor",
    name: "Nombre del proveedor",
    contact: "Nombre de contacto",
    email: "Correo de contacto",
    phone: "Teléfono de contacto",
    terms: "Condiciones de pago",
    save: "Guardar proveedor",
    duplicate: "Ya existe un proveedor con este nombre.",
    edit: "Editar proveedor",
    search: "Buscar",
    searchLabel: "Buscar por nombre de proveedor",
    archive: "Archivar proveedor",
    archiveError: "No se pudo archivar el proveedor. Inténtalo de nuevo.",
    includeArchived: "Incluir proveedores archivados",
    archived: "Archivado",
  },
} as const;

for (const language of ["en", "es"] as const) {
  test(`maintains suppliers and recovers from errors in ${language}`, async ({ page }) => {
    const labels = messages[language];
    await mockDirectory(page, language);
    await page.goto("/suppliers");
    await expect(page.getByRole("heading", { level: 1, name: labels.heading })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole("link", { name: labels.heading })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: labels.loadError })).toBeVisible();
    await page.getByRole("button", { name: labels.retry }).click();

    await page.getByRole("button", { name: labels.add }).click();
    const editor = page.getByRole("dialog", { name: labels.add });
    await editor.getByLabel(labels.name).fill("Suministros Ávila");
    await editor.getByLabel(labels.contact, { exact: true }).fill("Ana");
    await editor.getByLabel(labels.email).fill("ana@example.test");
    await editor.getByLabel(labels.phone).fill("+58 555 0100");
    await editor.getByLabel(labels.terms).fill("Net 30");
    await editor.getByRole("button", { name: labels.save }).click();
    await expect(editor.getByRole("alert")).toHaveText(labels.duplicate);
    await expect(editor.getByLabel(labels.terms)).toHaveValue("Net 30");
    await editor.getByRole("button", { name: labels.save }).click();
    await expect(editor).toBeHidden();
    const row = page.getByRole("row").filter({ hasText: "Suministros Ávila" });
    await expect(row).toContainText("ana@example.test");
    await expect(row).toContainText("+58 555 0100");

    await row.getByRole("button", { name: labels.edit }).click();
    const edit = page.getByRole("dialog", { name: labels.edit });
    await expect(edit.getByLabel(labels.contact, { exact: true })).toHaveValue("Ana");
    await edit.getByLabel(labels.terms).fill("Net 60");
    await edit.getByRole("button", { name: labels.save }).click();
    await expect(row).toContainText("Net 60");
    const search = page.getByRole("searchbox", { name: labels.searchLabel });
    await search.fill("does not match");
    await page.getByRole("button", { name: labels.search, exact: true }).click();
    await expect(row).toHaveCount(0);
    await search.fill("ÁVILA");
    await search.press("Enter");
    await expect(row).toBeVisible();

    await row.getByRole("button", { name: labels.archive }).click();
    const archive = page.getByRole("alertdialog", { name: labels.archive });
    await expect(archive).toContainText("Suministros Ávila");
    await archive.getByRole("button", { name: labels.archive }).click();
    await expect(archive.getByRole("alert")).toHaveText(labels.archiveError);
    await archive.getByRole("button", { name: labels.archive }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole("checkbox", { name: labels.includeArchived }).check();
    await expect(row).toContainText(labels.archived);
    await expect(row).toContainText("Net 60");
    await expect(row.getByRole("button")).toHaveCount(0);
  });
}

test("does not render or query the directory for a warehouse manager", async ({ page }) => {
  const directory = await mockDirectory(page, "en", "warehouse_manager");
  await page.goto("/suppliers");
  await expect(page).not.toHaveURL(/\/suppliers$/);
  await expect(page.getByRole("link", { name: "Suppliers" })).toHaveCount(0);
  expect(directory.requestCount()).toBe(0);
});
