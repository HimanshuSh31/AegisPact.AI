import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import {
  normalizeApiError,
  isTokenExpired,
  resolveRefreshedToken,
  TokenStore,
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

describe("API Error Normalization, Token Expiry & Demo Store", () => {
  afterEach(() => {
    vi.restoreAllMocks();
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

  it("emits TokenStore change & clear events", () => {
    const changes: Array<string | null> = [];
    let clearedCount = 0;
    const u1 = TokenStore.onChanged((t) => changes.push(t));
    const u2 = TokenStore.onCleared(() => { clearedCount += 1; });

    TokenStore.set("tok-1");
    TokenStore.clear();
    u1();
    u2();

    expect(changes).toEqual(["tok-1", null]);
    expect(clearedCount).toBe(1);
  });

  it("DemoStore tracks override history & page layouts", () => {
    DemoStore.reset();
    DemoStore.enable();
    const page = DemoStore.getDocumentPage(1, 3);
    expect(page.page.page_number).toBe(3);
    expect(page.page.text).toContain("AES-256");

    DemoStore.overrideFinding(101, 1002, "COMPLIANT", "Approved vendor addendum");
    const hist = DemoStore.getOverrideHistory(101);
    expect(hist.length).toBe(1);
    expect(hist[0].new_status).toBe("COMPLIANT");
    expect(hist[0].new_explanation).toBe("Approved vendor addendum");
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
});
