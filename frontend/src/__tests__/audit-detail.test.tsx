import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import AuditDetailClient from "@/app/audit/AuditDetailClient";
import { auditsApi } from "@/lib/api";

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
        telemetry: {
          provider: "openai",
          model: "gpt-4o-mini",
          total_tokens: 1850,
          total_llm_ms: 1240,
        },
        eval_result: {
          faithfulness: 0.92,
          answer_relevance: 0.89,
          context_recall: 0.87,
          eval_mode: "llm_judge",
        },
      }),
      findings: vi.fn().mockResolvedValue([
        {
          id: 101,
          audit_job_id: 42,
          rule_id: "SEC-01",
          rule_title: "Encryption",
          verdict: "NON_COMPLIANT",
          explanation: "Missing AES-256 mention.",
          remediation: "Add AES-256 at rest encryption commitment to Section 6.",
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

describe("AuditDetailClient RBAC, Telemetry, Remediation & Failure Banner", () => {
  beforeEach(() => {
    mockAuthState.user = null;
    mockAuthState.isAuthenticated = true;
    mockAuthState.isLoading = false;
  });

  it("hides Override Verdict button while user profile is null or role is VIEWER, and shows remediation + telemetry", async () => {
    const { rerender } = render(<AuditDetailClient />);
    const findingToggle = await screen.findByRole("button", { name: /Encryption/i });
    fireEvent.click(findingToggle);
    expect(screen.queryByRole("button", { name: /Override Verdict/i })).not.toBeInTheDocument();

    expect(screen.getByText(/Add AES-256 at rest encryption commitment to Section 6\./i)).toBeInTheDocument();
    expect(screen.getByText(/openai \/ gpt-4o-mini/i)).toBeInTheDocument();
    expect(screen.getByText(/1850 tokens/i)).toBeInTheDocument();
    expect(screen.getByText("llm_judge")).toBeInTheDocument();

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

  it("displays error_message alert banner when an audit job failed", async () => {
    vi.mocked(auditsApi.get).mockResolvedValueOnce({
      id: 42,
      document_id: 1,
      framework_id: 2,
      status: "FAILED",
      score: null,
      started_at: "2026-01-01T00:00:00Z",
      completed_at: "2026-01-01T00:01:00Z",
      error_message: "LLM inference failed for rule 'SEC-01': Connection refused",
      eval_result: null,
      telemetry: null,
    });
    mockAuthState.user = {
      id: 3,
      email: "auditor@acme.test",
      full_name: "Auditor",
      organization_id: 1,
      is_admin: false,
      role: "AUDITOR",
    };

    render(<AuditDetailClient />);
    expect(await screen.findByText(/Audit Job Failed/i)).toBeInTheDocument();
    expect(screen.getByText(/LLM inference failed for rule 'SEC-01': Connection refused/i)).toBeInTheDocument();
  });
});
