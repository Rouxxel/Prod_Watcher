import { expect, test, type Page } from "@playwright/test";

const actor = "11111111-1111-4111-8111-111111111111";
const coworker = "22222222-2222-4222-8222-222222222222";
const businessTimeZone = "Europe/Berlin";
const auditRows = [
  { label: "After midnight", at: "2026-03-29T22:00:00Z" },
  { label: "Last moment", at: "2026-03-29T21:59:59.999999Z" },
  {
    label: "Transfer",
    at: "2026-03-29T15:00:00Z",
    action: "STOCK_TRANSFERRED",
    entity: "movement",
    userId: coworker,
  },
  { label: "First moment", at: "2026-03-28T23:00:00Z" },
  { label: "Previous day", at: "2026-03-28T22:59:59.999999Z" },
].map(({ label, at, action = "PRODUCT_UPDATED", entity = "product", userId = actor }, index) => ({
  id: String(index),
  action,
  entity,
  userId,
  userName: userId === actor ? "Alex" : "Bea",
  entityLabel: label,
  entityId: String(index),
  timestamp: at,
  details: "Fixture details",
}));

async function mockAudit(page: Page, language: "en" | "es") {
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "test-session");
    localStorage.setItem("prodwatch:app-mode", "inventory");
  });
  const requests: URL[] = [];
  const answers: Record<string, unknown> = {
    "/users/me": {
      id: actor,
      name: "Alex",
      email: "alex@fixture.test",
      role: "warehouse_worker",
      language,
      ecosystemId: "shop",
      active: true,
    },
    "/settings": { businessName: "Shop", businessMode: "single", businessTimeZone },
    "/warehouses": [{ id: "north", name: "North" }],
    "/health": { status: "ok", database: "connected" },
  };
  const dayFormatter = new Intl.DateTimeFormat("sv-SE", {
    timeZone: businessTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const path = url.pathname.slice("/api/v1".length);
    if (path === "/users") return route.fulfill({ status: 403 });
    if (path !== "/audit") return route.fulfill({ json: answers[path] ?? [] });
    const { searchParams: params } = url;
    const from = params.get("fromDay");
    const to = params.get("toDay");
    return route.fulfill({
      json: auditRows.filter((row) => {
        const day = dayFormatter.format(new Date(row.timestamp));
        return (
          (["action", "entity", "userId"] as const).every(
            (key) => !params.has(key) || params.get(key) === row[key],
          ) &&
          (!from || from <= day) &&
          (!to || day <= to)
        );
      }),
    });
  });
  return requests;
}

test.use({ timezoneId: "Pacific/Honolulu" });

for (const language of ["en", "es"] as const) {
  test(`audit filters compose and keep localized detail and empty states (${language})`, async ({
    page,
  }) => {
    const english = language === "en";
    const updated = english ? "Product updated" : "Producto actualizado";
    const product = english ? "Product" : "Producto";
    const requests = await mockAudit(page, language);
    await page.goto("/audit");
    await expect(
      page.getByRole("heading", { name: english ? "Inventory Audit" : "Auditoría de inventario" }),
    ).toBeVisible({ timeout: 15_000 });
    const actions = page.getByRole("combobox", {
      name: english ? "Action" : "Acción",
      exact: true,
    });
    const recordTypes = page.getByRole("combobox", {
      name: english ? "Record type" : "Tipo de registro",
    });
    const employees = page.getByRole("combobox", { name: english ? "Employee" : "Empleado" });
    const from = page.getByLabel(english ? "Start date" : "Fecha inicial", { exact: true });
    const to = page.getByLabel(english ? "End date" : "Fecha final", { exact: true });
    const clear = page.getByRole("button", { name: english ? "Clear filters" : "Borrar filtros" });
    const rows = page.getByRole("table").getByRole("row");
    await expect(rows).toHaveCount(6);
    await expect(rows.nth(1)).toContainText("After midnight");
    await expect(rows.last()).toContainText("Previous day");
    await expect(actions).toHaveText(english ? "All actions" : "Todas las acciones");
    await expect(clear).toBeDisabled();

    await actions.focus();
    await actions.press("Enter");
    await page.getByRole("option", { name: updated, exact: true }).click();
    await expect(rows).toHaveCount(5);
    await recordTypes.click();
    await page.getByRole("option", { name: product, exact: true }).click();
    await employees.click();
    await page.getByRole("option", { name: "Alex", exact: true }).click();
    await from.fill("2026-03-29");
    await to.fill("2026-03-29");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText("Last moment");
    await expect(rows.nth(2)).toContainText("First moment");
    const combinedRequest = requests.find(
      ({ pathname, searchParams }) =>
        pathname.endsWith("/audit") &&
        searchParams.get("action") === "PRODUCT_UPDATED" &&
        searchParams.get("entity") === "product" &&
        searchParams.get("userId") === actor &&
        searchParams.get("fromDay") === "2026-03-29" &&
        searchParams.get("toDay") === "2026-03-29",
    );
    expect(combinedRequest).toBeDefined();

    await page.getByRole("button", { name: `${updated} · Last moment` }).press("Enter");
    const detail = page.getByRole("dialog", {
      name: english ? "Audit entry" : "Registro de auditoría",
    });
    await expect(detail).toContainText(`${product} · Last moment`);
    await expect(detail).toContainText(updated);
    await expect(detail).toContainText("Alex");
    await detail
      .getByRole("button", { name: english ? "Close" : "Cerrar", exact: true })
      .last()
      .click();

    await employees.click();
    await page.getByRole("option", { name: "Bea", exact: true }).click();
    await expect(
      page.getByText(
        english
          ? "No audit entries match these filters"
          : "Ningún registro de auditoría coincide con estos filtros",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await employees.click();
    await page.getByRole("option", { name: "Alex", exact: true }).click();
    await expect(rows).toHaveCount(3);
    await clear.click();
    await expect(rows).toHaveCount(6);
    await expect(actions).toHaveText(english ? "All actions" : "Todas las acciones");
    await expect(from).toHaveValue("");
    await expect(to).toHaveValue("");
    expect(requests.some(({ pathname }) => pathname.endsWith("/api/v1/users"))).toBe(false);
  });
}
