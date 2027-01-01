import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import tailwindConfig from "../../tailwind.config.js";
import { DropZone } from "@/components/DropZone";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SubpageHeader } from "@/components/SubpageHeader";
import { ProgressStream } from "@/components/ProgressStream";
import { ToastProvider, useToast } from "@/lib/toast";
import { AuthProvider } from "@/lib/auth";
import { auditsApi } from "@/lib/api";
import { Shield } from "lucide-react";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: any) => (
    <a href={typeof href === "string" ? href : "/"} {...props}>
      {children}
    </a>
  ),
}));

function ToastTrigger() {
  const { error } = useToast();
  return (
    <button type="button" onClick={() => error("Failure", "Validation error")}>
      Trigger Error
    </button>
  );
}

describe("Frontend UI Components & Accessibility", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("DropZone validates size/type, supports multi-file callbacks, and resets input", () => {
    const onUpload = vi.fn();
    const onValidationError = vi.fn();
    const { rerender } = render(
      <DropZone
        onUpload={onUpload}
        onValidationError={onValidationError}
        isUploading={false}
        uploadProgress={0}
      />
    );

    const input = screen.getByLabelText(/Upload contract file/i) as HTMLInputElement;
    const badFile = new File(["hello"], "malware.exe", { type: "application/octet-stream" });
    fireEvent.change(input, { target: { files: [badFile] } });
    expect(onValidationError).toHaveBeenCalledWith("Only PDF, DOCX, and TXT contracts are supported.");
    expect(onUpload).not.toHaveBeenCalled();

    const goodFile = new File(["contract"], "msa.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [goodFile] } });
    expect(onUpload).toHaveBeenCalledWith(goodFile);
    expect(input.value).toBe("");

    const onUploadFiles = vi.fn();
    rerender(
      <DropZone
        onUploadFiles={onUploadFiles}
        onValidationError={onValidationError}
        isUploading={false}
        uploadProgress={0}
      />
    );
    const secondFile = new File(["dpa"], "dpa.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    fireEvent.change(input, { target: { files: [goodFile, secondFile] } });
    expect(onUploadFiles).toHaveBeenCalledWith([goodFile, secondFile]);
  });

  it("ConfirmDialog closes on Escape and handles Confirm click", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete Audit?"
        description="Removes findings."
        confirmLabel="Delete Audit"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");

    fireEvent.click(screen.getByText("Delete Audit"));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("ToastProvider announces alert and provides accessible dismiss button", () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText("Trigger Error"));
    expect(screen.getByRole("alert")).toHaveTextContent("Validation error");
    fireEvent.click(screen.getByLabelText("Dismiss notification"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("SubpageHeader toggles mobile drawer navigation", () => {
    render(
      <AuthProvider>
        <ToastProvider>
          <SubpageHeader title="Audit Scheduler" icon={<Shield className="h-4 w-4" />} currentPath="/scheduler" />
        </ToastProvider>
      </AuthProvider>
    );

    const toggle = screen.getByLabelText(/Open workspace tools menu/i);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByLabelText("Mobile workspace tools")).toBeInTheDocument();
  });

  it("tailwind.config.js scans src/lib/** so Toast & Skeleton CSS classes are emitted", () => {
    const contentGlobs = (tailwindConfig as { content?: string[] }).content ?? [];
    expect(contentGlobs.some((glob) => glob.includes("src/lib"))).toBe(true);
  });

  it("DropZone opens file picker on Enter/Space keyboard activation", () => {
    render(
      <DropZone
        onUpload={vi.fn()}
        onValidationError={vi.fn()}
        isUploading={false}
        uploadProgress={0}
      />
    );

    const dropzone = screen.getByRole("button", { name: /Dropzone for contract upload/i });
    const input = screen.getByLabelText(/Upload contract file \(PDF, DOCX, or TXT\)/i) as HTMLInputElement;
    const clickSpy = vi.spyOn(input, "click");

    fireEvent.keyDown(dropzone, { key: "Enter" });
    fireEvent.keyDown(dropzone, { key: " " });
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it("ConfirmDialog traps focus on open and restores focus to trigger button on close", () => {
    function DialogHarness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open Dialog
          </button>
          <ConfirmDialog
            open={open}
            title="Confirm Action"
            description="Proceed?"
            confirmLabel="Proceed"
            onConfirm={() => setOpen(false)}
            onCancel={() => setOpen(false)}
          />
        </div>
      );
    }

    render(<DialogHarness />);
    const trigger = screen.getByRole("button", { name: "Open Dialog" });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);

    const closeBtn = screen.getByRole("button", { name: "Close confirmation dialog" });
    const proceedBtn = screen.getByRole("button", { name: "Proceed" });
    proceedBtn.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(closeBtn);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it("ProgressStream renders failure state cleanly instead of success checkmark when job fails", async () => {
    vi.spyOn(auditsApi, "streamProgress").mockImplementation((_jobId, onMessage, onDone) => {
      onMessage({ step: 1, total: 2, status: "PROCESSING", message: "Running audit...", done: false });
      onMessage({ step: 2, total: 2, status: "FAILED", message: "LLM inference failed: timeout", done: true });
      onDone?.();
      return { close: vi.fn() };
    });

    const onComplete = vi.fn();
    render(<ProgressStream jobId={88} onComplete={onComplete} onError={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(/FAILED \(100%\)/i)).toBeInTheDocument();
    });
    const failedLabel = screen.getByText("LLM inference failed: timeout");
    expect(failedLabel.className).toContain("text-rose-300");
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("ProgressStream renders failure state cleanly even when failure arrives at step 1 after later steps", async () => {
    vi.spyOn(auditsApi, "streamProgress").mockImplementation((_jobId, onMessage, onDone) => {
      onMessage({ step: 2, total: 4, status: "PROCESSING", message: "Auditing rule 1/2...", done: false });
      onMessage({ step: 1, total: 1, status: "FAILED", message: "Worker crash", done: true });
      onDone?.();
      return { close: vi.fn() };
    });

    render(<ProgressStream jobId={89} onComplete={vi.fn()} onError={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(/FAILED \(100%\)/i)).toBeInTheDocument();
    });
    expect(screen.getByText("Worker crash").className).toContain("text-rose-300");
  });
});
