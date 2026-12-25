import assert from "node:assert/strict";
import test from "node:test";

import { catalogs, createTranslator, resolveLanguage } from "../../src/lib/i18n/catalog.ts";

function placeholderNames(message) {
  return [...new Set(Array.from(message.matchAll(/\{(\w+)\}/g), ([, name]) => name))].sort();
}

function validateCatalog(reference, translation, path) {
  for (const [name, expected] of Object.entries(reference)) {
    const key = `${path}.${name}`;
    assert.ok(Object.hasOwn(translation, name), `Missing ${key}`);
    const actual = translation[name];
    assert.equal(typeof actual, typeof expected, key);
    if (typeof expected === "string") {
      assert.ok(actual.trim(), `Empty ${key}`);
      assert.deepEqual(placeholderNames(actual), placeholderNames(expected), key);
    } else {
      validateCatalog(expected, actual, key);
    }
  }
}

test("all registered languages contain the English keys, plural forms and placeholders", () => {
  for (const [language, messages] of Object.entries(catalogs)) {
    validateCatalog(catalogs.en, messages, language);
  }
});

test("catalog validation identifies the affected key", () => {
  assert.throws(
    () =>
      validateCatalog(
        { "inventory.receiveStock": catalogs.en["inventory.receiveStock"] },
        {},
        "es",
      ),
    /es\.inventory\.receiveStock/,
  );
  const messages = structuredClone(catalogs.es);
  messages["inventory.unitsAtLocation"].other = "{count} unidades";
  assert.throws(
    () => validateCatalog(catalogs.en, messages, "es"),
    /es\.inventory\.unitsAtLocation\.other/,
  );
  delete messages["inventory.unitsAtLocation"].one;
  assert.throws(
    () => validateCatalog(catalogs.en, messages, "es"),
    /es\.inventory\.unitsAtLocation\.one/,
  );
});

test("regional tags resolve to a registered language and invalid or unsupported tags use English", () => {
  for (const tag of ["es", "es-VE", "ES-es"]) assert.equal(resolveLanguage(tag), "es");
  for (const tag of ["en-US", "de-DE", "", undefined, "not a locale"]) {
    assert.equal(resolveLanguage(tag), "en");
  }
});

test("counts select the message form and interpolate the warehouse name as plain text", () => {
  const location = "A-01";
  const en = createTranslator("en");
  const es = createTranslator("es");
  for (const [count, english, spanish] of [
    [0, "No units at A-01", "Sin unidades en A-01"],
    [1, "1 unit at A-01", "1 unidad en A-01"],
    [2, "2 units at A-01", "2 unidades en A-01"],
  ]) {
    assert.equal(en("inventory.unitsAtLocation", { count, location }), english);
    assert.equal(es("inventory.unitsAtLocation", { count, location }), spanish);
  }
  assert.equal(
    es("inventory.unitsAtLocation", { count: 1, location: "{count}" }),
    "1 unidad en {count}",
  );
});

test("an absent localized message uses the English catalog and its plural rules", () => {
  const translate = createTranslator("es", {});
  assert.equal(translate("inventory.receiveStock"), "Receive stock");
  assert.equal(translate("inventory.unitsAtLocation", { count: 2, location: "B" }), "2 units at B");
});

test("missing parameters are identifiable and no request changes another translator", () => {
  const es = createTranslator("es");
  const en = createTranslator("en");
  assert.throws(() => es("inventory.unitsAtLocation", { count: 0 }), /location/);
  assert.throws(() => es("inventory.unitsAtLocation", { location: "A" }), /count/);
  assert.equal(en("inventory.receiveStock"), "Receive stock");
  assert.equal(es("inventory.receiveStock"), "Registrar entrada de inventario");
});
