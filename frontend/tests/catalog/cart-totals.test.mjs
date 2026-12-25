import assert from "node:assert/strict";
import test from "node:test";
import { cartTotals } from "../../src/hooks/cart-totals.ts";

test("rounds tax half up at the sale currency's minor unit", () => {
  for (const [digits, unitPrice, tax, total] of [
    [0, 5, 1, 6],
    [2, 10.05, 1.01, 11.06],
    [3, 0.005, 0.001, 0.006],
    [4, 0.0005, 0.0001, 0.0006],
  ]) {
    assert.deepEqual(cartTotals([{ unitPrice, qty: 1 }], digits, 0.1), {
      subtotal: unitPrice,
      tax,
      total,
    });
  }
});

test("rounds measured lines after summing and taxes the rounded subtotal", () => {
  const items = [
    { unitPrice: 13.99, qty: 0.75 },
    { unitPrice: 1, qty: 0.002 },
    { unitPrice: 1, qty: 0.002 },
  ];
  assert.deepEqual(cartTotals(JSON.parse(JSON.stringify(items)), 2, 0.075), {
    subtotal: 10.5,
    tax: 0.79,
    total: 11.29,
  });
});

test("applies tax once to the whole cart and retains fractional tax percentages", () => {
  assert.deepEqual(
    cartTotals(
      [
        { unitPrice: 1.25, qty: 2 },
        { unitPrice: 3.75, qty: 2 },
      ],
      2,
      0.0825,
    ),
    {
      subtotal: 10,
      tax: 0.83,
      total: 10.83,
    },
  );
});
