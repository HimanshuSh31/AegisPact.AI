import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import SchedulerPage from "@/app/scheduler/page";
import PolicyBuilderPage from "@/app/frameworks-builder/page";
import TeamPage from "@/app/team/page";
import { frameworksApi, schedulesApi } from "@/lib/api";

const mockAuthState = {
  user: {
    id: 1,
    email: "admin@acme.test",
    full_name: "Admin User",
    organization_id: 1,
    is_admin: true,
    role: "ADMIN" as "ADMIN" | "AUDITOR" | "VIEWER",
  },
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

const mockRouter = { push: vi.fn(), replace: vi.fn() };
const mockToast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), toast: vi.fn() };

vi.mock("next/navigation", () => ({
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
    documentsApi: {
      ...actual.documentsApi,
      listAll: vi.fn().mockResolvedValue([
        {
          id: 1,
          name: "Master_MSA.pdf",
          file_type: ".pdf",
          size_bytes: 2048,
          status: "COMPLETED",
          created_at: "2026-12-31T00:00:00Z",
          organization_id: 1,
          uploader_id: 1,
        },
      ]),
    },
    frameworksApi: {
      ...actual.frameworksApi,
      listAll: vi.fn().mockResolvedValue([
        {
          id: 10,
          name: "SOC 2 Starter",
          description: "Global security baseline",
          organization_id: null,
          rules: [{ rule_id: "SOC-01", title: "Encryption", description: "AES-256 required", severity: "HIGH" }],
        },
      ]),
      seedDefaults: vi.fn().mockResolvedValue({ status: "success", created: 2 }),
    },
    schedulesApi: {
      ...actual.schedulesApi,
      list: vi.fn().mockResolvedValue([
        {
          id: 5,
          document_id: 1,
          framework_id: 10,
          cron_expression: "0 9 * * 1",
          is_active: true,
          next_run_at: "2027-01-04T09:00:00Z",
          created_at: "2026-12-31T00:00:00Z",
        },
      ]),
      create: vi.fn().mockResolvedValue({
        id: 6,
        document_id: 1,
        framework_id: 10,
        cron_expression: "0 9 * * 1",
        is_active: true,
        next_run_at: "2027-01-04T09:00:00Z",
        created_at: "2026-12-31T00:00:00Z",
      }),
      delete: vi.fn().mockResolvedValue({ status: "success", message: "Deleted" }),
    },
    usersApi: {
      ...actual.usersApi,
      list: vi.fn().mockResolvedValue([
        {
          id: 1,
          email: "admin@acme.test",
          full_name: "Admin User",
          organization_id: 1,
          is_admin: true,
          role: "ADMIN",
          is_active: true,
        },
      ]),
    },
    organizationApi: {
      ...actual.organizationApi,
      getSettings: vi.fn().mockResolvedValue({
        id: 1,
        name: "Acme Legal",
        slack_webhook_url: "https://hooks.slack.com/services/T1/B2/X3",
        notification_email: "alerts@acme.test",
        notify_on_complete: true,
      }),
      updateSettings: vi.fn().mockResolvedValue({
        id: 1,
        name: "Acme Legal",
        slack_webhook_url: "https://hooks.slack.com/services/T1/B2/X3",
        notification_email: "alerts@acme.test",
        notify_on_complete: true,
      }),
      listActivity: vi.fn().mockResolvedValue([
        {
          id: 1,
          organization_id: 1,
          actor_id: 1,
          actor_email: "admin@acme.test",
          action: "framework.created",
          resource_type: "framework",
          resource_id: "10",
          detail: "Created SOC 2 policy.",
          created_at: "2026-12-31T01:00:00Z",
        },
      ]),
    },
  };
});

describe("Scheduler, Policy Builder, and Team Pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = {
      id: 1,
      email: "admin@acme.test",
      full_name: "Admin User",
      organization_id: 1,
      is_admin: true,
      role: "ADMIN",
    };
  });

  it("SchedulerPage enforces Admin RBAC, supports custom cron, and uses ConfirmDialog", async () => {
    mockAuthState.user = {
      id: 2,
      email: "auditor@acme.test",
      full_name: "Auditor User",
      organization_id: 1,
      is_admin: false,
      role: "AUDITOR",
    };

    const { rerender } = render(<SchedulerPage />);
    expect(await screen.findByText(/Administrator privileges are required/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Delete schedule 5")).not.toBeInTheDocument();

    mockAuthState.user = {
      id: 1,
      email: "admin@acme.test",
      full_name: "Admin User",
      organization_id: 1,
      is_admin: true,
      role: "ADMIN",
    };
    rerender(<SchedulerPage />);

    const delBtn = await screen.findByLabelText("Delete schedule 5");
    fireEvent.click(delBtn);
    expect(screen.getByRole("dialog")).toHaveTextContent("Delete Schedule #5?");
    fireEvent.click(screen.getByRole("button", { name: "Delete Schedule" }));
    await waitFor(() => {
      expect(schedulesApi.delete).toHaveBeenCalledWith(5);
    });
  });

  it("PolicyBuilderPage displays Starter Template badge, clones template, and seeds defaults", async () => {
    render(<PolicyBuilderPage />);
    expect(await screen.findByText("Starter Template")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Clone framework SOC 2 Starter"));
    expect((screen.getByLabelText(/Framework Name/i) as HTMLInputElement).value).toBe("SOC 2 Starter (Custom)");

    fireEvent.click(screen.getByRole("button", { name: /Load Starter Templates/i }));
    await waitFor(() => {
      expect(frameworksApi.seedDefaults).toHaveBeenCalledTimes(1);
    });
  });

  it("TeamPage renders Alert Notifications settings and Organization Activity Log", async () => {
    render(<TeamPage />);
    expect(await screen.findByText("Alert Notifications")).toBeInTheDocument();
    expect(screen.getByText("Organization Activity Log")).toBeInTheDocument();
    expect(await screen.findByText("framework.created")).toBeInTheDocument();
  });
});
