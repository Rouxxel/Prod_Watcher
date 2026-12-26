import { apiPost } from "./api";

const base = (supplierId: string) =>
  `/suppliers/${encodeURIComponent(supplierId)}/receiving-preview`;

type OrderScope = { warehouseId: string; orderId: string };

function query(scope?: OrderScope) {
  return scope ? `?${new URLSearchParams(scope)}` : "";
}

export const receivingPreviewService = {
  pdf(supplierId: string, file: File, scope?: OrderScope) {
    return apiPost<{ text: string }>(
      `${base(supplierId)}/pdf${query(scope)}`,
      file.slice(0, file.size, "application/pdf"),
    );
  },
  match(supplierId: string, partNumbers: string[], scope?: OrderScope) {
    return apiPost<Record<string, string>>(`${base(supplierId)}/matches${query(scope)}`, {
      partNumbers,
    });
  },
};
