/**
 * AegisPact.AI — Typed API Client
 * Wraps all /api/v1/ endpoints with proper TypeScript types.
 * Access JWT is stored strictly in memory and hydrated from the HttpOnly refresh cookie.
 */

import { DemoStore } from "./demo";
export { DemoStore } from "./demo";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1";
export const SESSION_HINT_KEY = "aegispact_has_session";

export const APP_BASE_PATH =
  process.env.NEXT_PUBLIC_BASE_PATH !== undefined
    ? process.env.NEXT_PUBLIC_BASE_PATH
    : process.env.NODE_ENV === "production"
      ? "/AegisPact.AI"
      : "";

export const DASHBOARD_HREF = `${APP_BASE_PATH}/`;

/**
 * Parse backend naive UTC timestamps safely as UTC before formatting in local time.
 */
export function parseUtcDate(iso: string): Date {
  if (!iso) return new Date(NaN);
  const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(iso);
  return new Date(hasTimezone ? iso : `${iso}Z`);
}

// ─── Types ───────────────────────────────────────────────

export interface APIError {
  error: string;
  message: string;
  status_code: number;
  request_id: string;
  path: string;
}

export interface User {
  id: number;
  email: string;
  full_name: string;
  organization_id: number;
  is_admin: boolean;
  is_active?: boolean;
  role?: "ADMIN" | "AUDITOR" | "VIEWER";
}

export interface OverrideHistoryEntry {
  id: number;
  audit_job_id: number;
  finding_id: number;
  actor_id: number;
  actor_email: string;
  previous_status: string;
  new_status: string;
  previous_explanation?: string | null;
  new_explanation: string;
  created_at: string;
}

export interface OrganizationSettings {
  id: number;
  name: string;
  slack_webhook_url?: string | null;
  slack_webhook_configured?: boolean;
  notification_email?: string | null;
  notify_on_complete: boolean;
}

export interface OrgActivityEntry {
  id: number;
  organization_id: number;
  actor_id?: number | null;
  actor_email: string;
  action: string;
  resource_type: string;
  resource_id?: string | null;
  detail?: string | null;
  ip_address?: string | null;
  created_at: string;
}

export interface DocumentPageLayout {
  document_id: number;
  document_name: string;
  total_pages: number;
  page: {
    page_number: number;
    width?: number;
    height?: number;
    text: string;
    tables?: Array<{ table_index?: number; bbox?: number[]; markdown?: string }>;
    layout_elements?: Array<{ element_index: number; type: string; text: string; bbox?: number[] }>;
  };
}

export interface Document {
  id: number;
  name: string;
  file_type: string;
  size_bytes: number;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  created_at: string;
  organization_id: number;
  uploader_id: number;
  parsing_result?: {
    file_name?: string;
    pages?: Array<{
      page_number: number;
      width?: number;
      height?: number;
      text: string;
      tables?: Array<{ table_index?: number; bbox?: number[]; markdown?: string }>;
      layout_elements?: Array<{ element_index: number; type: string; text: string; bbox?: number[] }>;
    }>;
  } | null;
}

export interface ComplianceRule {
  rule_id: string;
  title: string;
  description: string;
  severity?: string;
}

export interface Framework {
  id: number;
  name: string;
  description: string;
  organization_id?: number | null;
  rules: ComplianceRule[];
}

export interface AuditTelemetry {
  provider?: string;
  model?: string;
  rules_evaluated?: number;
  total_tokens?: number;
  total_llm_ms?: number;
  concurrency?: number;
}

export interface AuditJob {
  id: number;
  document_id: number;
  framework_id: number;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  score: number | null;
  started_at: string;
  completed_at: string | null;
  run_by_id?: number;
  error_message?: string | null;
  telemetry?: AuditTelemetry | null;
  eval_result?: {
    faithfulness?: number;
    answer_relevance?: number;
    context_recall?: number;
    eval_mode?: string;
  } | null;
}

export interface AuditFinding {
  id: number;
  audit_job_id: number;
  rule_id: string;
  rule_title: string;
  verdict: "COMPLIANT" | "NON_COMPLIANT" | "WARNING" | "NOT_APPLICABLE";
  explanation: string;
  remediation?: string | null;
  clause_text: string | null;
  page_number: number | null;
  severity?: string;
  is_overridden?: boolean;
  overridden_status?: string | null;
  overridden_explanation?: string | null;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}

// ─── Auth Token Helpers (In-Memory Only) ──────────────────

type AuthClearedListener = () => void;
type TokenChangedListener = (token: string | null) => void;
const authClearedListeners = new Set<AuthClearedListener>();
const tokenChangedListeners = new Set<TokenChangedListener>();
let memoryToken: string | null = null;

export function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

export function isTokenExpired(token: string | null, leewaySeconds = 15): boolean {
  if (!token) return true;
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload.exp !== "number") return false;
  return payload.exp * 1000 <= Date.now() + leewaySeconds * 1000;
}

export const TokenStore = {
  get: (): string | null => memoryToken,
  set: (token: string) => {
    memoryToken = token;
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(SESSION_HINT_KEY, "1");
      } catch {
        // ignore storage restrictions
      }
    }
    tokenChangedListeners.forEach((cb) => cb(token));
  },
  clear: () => {
    memoryToken = null;
    if (typeof window !== "undefined") {
      try {
        localStorage.removeItem(SESSION_HINT_KEY);
        localStorage.removeItem("aegispact_token");
      } catch {
        // ignore storage restrictions
      }
    }
    tokenChangedListeners.forEach((cb) => cb(null));
    authClearedListeners.forEach((cb) => cb());
  },
  hasSessionHint: (): boolean => {
    if (typeof window === "undefined") return false;
    try {
      return localStorage.getItem(SESSION_HINT_KEY) === "1";
    } catch {
      return false;
    }
  },
  onCleared: (cb: AuthClearedListener): (() => void) => {
    authClearedListeners.add(cb);
    return () => {
      authClearedListeners.delete(cb);
    };
  },
  onChanged: (cb: TokenChangedListener): (() => void) => {
    tokenChangedListeners.add(cb);
    return () => {
      tokenChangedListeners.delete(cb);
    };
  },
};

export function normalizeApiError(raw: any, statusCode: number, statusText: string, path: string, requestId: string): APIError {
  if (raw && Array.isArray(raw.detail) && raw.detail.length > 0) {
    const formatted = raw.detail
      .map((item: any) => {
        const loc = Array.isArray(item?.loc) ? item.loc.filter((x: any) => x !== "body").join(".") : "";
        const msg = item?.msg || JSON.stringify(item);
        return loc ? `${loc}: ${msg}` : msg;
      })
      .join("; ");
    return {
      error: raw.error || "ValidationError",
      message: formatted,
      status_code: statusCode,
      request_id: raw.request_id || requestId,
      path: raw.path || path,
    };
  }
  if (raw && typeof raw === "object") {
    return {
      error: raw.error || "APIError",
      message: raw.message || (typeof raw.detail === "string" ? raw.detail : `HTTP ${statusCode} — ${statusText}`),
      status_code: raw.status_code || statusCode,
      request_id: raw.request_id || requestId,
      path: raw.path || path,
    };
  }
  return {
    error: "NetworkError",
    message: `HTTP ${statusCode} — ${statusText}`,
    status_code: statusCode,
    request_id: requestId,
    path,
  };
}

// ─── Core Fetch Wrapper ───────────────────────────────────

let refreshPromise: Promise<string | null> | null = null;

export async function tryRefreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const refreshRes = await fetch(`${API_BASE}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
        });
        if (refreshRes.ok) {
          const data = await refreshRes.json();
          TokenStore.set(data.access_token);
          return data.access_token as string;
        }
        if (refreshRes.status === 401 || refreshRes.status === 403) {
          TokenStore.clear();
        }
        return null;
      } catch {
        // Preserve session hint on transient network errors so subsequent retries can succeed.
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

export async function resolveRefreshedToken(sentToken: string | null): Promise<string | null> {
  const current = TokenStore.get();
  if (current && current !== sentToken) {
    return current;
  }
  return tryRefreshAccessToken();
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  const explicitAuth = headers["Authorization"] || headers["authorization"];
  const sentToken = explicitAuth ? null : TokenStore.get();

  if (!explicitAuth && sentToken) {
    headers["Authorization"] = `Bearer ${sentToken}`;
  }

  if (!(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  const requestOptions: RequestInit = {
    ...options,
    headers,
    credentials: "include",
  };

  let res = await fetch(`${API_BASE}${path}`, requestOptions);

  if (res.status === 401 && path !== "/auth/refresh" && !explicitAuth) {
    const newToken = await resolveRefreshedToken(sentToken);
    if (newToken) {
      headers["Authorization"] = `Bearer ${newToken}`;
      res = await fetch(`${API_BASE}${path}`, {
        ...requestOptions,
        headers,
      });
    }
  }

  if (!res.ok) {
    const reqId = res.headers.get("X-Request-ID") || "unknown";
    let parsed: any = null;
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }
    throw normalizeApiError(parsed, res.status, res.statusText, path, reqId);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

function uploadWithXhr(
  file: File,
  token: string | null,
  onProgress?: (pct: number) => void
): Promise<{ status: number; statusText: string; body: string; requestId: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/documents/upload`, true);
    xhr.withCredentials = true;
    if (token) {
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    }
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.max(1, Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
        onProgress?.(pct);
      }
    };
    xhr.onload = () => {
      resolve({
        status: xhr.status,
        statusText: xhr.statusText,
        body: xhr.responseText || "",
        requestId: xhr.getResponseHeader("X-Request-ID") || "unknown",
      });
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

async function apiDownload(path: string, filename: string): Promise<void> {
  const sentToken = TokenStore.get();
  const headers: Record<string, string> = {};
  if (sentToken) {
    headers["Authorization"] = `Bearer ${sentToken}`;
  }

  let res = await fetch(`${API_BASE}${path}`, {
    method: "GET",
    headers,
    credentials: "include",
  });

  if (res.status === 401) {
    const newToken = await resolveRefreshedToken(sentToken);
    if (newToken) {
      headers["Authorization"] = `Bearer ${newToken}`;
      res = await fetch(`${API_BASE}${path}`, {
        method: "GET",
        headers,
        credentials: "include",
      });
    }
  }

  if (!res.ok) {
    const reqId = res.headers.get("X-Request-ID") || "unknown";
    let parsed: any = null;
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }
    throw normalizeApiError(parsed, res.status, res.statusText, path, reqId);
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = window.document.createElement("a");
  a.href = url;
  a.download = filename;
  window.document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

// ─── Auth API ────────────────────────────────────────────

export const authApi = {
  register: (data: {
    email: string;
    password: string;
    full_name: string;
    organization_name: string;
  }): Promise<User> =>
    apiFetch("/auth/register", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  login: async (email: string, password: string): Promise<TokenResponse> => {
    const form = new URLSearchParams();
    form.append("username", email);
    form.append("password", password);
    const res = await fetch(`${API_BASE}/auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      credentials: "include",
      body: form.toString(),
    });
    if (!res.ok) {
      const reqId = res.headers.get("X-Request-ID") || "unknown";
      let parsed: any = null;
      try {
        parsed = await res.json();
      } catch {
        parsed = null;
      }
      throw normalizeApiError(parsed, res.status, res.statusText, "/auth/token", reqId);
    }
    return res.json();
  },

  me: async (explicitToken?: string): Promise<User> => {
    if (DemoStore.isEnabled()) return DemoStore.getMe();
    return apiFetch(
      "/auth/me",
      explicitToken ? { headers: { Authorization: `Bearer ${explicitToken}` } } : {}
    );
  },

  logout: async (): Promise<void> => {
    if (DemoStore.isEnabled()) {
      DemoStore.disable();
      return;
    }
    return apiFetch("/auth/logout", { method: "POST" });
  },

  changePassword: async (
    current_password: string,
    new_password: string
  ): Promise<{ status: string; message: string; access_token?: string }> => {
    if (DemoStore.isEnabled()) {
      return DemoStore.changePassword(current_password, new_password);
    }
    const res = await apiFetch<{ status: string; message: string; access_token?: string }>("/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password, new_password }),
    });
    if (res.access_token) {
      TokenStore.set(res.access_token);
    }
    return res;
  },

  issueStreamTicket: async (jobId: number): Promise<{ ticket: string; expires_in: number }> => {
    return apiFetch(`/auth/stream-ticket?job_id=${jobId}`, { method: "POST" });
  },
};

// ─── Documents API ────────────────────────────────────────

export const documentsApi = {
  list: async (page = 1, limit = 20): Promise<Document[]> => {
    if (DemoStore.isEnabled()) {
      const start = (page - 1) * limit;
      return DemoStore.listDocuments().slice(start, start + limit);
    }
    return apiFetch(`/documents?page=${page}&limit=${limit}`);
  },

  listAll: async (): Promise<Document[]> => {
    if (DemoStore.isEnabled()) return DemoStore.listDocuments();
    const all: Document[] = [];
    for (let page = 1; page <= 50; page++) {
      const batch = await documentsApi.list(page, 100);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  },

  get: async (id: number): Promise<Document> => {
    if (DemoStore.isEnabled()) return DemoStore.getDocument(id);
    return apiFetch(`/documents/${id}`);
  },

  upload: async (file: File, onProgress?: (pct: number) => void): Promise<Document> => {
    if (DemoStore.isEnabled()) {
      onProgress?.(60);
      const doc = await DemoStore.uploadDocument(file);
      onProgress?.(100);
      return doc;
    }
    if (typeof XMLHttpRequest !== "undefined") {
      const sentToken = TokenStore.get();
      let res = await uploadWithXhr(file, sentToken, onProgress);
      if (res.status === 401) {
        const refreshed = await resolveRefreshedToken(sentToken);
        if (refreshed) {
          res = await uploadWithXhr(file, refreshed, onProgress);
        }
      }
      if (res.status < 200 || res.status >= 300) {
        let parsed: any = null;
        try {
          parsed = JSON.parse(res.body);
        } catch {
          parsed = null;
        }
        throw normalizeApiError(parsed, res.status, res.statusText, "/documents/upload", res.requestId);
      }
      onProgress?.(100);
      return JSON.parse(res.body) as Document;
    }
    const form = new FormData();
    form.append("file", file);
    const doc = await apiFetch<Document>("/documents/upload", {
      method: "POST",
      body: form,
    });
    onProgress?.(100);
    return doc;
  },

  delete: async (id: number): Promise<{ status: string; message: string }> => {
    if (DemoStore.isEnabled()) return DemoStore.deleteDocument(id);
    return apiFetch(`/documents/${id}`, { method: "DELETE" });
  },

  search: async (id: number, query: string, limit = 5): Promise<Array<{ score: number; text: string; page_number: number; section_heading?: string | null }>> => {
    if (DemoStore.isEnabled()) return DemoStore.searchDocument(id, query, limit);
    return apiFetch(`/documents/${id}/search?query=${encodeURIComponent(query)}&top_k=${limit}`);
  },

  pageLayout: async (id: number, pageNumber: number): Promise<DocumentPageLayout> => {
    if (DemoStore.isEnabled()) return DemoStore.getDocumentPage(id, pageNumber);
    return apiFetch(`/documents/${id}/pages/${pageNumber}`);
  },

  chat: async (id: number, message: string, history: Array<{ role: string; content: string }>): Promise<{ answer: string; mode?: string; fallback?: boolean; citations: Array<{ text: string; page_number: number; section_heading?: string | null }> }> => {
    if (DemoStore.isEnabled()) return DemoStore.chatDocument(id, message);
    return apiFetch(`/documents/${id}/chat`, {
      method: "POST",
      body: JSON.stringify({ message, history }),
    });
  },
};

// ─── Frameworks API ───────────────────────────────────────

export const frameworksApi = {
  list: async (page = 1, limit = 20): Promise<Framework[]> => {
    if (DemoStore.isEnabled()) {
      const start = (page - 1) * limit;
      return DemoStore.listFrameworks().slice(start, start + limit);
    }
    return apiFetch(`/frameworks?page=${page}&limit=${limit}`);
  },

  listAll: async (): Promise<Framework[]> => {
    if (DemoStore.isEnabled()) return DemoStore.listFrameworks();
    const all: Framework[] = [];
    for (let page = 1; page <= 50; page++) {
      const batch = await frameworksApi.list(page, 100);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  },

  seedDefaults: async (): Promise<{ status: string; created: number }> => {
    if (DemoStore.isEnabled()) return DemoStore.seedDefaultFrameworks();
    return apiFetch("/frameworks/seed-defaults", { method: "POST" });
  },

  create: async (data: {
    name: string;
    description: string;
    rules: ComplianceRule[];
  }): Promise<Framework> => {
    if (DemoStore.isEnabled()) return DemoStore.createFramework(data);
    return apiFetch("/frameworks", { method: "POST", body: JSON.stringify(data) });
  },

  update: async (id: number, data: {
    name?: string;
    description?: string;
    rules?: ComplianceRule[];
  }): Promise<Framework> => {
    if (DemoStore.isEnabled()) return DemoStore.updateFramework(id, data);
    return apiFetch(`/frameworks/${id}`, { method: "PUT", body: JSON.stringify(data) });
  },

  delete: async (id: number): Promise<{ status: string; message: string }> => {
    if (DemoStore.isEnabled()) return DemoStore.deleteFramework(id);
    return apiFetch(`/frameworks/${id}`, { method: "DELETE" });
  },
};

// ─── Audits API ───────────────────────────────────────────

function buildWsBaseUrl(): string {
  if (API_BASE.startsWith("http://") || API_BASE.startsWith("https://")) {
    return API_BASE.replace(/^http/i, "ws");
  }
  if (typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}${API_BASE}`;
  }
  return `ws://localhost:8000${API_BASE}`;
}

export interface StreamProgressEvent {
  step: number;
  total: number;
  message: string;
  status?: string;
  done: boolean;
  score?: number;
}

export const auditsApi = {
  run: async (document_id: number, framework_id: number): Promise<AuditJob> => {
    if (DemoStore.isEnabled()) return DemoStore.runAudit(document_id, framework_id);
    return apiFetch("/audits/run", {
      method: "POST",
      body: JSON.stringify({ document_id, framework_id }),
    });
  },

  runBatch: async (document_ids: number[], framework_id: number): Promise<AuditJob[]> => {
    if (DemoStore.isEnabled()) {
      return document_ids.map((docId) => DemoStore.runAudit(docId, framework_id));
    }
    return apiFetch("/audits/batch", {
      method: "POST",
      body: JSON.stringify({ document_ids, framework_id }),
    });
  },

  get: async (id: number): Promise<AuditJob> => {
    if (DemoStore.isEnabled()) return DemoStore.getAudit(id);
    return apiFetch(`/audits/${id}`);
  },

  list: async (page = 1, limit = 100): Promise<AuditJob[]> => {
    if (DemoStore.isEnabled()) {
      const start = (page - 1) * limit;
      return DemoStore.listAudits().slice(start, start + limit);
    }
    return apiFetch(`/audits?page=${page}&limit=${limit}`);
  },

  listAll: async (): Promise<AuditJob[]> => {
    if (DemoStore.isEnabled()) return DemoStore.listAudits();
    const all: AuditJob[] = [];
    for (let page = 1; page <= 50; page++) {
      const batch = await auditsApi.list(page, 200);
      all.push(...batch);
      if (batch.length < 200) break;
    }
    return all;
  },

  overrideHistory: async (id: number): Promise<OverrideHistoryEntry[]> => {
    if (DemoStore.isEnabled()) return DemoStore.getOverrideHistory(id);
    return apiFetch(`/audits/${id}/override-history`);
  },

  retry: async (id: number): Promise<AuditJob> => {
    if (DemoStore.isEnabled()) return DemoStore.retryAudit(id);
    return apiFetch(`/audits/${id}/retry`, { method: "POST" });
  },

  delete: async (id: number): Promise<{ status: string; message: string }> => {
    if (DemoStore.isEnabled()) return DemoStore.deleteAudit(id);
    return apiFetch(`/audits/${id}`, { method: "DELETE" });
  },

  findings: async (id: number): Promise<AuditFinding[]> => {
    if (DemoStore.isEnabled()) return DemoStore.getFindings(id);
    return apiFetch(`/audits/${id}/findings`);
  },

  overrideFinding: async (
    jobId: number,
    findingId: number,
    status: string,
    explanation: string
  ): Promise<any> => {
    if (DemoStore.isEnabled()) {
      return DemoStore.overrideFinding(jobId, findingId, status, explanation);
    }
    return apiFetch(`/audits/${jobId}/findings/${findingId}/override`, {
      method: "POST",
      body: JSON.stringify({ status, explanation }),
    });
  },

  compare: async (jobA: number, jobB: number): Promise<any> => {
    if (DemoStore.isEnabled()) return DemoStore.compareAudits(jobA, jobB);
    return apiFetch(`/audits/compare?job_a=${jobA}&job_b=${jobB}`);
  },

  downloadPdf: async (jobId: number): Promise<void> => {
    if (DemoStore.isEnabled()) {
      DemoStore.downloadPdf(jobId);
      return;
    }
    return apiDownload(`/audits/${jobId}/pdf`, `aegispact-scorecard-${jobId}.pdf`);
  },

  downloadComparisonPdf: async (jobA: number, jobB: number): Promise<void> => {
    if (DemoStore.isEnabled()) {
      DemoStore.downloadComparisonPdf(jobA, jobB);
      return;
    }
    return apiDownload(
      `/audits/compare/pdf?id_a=${jobA}&id_b=${jobB}`,
      `aegispact-comparison-${jobA}-to-${jobB}.pdf`
    );
  },

  downloadCsv: async (): Promise<void> => {
    if (DemoStore.isEnabled()) {
      DemoStore.downloadCsv();
      return;
    }
    return apiDownload("/audits/export", "aegispact-compliance-logs.csv");
  },

  /**
   * Streams live audit progress using single-use stream-ticket WebSocket when requested,
   * falling back cleanly to authenticated SSE over fetch ReadableStream.
   */
  streamProgress: (
    jobId: number,
    onMessage: (data: StreamProgressEvent) => void,
    onDone?: () => void,
    onError?: () => void,
    options?: { preferWebSocket?: boolean }
  ): { close: () => void } => {
    if (DemoStore.isEnabled()) {
      let cancelled = false;
      const timers: ReturnType<typeof setTimeout>[] = [];
      const steps: StreamProgressEvent[] = [
        { step: 1, total: 4, message: "Parsing document layout & tables...", status: "PROCESSING", done: false },
        { step: 2, total: 4, message: "Running Hybrid BM25 + Dense vector retrieval...", status: "PROCESSING", done: false },
        { step: 3, total: 4, message: "Evaluating compliance policy rules...", status: "PROCESSING", done: false },
        { step: 4, total: 4, message: "Audit completed with Ragas metrics.", status: "COMPLETED", done: true },
      ];
      steps.forEach((payload, idx) => {
        const t = setTimeout(() => {
          if (cancelled) return;
          onMessage(payload);
          if (payload.done) onDone?.();
        }, (idx + 1) * 250);
        timers.push(t);
      });
      return {
        close: () => {
          cancelled = true;
          timers.forEach((t) => clearTimeout(t));
        },
      };
    }

    const controller = new AbortController();
    let activeWs: WebSocket | null = null;

    const runSseStream = async () => {
      try {
        const sentToken = TokenStore.get();
        const doFetch = (authToken: string | null) =>
          fetch(`${API_BASE}/audits/${jobId}/stream`, {
            method: "GET",
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
            credentials: "include",
            signal: controller.signal,
          });

        let res = await doFetch(sentToken);
        if (res.status === 401) {
          const refreshed = await resolveRefreshedToken(sentToken);
          if (refreshed) {
            res = await doFetch(refreshed);
          }
        }

        if (!res.ok || !res.body) {
          if (!controller.signal.aborted) onError?.();
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finished = false;

        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            const dataLines = frame
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trimStart());
            if (dataLines.length === 0) continue;

            let data: any;
            try {
              data = JSON.parse(dataLines.join("\n"));
            } catch {
              continue;
            }
            onMessage(data);
            if (data.done) {
              finished = true;
              controller.abort();
              onDone?.();
              break;
            }
          }
        }

        if (!finished && !controller.signal.aborted) {
          onError?.();
        }
      } catch {
        if (!controller.signal.aborted) {
          onError?.();
        }
      }
    };

    const runWsWithFallback = async () => {
      if (!options?.preferWebSocket || typeof WebSocket === "undefined") {
        await runSseStream();
        return;
      }
      try {
        const { ticket } = await authApi.issueStreamTicket(jobId);
        if (controller.signal.aborted) return;

        const wsUrl = `${buildWsBaseUrl()}/ws/audit/${jobId}?ticket=${encodeURIComponent(ticket)}`;
        const ws = new WebSocket(wsUrl);
        activeWs = ws;
        let receivedAnyEvent = false;
        let finished = false;
        let handledClose = false;

        const handleWsFailure = () => {
          if (handledClose || controller.signal.aborted || finished) return;
          handledClose = true;
          if (!receivedAnyEvent) {
            void runSseStream();
          } else {
            onError?.();
          }
        };

        ws.onmessage = (evt) => {
          if (controller.signal.aborted) return;
          try {
            const data = JSON.parse(String(evt.data));
            if (data?.type === "ping") return;
            receivedAnyEvent = true;
            onMessage(data);
            if (data.done) {
              finished = true;
              ws.close();
              onDone?.();
            }
          } catch {
            // ignore malformed heartbeat frame
          }
        };

        ws.onerror = () => {
          handleWsFailure();
          if (ws.readyState <= WebSocket.OPEN) {
            ws.close();
          }
        };

        ws.onclose = () => {
          handleWsFailure();
        };
      } catch {
        if (!controller.signal.aborted) {
          await runSseStream();
        }
      }
    };

    void runWsWithFallback();

    return {
      close: () => {
        controller.abort();
        if (activeWs && activeWs.readyState <= WebSocket.OPEN) {
          activeWs.close();
        }
      },
    };
  },
};

// ─── Health ───────────────────────────────────────────────

export const healthApi = {
  check: async (): Promise<{ status: string; version: string; service: string; timestamp: string }> => {
    if (DemoStore.isEnabled()) {
      return {
        status: "healthy",
        version: "1.0.0-demo",
        service: "AegisPact.AI Demo",
        timestamp: new Date().toISOString(),
      };
    }
    return apiFetch("/health");
  },
};

// ─── Scheduler API ─────────────────────────────────────────

export interface AuditSchedule {
  id: number;
  document_id: number;
  framework_id: number;
  cron_expression: string;
  is_active?: boolean;
  next_run_at: string;
  created_at: string;
}

export const schedulesApi = {
  list: async (): Promise<AuditSchedule[]> => {
    if (DemoStore.isEnabled()) return DemoStore.listSchedules();
    return apiFetch("/schedules");
  },

  create: async (data: { document_id: number; framework_id: number; cron_expression: string }): Promise<AuditSchedule> => {
    if (DemoStore.isEnabled()) return DemoStore.createSchedule(data);
    return apiFetch("/schedules", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  update: async (id: number, data: { cron_expression?: string; is_active?: boolean }): Promise<AuditSchedule> => {
    if (DemoStore.isEnabled()) return DemoStore.updateSchedule(id, data);
    return apiFetch(`/schedules/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },

  delete: async (id: number): Promise<{ status: string; message: string }> => {
    if (DemoStore.isEnabled()) return DemoStore.deleteSchedule(id);
    return apiFetch(`/schedules/${id}`, { method: "DELETE" });
  },
};

// ─── Organization Team, Settings & Activity API ───────────

export const usersApi = {
  list: async (): Promise<User[]> => {
    if (DemoStore.isEnabled()) return DemoStore.listUsers();
    const all: User[] = [];
    for (let page = 1; page <= 20; page++) {
      const batch = await apiFetch<User[]>(`/users?page=${page}&limit=100`);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  },

  create: async (data: {
    email: string;
    password: string;
    full_name: string;
    is_admin: boolean;
    role?: "ADMIN" | "AUDITOR" | "VIEWER";
  }): Promise<User> => {
    if (DemoStore.isEnabled()) return DemoStore.createUser(data);
    return apiFetch("/users", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  update: async (
    id: number,
    data: { is_active?: boolean; is_admin?: boolean; role?: "ADMIN" | "AUDITOR" | "VIEWER" }
  ): Promise<User> => {
    if (DemoStore.isEnabled()) return DemoStore.updateUser(id, data);
    return apiFetch(`/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },
};

export const organizationApi = {
  getSettings: async (): Promise<OrganizationSettings> => {
    if (DemoStore.isEnabled()) return DemoStore.getOrgSettings();
    return apiFetch("/organization/settings");
  },

  updateSettings: async (data: {
    slack_webhook_url?: string | null;
    notification_email?: string | null;
    notify_on_complete?: boolean;
  }): Promise<OrganizationSettings> => {
    if (DemoStore.isEnabled()) return DemoStore.updateOrgSettings(data);
    return apiFetch("/organization/settings", {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },

  listActivity: async (page = 1, limit = 50): Promise<OrgActivityEntry[]> => {
    if (DemoStore.isEnabled()) return DemoStore.listActivity().slice((page - 1) * limit, page * limit);
    return apiFetch(`/activity?page=${page}&limit=${limit}`);
  },
};
