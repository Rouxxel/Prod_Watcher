import assert from "node:assert/strict";
import test from "node:test";
import { businessDayKey, currency, dateTime, historicalAmount } from "../../src/lib/format.ts";

test("employee language formats the recorded currency and its registry precision", () => {
  for (const [language, locale] of [
    ["en", "en-US"],
    ["es", "es-VE"],
  ]) {
    for (const [code, digits] of [
      ["EUR", 2],
      ["VES", 2],
      ["JPY", 0],
      ["KWD", 3],
      ["CLF", 4],
      ["MGA", 2],
    ]) {
      const expected = new Intl.NumberFormat(locale, {
        style: "currency",
        currency: code,
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(123.4567);
      assert.equal(currency(123.4567, language, code, digits), expected);
      assert.equal(historicalAmount(123.4567, language, code, digits), expected);
    }
  }
  assert.equal(currency(1, "en"), "$1.00");
  assert.equal(historicalAmount(1.125, "en", null), "1.125 (currency unknown)");
});

test("business dates use the workspace zone at midnight and through Berlin clock changes", () => {
  for (const [zone, instant, key] of [
    ["Europe/Berlin", "2026-03-28T22:59:59Z", "2026-03-28"],
    ["Europe/Berlin", "2026-03-28T23:00:00Z", "2026-03-29"],
    ["Europe/Berlin", "2026-03-29T01:00:00Z", "2026-03-29"],
    ["Europe/Berlin", "2026-03-29T22:00:00Z", "2026-03-30"],
    ["Europe/Berlin", "2026-10-25T00:30:00Z", "2026-10-25"],
    ["Europe/Berlin", "2026-10-25T01:30:00Z", "2026-10-25"],
    ["Europe/Berlin", "2026-10-25T22:59:59Z", "2026-10-25"],
    ["Europe/Berlin", "2026-10-25T23:00:00Z", "2026-10-26"],
    ["America/Caracas", "2026-12-25T03:59:59Z", "2026-12-24"],
    ["America/Caracas", "2026-12-25T04:00:00Z", "2026-12-25"],
  ]) {
    assert.equal(businessDayKey(instant, zone), key);
    assert.equal(businessDayKey(new Date(instant), zone), key);
  }
  assert.match(dateTime("2026-03-29T01:00:00Z", "en", "Europe/Berlin"), /03:00/);
  assert.match(dateTime("2026-03-29T01:00:00Z", "en", "America/Caracas"), /Mar 28/);
});
