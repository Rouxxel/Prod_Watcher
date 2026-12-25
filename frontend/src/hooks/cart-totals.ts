/** Catalog amounts already have their currency's scale. Tax rates have four decimal places. */
export function cartTotals(
  items: ReadonlyArray<{ unitPrice: number; qty: number }>,
  minorUnits: number,
  taxRate: number,
) {
  const scale = 10 ** minorUnits;
  const subtotalThousandths = items.reduce((sum, line) => {
    const unitPrice = BigInt(line.unitPrice.toFixed(minorUnits).replace(".", ""));
    const quantityThousandths = BigInt(line.qty.toFixed(3).replace(".", ""));
    return sum + unitPrice * quantityThousandths;
  }, 0n);
  const subtotal = (subtotalThousandths + 500n) / 1000n;
  const rate = BigInt(taxRate.toFixed(4).replace(".", ""));
  const tax = (subtotal * rate + 5000n) / 10000n;
  return {
    subtotal: Number(subtotal) / scale,
    tax: Number(tax) / scale,
    total: Number(subtotal + tax) / scale,
  };
}
