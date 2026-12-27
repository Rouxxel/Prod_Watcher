import { expect, test, type Page } from "@playwright/test";

const owner = { name: "Ana Owner", email: "ana@example.test", role: "admin", ecosystemId: "one" };
const staff = {
  name: "Luis Staff",
  email: "luis@example.test",
  role: "warehouse_worker",
  ecosystemId: "two",
};
const legacy = {
  name: "Emma Owner",
  email: "emma@example.test",
  role: "admin",
  ecosystemId: "old",
};
const password = "fixture-password";
const company = "Tienda Álamo";
const renamedCompany = "Álamo Central";
const secondCompany = "North Shop";
const settings = {
  contactEmail: "",
  taxRate: 0.16,
  taxLabel: "Tax",
  receiptFooter: null,
  receiptLogoUrl: null,
  businessMode: "multi",
  businessCountry: null,
  baseCurrency: null,
  businessTimeZone: null,
  salesEnabled: true,
  updatedAt: "2026-01-01T00:00:00Z",
};

for (const language of ["en", "es"] as const) {
  test(`shows the signed-in workspace and person after signup in ${language}`, async ({ page }) => {
    const es = language === "es";
    const profiles = [owner, staff, legacy].map((user) => ({
      ...user,
      id: user.email,
      active: true,
      ecosystemName: `${user.name}'s workspace`,
      language,
    }));
    const businessNames: Record<string, string> = { one: "", two: secondCompany, old: "" };
    let registeredName = "";
    let signupRequests = 0;
    await page.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace("/api/v1", "");
      if (path === "/auth/signup-email-available")
        return route.fulfill({ json: { available: true } });
      if (path === "/auth/signup") {
        signupRequests++;
        expect(request.postDataJSON()).toEqual({
          name: owner.name,
          email: owner.email,
          password,
          businessName: company,
        });
        registeredName = request.postDataJSON().businessName;
        return route.fulfill({ json: { message: "Check email" } });
      }
      if (path === "/auth/confirm-email") {
        expect(request.postDataJSON()).toEqual({ token: "fixture-confirmation" });
        businessNames.one = registeredName;
        return route.fulfill({ json: { accessToken: owner.email, user: profiles[0] } });
      }
      if (path === "/auth/login") {
        const { email } = request.postDataJSON();
        const user = profiles.find((profile) => profile.email === email);
        return route.fulfill({ json: { accessToken: email, user } });
      }
      if (path === "/auth/logout") return route.fulfill({ status: 204 });
      const email = request.headers().authorization?.replace("Bearer ", "");
      const user = profiles.find((profile) => profile.email === email);
      if (path === "/settings" && user) {
        if (request.method() === "PATCH") {
          businessNames[user.ecosystemId] = request.postDataJSON().businessName;
        }
        return route.fulfill({
          json: { ...settings, businessName: businessNames[user.ecosystemId] },
        });
      }
      const responses: Record<string, unknown> = {
        "/users/me": user,
        "/warehouses": [{ id: "location", name: "Test shop", location: "Main street" }],
        "/products": [],
        "/products/search": { content: [], page: 0, size: 50, total: 0 },
        "/products/stock-summary": [],
        "/transactions": [],
        "/stock-movements": [],
        "/stock-movements/report": {
          cutoff: "snapshot",
          businessDay: settings.updatedAt.slice(0, 10),
          businessTimeZone: "UTC",
          asOf: settings.updatedAt,
          items: [],
          total: 0,
          totals: [],
          page: 0,
          size: 50,
        },
        "/settings/tax-rates": [],
        "/settings/currencies": [{ code: "USD", minorUnits: 2, label: "US Dollar" }],
        "/health": { status: "ok", database: "connected" },
        "/auth/bootstrap-status": { signupAllowed: true },
      };
      if (path in responses) return route.fulfill({ json: responses[path] });
      throw new Error(`Unexpected workspace API request: ${request.method()} ${path}`);
    });

    const emailLabel = es ? "Correo electrónico" : "Email";
    const passwordLabel = es ? "Contraseña" : "Password";
    const login = async (email: string) => {
      await page.getByLabel(emailLabel, { exact: true }).fill(email);
      await page.getByLabel(passwordLabel, { exact: true }).fill(password);
      await page
        .getByRole("button", { name: es ? "Iniciar sesión" : "Log in", exact: true })
        .click();
      await expect(page).toHaveURL(/\/$/);
    };
    const logout = async () => {
      await page
        .getByRole("button", { name: es ? "Cerrar sesión" : "Log out", exact: true })
        .click();
      await expect(page).toHaveURL(/\/login$/);
    };
    const rename = async (name: string) => {
      await page
        .getByRole("link", { name: es ? "Configuración" : "Settings", exact: true })
        .click();
      await page
        .getByLabel(es ? "Nombre del negocio" : "Business name", { exact: true })
        .fill(name);
      await page
        .getByRole("button", { name: es ? "Guardar cambios" : "Save changes", exact: true })
        .click();
    };

    await page.goto("/signup");
    if (!es) await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("en");
    const companyField = page.getByLabel(
      es ? "Nombre de la empresa o tienda" : "Company or shop name",
      { exact: true },
    );
    const submit = page.getByRole("button", {
      name: es ? "Crear cuenta de administrador" : "Create admin account",
    });
    await page.getByLabel(es ? "Nombre" : "Name", { exact: true }).fill(owner.name);
    await page.getByLabel(emailLabel, { exact: true }).fill(owner.email);
    await page.getByLabel(passwordLabel, { exact: true }).fill(password);
    await page
      .getByLabel(es ? "Confirma la contraseña" : "Confirm password", { exact: true })
      .fill(password);
    await companyField.fill("   ");
    await submit.click();
    await expect(
      page.getByText(
        es ? /Completa el nombre de tu empresa o tienda/ : /Fill in your company or shop name/,
      ),
    ).toBeVisible();
    expect(signupRequests).toBe(0);
    await companyField.fill(` ${company} `);
    await submit.click();
    await expect(
      page.getByText(
        es
          ? "Revisa tu correo para confirmar la cuenta."
          : "Check your email to confirm your account.",
      ),
    ).toBeVisible();
    expect(signupRequests).toBe(1);

    await page.goto("/confirm-email?token_hash=fixture-confirmation");
    await expect(
      page.getByRole("heading", { name: es ? "Correo confirmado" : "Email confirmed" }),
    ).toBeVisible();
    await page.getByRole("link", { name: es ? "Ir al inicio de sesión" : "Go to login" }).click();
    await login(owner.email);
    await page.getByRole("button", { name: es ? /^Modo inventario/ : /^Inventory Mode/ }).click();
    await expectSidebar(page, owner, company);
    await rename(renamedCompany);
    await expectSidebar(page, owner, renamedCompany);
    const success = page.locator('[data-sonner-toast][data-type="success"]').last();
    await expect(success).toBeVisible();
    await expect(success).toHaveCSS("pointer-events", "none");
    await logout();
    await login(owner.email);
    await expectSidebar(page, owner, renamedCompany);

    await logout();
    await login(staff.email);
    await expectSidebar(page, staff, secondCompany);
    await expect(page.locator('[data-sidebar="footer"]')).not.toContainText(renamedCompany);

    await logout();
    await login(legacy.email);
    await expectSidebar(page, legacy);
    await rename("New Legacy Name");
    await expectSidebar(page, legacy, "New Legacy Name");
  });
}

async function expectSidebar(
  page: Page,
  person: { name: string; email: string },
  businessName?: string,
) {
  const footer = page.locator('[data-sidebar="footer"]');
  await expect(footer.getByText(person.name, { exact: true })).toBeVisible();
  await expect(footer.getByText(person.email, { exact: true })).toBeVisible();
  if (businessName) {
    await expect(footer.getByText(businessName, { exact: true })).toBeVisible();
    expect(await footer.innerText()).toMatch(new RegExp(`^${businessName}\\s`));
  } else {
    await expect(footer.getByText(`${person.name}'s workspace`, { exact: true })).toHaveCount(0);
  }
}
