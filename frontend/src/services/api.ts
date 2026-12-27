import { clearAccessToken, getAccessToken } from "@/lib/auth-token";
import { captureApiError } from "@/lib/error-capture";

type StockParameters = { requested: number; available: number };
const validationReasons = [
  "required",
  "size",
  "range",
  "format",
  "invalid",
  "parameter",
  "body",
] as const;
type ValidationReason = (typeof validationReasons)[number];
export type ValidationIssue = { field?: string; reason: ValidationReason };

export class ApiError extends Error {
  readonly status: number;
  readonly error: string;

  constructor(
    status: number,
    error: string,
    detail: string,
    readonly code?: string,
    readonly params?: StockParameters,
    readonly validationIssues: ValidationIssue[] = [],
  ) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.error = error;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

type RequestOptions = {
  /** Attach Authorization header (default true). Set false for public auth routes. */
  auth?: boolean;
  operationKey?: string;
  accept?: string;
};

function getBaseUrl(): string {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) {
    throw new ApiError(
      0,
      "API configuration error",
      "API base URL is missing",
      "API_CONFIGURATION_MISSING",
    );
  }
  return base.replace(/\/$/, "");
}

function buildUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${getBaseUrl()}${normalized}`;
}

function isQuantity(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER
  );
}

function readValidationIssues(value: unknown): ValidationIssue[] {
  if (!Array.isArray(value)) return [];
  const issues: ValidationIssue[] = [];
  for (const issue of value.slice(0, 8)) {
    if (issue && validationReasons.includes(issue.reason)) {
      issues.push({
        field: typeof issue.field === "string" ? issue.field : undefined,
        reason: issue.reason,
      });
    }
  }
  return issues;
}

async function parseErrorBody(res: Response): Promise<{
  error: string;
  detail: string;
  code?: string;
  params?: StockParameters;
  validationIssues?: ValidationIssue[];
}> {
  try {
    const data = await res.json();
    const params = data?.params;
    return {
      error: typeof data?.error === "string" ? data.error : res.statusText,
      detail: typeof data?.detail === "string" ? data.detail : res.statusText,
      code: typeof data?.code === "string" ? data.code : undefined,
      validationIssues: readValidationIssues(data?.validationIssues),
      params:
        data?.code === "INSUFFICIENT_STOCK" &&
        isQuantity(params?.requested) &&
        isQuantity(params?.available)
          ? { requested: params.requested, available: params.available }
          : undefined,
    };
  } catch {
    return { error: res.statusText, detail: res.statusText };
  }
}

function redirectToLogin(): void {
  if (typeof window === "undefined") return;
  const path = window.location.pathname;
  if (path === "/login" || path === "/signup" || path === "/confirm-email") return;
  window.location.assign("/login");
}

async function requestRaw(
  method: string,
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<Response> {
  const withAuth = options.auth !== false;
  const headers: Record<string, string> = {
    Accept: options.accept ?? "application/json",
  };

  if (options.operationKey) headers["Idempotency-Key"] = options.operationKey;

  if (body !== undefined) {
    headers["Content-Type"] = body instanceof Blob ? body.type : "application/json";
  }

  if (withAuth) {
    const token = getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const url = buildUrl(path);
  let requestBody: BodyInit | undefined;
  try {
    requestBody = body instanceof Blob || body === undefined ? body : JSON.stringify(body);
  } catch {
    throw new ApiError(
      0,
      "Invalid request data",
      "Request data could not be encoded",
      "API_REQUEST_ENCODING",
    );
  }

  let res: Response;
  const errorContext = { method, path };
  try {
    res = await fetch(url, { method, headers, body: requestBody });
  } catch {
    const networkError = new ApiError(0, "Network Error", "Could not reach the server");
    captureApiError(networkError, errorContext);
    throw networkError;
  }

  if (res.status === 401 && withAuth) {
    clearAccessToken();
    redirectToLogin();
  }

  if (!res.ok) {
    const { error, detail, code, params, validationIssues } = await parseErrorBody(res);
    const apiError = new ApiError(res.status, error, detail, code, params, validationIssues);
    captureApiError(apiError, errorContext);
    throw apiError;
  }

  return res;
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options?: RequestOptions,
): Promise<T> {
  const res = await requestRaw(method, path, body, options);
  if (res.status === 204) {
    return undefined as T;
  }

  try {
    const text = await res.text();
    return text ? (JSON.parse(text) as T) : (undefined as T);
  } catch {
    throw new ApiError(
      res.status,
      "Unreadable response",
      "Could not read the response",
      "API_RESPONSE_UNREADABLE",
    );
  }
}

export async function apiGetBlob(path: string, accept = "text/csv"): Promise<Blob> {
  const res = await requestRaw("GET", path, undefined, { accept });
  try {
    return await res.blob();
  } catch {
    throw new ApiError(
      res.status,
      "Unreadable download",
      "Could not read the download",
      "API_DOWNLOAD_UNREADABLE",
    );
  }
}

export function apiGet<T>(path: string, options?: RequestOptions): Promise<T> {
  return request<T>("GET", path, undefined, options);
}

export type HealthStatus = {
  status: string;
  database?: string;
};

/**
 * Ping the public backend health endpoint (VITE_API_BASE_URL + /health).
 * Returns true only when the backend responds with a healthy status.
 * Any network error, non-2xx response, or non-"ok" status resolves to false.
 */
export async function checkBackendHealth(): Promise<boolean> {
  try {
    const health = await apiGet<HealthStatus>("/health", { auth: false });
    return health.status?.toLowerCase() === "ok";
  } catch {
    return false;
  }
}

export function apiPost<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
  return request<T>("POST", path, body, options);
}

export function apiPatch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
  return request<T>("PATCH", path, body, options);
}

export function apiDelete(path: string, options?: RequestOptions): Promise<void> {
  return request<void>("DELETE", path, undefined, options);
}
