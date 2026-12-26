import assert from "node:assert/strict";
import { test } from "node:test";
import { currencySearchFilter } from "../../src/lib/country-currencies.ts";

const codes = ["EUR", "JPY", "KWD", "USD", "VED", "VES", "XCG"];
const score = currencySearchFilter(codes);
const results = (query) =>
  codes
    .filter((code) => score(code, query) > 0)
    .sort((left, right) => score(right, query) - score(left, query));

test("search results stay within the currency registry", () => {
  assert.deepEqual(results(""), codes);
  assert.deepEqual(results("    "), codes);
  assert.deepEqual(results("zzzz"), []);
  assert.deepEqual(results("???"), []);
  assert.deepEqual(results("Brazil"), []);
  assert.equal(score("BRL", "BRL"), 0);
});

test("ranks exact code and bilingual country matches before other matches", () => {
  for (const query of ["  vEs ", "Venezuela", "bolivar", "Bolívar"]) {
    assert.equal(results(query)[0], "VES");
  }
  for (const query of ["Germany", "ALEMANIA", "France", "España", "Japon", "Kuwait", "Curaçao"]) {
    const expected = { Japon: "JPY", Kuwait: "KWD", Curaçao: "XCG" }[query] ?? "EUR";
    assert.deepEqual(results(query), [expected]);
  }
  assert.ok(score("VES", "VES") > score("VES", "Venezuela"));
  assert.ok(score("VES", "Venezuela") > score("VED", "Venezuelan"));
});

test("searches localized currency names, partial names and small misspellings", () => {
  for (const query of ["kwd", "DÍNAR KUWAITÍ", "kuwaiti dinar", "kuwa", "Kuwiat", "Kuwit"]) {
    assert.equal(results(query)[0], "KWD");
  }
  assert.equal(results("Venzeuela")[0], "VES");
  assert.equal(results("Geramy").length, 0);
});
