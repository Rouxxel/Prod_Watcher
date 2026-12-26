import { apiPatch, apiPost } from "./api";

type Operator = { id: string; ecosystemId?: string | null };
const pending = new Map<string, string>();

/** Retain the identity of an unacknowledged post; a confirmed, identical next sale gets a new key. */
export async function postOnce<T>(path: string, input: unknown, operator: Operator): Promise<T> {
  return requestOnce<T>("POST", path, input, operator);
}

export async function patchOnce<T>(path: string, input: unknown, operator: Operator): Promise<T> {
  return requestOnce<T>("PATCH", path, input, operator);
}

async function requestOnce<T>(
  method: "POST" | "PATCH",
  path: string,
  input: unknown,
  operator: Operator,
): Promise<T> {
  const bytes = new TextEncoder().encode(JSON.stringify(input));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const fingerprint = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const operation = method === "POST" ? path : `PATCH:${path}`;
  const slot = `prodwatch:posting:${operator.ecosystemId ?? ""}:${operator.id}:${operation}:${fingerprint}`;
  let key = pending.get(slot);
  if (!key) {
    try {
      key = sessionStorage.getItem(slot) ?? undefined;
    } catch {
      // In-memory recovery still works when the browser disables storage.
    }
    key ??= crypto.randomUUID();
    pending.set(slot, key);
    try {
      sessionStorage.setItem(slot, key);
    } catch {
      // The current tab can still retry using its in-memory key.
    }
  }
  const request = method === "POST" ? apiPost : apiPatch;
  const result = await request<T>(path, input, { operationKey: key });
  if (pending.get(slot) === key) {
    pending.delete(slot);
    try {
      sessionStorage.removeItem(slot);
    } catch {
      // Storage can be disabled while a request is in flight.
    }
  }
  return result;
}
