import type { Product } from "@/types";

export function SupplierPartMatches({ product }: { product: Product }) {
  return product.matchedSupplierReferences?.map(({ supplierId, supplierName, partNumber }) => (
    <span
      key={JSON.stringify([supplierId, partNumber])}
      className="block whitespace-pre-wrap break-words text-xs text-muted-foreground"
    >
      {supplierName} · <span className="font-mono">{partNumber}</span>
    </span>
  ));
}
