/**
 * AegisPact.AI — Typed API Client
 * Wraps all /api/v1/ endpoints with proper TypeScript types.
 * Manages JWT auth token from localStorage automatically.
 */

import { DemoStore } from "./demo";
export { DemoStore } from "./demo";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1";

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
      text: string;
      tables?: Array<{ markdown?: string }>;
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
  rules: ComplianceRule[];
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
  eval_result?: {
    faithfulness?: number;
    answer_relevance?: number;
    context_recall?: number;
  } | null;
}

export interface AuditFinding {
  id: number;
  audit_job_id: number;
  rule_id: string;
  rule_title: string;
  verdict: "COMPLIANT" | "NON_COMPLIANT" | "WARNING" | "NOT_APPLICABLE";
  explanation: string;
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

// ─── Auth Token Helpers ───────────────────────────────────

type AuthClearedListener = () => void;
const authClearedListeners = new Set<AuthClearedListener>();

export const TokenStore = {
  get: (): string | null => {
    if (typeof window === "undefined") return null;
    return localStorage.getItem("aegispact_token");
  },
  set: (token: string) => {
    if (typeof window !== "undefined") localStorage.setItem("aegispact_token", token);
  },
  clear: () => {
    if (typeof window !== "undefined") localStorage.removeItem("aegispact_token");
    authClearedListeners.forEach((cb) => cb());
  },
  onCleared: (cb: AuthClearedListener): (() => void) => {
    authClearedListeners.add(cb);
    return () => {
      authClearedListeners.delete(cb);
    };
  },
};

// ─── Core Fetch Wrapper ───────────────────────────────────

let refreshPromise: Promise<string | null> | null = null;

async function getRefreshedAccessToken(): Promise<string | null> {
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
        TokenStore.clear();
        return null;
      } catch {
        TokenStore.clear();
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = TokenStore.get();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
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

  if (res.status === 401 && path !== "/auth/refresh") {
    const newToken = await getRefreshedAccessToken();
    if (newToken) {
      headers["Authorization"] = `Bearer ${newToken}`;
      res = await fetch(`${API_BASE}${path}`, {
        ...requestOptions,
        headers,
      });
    }
  }

  if (!res.ok) {
    let errorBody: APIError;
    try {
      errorBody = await res.json();
    } catch {
      errorBody = {
        error: "NetworkError",
        message: `HTTP ${res.status} — ${res.statusText}`,
        status_code: res.status,
        request_id: res.headers.get("X-Request-ID") || "unknown",
        path,
      };
    }
    throw errorBody;
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

async function apiDownload(path: string, filename: string): Promise<void> {
  const token = TokenStore.get();
  const headers: Record<string, string> = {};
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  let res = await fetch(`${API_BASE}${path}`, {
    method: "GET",
    headers,
    credentials: "include",
  });

  if (res.status === 401) {
    const newToken = await getRefreshedAccessToken();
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
    let errorBody: APIError;
    try {
      errorBody = await res.json();
    } catch {
      errorBody = {
        error: "DownloadError",
        message: `HTTP ${res.status} — ${res.statusText}`,
        status_code: res.status,
        request_id: res.headers.get("X-Request-ID") || "unknown",
        path,
      };
    }
    throw errorBody;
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
      let err: APIError;
      try {
        err = await res.json();
      } catch {
        err = {
          error: "AuthError",
          message: `HTTP ${res.status} — ${res.statusText}`,
          status_code: res.status,
          request_id: res.headers.get("X-Request-ID") || "unknown",
          path: "/auth/token",
        };
      }
      throw err;
    }
    return res.json();
  },

  logout: (): Promise<void> => {
    if (DemoStore.isEnabled()) {
      DemoStore.disable();
      return Promise.resolve();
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
};

// ─── Documents API ────────────────────────────────────────

export const documentsApi = {
  list: (page = 1, limit = 20): Promise<Document[]> => {
    if (DemoStore.isEnabled()) {
      const start = (page - 1) * limit;
      return Promise.resolve(DemoStore.listDocuments().slice(start, start + limit));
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

  get: (id: number): Promise<Document> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.getDocument(id));
    return apiFetch(`/documents/${id}`);
  },

  upload: (file: File): Promise<Document> => {
    if (DemoStore.isEnabled()) return DemoStore.uploadDocument(file);
    const form = new FormData();
    form.append("file", file);
    return apiFetch("/documents/upload", {
      method: "POST",
      body: form,
    });
  },

  delete: (id: number): Promise<{ status: string; message: string }> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.deleteDocument(id));
    return apiFetch(`/documents/${id}`, { method: "DELETE" });
  },

  search: (id: number, query: string, limit = 5): Promise<Array<{ score: number; text: string; page_number: number }>> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.searchDocument(id, query, limit));
    return apiFetch(`/documents/${id}/search?query=${encodeURIComponent(query)}&top_k=${limit}`);
  },

  chat: (id: number, message: string, history: Array<{ role: string; content: string }>): Promise<{ answer: string; citations: Array<{ text: string; page_number: number }> }> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.chatDocument(id, message));
    return apiFetch(`/documents/${id}/chat`, {
      method: "POST",
      body: JSON.stringify({ message, history }),
    });
  },
};

// ─── Frameworks API ───────────────────────────────────────

export const frameworksApi = {
  list: (page = 1, limit = 20): Promise<Framework[]> => {
    if (DemoStore.isEnabled()) {
      const start = (page - 1) * limit;
      return Promise.resolve(DemoStore.listFrameworks().slice(start, start + limit));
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

  create: (data: {
    name: string;
    description: string;
    rules: ComplianceRule[];
  }): Promise<Framework> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.createFramework(data));
    return apiFetch("/frameworks", { method: "POST", body: JSON.stringify(data) });
  },

  update: (id: number, data: {
    name?: string;
    description?: string;
    rules?: ComplianceRule[];
  }): Promise<Framework> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.updateFramework(id, data));
    return apiFetch(`/frameworks/${id}`, { method: "PUT", body: JSON.stringify(data) });
  },

  delete: (id: number): Promise<{ status: string; message: string }> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.deleteFramework(id));
    return apiFetch(`/frameworks/${id}`, { method: "DELETE" });
  },
};

// ─── Audits API ───────────────────────────────────────────

export const auditsApi = {
  run: (document_id: number, framework_id: number): Promise<AuditJob> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.runAudit(document_id, framework_id));
    return apiFetch("/audits/run", {
      method: "POST",
      body: JSON.stringify({ document_id, framework_id }),
    });
  },

  runBatch: (document_ids: number[], framework_id: number): Promise<AuditJob[]> => {
    if (DemoStore.isEnabled()) {
      return Promise.resolve(document_ids.map((docId) => DemoStore.runAudit(docId, framework_id)));
    }
    return apiFetch("/audits/batch", {
      method: "POST",
      body: JSON.stringify({ document_ids, framework_id }),
    });
  },

  get: (id: number): Promise<AuditJob> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.getAudit(id));
    return apiFetch(`/audits/${id}`);
  },

  list: (): Promise<AuditJob[]> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.listAudits());
    return apiFetch("/audits");
  },

  retry: (id: number): Promise<AuditJob> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.retryAudit(id));
    return apiFetch(`/audits/${id}/retry`, { method: "POST" });
  },

  delete: (id: number): Promise<{ status: string; message: string }> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.deleteAudit(id));
    return apiFetch(`/audits/${id}`, { method: "DELETE" });
  },

  findings: (id: number): Promise<AuditFinding[]> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.getFindings(id));
    return apiFetch(`/audits/${id}/findings`);
  },

  overrideFinding: (
    jobId: number,
    findingId: number,
    status: string,
    explanation: string
  ): Promise<any> => {
    if (DemoStore.isEnabled()) {
      return Promise.resolve(DemoStore.overrideFinding(jobId, findingId, status, explanation));
    }
    return apiFetch(`/audits/${jobId}/findings/${findingId}/override`, {
      method: "POST",
      body: JSON.stringify({ status, explanation }),
    });
  },

  compare: (jobA: number, jobB: number): Promise<any> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.compareAudits(jobA, jobB));
    return apiFetch(`/audits/compare?job_a=${jobA}&job_b=${jobB}`);
  },

  downloadPdf: (jobId: number): Promise<void> => {
    if (DemoStore.isEnabled()) {
      DemoStore.downloadPdf(jobId);
      return Promise.resolve();
    }
    return apiDownload(`/audits/${jobId}/pdf`, `aegispact-scorecard-${jobId}.pdf`);
  },

  downloadComparisonPdf: (jobA: number, jobB: number): Promise<void> => {
    if (DemoStore.isEnabled()) {
      DemoStore.downloadComparisonPdf(jobA, jobB);
      return Promise.resolve();
    }
    return apiDownload(
      `/audits/compare/pdf?id_a=${jobA}&id_b=${jobB}`,
      `aegispact-comparison-${jobA}-to-${jobB}.pdf`
    );
  },

  downloadCsv: (): Promise<void> => {
    if (DemoStore.isEnabled()) {
      DemoStore.downloadCsv();
      return Promise.resolve();
    }
    return apiDownload("/audits/export", "aegispact-compliance-logs.csv");
  },

  /**
   * Streams SSE audit progress using authenticated fetch + ReadableStream
   * so the Bearer token is sent in Authorization headers rather than URL query strings.
   */
  streamProgress: (
    jobId: number,
    onMessage: (data: { step: number; total: number; message: string; status?: string; done: boolean }) => void,
    onDone?: () => void,
    onError?: () => void
  ): { close: () => void } => {
    if (DemoStore.isEnabled()) {
      let cancelled = false;
      const timers: ReturnType<typeof setTimeout>[] = [];
      const steps = [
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

    (async () => {
      try {
        let token = TokenStore.get();
        const doFetch = (authToken: string | null) =>
          fetch(`${API_BASE}/audits/${jobId}/stream`, {
            method: "GET",
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
            credentials: "include",
            signal: controller.signal,
          });

        let res = await doFetch(token);
        if (res.status === 401) {
          const refreshed = await getRefreshedAccessToken();
          if (refreshed) {
            token = refreshed;
            res = await doFetch(token);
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

            const data = JSON.parse(dataLines.join("\n"));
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
          onDone?.();
        }
      } catch {
        if (!controller.signal.aborted) {
          onError?.();
        }
      }
    })();

    return {
      close: () => controller.abort(),
    };
  },
};

// ─── Health ───────────────────────────────────────────────

export const healthApi = {
  check: (): Promise<{ status: string; version: string; service: string; timestamp: string }> => {
    if (DemoStore.isEnabled()) {
      return Promise.resolve({
        status: "healthy",
        version: "1.0.0-demo",
        service: "AegisPact.AI Demo",
        timestamp: new Date().toISOString(),
      });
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
  list: (): Promise<AuditSchedule[]> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.listSchedules());
    return apiFetch("/schedules");
  },

  create: (data: { document_id: number; framework_id: number; cron_expression: string }): Promise<AuditSchedule> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.createSchedule(data));
    return apiFetch("/schedules", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  update: (id: number, data: { cron_expression?: string; is_active?: boolean }): Promise<AuditSchedule> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.updateSchedule(id, data));
    return apiFetch(`/schedules/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },

  delete: (id: number): Promise<{ status: string; message: string }> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.deleteSchedule(id));
    return apiFetch(`/schedules/${id}`, { method: "DELETE" });
  },
};

// ─── Organization Team API (Admin only) ──────────────────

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

  create: (data: {
    email: string;
    password: string;
    full_name: string;
    is_admin: boolean;
  }): Promise<User> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.createUser(data));
    return apiFetch("/users", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  update: (
    id: number,
    data: { is_active?: boolean; is_admin?: boolean }
  ): Promise<User> => {
    if (DemoStore.isEnabled()) return Promise.resolve(DemoStore.updateUser(id, data));
    return apiFetch(`/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },
};
