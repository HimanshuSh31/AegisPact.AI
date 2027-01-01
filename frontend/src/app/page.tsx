"use client";

import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Shield, Upload, FileText,
  Clock, Database, ArrowRight, BookOpen, BarChart3,
  Activity, Play, UserCheck, LogOut, Menu, X,
  Loader2, RefreshCw,
  Search, GitCompare, MessageSquare, Download, Trash2, Users,
  Eye, RotateCcw, TrendingUp, ChevronLeft, ChevronRight, ChevronDown
} from "lucide-react";

import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { StatCardSkeleton, DocumentRowSkeleton, TableRowSkeleton } from "@/lib/skeletons";
import { DropZone } from "@/components/DropZone";
import { ProgressStream } from "@/components/ProgressStream";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  DemoStore, documentsApi, frameworksApi, auditsApi, healthApi, parseUtcDate,
  type Document, type Framework, type AuditJob
} from "@/lib/api";

// ─── Helpers ─────────────────────────────────────────────

const PAGE_SIZE = 15;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string): string {
  const dt = parseUtcDate(iso);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleString("en-GB", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
}

// ─── Status Badge ────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    COMPLETED: "bg-emerald-950/50 text-emerald-400 border border-emerald-900/40",
    PENDING:   "bg-amber-950/40 text-amber-400 border border-amber-900/30",
    PROCESSING:"bg-indigo-950/40 text-indigo-400 border border-indigo-900/30",
    FAILED:    "bg-rose-950/40 text-rose-400 border border-rose-900/30",
  };
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold ${map[status] || map.PENDING}`}>
      {status}
    </span>
  );
}

// ─── Main Dashboard ───────────────────────────────────────

export default function Dashboard() {
  const router = useRouter();
  const { user, isAuthenticated, isDemo, isLoading: authLoading, logout } = useAuth();
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const effectiveRole = user?.role || (user?.is_admin ? "ADMIN" : undefined);
  const canWrite = Boolean(user && effectiveRole !== "VIEWER");
  const isAdmin = Boolean(user && (user.is_admin || effectiveRole === "ADMIN"));

  const [currentView, setCurrentView] = useState<"dashboard" | "contracts" | "frameworks" | "ragas">("dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // API data
  const [documents, setDocuments] = useState<Document[]>([]);
  const [frameworks, setFrameworks] = useState<Framework[]>([]);
  const [jobs, setJobs] = useState<AuditJob[]>([]);
  const [apiStatus, setApiStatus] = useState<"online" | "degraded" | "offline">("online");
  const [apiLoading, setApiLoading] = useState(true);

  // Upload state & timer refs for safe unmount cleanup
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const uploadIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const uploadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Audit trigger & stream state (isAuditing derived cleanly from activeJobIds)
  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);
  const [selectedFwId, setSelectedFwId] = useState<number | "">("");
  const [activeJobIds, setActiveJobIds] = useState<number[]>([]);
  const isAuditing = activeJobIds.length > 0;

  // Filters, pagination & modal state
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
    return () => {
      if (uploadIntervalRef.current) clearInterval(uploadIntervalRef.current);
      if (uploadTimeoutRef.current) clearTimeout(uploadTimeoutRef.current);
    };
  }, []);

  // Auth guard
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push("/login");
    }
  }, [authLoading, isAuthenticated, router]);

  // Escape key handler for manifest viewer, mobile sidebar, and mobile header menu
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

  // Load API data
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

  useEffect(() => { loadData(); }, [loadData]);

  // Poll documents while any uploaded contract is still parsing
  const hasPendingDocs = documents.some(
    (d) => d.status === "PENDING" || d.status === "PROCESSING"
  );
  useEffect(() => {
    if (!isAuthenticated || !hasPendingDocs) return;
    const timer = setInterval(async () => {
      try {
        const docs = await documentsApi.listAll();
        setDocuments(docs);
      } catch {}
    }, 2000);
    return () => clearInterval(timer);
  }, [isAuthenticated, hasPendingDocs]);

  // Handle real file upload with clean timer cancellation & ID reconciliation
  const handleFileUpload = useCallback(async (file: File) => {
    if (uploadIntervalRef.current) clearInterval(uploadIntervalRef.current);
    if (uploadTimeoutRef.current) clearTimeout(uploadTimeoutRef.current);
    setIsUploading(true);
    setUploadProgress(10);
    uploadIntervalRef.current = setInterval(() => {
      setUploadProgress((p) => Math.min(p + 12, 85));
    }, 300);
    try {
      const doc = await documentsApi.upload(file);
      if (uploadIntervalRef.current) {
        clearInterval(uploadIntervalRef.current);
        uploadIntervalRef.current = null;
      }
      setUploadProgress(100);
      uploadTimeoutRef.current = setTimeout(() => {
        uploadTimeoutRef.current = null;
        setDocuments((prev) =>
          prev.some((d) => d.id === doc.id)
            ? prev.map((d) => (d.id === doc.id ? doc : d))
            : [doc, ...prev]
        );
        setIsUploading(false);
        setUploadProgress(0);
        if (doc.status === "COMPLETED") {
          setSelectedDocIds((prev) => (prev.includes(doc.id) ? prev : [...prev, doc.id]));
        }
        toastSuccess(
          "Document uploaded",
          doc.status === "COMPLETED"
            ? `"${doc.name}" is parsed and ready for audit.`
            : `"${doc.name}" is being parsed.`
        );
      }, 250);
    } catch (e: any) {
      if (uploadIntervalRef.current) {
        clearInterval(uploadIntervalRef.current);
        uploadIntervalRef.current = null;
      }
      setIsUploading(false);
      setUploadProgress(0);
      toastError("Upload failed", e?.message || "Only PDF, DOCX, TXT files up to 50 MB.");
    }
  }, [toastSuccess, toastError]);

  // Trigger batch or single audit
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

  const handleAuditComplete = useCallback(async (completedJobId: number) => {
    try {
      const updated = await auditsApi.get(completedJobId);
      setJobs((prev) => prev.map((j) => j.id === updated.id ? updated : j));
      if (updated.status === "FAILED") {
        toastError("Audit failed", `Job #${updated.id} failed during processing.`);
      } else {
        toastSuccess("Audit complete", updated.score != null ? `Compliance score: ${updated.score.toFixed(1)}%` : "View findings for details.");
      }
    } catch {}
    setActiveJobIds((prev) => prev.filter((id) => id !== completedJobId));
  }, [toastSuccess, toastError]);

  const handleAuditStreamError = useCallback((failedJobId: number) => {
    setActiveJobIds((prev) => prev.filter((id) => id !== failedJobId));
    auditsApi.get(failedJobId)
      .then((updated) => {
        setJobs((prev) => prev.map((j) => j.id === updated.id ? updated : j));
        if (updated.status === "FAILED") {
          toastError("Audit failed", `Job #${updated.id} failed during processing.`);
        }
      })
      .catch(() => {
        toastError("Stream disconnected", `Lost real-time stream for Job #${failedJobId}. Click refresh to check latest status.`);
      });
  }, [toastError]);

  const handleExportCsv = useCallback(async () => {
    try {
      await auditsApi.downloadCsv();
      toastSuccess("Export downloaded", "Compliance audit logs exported to CSV.");
    } catch (e: any) {
      toastError("Export failed", e?.message || "Check authentication and server connectivity.");
    }
  }, [toastSuccess, toastError]);

  const requestDeleteDocument = useCallback((docId: number, docName: string) => {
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
  }, [toastSuccess, toastError]);

  const handleInspectDocument = useCallback(async (docId: number) => {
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
  }, [toastError]);

  const handleRetryAudit = useCallback(async (jobId: number) => {
    try {
      const retried = await auditsApi.retry(jobId);
      setJobs((prev) => prev.map((j) => (j.id === retried.id ? retried : j)));
      setActiveJobIds((prev) => (prev.includes(retried.id) ? prev : [...prev, retried.id]));
      toastInfo("Audit queued", `Retrying audit job #${jobId}.`);
    } catch (e: any) {
      toastError("Retry failed", e?.message || "Unable to retry this audit job.");
    }
  }, [toastInfo, toastError]);

  const requestDeleteAudit = useCallback((jobId: number) => {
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
  }, [toastSuccess, toastError]);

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
        ? Math.round(completed.reduce((a, j) => a + (Number(j.eval_result?.[key]) || 0), 0) / completed.length * 100)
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

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          aria-hidden="true"
          className="sidebar-overlay lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`
        fixed lg:static inset-y-0 left-0 z-50
        w-64 border-r border-slate-900 bg-slate-950 lg:bg-slate-950/80
        p-6 flex flex-col gap-8 shrink-0
        transition-transform duration-300 ease-in-out
        ${sidebarOpen ? "translate-x-0 visible" : "-translate-x-full invisible lg:visible lg:translate-x-0"}
      `}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 shadow-lg shadow-indigo-600/30">
              <Shield className="h-6 w-6 text-white" />
            </div>
            <div>
              <span className="text-xl font-bold tracking-tight bg-gradient-to-r from-white to-slate-400 bg-clip-text text-transparent">
                AEGISPACT
              </span>
              <span className="text-xs block text-indigo-500 font-semibold tracking-widest uppercase">
                AUDITOR
              </span>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden text-slate-500 hover:text-white p-1"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex flex-col gap-1.5 flex-1">
          <p className="text-[10px] font-bold text-slate-500 tracking-wider uppercase mb-2">Workspace</p>
          {[
            { id: "dashboard", icon: Database, label: "Dashboard" },
            { id: "contracts", icon: FileText, label: "Legal Contracts" },
            { id: "frameworks", icon: BookOpen, label: "Frameworks" },
            { id: "ragas", icon: BarChart3, label: "MLOps Quality Ragas" },
          ].map(({ id, icon: Icon, label }) => (
            <button
              type="button"
              key={id}
              onClick={() => { setCurrentView(id as any); setSidebarOpen(false); }}
              className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-all text-left ${
                currentView === id
                  ? "bg-indigo-950/40 border border-indigo-900/30 text-indigo-200"
                  : "text-slate-400 hover:bg-slate-900/50 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </nav>

        <div className="space-y-3">
          <div className="rounded-xl border border-indigo-900/30 bg-indigo-950/20 p-4">
            <div className="flex items-center gap-2 mb-2 text-indigo-400 text-xs font-semibold">
              <Activity className="h-4 w-4" /> System
            </div>
            <p className="text-[10px] text-slate-400">API Status</p>
            <p className={`text-sm font-bold mt-0.5 ${
              isDemo
                ? "text-indigo-400"
                : apiStatus === "online"
                  ? "text-emerald-400"
                  : apiStatus === "degraded"
                    ? "text-amber-400"
                    : "text-rose-400"
            }`}>
              {isDemo ? "● Demo Mode" : apiStatus === "online" ? "● Online" : apiStatus === "degraded" ? "● Degraded" : "● Offline"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { logout(); router.push("/login"); }}
            className="flex w-full items-center gap-2 rounded-lg px-3.5 py-2.5 text-sm text-slate-500 hover:text-rose-400 hover:bg-rose-950/20 transition-all"
          >
            <LogOut className="h-4 w-4" /> {isDemo ? "Exit Demo" : "Sign Out"}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen overflow-hidden">

        {/* Header */}
        <header className="flex items-center justify-between gap-2 border-b border-slate-900 px-4 sm:px-8 py-4 sm:py-5 shrink-0 bg-slate-950/40 relative">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-white transition-all"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white capitalize">
                {currentView === "dashboard" && "Compliance Workspace"}
                {currentView === "contracts" && "Legal Contracts"}
                {currentView === "frameworks" && "Policy Frameworks"}
                {currentView === "ragas" && "Ragas Monitor"}
              </h1>
              <p className="text-xs text-slate-400 mt-0.5 hidden sm:block">
                {currentView === "dashboard" && "Upload contracts, trigger RAG audits, and track live Celery job progress."}
                {currentView === "contracts" && "Manage uploaded documents and parsed structure manifests."}
                {currentView === "frameworks" && "Manage policy control checklists and compliance rule configurations."}
                {currentView === "ragas" && "Faithfulness, answer relevance, and context precision analysis."}
              </p>
            </div>
          </div>
          <div className="hidden md:flex flex-wrap items-center justify-end gap-2 sm:gap-3">
            <Link
              href="/search"
              className="flex items-center gap-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 px-3 py-1.5 text-xs font-semibold transition-all"
            >
              <Search className="h-4 w-4" /> Explorer
            </Link>
            <Link
              href="/frameworks-builder"
              className="flex items-center gap-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 px-3 py-1.5 text-xs font-semibold transition-all"
            >
              <Shield className="h-4 w-4" /> Policies
            </Link>
            <Link
              href="/scheduler"
              className="flex items-center gap-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 px-3 py-1.5 text-xs font-semibold transition-all"
            >
              <Clock className="h-4 w-4" /> Scheduler
            </Link>
            <Link
              href="/chat"
              className="flex items-center gap-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 px-3 py-1.5 text-xs font-semibold transition-all"
            >
              <MessageSquare className="h-4 w-4" /> Chat
            </Link>
            <Link
              href="/compare"
              className="flex items-center gap-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 px-3 py-1.5 text-xs font-semibold transition-all"
            >
              <GitCompare className="h-4 w-4" /> Compare
            </Link>
            <Link
              href="/team"
              className="flex items-center gap-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 px-3 py-1.5 text-xs font-semibold transition-all"
            >
              <Users className="h-4 w-4" /> Team
            </Link>
            <button
              type="button"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 rounded-lg border border-slate-800 text-indigo-400 hover:text-indigo-300 hover:border-slate-700 px-3 py-1.5 text-xs font-semibold transition-all"
            >
              <Download className="h-4 w-4" /> Export CSV
            </button>
            <button type="button" aria-label="Refresh workspace data" onClick={loadData} className="p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 transition-all">
              <RefreshCw className="h-4 w-4" />
            </button>
            <div className={`hidden sm:flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs ${
              isDemo
                ? "border-indigo-500/40 bg-indigo-950/40 text-indigo-200"
                : "border-slate-800 bg-slate-900/40 text-slate-300"
            }`}>
              <UserCheck className={`h-4 w-4 ${isDemo ? "text-indigo-400" : "text-emerald-500"}`} />
              {isDemo ? "Demo Mode" : (user?.full_name || "Authenticated")}
            </div>
          </div>

          <div className="flex md:hidden items-center gap-2 shrink-0">
            <button
              type="button"
              aria-label="Refresh workspace data"
              onClick={loadData}
              className="p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-white transition-all"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-expanded={mobileNavOpen}
              aria-controls="mobile-routes-menu"
              onClick={() => setMobileNavOpen((v) => !v)}
              className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/50 px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
            >
              Tools <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>

          {mobileNavOpen && (
            <nav
              id="mobile-routes-menu"
              aria-label="Workspace tools"
              className="md:hidden absolute right-4 top-full mt-2 w-52 rounded-xl border border-slate-800 bg-slate-950 p-2 shadow-2xl z-40 space-y-1"
            >
              {[
                { href: "/search", icon: Search, label: "Explorer" },
                { href: "/frameworks-builder", icon: Shield, label: "Policies" },
                { href: "/scheduler", icon: Clock, label: "Scheduler" },
                { href: "/chat", icon: MessageSquare, label: "Chat" },
                { href: "/compare", icon: GitCompare, label: "Compare" },
                { href: "/team", icon: Users, label: "Team" },
              ].map(({ href, icon: NavIcon, label }) => (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setMobileNavOpen(false)}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-900 hover:text-white"
                >
                  <NavIcon className="h-4 w-4 text-indigo-400" />
                  {label}
                </Link>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  handleExportCsv();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-indigo-300 hover:bg-slate-900"
              >
                <Download className="h-4 w-4" />
                Export CSV
              </button>
            </nav>
          )}
        </header>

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
                onClick={() => { logout(); router.push("/login"); }}
                className="rounded-md border border-slate-700 bg-slate-900/70 px-2.5 py-1 font-medium text-slate-300 hover:text-white transition-colors"
              >
                Sign In / Exit
              </button>
            </div>
          </div>
        )}

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 lg:p-10">

          {/* ── DASHBOARD VIEW ── */}
          {currentView === "dashboard" && (
            <div className="space-y-8">
              <section className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
                {apiLoading
                  ? Array.from({ length: 4 }).map((_, i) => <StatCardSkeleton key={i} />)
                  : [
                  { label: "Contracts Ingested", value: String(documents.length), sub: "Files parsed" },
                  { label: "Active Audit Jobs", value: String(jobs.filter(j => j.status === "PROCESSING" || j.status === "PENDING").length), sub: "In Celery queue" },
                  { label: "Completed Audits", value: String(jobs.filter(j => j.status === "COMPLETED").length), sub: "Scorecards generated" },
                  { label: "Avg Compliance Score", value: (() => {
                    const scored = jobs.filter(j => j.status === "COMPLETED" && j.score != null);
                    return scored.length ? `${Math.round(scored.reduce((a, j) => a + (j.score ?? 0), 0) / scored.length)}%` : "—";
                  })(), sub: "Across all audits" },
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
                    <Upload className="h-5 w-5 text-indigo-400" /> Ingest New Contract
                  </h2>
                  <p className="text-xs text-slate-400 mb-5">Upload legal agreements to parse text layouts and visual tables.</p>
                  <DropZone
                    onUpload={handleFileUpload}
                    onValidationError={(msg) => toastError("Invalid File", msg)}
                    isUploading={isUploading}
                    uploadProgress={uploadProgress}
                  />
                </div>

                <div className="rounded-xl border border-slate-900 bg-slate-900/20 p-6 lg:col-span-7">
                  <h2 className="text-base font-bold text-white mb-1 flex items-center gap-2">
                    <Play className="h-5 w-5 text-emerald-400" /> Initiate Compliance Audit
                  </h2>
                  <p className="text-xs text-slate-400 mb-5">Select a document and a regulatory framework to run the Hybrid RAG audit pipeline.</p>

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
                      <label htmlFor="framework-select" className="block text-xs font-semibold text-slate-400 mb-2">2. Policy Framework</label>
                      <select
                        id="framework-select"
                        value={selectedFwId}
                        onChange={(e) => setSelectedFwId(e.target.value === "" ? "" : Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      >
                        <option value="">— Choose Framework —</option>
                        {frameworks.map((f) => (
                          <option key={f.id} value={f.id}>{f.name} ({f.rules.length} Rules)</option>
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
                            <span className="text-[10px] text-slate-500 font-normal">SSE Stream</span>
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

              {/* Jobs Table */}
              <section className="rounded-xl border border-slate-900 bg-slate-900/20 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <Clock className="h-5 w-5 text-indigo-400" /> Audit Jobs Queue
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="audit-search-input" className="sr-only">Filter audit jobs</label>
                    <input
                      id="audit-search-input"
                      type="text"
                      value={jobSearch}
                      onChange={(e) => setJobSearch(e.target.value)}
                      placeholder="Filter by contract or framework..."
                      className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:border-indigo-500 focus:outline-none w-52"
                    />
                    <label htmlFor="audit-status-filter" className="sr-only">Filter by status</label>
                    <select
                      id="audit-status-filter"
                      value={jobStatusFilter}
                      onChange={(e) => setJobStatusFilter(e.target.value as any)}
                      className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="COMPLETED">Completed</option>
                      <option value="PROCESSING">Processing</option>
                      <option value="PENDING">Pending</option>
                      <option value="FAILED">Failed</option>
                    </select>
                  </div>
                </div>

                {apiLoading ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-slate-400">
                      <tbody>
                        {Array.from({ length: 4 }).map((_, i) => <TableRowSkeleton key={i} cols={6} />)}
                      </tbody>
                    </table>
                  </div>
                ) : paginatedJobs.length === 0 ? (
                  <div className="text-center py-12 text-slate-500 text-sm">
                    {jobs.length === 0
                      ? "No audit jobs yet. Upload a contract and trigger an audit above."
                      : "No audit jobs match the current filter."}
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm text-slate-400">
                        <thead className="bg-slate-900/60 text-xs font-bold text-slate-300 uppercase tracking-wider">
                          <tr>
                            <th className="px-5 py-3.5 rounded-l-lg">Job ID</th>
                            <th className="px-5 py-3.5">Document</th>
                            <th className="px-5 py-3.5">Framework</th>
                            <th className="px-5 py-3.5 text-center">Score</th>
                            <th className="px-5 py-3.5 text-center">Status</th>
                            <th className="px-5 py-3.5 rounded-r-lg text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-900">
                          {paginatedJobs.map((job) => (
                            <tr key={job.id} className="hover:bg-slate-900/30 transition-colors">
                              <td className="px-5 py-4 font-mono text-xs text-slate-500">#{job.id}</td>
                              <td className="px-5 py-4 text-slate-300 max-w-[200px] truncate" title={docNameMap.get(job.document_id)}>
                                <button
                                  type="button"
                                  onClick={() => handleInspectDocument(job.document_id)}
                                  className="hover:text-indigo-300 underline-offset-2 hover:underline text-left truncate max-w-full"
                                  title="Inspect parsed contract layout"
                                >
                                  {docNameMap.get(job.document_id) || `Doc #${job.document_id}`}
                                </button>
                              </td>
                              <td className="px-5 py-4 text-slate-400 max-w-[180px] truncate" title={fwNameMap.get(job.framework_id)}>
                                {fwNameMap.get(job.framework_id) || `FW #${job.framework_id}`}
                              </td>
                              <td className="px-5 py-4 text-center">
                                {job.status === "COMPLETED" && job.score != null ? (
                                  <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                    job.score >= 80
                                      ? "bg-emerald-950/50 text-emerald-400 border border-emerald-900/40"
                                      : "bg-amber-950/50 text-amber-400 border border-amber-900/40"
                                  }`}>
                                    {job.score.toFixed(1)}%
                                  </span>
                                ) : <span className="text-slate-600">—</span>}
                              </td>
                              <td className="px-5 py-4 text-center"><StatusBadge status={job.status} /></td>
                              <td className="px-5 py-4 text-right">
                                <div className="inline-flex items-center gap-2">
                                  {canWrite && (job.status === "COMPLETED" || job.status === "FAILED") && (
                                    <button
                                      type="button"
                                      aria-label={`Retry audit job ${job.id}`}
                                      onClick={() => handleRetryAudit(job.id)}
                                      className="p-1 rounded border border-slate-800 text-slate-500 hover:text-emerald-400 hover:border-emerald-900/50 transition-colors"
                                      title="Re-run compliance audit"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      aria-label={`Delete audit job ${job.id}`}
                                      onClick={() => requestDeleteAudit(job.id)}
                                      className="p-1 rounded border border-slate-800 text-slate-500 hover:text-rose-400 hover:border-rose-900/50 transition-colors"
                                      title="Delete audit job (Admin only)"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <Link
                                    href={`/audit?id=${job.id}`}
                                    className="inline-flex items-center gap-1 text-xs font-bold text-indigo-400 hover:text-indigo-300 ml-1"
                                  >
                                    Findings <ArrowRight className="h-3 w-3" />
                                  </Link>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {totalJobPages > 1 && (
                      <div className="flex items-center justify-between pt-4 mt-4 border-t border-slate-900 text-xs text-slate-400">
                        <span>
                          Page {safeJobPage} of {totalJobPages} ({filteredJobs.length} jobs)
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={safeJobPage <= 1}
                            onClick={() => setJobPage((p) => Math.max(1, p - 1))}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 px-2.5 py-1 hover:border-slate-700 hover:text-white disabled:opacity-40 transition-colors"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" /> Prev
                          </button>
                          <button
                            type="button"
                            disabled={safeJobPage >= totalJobPages}
                            onClick={() => setJobPage((p) => Math.min(totalJobPages, p + 1))}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 px-2.5 py-1 hover:border-slate-700 hover:text-white disabled:opacity-40 transition-colors"
                          >
                            Next <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          )}

          {/* ── CONTRACTS VIEW ── */}
          {currentView === "contracts" && (
            <div className="rounded-xl border border-slate-900 bg-slate-900/20 p-6 space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-3 pb-4 border-b border-slate-900">
                <div>
                  <h3 className="text-base font-bold text-white">Repository Files</h3>
                  <span className="text-xs text-slate-400">{documents.length} Agreements</span>
                </div>
                <div className="flex items-center gap-2">
                  <label htmlFor="contract-search-input" className="sr-only">Search contracts</label>
                  <input
                    id="contract-search-input"
                    type="text"
                    value={docSearch}
                    onChange={(e) => setDocSearch(e.target.value)}
                    placeholder="Filter contracts..."
                    className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:border-indigo-500 focus:outline-none w-52"
                  />
                </div>
              </div>
              {apiLoading ? (
                <div className="space-y-3">
                  {Array.from({ length: 3 }).map((_, i) => <DocumentRowSkeleton key={i} />)}
                </div>
              ) : documents.length === 0 ? (
                <div className="text-center py-12 text-slate-500 text-sm">No contracts ingested yet.</div>
              ) : (
                documents
                  .filter((doc) => !docSearch.trim() || doc.name.toLowerCase().includes(docSearch.trim().toLowerCase()))
                  .map((doc) => (
                  <div key={doc.id} className="flex justify-between items-center p-4 border border-slate-900 rounded-xl bg-slate-950/20 hover:border-slate-800 transition-all">
                    <div className="flex items-center gap-4">
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-950/50 border border-indigo-900/30 text-indigo-400">
                        <FileText className="h-5 w-5" />
                      </div>
                      <div>
                        <h4 className="font-semibold text-slate-200 text-sm">{doc.name}</h4>
                        <p className="text-[10px] text-slate-500">
                          {formatBytes(doc.size_bytes)} · {doc.file_type} · {formatDate(doc.created_at)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <StatusBadge status={doc.status} />
                      <button
                        type="button"
                        aria-label={`Inspect parsed text of ${doc.name}`}
                        onClick={() => handleInspectDocument(doc.id)}
                        className="p-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-indigo-300 hover:border-indigo-800/60 transition-colors"
                        title="Inspect parsed text & tables"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          aria-label={`Delete ${doc.name}`}
                          onClick={() => requestDeleteDocument(doc.id, doc.name)}
                          className="p-1.5 rounded-lg border border-slate-800 text-slate-500 hover:text-rose-400 hover:border-rose-900/50 transition-colors"
                          title="Delete unreferenced document (Admin only)"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* ── FRAMEWORKS VIEW ── */}
          {currentView === "frameworks" && (
            <div className="space-y-5">
              {apiLoading ? (
                <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-indigo-400" /></div>
              ) : frameworks.length === 0 ? (
                <div className="text-center py-12 text-slate-500 text-sm rounded-xl border border-slate-900 bg-slate-900/20">No frameworks registered.</div>
              ) : (
                frameworks.map((fw) => (
                  <div key={fw.id} className="rounded-xl border border-slate-900 bg-slate-900/20 p-6 space-y-4">
                    <div className="pb-3 border-b border-slate-900 flex justify-between items-center">
                      <div>
                        <h3 className="text-base font-bold text-white">{fw.name}</h3>
                        <p className="text-xs text-slate-400 mt-0.5">{fw.description}</p>
                      </div>
                      <span className="text-[10px] font-mono font-bold bg-indigo-950/50 text-indigo-400 border border-indigo-900/30 rounded-full px-3 py-1">
                        {fw.rules.length} Rules
                      </span>
                    </div>
                    {fw.rules.map((rule) => (
                      <div key={rule.rule_id} className="p-4 border border-slate-900 bg-slate-950/40 rounded-lg">
                        <div className="flex justify-between items-center mb-1">
                          <span className="font-mono text-xs font-bold text-indigo-400">{rule.rule_id}</span>
                          <span className="text-xs font-semibold text-slate-200">{rule.title}</span>
                        </div>
                        <p className="text-xs text-slate-400 pl-4 border-l border-slate-800 italic">{rule.description}</p>
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          )}

          {/* ── RAGAS VIEW ── */}
          {currentView === "ragas" && (
            <div className="space-y-8">
              <div className="rounded-xl border border-slate-900 bg-slate-900/20 p-6 space-y-6">
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <BarChart3 className="h-5 w-5 text-indigo-400" /> Ragas Evaluation Averages
                </h3>
                <div className="grid gap-6 sm:grid-cols-3">
                  {[
                    { label: "Faithfulness", val: ragasMetrics.faithfulness, textClass: "text-emerald-400", barClass: "bg-emerald-500" },
                    { label: "Answer Relevance", val: ragasMetrics.answerRelevance, textClass: "text-indigo-400", barClass: "bg-indigo-500" },
                    { label: "Context Recall", val: ragasMetrics.contextRecall, textClass: "text-amber-400", barClass: "bg-amber-500" },
                  ].map(({ label, val, textClass, barClass }) => (
                    <div key={label} className="p-4 border border-slate-900 rounded-lg bg-slate-950/20 text-center">
                      <p className="text-xs text-slate-400">{label}</p>
                      <h4 className={`text-2xl font-bold ${textClass} mt-1`}>
                        {val != null ? `${val}%` : "—"}
                      </h4>
                      <div className="h-1 w-full bg-slate-900 rounded-full overflow-hidden mt-3">
                        <div className={`h-full ${barClass}`} style={{ width: val ? `${val}%` : "0%" }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-900 bg-slate-900/20 p-6">
                <h3 className="text-sm font-bold text-white flex items-center gap-2 pb-3 border-b border-slate-900 mb-4">
                  <TrendingUp className="h-4 w-4 text-emerald-400" /> Compliance Score Trend
                </h3>
                {trendSeries.length === 0 ? (
                  <p className="text-slate-500 text-sm text-center py-6">Complete audits to visualize compliance score history.</p>
                ) : (() => {
                  const width = 640;
                  const height = 140;
                  const padX = 28;
                  const padY = 18;
                  const points = trendSeries.map((j, idx) => {
                    const x = trendSeries.length === 1 ? width / 2 : padX + (idx * (width - padX * 2)) / (trendSeries.length - 1);
                    const scoreVal = Math.max(0, Math.min(100, j.score ?? 0));
                    const y = height - padY - (scoreVal / 100) * (height - padY * 2);
                    return { x, y, job: j, scoreVal };
                  });
                  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
                  return (
                    <div className="space-y-3">
                      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-36 overflow-visible">
                        <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke="#1e293b" strokeDasharray="4 4" />
                        <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke="#1e293b" />
                        {points.length > 1 && (
                          <polyline fill="none" stroke="#6366f1" strokeWidth="2.5" points={polyline} />
                        )}
                        {points.map((p) => (
                          <g key={p.job.id}>
                            <circle cx={p.x} cy={p.y} r="5" fill="#10b981" stroke="#020617" strokeWidth="2" />
                            <text x={p.x} y={Math.max(12, p.y - 10)} textAnchor="middle" fill="#cbd5e1" fontSize="10" fontWeight="bold">
                              {p.scoreVal.toFixed(0)}%
                            </text>
                            <text x={p.x} y={height - 2} textAnchor="middle" fill="#64748b" fontSize="9">
                              #{p.job.id}
                            </text>
                          </g>
                        ))}
                      </svg>
                    </div>
                  );
                })()}
              </div>

              <div className="rounded-xl border border-slate-900 bg-slate-900/20 p-6">
                <h3 className="text-sm font-bold text-white flex items-center gap-2 pb-3 border-b border-slate-900 mb-4">
                  <Activity className="h-4 w-4 text-indigo-400" /> Per-Job Ragas Breakdown
                </h3>
                {ragasMetrics.evaluatedJobs.length === 0 ? (
                  <p className="text-slate-500 text-sm text-center py-8">No evaluated jobs yet.</p>
                ) : (
                  <div className="space-y-3">
                    {ragasMetrics.evaluatedJobs.map((job) => (
                      <div key={job.id} className="flex items-center justify-between p-3 border border-slate-900 rounded-lg text-xs">
                        <span className="text-slate-400 font-mono">Job #{job.id}</span>
                        <div className="flex gap-4 text-slate-300">
                          <span>F: <b>{Math.round((job.eval_result?.faithfulness || 0) * 100)}%</b></span>
                          <span>R: <b>{Math.round((job.eval_result?.answer_relevance || 0) * 100)}%</b></span>
                          <span>C: <b>{Math.round((job.eval_result?.context_recall || 0) * 100)}%</b></span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Confirmation Modal */}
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

      {/* Parsed Document Manifest Viewer Modal */}
      {(inspectLoading || inspectDoc) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="manifest-viewer-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={closeInspectModal}
        >
          <div
            ref={inspectDialogRef}
            tabIndex={-1}
            className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl overflow-hidden focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
              <div>
                <h3 id="manifest-viewer-title" className="text-sm font-bold text-white flex items-center gap-2">
                  <FileText className="h-4 w-4 text-indigo-400" />
                  {inspectDoc ? inspectDoc.name : "Loading document manifest..."}
                </h3>
                {inspectDoc && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {inspectDoc.parsing_result?.pages?.length ?? 0} parsed page(s) · {inspectDoc.file_type} · {formatBytes(inspectDoc.size_bytes)}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Close document preview"
                onClick={closeInspectModal}
                className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:text-white transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {inspectLoading ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
                </div>
              ) : !inspectDoc?.parsing_result?.pages?.length ? (
                <p className="text-sm text-slate-500 text-center py-12">
                  No extracted page layout recorded for this contract yet.
                </p>
              ) : (
                inspectDoc.parsing_result.pages.map((pg) => (
                  <div key={pg.page_number} className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-3">
                    <span className="inline-block rounded bg-indigo-950/60 px-2 py-0.5 font-mono text-[10px] font-bold text-indigo-300 border border-indigo-900/40">
                      Page {pg.page_number}
                    </span>
                    <pre className="whitespace-pre-wrap font-sans text-xs text-slate-300 leading-relaxed">
                      {pg.text}
                    </pre>
                    {pg.tables && pg.tables.length > 0 && (
                      <div className="border-t border-slate-800 pt-3 space-y-2">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Extracted Tables</p>
                        {pg.tables.map((t, idx) => (
                          <pre key={idx} className="overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-emerald-300 border border-slate-800">
                            {t.markdown || ""}
                          </pre>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
