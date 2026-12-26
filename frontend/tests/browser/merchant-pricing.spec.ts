import { expect, test, type Page } from "@playwright/test";
import type { Product, ProductInput, Role, TaxRate, WorkspaceSettings } from "../../src/types";

async function mockWorkspace(
  page: Page,
  role: Role = "admin",
  language = "es",
  categories = ["Drinks"],
) {
  await page.addInitScript(() => {
    sessionStorage.setItem("prodwatch:access-token", "sample");
    localStorage.setItem("prodwatch:app-mode", "inventory");
  });
  const account = { id: "1", name: "Ana", email: "ana@example.test", role, active: true, language };
  const warehouse = { id: "wh", name: "North", location: "Berlin" };
  let product: Product = {
    id: "sku-1",
    name: "Tea",
    sku: "TEA",
    category: "Drinks",
    price: 5,
    priceCurrency: "EUR",
    stock: 10,
    warehouseId: warehouse.id,
    lowStockThreshold: 1,
    images: [],
    tax: { categoryCode: "exempt", priceConvention: "GROSS" },
  };
  let settings: WorkspaceSettings = {
    businessName: "Test Shop",
    contactEmail: "shop@example.test",
    businessMode: "multi",
    taxRate: 0.075,
    taxLabel: "Tax",
    receiptFooter: null,
    receiptLogoUrl: null,
    baseCurrency: "EUR",
    businessCountry: "DE",
    businessTimeZone: "Europe/Berlin",
    salesEnabled: true,
    updatedAt: "2026-06-24T21:00:00Z",
  };
  const schedule: TaxRate[] = [
    {
      categoryCode: "exempt",
      effectiveFrom: "2026-01-01T00:00:00Z",
      effectiveUntil: null,
      rate: 0,
      exempt: true,
    },
    {
      categoryCode: "standard",
      effectiveFrom: "2026-01-01T00:00:00Z",
      effectiveUntil: null,
      rate: 0.12,
      exempt: false,
    },
  ];
  const productUpdates: ProductInput[] = [];
  const productCreates: ProductInput[] = [];
  const ratePosts: TaxRate[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (request.method() === "PATCH" && path === "/settings") {
      settings = { ...settings, ...request.postDataJSON() };
      return route.fulfill({ json: settings });
    }
    if (request.method() === "POST" && path === "/settings/tax-rates") {
      const rate: TaxRate = request.postDataJSON();
      ratePosts.push(rate);
      if (rate.categoryCode === "restricted") return route.fulfill({ status: 403 });
      if (
        schedule.some(
          (entry) =>
            entry.categoryCode === rate.categoryCode &&
            Date.parse(entry.effectiveFrom) === Date.parse(rate.effectiveFrom),
        )
      ) {
        return route.fulfill({ status: 422, json: { code: "DUPLICATE_TAX_PERIOD" } });
      }
      schedule.push(rate);
      return route.fulfill({ status: 201 });
    }
    if (request.method() === "POST" && path === "/products") {
      const input: ProductInput = request.postDataJSON();
      productCreates.push(input);
      if (input.sku === "TEA") {
        return route.fulfill({ status: 422, json: { code: "SKU_ALREADY_EXISTS" } });
      }
      product = {
        ...product,
        ...input,
        sku: input.sku ?? "PANADERIA-CAFE-2",
        id: "sku-2",
        stock: 0,
      };
      if (!categories.includes(input.category)) categories.push(input.category);
      return route.fulfill({ status: 201, json: product });
    }
    if (request.method() === "PATCH" && path === `/products/${product.id}`) {
      const patch: ProductInput = request.postDataJSON();
      productUpdates.push(patch);
      product = { ...product, ...patch };
      return route.fulfill({ json: product });
    }
    const samples: Record<string, unknown> = {
      "/users/me": account,
      "/warehouses": [warehouse],
      "/products": [product],
      [`/products/${product.id}`]: { ...product, supplierReferences: [] },
      "/products/search": { content: [product], page: 0, size: 50, total: 1 },
      "/products/categories": categories,
      "/settings": settings,
      "/settings/tax-rates": schedule,
      "/settings/currencies": [
        { code: "EUR", minorUnits: 2 },
        { code: "JPY", minorUnits: 0 },
        { code: "KWD", minorUnits: 3 },
        { code: "VED", minorUnits: 2 },
        { code: "VES", minorUnits: 2 },
      ],
      "/health": { status: "ok", database: "connected" },
    };
    return route.fulfill({ json: samples[path] ?? [] });
  });
  return { productUpdates, productCreates, ratePosts, settings: () => settings };
}

for (const language of ["en", "es"] as const) {
  const spanish = language === "es";

  test(`selects and adds product categories in ${language}`, async ({ page }) => {
    const { productCreates, productUpdates } = await mockWorkspace(page, "admin", language, [
      "Drinks",
      "Kitchen",
      "Outdoor",
    ]);
    await page.goto("/products");
    const add = page.getByRole("button", { name: spanish ? "Agregar producto" : "Add product" });
    const dialog = page.getByRole("dialog");
    const field = dialog.getByRole("combobox", {
      name: spanish ? "Categoría" : "Category",
      exact: true,
    });
    const name = dialog.getByLabel(spanish ? "Nombre" : "Name", { exact: true });
    const sku = dialog.getByLabel("SKU", { exact: true });
    const create = dialog.getByRole("button", {
      name: spanish ? "Crear producto" : "Create product",
    });

    await add.click();
    await name.fill("Tongs");
    await field.fill("kit");
    const kitchen = dialog.getByRole("option", { name: "Kitchen", exact: true });
    await expect(kitchen).toBeVisible();
    await expect(
      dialog.getByRole("listbox", { name: spanish ? "Categoría" : "Category" }).getByRole("option"),
    ).toHaveCount(1);
    await field.press("ArrowDown");
    await expect(kitchen).toHaveAttribute("aria-selected", "true");
    await field.press("Enter");
    await expect(field).toHaveValue("Kitchen");
    await expect(sku).toHaveValue("KITCHEN-TONGS");
    await field.fill("  kitchen  ");
    await create.click();
    await expect(dialog).toHaveCount(0);
    expect(productCreates[0].category).toBe("Kitchen");

    await add.click();
    await name.fill("Jar");
    await sku.fill("MY-JAR");
    await field.focus();
    await dialog.getByRole("option", { name: "Outdoor", exact: true }).click();
    await expect(field).toHaveValue("Outdoor");
    await field.fill("Home   Storage");
    await dialog
      .getByRole("option", {
        name: spanish ? "Usar «Home Storage»" : "Use “Home Storage”",
        exact: true,
      })
      .click();
    await expect(field).toHaveValue("Home Storage");
    await expect(sku).toHaveValue("MY-JAR");
    await create.click();
    await expect(dialog).toHaveCount(0);
    expect(productCreates[1]).toMatchObject({ category: "Home Storage", sku: "MY-JAR" });

    await add.click();
    await name.fill("Basket");
    await field.fill("storage");
    await expect(dialog.getByRole("option", { name: "Home Storage", exact: true })).toHaveCount(1);
    await field.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(field).toHaveAttribute("aria-expanded", "false");
    await dialog.getByRole("button", { name: spanish ? "Cancelar" : "Cancel" }).click();
    await page.getByRole("button", { name: spanish ? "Editar Jar" : "Edit Jar" }).click();
    await expect(field).toHaveValue("Home Storage");
    await field.fill("out");
    await dialog.getByRole("option", { name: "Outdoor", exact: true }).click();
    await expect(sku).toHaveValue("MY-JAR");
    await dialog
      .getByRole("button", { name: spanish ? "Guardar cambios" : "Save changes" })
      .click();
    await expect(dialog).toHaveCount(0);
    expect(productUpdates[0].category).toBe("Outdoor");
    expect(productUpdates[0]).not.toHaveProperty("sku");
  });

  test(`allows typing the first product category in ${language}`, async ({ page }) => {
    const { productCreates } = await mockWorkspace(page, "admin", language, []);
    await page.goto("/products");
    await page.getByRole("button", { name: spanish ? "Agregar producto" : "Add product" }).click();
    const dialog = page.getByRole("dialog");
    const field = dialog.getByRole("combobox", {
      name: spanish ? "Categoría" : "Category",
      exact: true,
    });
    await dialog.getByLabel(spanish ? "Nombre" : "Name", { exact: true }).fill("Café");
    await field.focus();
    await expect(dialog.getByRole("status")).toHaveText(
      spanish ? "Escribe una categoría para agregarla." : "Type a category to add it.",
    );
    await field.fill("Bebidas");
    await expect(dialog.getByLabel("SKU", { exact: true })).toHaveValue("BEBIDAS-CAFE");
    await dialog
      .getByRole("button", { name: spanish ? "Crear producto" : "Create product" })
      .click();
    await expect(dialog).toHaveCount(0);
    expect(productCreates[0].category).toBe("Bebidas");
  });

  test(`suggests, customizes and confirms product SKUs in ${language}`, async ({ page }) => {
    const { productCreates } = await mockWorkspace(page, "admin", language);
    await page.goto("/products");
    const add = page.getByRole("button", { name: spanish ? "Agregar producto" : "Add product" });
    await add.click();
    const dialog = page.getByRole("dialog");
    const name = dialog.getByLabel(spanish ? "Nombre" : "Name", { exact: true });
    const category = dialog.getByLabel(spanish ? "Categoría" : "Category", { exact: true });
    const sku = dialog.getByLabel("SKU", { exact: true });
    const save = dialog.getByRole("button", {
      name: spanish ? "Crear producto" : "Create product",
    });
    await category.fill("Panadería");
    await save.click();
    await expect(name).toBeFocused();
    expect(productCreates).toHaveLength(0);
    await name.fill("Café");
    await expect(sku).toHaveValue("PANADERIA-CAFE");
    await expect(sku).toHaveAccessibleDescription(
      spanish
        ? "Se asignará un SKU único al guardar. Edita la sugerencia para usar tu propio SKU."
        : "A unique SKU will be assigned when you save. Edit the suggestion to use your own.",
    );
    await category.fill("Bebidas");
    await expect(sku).toHaveValue("BEBIDAS-CAFE");
    await sku.fill("TEA");
    await name.fill("Té");
    await category.fill("Infusiones");
    await expect(sku).toHaveValue("TEA");
    await save.click();
    await expect(
      page.getByText(
        spanish
          ? "Este SKU ya está en uso. Ingresa otro SKU."
          : "This SKU is already in use. Enter a different SKU.",
      ),
    ).toBeVisible();
    await expect(sku).toHaveValue("TEA");
    await sku.fill("CUSTOM-TEA");
    await save.click();
    await expect(dialog).toBeHidden();
    expect(productCreates[1]?.sku).toBe("CUSTOM-TEA");

    await add.click();
    await name.fill("Café");
    await category.fill("Bebidas");
    await sku.fill("TEMP");
    await sku.clear();
    await expect(sku).toHaveValue("BEBIDAS-CAFE");
    await category.fill("Panadería");
    await expect(sku).toHaveValue("PANADERIA-CAFE");
    await save.click();
    await expect(dialog).toBeHidden();
    expect(productCreates[2]).not.toHaveProperty("sku");
    await expect(
      page.getByText(
        spanish
          ? "Producto creado con el SKU PANADERIA-CAFE-2"
          : "Product created with SKU PANADERIA-CAFE-2",
      ),
    ).toBeVisible();
  });

  test(`saves a one-basis-point default tax change in ${language}`, async ({ page }) => {
    const workspace = await mockWorkspace(page, "admin", language);
    await page.goto("/settings");
    const rate = page.getByLabel(
      spanish ? "Tasa de impuesto predeterminada (%)" : "Default tax rate (%)",
    );
    const save = page.getByRole("button", {
      name: spanish ? "Guardar cambios" : "Save changes",
      exact: true,
    });
    await rate.fill("7.499");
    await save.click();
    await expect(
      page.getByText(
        spanish
          ? "Ingresa un porcentaje entre 0 y 100 con hasta dos decimales."
          : "Enter a percentage from 0 to 100 with up to two decimal places.",
      ),
    ).toBeVisible();
    expect(workspace.settings().taxRate).toBe(0.075);
    await rate.fill("7.49");
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(() => workspace.settings().taxRate).toBe(0.0749);
    await page.reload();
    await expect(rate).toHaveValue("7.49");
    await expect(save).toBeDisabled();
  });

  test(`creates a classified product in ${language}`, async ({ page }) => {
    const { productCreates } = await mockWorkspace(page, "admin", language);
    await page.goto("/products");
    await page.getByRole("button", { name: spanish ? "Agregar producto" : "Add product" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(spanish ? "Nombre" : "Name", { exact: true }).fill("Coffee");
    await dialog.getByLabel("SKU", { exact: true }).fill("COF");
    await dialog.getByLabel(spanish ? "Categoría" : "Category", { exact: true }).fill("Drinks");
    await dialog.getByLabel(spanish ? "Precio" : "Price", { exact: true }).fill("4.75");
    await dialog.getByLabel(spanish ? "Categoría fiscal" : "Tax category").selectOption("standard");
    const convention = spanish ? "GROSS" : "NET";
    await dialog
      .getByLabel(
        spanish ? "¿El precio de catálogo incluye impuestos?" : "Catalog price includes tax?",
      )
      .selectOption(convention);
    await dialog
      .getByRole("button", { name: spanish ? "Crear producto" : "Create product" })
      .click();
    await expect
      .poll(() => productCreates[0])
      .toMatchObject({
        price: 4.75,
        priceCurrency: "EUR",
        tax: { categoryCode: "standard", priceConvention: convention },
      });
  });

  test(`finds and selects a supported product currency in ${language}`, async ({ page }) => {
    const { productCreates } = await mockWorkspace(page, "admin", language);
    await page.goto("/products");
    await page.getByRole("button", { name: spanish ? "Agregar producto" : "Add product" }).click();
    const dialog = page.getByRole("dialog");
    const chooser = dialog.getByRole("button", {
      name: spanish ? "Moneda del precio" : "Price currency",
    });
    const search = page.getByRole("combobox", {
      name: spanish ? "Buscar por código, nombre o país" : "Search by code, name or country",
    });
    const results = page.getByRole("listbox", {
      name: spanish ? "Moneda del precio" : "Price currency",
    });
    await expect(chooser).toContainText("EUR");
    await chooser.press("Enter");
    await expect(search).toBeFocused();
    await expect(results.getByRole("option")).toHaveCount(5);

    await search.fill(spanish ? "Alemania" : "Germany");
    await expect(results.getByRole("option")).toHaveCount(1);
    await expect(results.getByRole("option").first()).toContainText("EUR");
    await search.fill("unmatched-currency");
    await expect(
      page.getByText(spanish ? "No se encontraron monedas" : "No matching currencies", {
        exact: true,
      }),
    ).toBeVisible();
    await search.press("Enter");
    await expect(search).toBeVisible();
    await expect(chooser).toContainText("EUR");
    await search.press("Tab");
    await expect(
      page.getByRole("button", {
        name: spanish ? "Borrar búsqueda de monedas" : "Clear currency search",
      }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(search).toHaveValue("");
    await expect(results.getByRole("option")).toHaveCount(5);

    await search.fill("ve");
    const options = results.getByRole("option");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await search.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
    await search.press("ArrowUp");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");

    for (const query of ["Venzeuela", "Venezuela", "vEs", "BoLiVaR"]) {
      await search.fill(query);
      await expect(options.first()).toContainText("VES");
    }
    await search.press("Enter");
    await expect(chooser).toContainText("VES");
    await expect(chooser).toBeFocused();
    await dialog.getByLabel(spanish ? "Nombre" : "Name", { exact: true }).fill("Coffee");
    await dialog.getByLabel("SKU", { exact: true }).fill("COF");
    await dialog.getByLabel(spanish ? "Categoría" : "Category", { exact: true }).fill("Drinks");
    const price = dialog.getByLabel(spanish ? "Precio" : "Price", { exact: true });
    await expect(price).toHaveAttribute("step", "0.01");
    await price.fill("4.75");
    await dialog
      .getByRole("button", { name: spanish ? "Crear producto" : "Create product" })
      .click();
    await expect.poll(() => productCreates[0]).toMatchObject({ priceCurrency: "VES", price: 4.75 });
  });
}

test("validates tax dates and permissions in Spanish and saves a new effective rate", async ({
  page,
}) => {
  const { ratePosts } = await mockWorkspace(page);
  await page.goto("/settings");
  const category = page.getByLabel("Código de categoría fiscal");
  const from = page.getByLabel("Vigente desde (UTC)", { exact: true });
  const until = page.getByLabel("Vigente hasta (UTC, opcional)", { exact: true });
  const submit = page.getByRole("button", { name: "Añadir tasa", exact: true });
  await category.fill("standard");
  await from.fill("2026-01-01T00:00");
  await until.fill("2025-12-31T23:00");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("El fin debe ser posterior");
  expect(ratePosts).toHaveLength(0);

  await until.clear();
  await page.getByLabel("Tasa (%)", { exact: true }).fill("7.125");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("Ya hay una tasa");
  await category.fill("restricted");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("Se requiere acceso");
  await category.fill("reduced");
  await from.fill("2030-04-01T00:00");
  await until.fill("2030-11-01T00:00");
  await submit.click();
  await expect(page.getByRole("listitem").filter({ hasText: "reduced" })).toContainText("7,125");
  expect(ratePosts.at(-1)).toEqual({
    categoryCode: "reduced",
    effectiveFrom: "2030-04-01T00:00:00.000Z",
    effectiveUntil: "2030-11-01T00:00:00.000Z",
    rate: 0.07125,
    exempt: false,
  });
});

test("adds and removes tender currencies from the workspace registry", async ({ page }) => {
  const workspace = await mockWorkspace(page, "admin", "en");
  await page.goto("/settings");
  const chooser = page.getByRole("button", { name: "Additional tender currencies" });
  await chooser.click();
  await expect(page.getByRole("option", { name: /EUR/ })).toHaveCount(0);
  await page.getByRole("option", { name: /KWD/ }).click();
  const save = page.getByRole("button", { name: "Save changes", exact: true });
  await save.click();
  await expect.poll(() => workspace.settings().acceptedTenderCurrencies).toEqual(["KWD"]);
  await page.reload();
  await page.getByRole("button", { name: "Remove KWD from additional tender currencies" }).click();
  await save.click();
  await expect.poll(() => workspace.settings().acceptedTenderCurrencies).toEqual([]);
});

for (const role of ["admin", "warehouse_manager"] as const) {
  test(`preserves the exempt configuration during an unrelated ${role} edit`, async ({ page }) => {
    const { productUpdates } = await mockWorkspace(page, role, "en");
    await page.goto("/products");
    await page.getByRole("button", { name: "Edit Tea" }).click();
    const dialog = page.getByRole("dialog");
    const category = dialog.getByLabel("Tax category", { exact: true });
    const convention = dialog.getByLabel("Catalog price includes tax?", { exact: true });
    await expect(category).toHaveValue("exempt");
    await expect(convention).toHaveValue("GROSS");
    if (role !== "admin") {
      await expect(category).toBeDisabled();
      await expect(dialog.getByText("Admin access is required.")).toBeVisible();
    }
    await dialog.getByLabel("Name", { exact: true }).fill("Green tea");
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect.poll(() => productUpdates.length).toBe(1);
    expect(productUpdates[0]).toMatchObject({ name: "Green tea" });
    expect(productUpdates[0]).not.toHaveProperty("sku");
    expect(productUpdates[0]).not.toHaveProperty("tax");

    await page.getByRole("button", { name: "Edit Green tea" }).click();
    await expect(category).toHaveValue("exempt");
    if (role === "admin") {
      await category.selectOption("standard");
      await convention.selectOption("NET");
      await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect
        .poll(() => productUpdates[1]?.tax)
        .toEqual({
          categoryCode: "standard",
          priceConvention: "NET",
        });
    }
  });
}
