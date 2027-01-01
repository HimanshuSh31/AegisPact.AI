import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import {
  normalizeApiError,
  isTokenExpired,
  resolveRefreshedToken,
  TokenStore,
  SESSION_HINT_KEY,
  DemoStore,
  auditsApi,
  documentsApi,
} from "@/lib/api";
import { AuthProvider, useAuth } from "@/lib/auth";

function makeJwt(payload: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })).replace(/=+$/, "");
  const body = btoa(JSON.stringify(payload)).replace(/=+$/, "");
  return `${header}.${body}.sig`;
}

function AuthProbe() {
  const { user, isAuthenticated, isDemo, enterDemo, logout } = useAuth();
  return (
    <div>
      <span data-testid="auth">{String(isAuthenticated)}</span>
      <span data-testid="demo">{String(isDemo)}</span>
      <span data-testid="email">{user?.email || "none"}</span>
      <button type="button" onClick={enterDemo}>enter</button>
      <button type="button" onClick={logout}>exit</button>
    </div>
  );
}

describe("API Error Normalization, Memory Token Store & Demo Store", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("formats FastAPI 422 validation detail arrays into field-specific messages", () => {
    const err = normalizeApiError(
      {
        error: "ValidationError",
        message: "Request validation failed",
        detail: [
          { loc: ["body", "new_password"], msg: "String should have at least 8 characters" },
          { loc: ["body", "email"], msg: "Invalid email address format." },
        ],
      },
      422,
      "Unprocessable Entity",
      "/auth/change-password",
      "req-1"
    );
    expect(err.status_code).toBe(422);
    expect(err.message).toContain("new_password: String should have at least 8 characters");
    expect(err.message).toContain("email: Invalid email address format.");
  });

  it("detects expired vs valid JWT exp claims", () => {
    const expired = makeJwt({ exp: Math.floor(Date.now() / 1000) - 60 });
    const valid = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
    expect(isTokenExpired(expired)).toBe(true);
    expect(isTokenExpired(valid)).toBe(false);
    expect(isTokenExpired(null)).toBe(true);
    expect(isTokenExpired("demo-mode")).toBe(false);
  });

  it("stores access JWT strictly in memory without persisting token in localStorage", () => {
    const changes: Array<string | null> = [];
    let clearedCount = 0;
    const u1 = TokenStore.onChanged((t) => changes.push(t));
    const u2 = TokenStore.onCleared(() => { clearedCount += 1; });

    TokenStore.set("tok-secret-in-memory");
    expect(TokenStore.get()).toBe("tok-secret-in-memory");
    expect(localStorage.getItem("aegispact_token")).toBeNull();
    expect(localStorage.getItem(SESSION_HINT_KEY)).toBe("1");

    TokenStore.clear();
    expect(TokenStore.get()).toBeNull();
    expect(localStorage.getItem(SESSION_HINT_KEY)).toBeNull();
    u1();
    u2();

    expect(changes).toEqual(["tok-secret-in-memory", null]);
    expect(clearedCount).toBe(1);
  });

  it("AuthProvider rehydrates memory token via HttpOnly refresh cookie when session hint is present", async () => {
    DemoStore.disable();
    TokenStore.clear();
    localStorage.setItem(SESSION_HINT_KEY, "1");
    const freshJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) {
        return new Response(JSON.stringify({ access_token: freshJwt, token_type: "bearer" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/auth/me")) {
        return new Response(
          JSON.stringify({
            id: 9,
            email: "restored@acme.test",
            full_name: "Restored Auditor",
            organization_id: 1,
            is_admin: false,
            role: "AUDITOR",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    });

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth").textContent).toBe("true");
      expect(screen.getByTestId("email").textContent).toBe("restored@acme.test");
    });
    expect(TokenStore.get()).toBe(freshJwt);
  });

  it("DemoStore tracks override history, page layouts, starter seeding, settings & activity", () => {
    DemoStore.reset();
    DemoStore.enable();
    const page = DemoStore.getDocumentPage(1, 3);
    expect(page.page.page_number).toBe(3);
    expect(page.page.text).toContain("AES-256");
    expect(page.page.layout_elements?.length).toBeGreaterThan(0);

    DemoStore.overrideFinding(101, 1002, "COMPLIANT", "Approved vendor addendum");
    const hist = DemoStore.getOverrideHistory(101);
    expect(hist.length).toBe(1);
    expect(hist[0].new_status).toBe("COMPLIANT");

    const seeded = DemoStore.seedDefaultFrameworks();
    expect(seeded.created).toBeGreaterThan(0);

    const updatedCfg = DemoStore.updateOrgSettings({
      slack_webhook_url: "https://hooks.slack.com/services/T1/B2/C3",
      notify_on_complete: false,
    });
    expect(updatedCfg.notify_on_complete).toBe(false);
    expect(DemoStore.listActivity().length).toBeGreaterThan(0);
  });

  it("AuthProvider syncs demo state and user profile cleanly", async () => {
    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    expect(screen.getByTestId("auth").textContent).toBe("false");
    act(() => {
      screen.getByText("enter").click();
    });
    expect(screen.getByTestId("auth").textContent).toBe("true");
    expect(screen.getByTestId("demo").textContent).toBe("true");
    expect(screen.getByTestId("email").textContent).toBe("demo@aegispact.ai");

    act(() => {
      screen.getByText("exit").click();
    });
    expect(screen.getByTestId("auth").textContent).toBe("false");
  });

  it("SSE streamProgress treats premature EOF without done frame as error", async () => {
    DemoStore.disable();
    TokenStore.set(makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 }));

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"step":1,"total":4,"message":"Running","done":false}\n\n'));
        controller.close();
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } })
    );

    const onDone = vi.fn();
    const onError = vi.fn();
    const handle = auditsApi.streamProgress(99, () => {}, onDone, onError);

    await waitFor(() => {
      expect(onError).toHaveBeenCalledTimes(1);
    });
    expect(onDone).not.toHaveBeenCalled();
    handle.close();
  });

  it("streamProgress requests stream-ticket for WebSocket and falls back to SSE when ticket fails", async () => {
    DemoStore.disable();
    TokenStore.set(makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 }));

    const encoder = new TextEncoder();
    const seenUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes("/auth/stream-ticket")) {
        return new Response("{}", { status: 503 });
      }
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"step":4,"total":4,"status":"COMPLETED","message":"Done","done":true}\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });

    const onDone = vi.fn();
    const onMsg = vi.fn();
    const handle = auditsApi.streamProgress(77, onMsg, onDone, vi.fn(), { preferWebSocket: true });

    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
    });
    expect(seenUrls.some((u) => u.includes("/auth/stream-ticket?job_id=77"))).toBe(true);
    expect(seenUrls.some((u) => u.includes("/audits/77/stream"))).toBe(true);
    expect(onMsg).toHaveBeenCalledWith(expect.objectContaining({ status: "COMPLETED", done: true }));
    handle.close();
  });

  it("DemoStore API wrappers reject Promises instead of throwing synchronously", async () => {
    DemoStore.reset();
    DemoStore.enable();
    await expect(documentsApi.get(999999)).rejects.toThrow(/not found/i);
    await expect(auditsApi.get(999999)).rejects.toThrow(/not found/i);
  });

  it("resolveRefreshedToken reuses newly rotated TokenStore token without duplicate refresh", async () => {
    DemoStore.disable();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    TokenStore.set("tok-rotated");
    const next = await resolveRefreshedToken("tok-expired");
    expect(next).toBe("tok-rotated");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("AuthProvider enterDemo supersedes in-flight expired token refresh cleanly", async () => {
    DemoStore.disable();
    const expired = makeJwt({ exp: Math.floor(Date.now() / 1000) - 120 });
    TokenStore.set(expired);

    let resolveRefresh!: (res: Response) => void;
    const refreshPending = new Promise<Response>((resolve) => {
      resolveRefresh = resolve;
    });
    vi.spyOn(globalThis, "fetch").mockReturnValue(refreshPending);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    act(() => {
      screen.getByText("enter").click();
    });
    expect(screen.getByTestId("demo").textContent).toBe("true");
    expect(screen.getByTestId("email").textContent).toBe("demo@aegispact.ai");

    await act(async () => {
      resolveRefresh(
        new Response(JSON.stringify({ access_token: makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 }) }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
      await Promise.resolve();
    });

    expect(screen.getByTestId("demo").textContent).toBe("true");
    expect(screen.getByTestId("email").textContent).toBe("demo@aegispact.ai");
  });

  it("AuthProvider login fetches user profile before committing authenticated state", async () => {
    DemoStore.disable();
    TokenStore.clear();
    const freshJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });

    const seenAuthHeaders: Array<string | null> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/token")) {
        return new Response(JSON.stringify({ access_token: freshJwt, token_type: "bearer" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/auth/me")) {
        const hdrs = init?.headers as Record<string, string> | undefined;
        seenAuthHeaders.push(hdrs?.Authorization ?? null);
        return new Response(
          JSON.stringify({
            id: 7,
            email: "auditor@acme.test",
            full_name: "Alice Auditor",
            organization_id: 1,
            is_admin: false,
            role: "AUDITOR",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    });

    function LoginTester() {
      const { login, user, isAuthenticated } = useAuth();
      return (
        <div>
          <span data-testid="login-auth">{String(isAuthenticated)}</span>
          <span data-testid="login-email">{user?.email || "none"}</span>
          <button type="button" onClick={() => login("auditor@acme.test", "Secret1234!")}>
            do-login
          </button>
        </div>
      );
    }

    render(
      <AuthProvider>
        <LoginTester />
      </AuthProvider>
    );

    await act(async () => {
      screen.getByText("do-login").click();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId("login-auth").textContent).toBe("true");
    });
    expect(screen.getByTestId("login-email").textContent).toBe("auditor@acme.test");
    expect(seenAuthHeaders[0]).toBe(`Bearer ${freshJwt}`);
  });

  it("DemoStore.searchDocument returns empty array for unrelated queries and masks webhook URLs", () => {
    DemoStore.reset();
    DemoStore.enable();
    expect(DemoStore.searchDocument(1, "zzzqqqxxxyyynomatch", 5)).toEqual([]);

    const saved = DemoStore.updateOrgSettings({
      slack_webhook_url: "https://hooks.slack.com/services/T1/B2/SECRET",
      notify_on_complete: true,
    });
    expect(saved.slack_webhook_configured).toBe(true);
    expect(saved.slack_webhook_url).not.toContain("SECRET");
  });

  it("tryRefreshAccessToken preserves session hint on transient network errors", async () => {
    DemoStore.disable();
    TokenStore.set(makeJwt({ exp: Math.floor(Date.now() / 1000) - 60 }));
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Network down"));

    const next = await resolveRefreshedToken(TokenStore.get());
    expect(next).toBeNull();
    expect(localStorage.getItem(SESSION_HINT_KEY)).toBe("1");
  });

  it("streamProgress WebSocket onerror + onclose only triggers a single SSE fallback", async () => {
    DemoStore.disable();
    TokenStore.set(makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 }));

    class FakeWs {
      static OPEN = 1;
      readyState = 1;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(_url: string) {
        setTimeout(() => {
          this.onerror?.();
          this.onclose?.();
        }, 5);
      }
      close() {
        this.readyState = 3;
      }
    }
    vi.stubGlobal("WebSocket", FakeWs);

    let sseCalls = 0;
    const encoder = new TextEncoder();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/auth/stream-ticket")) {
        return new Response(JSON.stringify({ ticket: "tk-1", expires_in: 30 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      sseCalls += 1;
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"step":1,"total":1,"status":"COMPLETED","message":"Done","done":true}\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });

    const onDone = vi.fn();
    auditsApi.streamProgress(55, () => {}, onDone, vi.fn(), { preferWebSocket: true });
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
    });
    expect(sseCalls).toBe(1);
  });
});
