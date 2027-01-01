import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import AuditDetailClient from "@/app/audit/AuditDetailClient";

const mockAuthState = {
  user: null as any,
  token: "tok-test",
  isLoading: false,
  isAuthenticated: true,
  isDemo: false,
  error: null,
  clearError: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  enterDemo: vi.fn(),
  logout: vi.fn(),
  refreshUser: vi.fn(),
};

const mockSearchParams = new URLSearchParams("id=42");
const mockRouter = { push: vi.fn(), replace: vi.fn() };
const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
};

vi.mock("next/navigation", () => ({
  useSearchParams: () => mockSearchParams,
  useRouter: () => mockRouter,
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => mockAuthState,
}));

vi.mock("@/lib/toast", () => ({
  useToast: () => mockToast,
}));

vi.mock("@/components/SubpageHeader", () => ({
  SubpageHeader: ({ title }: { title: string }) => <div>{title}</div>,
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    auditsApi: {
      ...actual.auditsApi,
      get: vi.fn().mockResolvedValue({
        id: 42,
        document_id: 1,
        framework_id: 2,
        status: "COMPLETED",
        score: 85,
        started_at: "2026-01-01T00:00:00Z",
        completed_at: "2026-01-01T00:01:00Z",
        run_by_id: 1,
        error_message: null,
        eval_result: null,
      }),
      findings: vi.fn().mockResolvedValue([
        {
          id: 101,
          audit_job_id: 42,
          rule_id: "SEC-01",
          rule_title: "Encryption",
          verdict: "NON_COMPLIANT",
          explanation: "Missing AES-256 mention.",
          clause_text: null,
          page_number: null,
          severity: "HIGH",
          is_overridden: false,
          overridden_status: null,
          overridden_explanation: null,
        },
      ]),
      overrideHistory: vi.fn().mockResolvedValue([]),
    },
    documentsApi: {
      ...actual.documentsApi,
      get: vi.fn().mockResolvedValue(null),
    },
    frameworksApi: {
      ...actual.frameworksApi,
      listAll: vi.fn().mockResolvedValue([]),
    },
  };
});

describe("AuditDetailClient Fail-Closed Override Permissions", () => {
  beforeEach(() => {
    mockAuthState.user = null;
    mockAuthState.isAuthenticated = true;
    mockAuthState.isLoading = false;
  });

  it("hides Override Verdict button while user profile is null or role is VIEWER", async () => {
    const { rerender } = render(<AuditDetailClient />);
    const findingToggle = await screen.findByRole("button", { name: /Encryption/i });
    fireEvent.click(findingToggle);
    expect(screen.queryByRole("button", { name: /Override Verdict/i })).not.toBeInTheDocument();

    mockAuthState.user = {
      id: 2,
      email: "viewer@acme.test",
      full_name: "Viewer",
      organization_id: 1,
      is_admin: false,
      role: "VIEWER",
    };
    rerender(<AuditDetailClient />);
    expect(screen.queryByRole("button", { name: /Override Verdict/i })).not.toBeInTheDocument();

    mockAuthState.user = {
      id: 3,
      email: "auditor@acme.test",
      full_name: "Auditor",
      organization_id: 1,
      is_admin: false,
      role: "AUDITOR",
    };
    rerender(<AuditDetailClient />);
    expect(screen.getByRole("button", { name: /Override Verdict/i })).toBeInTheDocument();
  });
});
