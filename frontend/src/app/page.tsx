"use client";

import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Play, Shield, Upload } from "lucide-react";

import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { StatCardSkeleton } from "@/lib/skeletons";
import { DropZone } from "@/components/DropZone";
import { ProgressStream } from "@/components/ProgressStream";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Sidebar, type DashboardView } from "@/components/dashboard/Sidebar";
import { WorkspaceHeader } from "@/components/dashboard/WorkspaceHeader";
import { AuditQueueTable } from "@/components/dashboard/AuditQueueTable";
import { ContractsView } from "@/components/dashboard/ContractsView";
import { FrameworksView } from "@/components/dashboard/FrameworksView";
import { RagasMonitorView } from "@/components/dashboard/RagasMonitorView";
import { DocumentInspectModal } from "@/components/dashboard/DocumentInspectModal";
import {
  DemoStore,
  auditsApi,
  documentsApi,
  frameworksApi,
  healthApi,
  parseUtcDate,
  type AuditJob,
  type Document,
  type Framework,
} from "@/lib/api";

const PAGE_SIZE = 15;

export default function Dashboard() {
  const router = useRouter();
  const { user, isAuthenticated, isDemo, isLoading: authLoading, logout } = useAuth();
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const effectiveRole = user?.role || (user?.is_admin ? "ADMIN" : undefined);
  const canWrite = Boolean(user && effectiveRole !== "VIEWER");
  const isAdmin = Boolean(user && (user.is_admin || effectiveRole === "ADMIN"));

  const [currentView, setCurrentView] = useState<DashboardView>("dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [documents, setDocuments] = useState<Document[]>([]);
  const [frameworks, setFrameworks] = useState<Framework[]>([]);
  const [jobs, setJobs] = useState<AuditJob[]>([]);
  const [apiStatus, setApiStatus] = useState<"online" | "degraded" | "offline">("online");
  const [apiLoading, setApiLoading] = useState(true);

  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadLabel, setUploadLabel] = useState<string | undefined>(undefined);

  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);
  const [selectedFwId, setSelectedFwId] = useState<number | "">("");
  const [activeJobIds, setActiveJobIds] = useState<number[]>([]);
  const isAuditing = activeJobIds.length > 0;

  const [jobSearch, setJobSearch] = useState("");
  const [jobStatusFilter, setJobStatusFilter] = useState<"ALL" | "COMPLETED" | "PROCESSING" | "PENDING" | "FAILED">("ALL");
  const [jobPage, setJobPage] = useState(1);
  const [docSearch, setDocSearch] = useState("");
  const [inspectDoc, setInspectDoc] = useState<Document | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const inspectReqRef = useRef(0);
  const inspectDialogRef = useRef<HTMLDivElement>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  useDialogFocus(Boolean(inspectLoading || inspectDoc), inspectDialogRef);

  const closeInspectModal = useCallback(() => {
    inspectReqRef.current += 1;
    setInspectLoading(false);
    setInspectDoc(null);
  }, []);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push("/login");
    }
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!inspectDoc && !inspectLoading && !sidebarOpen && !mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (inspectDoc || inspectLoading) {
          closeInspectModal();
        } else if (mobileNavOpen) {
          setMobileNavOpen(false);
        } else if (sidebarOpen) {
          setSidebarOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inspectDoc, inspectLoading, sidebarOpen, mobileNavOpen, closeInspectModal]);

  const loadData = useCallback(async () => {
    if (!isAuthenticated) return;
    setApiLoading(true);
    try {
      const [docs, fws, auditJobs, health] = await Promise.all([
        documentsApi.listAll(),
        frameworksApi.listAll(),
        auditsApi.listAll(),
        healthApi.check().catch(() => null),
      ]);
      setDocuments(docs);
      setFrameworks(fws);
      setJobs(auditJobs);
      const inFlight = auditJobs
        .filter((j) => j.status === "PENDING" || j.status === "PROCESSING")
        .map((j) => j.id);
      if (inFlight.length > 0) {
        setActiveJobIds((prev) => Array.from(new Set([...prev, ...inFlight])));
      }
      if (!health) {
        setApiStatus("offline");
      } else {
        setApiStatus(health.status === "healthy" ? "online" : "degraded");
      }
    } catch (e: any) {
      setApiStatus("offline");
      toastError("Failed to load data", e?.message || "Check your connection and try again.");
    } finally {
      setApiLoading(false);
    }
  }, [isAuthenticated, toastError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const hasPendingDocs = documents.some((d) => d.status === "PENDING" || d.status === "PROCESSING");
  useEffect(() => {
    if (!isAuthenticated || !hasPendingDocs) return;
    const timer = setInterval(async () => {
      try {
        const latest = await documentsApi.list(1, 100);
        setDocuments((prev) => {
          const byId = new Map(prev.map((d) => [d.id, d]));
          for (const d of latest) byId.set(d.id, d);
          return Array.from(byId.values()).sort(
            (a, b) => parseUtcDate(b.created_at).getTime() - parseUtcDate(a.created_at).getTime() || b.id - a.id
          );
        });
      } catch {
        // retry on next tick
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [isAuthenticated, hasPendingDocs]);

  const handleFilesUpload = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setIsUploading(true);
      let uploadedCount = 0;
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setUploadLabel(files.length > 1 ? `Uploading ${i + 1}/${files.length}: ${file.name}` : `Uploading ${file.name}...`);
        setUploadProgress(5);
        try {
          const doc = await documentsApi.upload(file, (pct) => {
            const overall = Math.round(((i + pct / 100) / files.length) * 100);
            setUploadProgress(overall);
          });
          uploadedCount += 1;
          setDocuments((prev) =>
            prev.some((d) => d.id === doc.id) ? prev.map((d) => (d.id === doc.id ? doc : d)) : [doc, ...prev]
          );
          if (doc.status === "COMPLETED") {
            setSelectedDocIds((prev) => (prev.includes(doc.id) ? prev : [...prev, doc.id]));
          }
          toastSuccess(
            "Document uploaded",
            doc.status === "COMPLETED"
              ? `"${doc.name}" is parsed and ready for audit.`
              : `"${doc.name}" is being parsed.`
          );
        } catch (e: any) {
          toastError(`Upload failed (${file.name})`, e?.message || "Only PDF, DOCX, TXT files up to 50 MB.");
        }
      }
      if (uploadedCount > 0 && files.length > 1) {
        toastInfo("Batch upload finished", `Ingested ${uploadedCount} of ${files.length} contracts.`);
      }
      setIsUploading(false);
      setUploadProgress(0);
      setUploadLabel(undefined);
    },
    [toastSuccess, toastError, toastInfo]
  );

  const handleTriggerAudit = useCallback(async () => {
    if (selectedDocIds.length === 0 || !selectedFwId) return;
    try {
      if (selectedDocIds.length === 1) {
        const job = await auditsApi.run(selectedDocIds[0], Number(selectedFwId));
        setJobs((prev) => [job, ...prev]);
        setActiveJobIds((prev) => (prev.includes(job.id) ? prev : [...prev, job.id]));
        toastInfo("Audit dispatched", `Job #${job.id} is running in the background.`);
      } else {
        const scheduledJobs = await auditsApi.runBatch(selectedDocIds, Number(selectedFwId));
        setJobs((prev) => [...scheduledJobs, ...prev]);
        setActiveJobIds((prev) => Array.from(new Set([...prev, ...scheduledJobs.map((j) => j.id)])));
        toastSuccess("Batch audits dispatched", `Started ${scheduledJobs.length} parallel audits.`);
      }
    } catch (e: any) {
      toastError("Audit failed to start", e?.message || "Please try again.");
    }
  }, [selectedDocIds, selectedFwId, toastInfo, toastSuccess, toastError]);

  const handleAuditComplete = useCallback(
    async (completedJobId: number) => {
      try {
        const updated = await auditsApi.get(completedJobId);
        setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
        if (updated.status === "FAILED") {
          toastError("Audit failed", updated.error_message || `Job #${updated.id} failed during processing.`);
        } else {
          toastSuccess(
            "Audit complete",
            updated.score != null ? `Compliance score: ${updated.score.toFixed(1)}%` : "View findings for details."
          );
        }
      } catch {
        // ignore fetch failure on cleanup
      }
      setActiveJobIds((prev) => prev.filter((id) => id !== completedJobId));
    },
    [toastSuccess, toastError]
  );

  const handleAuditStreamError = useCallback(
    (failedJobId: number) => {
      auditsApi
        .get(failedJobId)
        .then((updated) => {
          setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
          if (updated.status === "FAILED") {
            setActiveJobIds((prev) => prev.filter((id) => id !== failedJobId));
            toastError("Audit failed", updated.error_message || `Job #${updated.id} failed during processing.`);
          } else if (updated.status === "COMPLETED") {
            setActiveJobIds((prev) => prev.filter((id) => id !== failedJobId));
            toastSuccess(
              "Audit complete",
              updated.score != null ? `Compliance score: ${updated.score.toFixed(1)}%` : "View findings for details."
            );
          } else {
            toastInfo("Stream reconnecting", `Job #${failedJobId} is still ${updated.status}. Polling status...`);
            setTimeout(() => {
              auditsApi
                .get(failedJobId)
                .then((polled) => {
                  setJobs((prev) => prev.map((j) => (j.id === polled.id ? polled : j)));
                  if (polled.status === "COMPLETED" || polled.status === "FAILED") {
                    setActiveJobIds((prev) => prev.filter((id) => id !== failedJobId));
                  }
                })
                .catch(() => {});
            }, 3000);
          }
        })
        .catch(() => {
          setActiveJobIds((prev) => prev.filter((id) => id !== failedJobId));
          toastError("Stream disconnected", `Lost real-time stream for Job #${failedJobId}. Click refresh to check status.`);
        });
    },
    [toastError, toastSuccess, toastInfo]
  );

  const handleExportCsv = useCallback(async () => {
    try {
      await auditsApi.downloadCsv();
      toastSuccess("Export downloaded", "Compliance audit logs exported to CSV.");
    } catch (e: any) {
      toastError("Export failed", e?.message || "Check authentication and server connectivity.");
    }
  }, [toastSuccess, toastError]);

  const requestDeleteDocument = useCallback(
    (docId: number, docName: string) => {
      setConfirmState({
        title: "Delete Contract?",
        description: `Permanently delete "${docName}" and its indexed vectors? Unreferenced documents only.`,
        confirmLabel: "Delete Document",
        onConfirm: async () => {
          try {
            await documentsApi.delete(docId);
            setDocuments((prev) => prev.filter((d) => d.id !== docId));
            setSelectedDocIds((prev) => prev.filter((id) => id !== docId));
            toastSuccess("Document deleted", `"${docName}" removed.`);
          } catch (e: any) {
            toastError("Delete failed", e?.message || "Referenced or restricted documents cannot be deleted.");
          }
        },
      });
    },
    [toastSuccess, toastError]
  );

  const handleInspectDocument = useCallback(
    async (docId: number) => {
      const reqId = ++inspectReqRef.current;
      setInspectLoading(true);
      try {
        const fullDoc = await documentsApi.get(docId);
        if (inspectReqRef.current !== reqId) return;
        setInspectDoc(fullDoc);
      } catch (e: any) {
        if (inspectReqRef.current !== reqId) return;
        toastError("Inspect failed", e?.message || "Could not load parsed document manifest.");
      } finally {
        if (inspectReqRef.current === reqId) {
          setInspectLoading(false);
        }
      }
    },
    [toastError]
  );

  const handleRetryAudit = useCallback(
    async (jobId: number) => {
      try {
        const retried = await auditsApi.retry(jobId);
        setJobs((prev) =>
          prev.some((j) => j.id === retried.id)
            ? prev.map((j) => (j.id === retried.id ? retried : j))
            : [retried, ...prev]
        );
        setActiveJobIds((prev) => (prev.includes(retried.id) ? prev : [...prev, retried.id]));
        toastInfo(
          "Audit queued",
          retried.id !== jobId
            ? `Re-running audit #${jobId} as new job #${retried.id}.`
            : `Retrying audit job #${jobId}.`
        );
      } catch (e: any) {
        toastError("Retry failed", e?.message || "Unable to retry this audit job.");
      }
    },
    [toastInfo, toastError]
  );

  const requestDeleteAudit = useCallback(
    (jobId: number) => {
      setConfirmState({
        title: `Delete Audit Job #${jobId}?`,
        description: "This permanently removes the audit scorecard and all associated rule findings.",
        confirmLabel: "Delete Audit",
        onConfirm: async () => {
          try {
            await auditsApi.delete(jobId);
            setJobs((prev) => prev.filter((j) => j.id !== jobId));
            setActiveJobIds((prev) => prev.filter((id) => id !== jobId));
            toastSuccess("Audit deleted", `Audit job #${jobId} removed.`);
          } catch (e: any) {
            toastError("Delete failed", e?.message || "Administrator privileges required to delete audit jobs.");
          }
        },
      });
    },
    [toastSuccess, toastError]
  );

  const docNameMap = useMemo(() => new Map(documents.map((d) => [d.id, d.name])), [documents]);
  const fwNameMap = useMemo(() => new Map(frameworks.map((f) => [f.id, f.name])), [frameworks]);

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    return jobs.filter((job) => {
      if (jobStatusFilter !== "ALL" && job.status !== jobStatusFilter) return false;
      if (!q) return true;
      const dName = (docNameMap.get(job.document_id) || "").toLowerCase();
      const fName = (fwNameMap.get(job.framework_id) || "").toLowerCase();
      return dName.includes(q) || fName.includes(q) || `#${job.id}`.includes(q);
    });
  }, [jobs, jobStatusFilter, jobSearch, docNameMap, fwNameMap]);

  const totalJobPages = Math.max(1, Math.ceil(filteredJobs.length / PAGE_SIZE));
  const safeJobPage = Math.min(jobPage, totalJobPages);
  const paginatedJobs = useMemo(() => {
    const start = (safeJobPage - 1) * PAGE_SIZE;
    return filteredJobs.slice(start, start + PAGE_SIZE);
  }, [filteredJobs, safeJobPage]);

  useEffect(() => {
    setJobPage(1);
  }, [jobSearch, jobStatusFilter]);

  const ragasMetrics = useMemo(() => {
    const completed = jobs.filter((j) => j.eval_result != null);
    const avg = (key: "faithfulness" | "answer_relevance" | "context_recall") =>
      completed.length
        ? Math.round((completed.reduce((a, j) => a + (Number(j.eval_result?.[key]) || 0), 0) / completed.length) * 100)
        : null;
    return {
      evaluatedJobs: completed,
      faithfulness: avg("faithfulness"),
      answerRelevance: avg("answer_relevance"),
      contextRecall: avg("context_recall"),
    };
  }, [jobs]);

  const trendSeries = useMemo(
    () =>
      [...jobs]
        .filter((j) => j.status === "COMPLETED" && j.score != null)
        .sort((a, b) => parseUtcDate(a.started_at).getTime() - parseUtcDate(b.started_at).getTime())
        .slice(-10),
    [jobs]
  );

  if (authLoading || !isAuthenticated) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-950 font-sans text-slate-100">
      {sidebarOpen && (
        <div aria-hidden="true" className="sidebar-overlay lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <Sidebar
        currentView={currentView}
        onSelectView={setCurrentView}
        sidebarOpen={sidebarOpen}
        onCloseSidebar={() => setSidebarOpen(false)}
        isDemo={isDemo}
        apiStatus={apiStatus}
        onSignOut={() => {
          logout();
          router.push("/login");
        }}
      />

      <div className="flex-1 min-w-0 flex flex-col min-h-screen overflow-hidden">
        <WorkspaceHeader
          currentView={currentView}
          user={user}
          isDemo={isDemo}
          mobileNavOpen={mobileNavOpen}
          onOpenSidebar={() => setSidebarOpen(true)}
          onToggleMobileNav={() => setMobileNavOpen((v) => !v)}
          onCloseMobileNav={() => setMobileNavOpen(false)}
          onRefresh={loadData}
          onExportCsv={handleExportCsv}
        />

        {isDemo && (
          <div className="border-b border-indigo-900/40 bg-indigo-950/30 px-4 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <p className="text-indigo-200">
              <span className="font-semibold text-indigo-300">Interactive Demo Mode:</span>{" "}
              Exploring simulated contracts, audits, search &amp; chat locally in your browser (no live backend connected).
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  DemoStore.reset();
                  loadData();
                  toastInfo("Demo reset", "Sample contracts and audits restored.");
                }}
                className="rounded-md border border-indigo-700/50 bg-indigo-950/60 px-2.5 py-1 font-medium text-indigo-200 hover:bg-indigo-900/60 transition-colors"
              >
                Reset Demo Data
              </button>
              <button
                type="button"
                onClick={() => {
                  logout();
                  router.push("/login");
                }}
                className="rounded-md border border-slate-700 bg-slate-900/70 px-2.5 py-1 font-medium text-slate-300 hover:text-white transition-colors"
              >
                Sign In / Exit
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 sm:p-8 lg:p-10">
          {currentView === "dashboard" && (
            <div className="space-y-8">
              <section className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
                {apiLoading
                  ? Array.from({ length: 4 }).map((_, i) => <StatCardSkeleton key={i} />)
                  : [
                      { label: "Contracts Ingested", value: String(documents.length), sub: "Files parsed" },
                      {
                        label: "Active Audit Jobs",
                        value: String(jobs.filter((j) => j.status === "PROCESSING" || j.status === "PENDING").length),
                        sub: "In Celery queue",
                      },
                      {
                        label: "Completed Audits",
                        value: String(jobs.filter((j) => j.status === "COMPLETED").length),
                        sub: "Scorecards generated",
                      },
                      {
                        label: "Avg Compliance Score",
                        value: (() => {
                          const scored = jobs.filter((j) => j.status === "COMPLETED" && j.score != null);
                          return scored.length
                            ? `${Math.round(scored.reduce((a, j) => a + (j.score ?? 0), 0) / scored.length)}%`
                            : "—";
                        })(),
                        sub: "Across all audits",
                      },
                    ].map(({ label, value, sub }) => (
                      <div key={label} className="rounded-xl border border-slate-900 bg-slate-900/30 p-6">
                        <p className="text-xs font-medium text-slate-400 uppercase tracking-wider">{label}</p>
                        <h3 className="text-3xl font-bold text-white mt-2">{value}</h3>
                        <span className="text-[10px] text-slate-500">{sub}</span>
                      </div>
                    ))}
              </section>

              {canWrite ? (
                <div className="grid gap-8 lg:grid-cols-12">
                  <div className="rounded-xl border border-slate-900 bg-slate-900/20 p-6 lg:col-span-5">
                    <h2 className="text-base font-bold text-white mb-1 flex items-center gap-2">
                      <Upload className="h-5 w-5 text-indigo-400" /> Ingest Contracts
                    </h2>
                    <p className="text-xs text-slate-400 mb-5">
                      Drag and drop one or multiple agreements to parse layouts and visual tables.
                    </p>
                    <DropZone
                      onUploadFiles={handleFilesUpload}
                      onValidationError={(msg) => toastError("Invalid File", msg)}
                      isUploading={isUploading}
                      uploadProgress={uploadProgress}
                      uploadLabel={uploadLabel}
                    />
                  </div>

                  <div className="rounded-xl border border-slate-900 bg-slate-900/20 p-6 lg:col-span-7">
                    <h2 className="text-base font-bold text-white mb-1 flex items-center gap-2">
                      <Play className="h-5 w-5 text-emerald-400" /> Initiate Compliance Audit
                    </h2>
                    <p className="text-xs text-slate-400 mb-5">
                      Select one or more contracts and a regulatory framework to run Hybrid RAG auditing.
                    </p>

                    <div className="grid gap-4 sm:grid-cols-2 mb-5">
                      <div>
                        <span className="block text-xs font-semibold text-slate-400 mb-2">1. Select Contract(s)</span>
                        <div className="border border-slate-800 bg-slate-900/60 rounded-lg p-3 max-h-[120px] overflow-y-auto space-y-2">
                          {documents.length === 0 ? (
                            <p className="text-xs text-slate-500 italic">No contracts uploaded yet.</p>
                          ) : (
                            documents.map((d) => {
                              const ready = d.status === "COMPLETED";
                              const cbId = `contract-select-${d.id}`;
                              return (
                                <div key={d.id} className="flex items-center gap-2 text-xs">
                                  <input
                                    id={cbId}
                                    type="checkbox"
                                    disabled={!ready}
                                    checked={ready && selectedDocIds.includes(d.id)}
                                    onChange={(e) => {
                                      if (!ready) return;
                                      if (e.target.checked) {
                                        setSelectedDocIds((prev) => [...prev, d.id]);
                                      } else {
                                        setSelectedDocIds((prev) => prev.filter((id) => id !== d.id));
                                      }
                                    }}
                                    className="rounded border-slate-800 bg-slate-950 text-indigo-600 focus:ring-indigo-500 disabled:opacity-40"
                                  />
                                  <label
                                    htmlFor={cbId}
                                    className={`truncate transition-colors ${
                                      ready ? "text-slate-300 cursor-pointer hover:text-white" : "text-slate-500 cursor-not-allowed"
                                    }`}
                                  >
                                    {d.name}
                                    {!ready && (
                                      <span className={`ml-1 text-[10px] ${d.status === "FAILED" ? "text-rose-400" : "text-amber-400"}`}>
                                        ({d.status === "FAILED" ? "failed" : "parsing..."})
                                      </span>
                                    )}
                                  </label>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                      <div>
                        <label htmlFor="framework-select" className="block text-xs font-semibold text-slate-400 mb-2">
                          2. Policy Framework
                        </label>
                        <select
                          id="framework-select"
                          value={selectedFwId}
                          onChange={(e) => setSelectedFwId(e.target.value === "" ? "" : Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                          <option value="">— Choose Framework —</option>
                          {frameworks.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name} ({f.rules.length} Rules)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleTriggerAudit}
                      disabled={isAuditing || selectedDocIds.length === 0 || !selectedFwId}
                      className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 transition-colors"
                    >
                      {isAuditing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Shield className="h-4 w-4" />}
                      {isAuditing ? `Auditing (${activeJobIds.length} running)...` : "Trigger Asynchronous Audit"}
                    </button>

                    {activeJobIds.length > 0 && (
                      <div className="mt-4 space-y-3">
                        {activeJobIds.map((jobId) => (
                          <div key={jobId} className="rounded-lg border border-slate-800 bg-slate-900/40 p-4">
                            <p className="text-xs font-bold text-indigo-400 mb-3 uppercase tracking-wider flex justify-between">
                              <span>Live Progress — Job #{jobId}</span>
                              <span className="text-[10px] text-slate-500 font-normal">WS / SSE</span>
                            </p>
                            <ProgressStream
                              jobId={jobId}
                              onComplete={() => handleAuditComplete(jobId)}
                              onError={() => handleAuditStreamError(jobId)}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-900 bg-slate-900/20 px-6 py-4 text-xs text-slate-400">
                  Read-only <span className="font-semibold text-amber-300">Viewer</span> permissions: contract ingestion and new audit runs require Auditor or Administrator access.
                </div>
              )}

              <AuditQueueTable
                jobsCount={jobs.length}
                filteredCount={filteredJobs.length}
                paginatedJobs={paginatedJobs}
                apiLoading={apiLoading}
                jobSearch={jobSearch}
                onJobSearchChange={setJobSearch}
                jobStatusFilter={jobStatusFilter}
                onJobStatusFilterChange={setJobStatusFilter}
                safeJobPage={safeJobPage}
                totalJobPages={totalJobPages}
                onPageChange={setJobPage}
                docNameMap={docNameMap}
                fwNameMap={fwNameMap}
                canWrite={canWrite}
                isAdmin={isAdmin}
                onInspectDocument={handleInspectDocument}
                onRetryAudit={handleRetryAudit}
                onRequestDeleteAudit={requestDeleteAudit}
              />
            </div>
          )}

          {currentView === "contracts" && (
            <ContractsView
              documents={documents}
              apiLoading={apiLoading}
              docSearch={docSearch}
              onDocSearchChange={setDocSearch}
              isAdmin={isAdmin}
              onInspectDocument={handleInspectDocument}
              onRequestDeleteDocument={requestDeleteDocument}
            />
          )}

          {currentView === "frameworks" && <FrameworksView frameworks={frameworks} apiLoading={apiLoading} />}

          {currentView === "ragas" && <RagasMonitorView ragasMetrics={ragasMetrics} trendSeries={trendSeries} />}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ""}
        description={confirmState?.description || ""}
        confirmLabel={confirmState?.confirmLabel || "Confirm"}
        busy={confirmBusy}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          setConfirmBusy(true);
          try {
            await confirmState.onConfirm();
          } finally {
            setConfirmBusy(false);
            setConfirmState(null);
          }
        }}
      />

      <DocumentInspectModal
        inspectLoading={inspectLoading}
        inspectDoc={inspectDoc}
        dialogRef={inspectDialogRef}
        onClose={closeInspectModal}
      />
    </div>
  );
}
