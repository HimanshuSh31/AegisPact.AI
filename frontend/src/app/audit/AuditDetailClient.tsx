"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import {
  Shield, CheckCircle2, XCircle, AlertTriangle,
  MinusCircle, BarChart3, FileText, Clock, Loader2,
  BookOpen, ChevronDown, ChevronUp, Eye, History, X,
  Cpu, ChevronLeft, ChevronRight, Sparkles
} from "lucide-react";
import {
  auditsApi, documentsApi, frameworksApi, parseUtcDate,
  type AuditJob, type AuditFinding, type Document, type Framework,
  type OverrideHistoryEntry, type DocumentPageLayout
} from "@/lib/api";
import { SubpageHeader } from "@/components/SubpageHeader";
import { useAuth } from "@/lib/auth";
import { AuditHeaderSkeleton, FindingCardSkeleton } from "@/lib/skeletons";
import { useToast } from "@/lib/toast";
import { useDialogFocus } from "@/lib/useDialogFocus";

const VERDICT: Record<string, { label: string; icon: React.ReactNode; pill: string; bar: string; text: string }> = {
  COMPLIANT: {
    label: "Compliant",
    icon: <CheckCircle2 className="h-4 w-4" />,
    pill: "bg-emerald-950/50 text-emerald-400 border-emerald-900/40",
    bar: "bg-emerald-500",
    text: "text-emerald-400",
  },
  NON_COMPLIANT: {
    label: "Non-Compliant",
    icon: <XCircle className="h-4 w-4" />,
    pill: "bg-rose-950/50 text-rose-400 border-rose-900/40",
    bar: "bg-rose-500",
    text: "text-rose-400",
  },
  WARNING: {
    label: "Warning",
    icon: <AlertTriangle className="h-4 w-4" />,
    pill: "bg-amber-950/50 text-amber-400 border-amber-900/40",
    bar: "bg-amber-500",
    text: "text-amber-400",
  },
  NEEDS_REVIEW: {
    label: "Needs Review",
    icon: <AlertTriangle className="h-4 w-4" />,
    pill: "bg-amber-950/50 text-amber-400 border-amber-900/40",
    bar: "bg-amber-500",
    text: "text-amber-400",
  },
  NOT_APPLICABLE: {
    label: "N/A",
    icon: <MinusCircle className="h-4 w-4" />,
    pill: "bg-slate-900 text-slate-400 border-slate-800",
    bar: "bg-slate-600",
    text: "text-slate-400",
  },
};

function matchesClause(text: string, clause: string | null): boolean {
  if (!clause || !clause.trim() || !text.trim()) return false;
  const tLower = text.trim().toLowerCase();
  const cLower = clause.trim().toLowerCase();
  if (tLower.includes(cLower) || (tLower.length >= 4 && cLower.includes(tLower))) return true;
  const words = cLower.split(/\s+/).filter((w) => w.length > 4).slice(0, 5);
  return words.length > 0 && words.filter((w) => tLower.includes(w)).length >= Math.min(2, words.length);
}

function renderHighlightedText(fullText: string, clause: string | null): React.ReactNode {
  if (!clause || !clause.trim()) return fullText;
  const snippet = clause.trim();
  const idx = fullText.toLowerCase().indexOf(snippet.toLowerCase());
  if (idx === -1) {
    const words = snippet.split(/\s+/).filter((w) => w.length > 4).slice(0, 4);
    if (words.length === 0) return fullText;
    const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const regex = new RegExp(`(${escaped.join("|")})`, "gi");
    const parts = fullText.split(regex);
    return parts.map((part, i) =>
      i % 2 === 1 ? (
        <mark key={i} className="bg-amber-500/30 text-amber-100 px-0.5 rounded">
          {part}
        </mark>
      ) : (
        <React.Fragment key={i}>{part}</React.Fragment>
      )
    );
  }
  const before = fullText.slice(0, idx);
  const match = fullText.slice(idx, idx + snippet.length);
  const after = fullText.slice(idx + snippet.length);
  return (
    <>
      {before}
      <mark className="bg-indigo-500/35 text-white px-1 py-0.5 rounded border border-indigo-400/50">
        {match}
      </mark>
      {after}
    </>
  );
}

function FindingCard({
  finding,
  canOverride,
  onOverride,
  onInspectPage,
}: {
  finding: AuditFinding;
  canOverride: boolean;
  onOverride: (f: AuditFinding) => void;
  onInspectPage: (pageNumber: number, clauseText: string | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const v = VERDICT[finding.verdict] ?? VERDICT.NOT_APPLICABLE;

  return (
    <div className="rounded-xl border border-slate-900 bg-slate-900/20 overflow-hidden transition-all hover:border-slate-800">
      <button
        type="button"
        className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left hover:bg-slate-900/30 transition-colors"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold shrink-0 ${v.pill}`}>
            {v.icon}{v.label}
          </span>
          <span className="font-mono text-[11px] font-bold text-indigo-400 shrink-0 hidden sm:block">
            {finding.rule_id}
          </span>
          <span className="text-sm font-semibold text-slate-200 truncate">{finding.rule_title}</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {finding.page_number != null && (
            <span className="text-[10px] text-slate-500 hidden md:block">Page {finding.page_number}</span>
          )}
          {expanded
            ? <ChevronUp className="h-4 w-4 text-slate-500" />
            : <ChevronDown className="h-4 w-4 text-slate-500" />
          }
        </div>
      </button>

      {expanded && (
        <div className="px-5 pb-5 space-y-4 border-t border-slate-900/60 pt-4">
          {finding.clause_text && (
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  Cited Contract Clause
                </p>
                {finding.page_number != null && (
                  <button
                    type="button"
                    onClick={() => onInspectPage(finding.page_number!, finding.clause_text)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 transition-colors"
                  >
                    <Eye className="h-3 w-3" /> Highlight on Page {finding.page_number}
                  </button>
                )}
              </div>
              <blockquote className="border-l-2 border-indigo-600/50 bg-indigo-950/10 rounded-r-lg px-4 py-3 text-sm text-slate-300 italic leading-relaxed">
                &ldquo;{finding.clause_text}&rdquo;
              </blockquote>
            </div>
          )}
          <div>
            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
              AI Compliance Reasoning
            </p>
            <p className="text-sm text-slate-300 leading-relaxed">{finding.explanation}</p>
          </div>

          {finding.remediation && (
            <div className="rounded-lg bg-indigo-950/20 border border-indigo-900/40 p-4 text-xs text-indigo-200 leading-relaxed space-y-1">
              <p className="font-bold text-indigo-300 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" /> Suggested Redline / Remediation
              </p>
              <p className="text-slate-300">{finding.remediation}</p>
            </div>
          )}

          {finding.is_overridden && (
            <div className="rounded-lg bg-orange-950/20 border border-orange-900/30 p-4 text-xs text-orange-300 leading-relaxed">
              <span className="font-bold">Human Auditor Override Applied:</span> Verdict manually updated to <b>{finding.overridden_status}</b>.
              {finding.overridden_explanation && (
                <p className="mt-1 text-slate-400 font-sans italic">&ldquo;Justification: {finding.overridden_explanation}&rdquo;</p>
              )}
            </div>
          )}

          {canOverride && (
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => onOverride(finding)}
                className="text-xs font-bold text-orange-400 hover:text-orange-300 transition-colors flex items-center gap-1 border border-orange-900/30 rounded-lg px-2.5 py-1 bg-orange-950/10"
              >
                Override Verdict
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ScoreRing({ score }: { score: number }) {
  const r = 40;
  const circ = 2 * Math.PI * r;
  const dash = (score / 100) * circ;
  const color = score >= 80 ? "#10b981" : score >= 50 ? "#f59e0b" : "#ef4444";

  return (
    <div className="relative flex items-center justify-center">
      <svg width="100" height="100" className="-rotate-90">
        <circle cx="50" cy="50" r={r} stroke="#1e293b" strokeWidth="8" fill="none" />
        <circle
          cx="50" cy="50" r={r}
          stroke={color} strokeWidth="8" fill="none"
          strokeDasharray={`${dash} ${circ}`}
          strokeLinecap="round"
          style={{ transition: "stroke-dasharray 1s ease" }}
        />
      </svg>
      <div className="absolute text-center">
        <p className="text-xl font-bold text-white">{score.toFixed(0)}%</p>
        <p className="text-[9px] text-slate-400 font-semibold uppercase tracking-wider">Score</p>
      </div>
    </div>
  );
}

function RagasBar({ label, value }: { label: string; value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div>
      <div className="flex justify-between text-xs mb-1.5">
        <span className="text-slate-400">{label}</span>
        <span className="font-bold text-white">{pct}%</span>
      </div>
      <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-indigo-500 to-violet-500 rounded-full transition-all duration-700"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export default function AuditDetailClient() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { error: toastError, success: toastSuccess } = useToast();

  const rawId = searchParams.get("id");
  const jobId = rawId ? Number(rawId) : NaN;
  const isValidJobId = Number.isInteger(jobId) && jobId > 0;

  const [job, setJob] = useState<AuditJob | null>(null);
  const [findings, setFindings] = useState<AuditFinding[]>([]);
  const [overrideHistory, setOverrideHistory] = useState<OverrideHistoryEntry[]>([]);
  const [document, setDocument] = useState<Document | null>(null);
  const [framework, setFramework] = useState<Framework | null>(null);
  const [loading, setLoading] = useState(true);

  const [filter, setFilter] = useState<"ALL" | "COMPLIANT" | "NON_COMPLIANT" | "WARNING" | "NOT_APPLICABLE">("ALL");

  const [activeOverrideFinding, setActiveOverrideFinding] = useState<AuditFinding | null>(null);
  const [overrideVerdict, setOverrideVerdict] = useState<string>("COMPLIANT");
  const [overrideExplanation, setOverrideExplanation] = useState<string>("");
  const [savingOverride, setSavingOverride] = useState<boolean>(false);
  const [downloadingPDF, setDownloadingPDF] = useState<boolean>(false);

  const [pagePreview, setPagePreview] = useState<{ data: DocumentPageLayout; highlightClause: string | null } | null>(null);
  const [previewTab, setPreviewTab] = useState<"text" | "layout">("text");
  const [loadingPagePreview, setLoadingPagePreview] = useState(false);
  const pagePreviewReqRef = useRef(0);
  const overrideDialogRef = useRef<HTMLDivElement>(null);
  const pagePreviewDialogRef = useRef<HTMLDivElement>(null);

  useDialogFocus(Boolean(activeOverrideFinding), overrideDialogRef);
  useDialogFocus(Boolean(loadingPagePreview || pagePreview), pagePreviewDialogRef);

  const closePagePreview = useCallback(() => {
    pagePreviewReqRef.current += 1;
    setLoadingPagePreview(false);
    setPagePreview(null);
  }, []);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) router.push("/login");
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!activeOverrideFinding && !pagePreview && !loadingPagePreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (activeOverrideFinding && !savingOverride) {
          setActiveOverrideFinding(null);
          setOverrideExplanation("");
        } else if (pagePreview || loadingPagePreview) {
          closePagePreview();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeOverrideFinding, savingOverride, pagePreview, loadingPagePreview, closePagePreview]);

  const load = useCallback(async () => {
    if (!isAuthenticated) return;
    if (!isValidJobId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [j, f, hist] = await Promise.all([
        auditsApi.get(jobId),
        auditsApi.findings(jobId),
        auditsApi.overrideHistory(jobId).catch(() => [] as OverrideHistoryEntry[]),
      ]);
      setJob(j);
      setFindings(f);
      setOverrideHistory(hist);

      const [doc, fw] = await Promise.all([
        documentsApi.get(j.document_id).catch(() => null),
        frameworksApi
          .listAll()
          .then((list) => list.find((x) => x.id === j.framework_id) ?? null)
          .catch(() => null),
      ]);
      setDocument(doc);
      setFramework(fw ?? null);
    } catch (e: any) {
      toastError("Failed to load audit", e?.message || "Please try again.");
    } finally {
      setLoading(false);
    }
  }, [jobId, isValidJobId, isAuthenticated, toastError]);

  useEffect(() => { load(); }, [load]);

  const handleInspectPage = async (pageNumber: number, clauseText: string | null) => {
    if (!job) return;
    const reqId = ++pagePreviewReqRef.current;
    setLoadingPagePreview(true);
    try {
      const layout = await documentsApi.pageLayout(job.document_id, pageNumber);
      if (pagePreviewReqRef.current !== reqId) return;
      setPagePreview({ data: layout, highlightClause: clauseText });
      setPreviewTab("text");
    } catch (e: any) {
      if (pagePreviewReqRef.current !== reqId) return;
      toastError("Page Preview Unavailable", e?.message || "Could not load document page layout.");
    } finally {
      if (pagePreviewReqRef.current === reqId) {
        setLoadingPagePreview(false);
      }
    }
  };

  const handleDownloadPDF = async () => {
    setDownloadingPDF(true);
    try {
      await auditsApi.downloadPdf(jobId);
      toastSuccess("Report Downloaded", "PDF compliance scorecard report downloaded successfully.");
    } catch (e: any) {
      toastError("Download Failed", e?.message || "Check server connectivity.");
    } finally {
      setDownloadingPDF(false);
    }
  };

  const handleSaveOverride = async () => {
    if (!activeOverrideFinding) return;
    if (!overrideExplanation.trim()) {
      toastError("Justification Required", "Please provide audit override justification.");
      return;
    }
    setSavingOverride(true);
    try {
      await auditsApi.overrideFinding(
        jobId,
        activeOverrideFinding.id,
        overrideVerdict,
        overrideExplanation
      );
      toastSuccess("Verdict Overridden", "Finding verdict updated successfully.");
      setActiveOverrideFinding(null);
      setOverrideExplanation("");
      await load();
    } catch (e: any) {
      toastError("Override Failed", e?.message || "Verify permissions.");
    } finally {
      setSavingOverride(false);
    }
  };

  const canOverride = Boolean(user && (user.is_admin || user.role !== "VIEWER") && job?.status === "COMPLETED");
  const filtered = findings.filter(f => filter === "ALL" || f.verdict === filter);

  const counts = {
    COMPLIANT: findings.filter(f => f.verdict === "COMPLIANT").length,
    NON_COMPLIANT: findings.filter(f => f.verdict === "NON_COMPLIANT").length,
    WARNING: findings.filter(f => f.verdict === "WARNING").length,
    NOT_APPLICABLE: findings.filter(f => f.verdict === "NOT_APPLICABLE").length,
  };

  if (authLoading || !isAuthenticated) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <SubpageHeader
        title={isValidJobId ? `Audit Job #${jobId}` : "Audit Scorecard"}
        icon={<Shield className="h-4 w-4 text-indigo-400" />}
        onDemoReset={load}
        rightContent={
          <div className="flex items-center gap-2">
            {job && (
              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                job.status === "COMPLETED"
                  ? "border-emerald-900/40 bg-emerald-950/40 text-emerald-400"
                  : job.status === "FAILED"
                    ? "border-rose-900/40 bg-rose-950/40 text-rose-400"
                    : "border-amber-900/30 bg-amber-950/30 text-amber-400"
              }`}>
                {job.status}
              </span>
            )}
            {job && job.status === "COMPLETED" && (
              <button
                type="button"
                onClick={handleDownloadPDF}
                disabled={downloadingPDF}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 text-white px-3 py-1.5 text-xs font-bold transition-colors shadow-lg"
              >
                {downloadingPDF ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                Download PDF
              </button>
            )}
          </div>
        }
      />

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {loading ? (
          <AuditHeaderSkeleton />
        ) : !isValidJobId ? (
          <div className="text-center py-16 rounded-xl border border-slate-900 bg-slate-900/20 space-y-3">
            <AlertTriangle className="h-10 w-10 text-amber-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-200">Invalid or missing audit job ID</p>
            <Link href="/" className="inline-block text-xs font-semibold text-indigo-400 hover:text-indigo-300">
              Return to Dashboard
            </Link>
          </div>
        ) : job ? (
          <div className="space-y-4">
            {job.status === "FAILED" && job.error_message && (
              <div className="rounded-xl border border-rose-900/50 bg-rose-950/30 px-5 py-4 flex items-start gap-3 text-sm text-rose-300">
                <XCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-rose-200">Audit Job Failed</p>
                  <p className="text-xs text-rose-300/90 mt-1 font-mono">{job.error_message}</p>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-900 bg-slate-900/20 p-6">
              <div className="flex flex-col sm:flex-row sm:items-start gap-6">
                {job.status === "COMPLETED" && job.score != null && (
                  <div className="shrink-0">
                    <ScoreRing score={job.score} />
                  </div>
                )}

                <div className="flex-1 space-y-4">
                  <div>
                    <h1 className="text-lg font-bold text-white">
                      {document?.name ?? `Document #${job.document_id}`}
                    </h1>
                    <p className="text-sm text-slate-400 mt-0.5 flex items-center gap-2">
                      <BookOpen className="h-3.5 w-3.5" />
                      {framework?.name ?? `Framework #${job.framework_id}`}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      { label: "Compliant", val: counts.COMPLIANT, color: "text-emerald-400" },
                      { label: "Non-Compliant", val: counts.NON_COMPLIANT, color: "text-rose-400" },
                      { label: "Warning", val: counts.WARNING, color: "text-amber-400" },
                      { label: "N/A", val: counts.NOT_APPLICABLE, color: "text-slate-400" },
                    ].map(({ label, val, color }) => (
                      <div key={label} className="rounded-lg border border-slate-900 bg-slate-950/40 px-3 py-2.5 text-center">
                        <p className={`text-xl font-bold ${color}`}>{val}</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">{label}</p>
                      </div>
                    ))}
                  </div>

                  {job.telemetry && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950/60 px-2 py-0.5">
                        <Cpu className="h-3 w-3 text-indigo-400" />
                        {job.telemetry.provider || "llm"} / {job.telemetry.model || "default"}
                      </span>
                      {job.telemetry.total_tokens != null && (
                        <span className="rounded-md border border-slate-800 bg-slate-950/60 px-2 py-0.5 font-mono">
                          {job.telemetry.total_tokens} tokens
                        </span>
                      )}
                      {job.telemetry.total_llm_ms != null && (
                        <span className="rounded-md border border-slate-800 bg-slate-950/60 px-2 py-0.5 font-mono">
                          {(job.telemetry.total_llm_ms / 1000).toFixed(2)}s LLM
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {job.eval_result && (
                  <div className="shrink-0 w-full sm:w-56 space-y-3 p-4 rounded-lg border border-slate-900 bg-slate-950/20">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                        <BarChart3 className="h-3 w-3" /> Ragas Quality
                      </p>
                      {job.eval_result.eval_mode && (
                        <span className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[9px] font-mono text-indigo-300">
                          {job.eval_result.eval_mode}
                        </span>
                      )}
                    </div>
                    <RagasBar label="Faithfulness" value={job.eval_result.faithfulness ?? 0} />
                    <RagasBar label="Answer Relevance" value={job.eval_result.answer_relevance ?? 0} />
                    <RagasBar label="Context Recall" value={job.eval_result.context_recall ?? 0} />
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mr-2">Filter:</p>
          {(["ALL", "NON_COMPLIANT", "WARNING", "COMPLIANT", "NOT_APPLICABLE"] as const).map((f) => (
            <button
              type="button"
              key={f}
              onClick={() => setFilter(f)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
                filter === f
                  ? "border-indigo-600 bg-indigo-950/40 text-indigo-300"
                  : "border-slate-800 text-slate-400 hover:border-slate-700 hover:text-white"
              }`}
            >
              {f === "ALL" ? `All (${findings.length})` : f === "NOT_APPLICABLE" ? "N/A" : f.replace("_", " ")}
              {f !== "ALL" && ` (${counts[f] ?? 0})`}
            </button>
          ))}
        </div>

        <section className="space-y-3">
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => <FindingCardSkeleton key={i} />)
          ) : filtered.length === 0 ? (
            <div className="text-center py-16 rounded-xl border border-slate-900 bg-slate-900/20">
              <FileText className="h-10 w-10 text-slate-700 mx-auto mb-3" />
              <p className="text-slate-500 text-sm">
                {findings.length === 0
                  ? "No findings yet — audit may still be running."
                  : `No findings matching "${filter}"`}
              </p>
            </div>
          ) : (
            filtered.map((f) => (
              <FindingCard
                key={f.id}
                finding={f}
                canOverride={Boolean(canOverride)}
                onInspectPage={handleInspectPage}
                onOverride={(item) => {
                  setActiveOverrideFinding(item);
                  setOverrideVerdict(item.verdict);
                  setOverrideExplanation(item.overridden_explanation ?? "");
                }}
              />
            ))
          )}
        </section>

        {overrideHistory.length > 0 && (
          <section className="rounded-xl border border-slate-900 bg-slate-900/20 p-5 space-y-3">
            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
              <History className="h-3.5 w-3.5 text-orange-400" /> Override Audit Trail ({overrideHistory.length})
            </h2>
            <div className="space-y-2">
              {overrideHistory.map((entry) => (
                <div key={entry.id} className="rounded-lg border border-slate-900 bg-slate-950/40 px-4 py-3 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-slate-300">{entry.actor_email}</span>
                    <span className="text-slate-500">{parseUtcDate(entry.created_at).toLocaleString()}</span>
                  </div>
                  <p className="text-slate-400">
                    Finding #{entry.finding_id}: <b>{entry.previous_status}</b> &rarr;{" "}
                    <b className="text-orange-300">{entry.new_status}</b>
                  </p>
                  <p className="text-slate-400 italic">&ldquo;{entry.new_explanation}&rdquo;</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {document && (
          <div className="rounded-xl border border-slate-900 bg-slate-900/20 p-5 flex items-center gap-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-950/50 border border-indigo-900/30 shrink-0">
              <FileText className="h-5 w-5 text-indigo-400" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-200 truncate">{document.name}</p>
              <p className="text-xs text-slate-500">
                {document.file_type} · {(document.size_bytes / 1024).toFixed(1)} KB ·{" "}
                <span className={document.status === "COMPLETED" ? "text-emerald-400" : "text-amber-400"}>
                  {document.status}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 shrink-0">
              <Clock className="h-3.5 w-3.5" />
              {job?.completed_at || job?.started_at ? parseUtcDate(job.completed_at || job.started_at).toLocaleDateString() : "—"}
            </div>
          </div>
        )}
      </div>

      {/* Override Modal */}
      {activeOverrideFinding && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="override-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => {
            if (!savingOverride) {
              setActiveOverrideFinding(null);
              setOverrideExplanation("");
            }
          }}
        >
          <div
            ref={overrideDialogRef}
            tabIndex={-1}
            className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-2xl space-y-4 focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="override-modal-title" className="text-base font-bold text-white flex items-center gap-2">
              <Shield className="h-5 w-5 text-orange-400" /> Human Override Justification
            </h3>
            <p className="text-xs text-slate-400 leading-snug">
              Modify the compliance verdict for rule <span className="font-mono text-orange-300 font-bold">{activeOverrideFinding.rule_id}</span>.
            </p>

            <div className="space-y-3">
              <div>
                <label htmlFor="override-verdict-select" className="block text-xs font-semibold text-slate-400 mb-1.5">New Verdict</label>
                <select
                  id="override-verdict-select"
                  value={overrideVerdict}
                  onChange={(e) => setOverrideVerdict(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                >
                  <option value="COMPLIANT">Compliant</option>
                  <option value="NON_COMPLIANT">Non-Compliant</option>
                  <option value="WARNING">Warning</option>
                  <option value="NOT_APPLICABLE">Not Applicable</option>
                </select>
              </div>

              <div>
                <label htmlFor="override-explanation-input" className="block text-xs font-semibold text-slate-400 mb-1.5">Auditor Reason / Justification</label>
                <textarea
                  id="override-explanation-input"
                  value={overrideExplanation}
                  onChange={(e) => setOverrideExplanation(e.target.value)}
                  placeholder="State the exception justification or redline revision..."
                  rows={4}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={savingOverride}
                onClick={() => {
                  setActiveOverrideFinding(null);
                  setOverrideExplanation("");
                }}
                className="rounded-lg border border-slate-800 px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-950 transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveOverride}
                disabled={savingOverride}
                className="flex items-center gap-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:bg-slate-800 text-white px-4 py-2 text-xs font-bold transition-all shadow-md"
              >
                {savingOverride && <Loader2 className="h-3 w-3 animate-spin" />}
                Save Override
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Clause & Bounding Box Viewer Modal */}
      {(loadingPagePreview || pagePreview) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="page-preview-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={closePagePreview}
        >
          <div
            ref={pagePreviewDialogRef}
            tabIndex={-1}
            className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl overflow-hidden focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-6 py-4">
              <div>
                <h3 id="page-preview-title" className="text-sm font-bold text-white flex items-center gap-2">
                  <Eye className="h-4 w-4 text-indigo-400" />
                  {pagePreview ? `${pagePreview.data.document_name} — Page ${pagePreview.data.page.page_number}` : "Loading page layout..."}
                </h3>
                {pagePreview && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Page {pagePreview.data.page.page_number} of {pagePreview.data.total_pages}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {pagePreview && (
                  <>
                    <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900/60 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPreviewTab("text")}
                        className={`rounded-md px-2 py-1 font-medium transition-colors ${
                          previewTab === "text" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                        }`}
                      >
                        Text &amp; Tables
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewTab("layout")}
                        className={`rounded-md px-2 py-1 font-medium transition-colors ${
                          previewTab === "layout" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                        }`}
                      >
                        Layout Map
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label="Previous page"
                      disabled={pagePreview.data.page.page_number <= 1 || loadingPagePreview}
                      onClick={() => handleInspectPage(pagePreview.data.page.page_number - 1, pagePreview.highlightClause)}
                      className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:text-white disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next page"
                      disabled={pagePreview.data.page.page_number >= pagePreview.data.total_pages || loadingPagePreview}
                      onClick={() => handleInspectPage(pagePreview.data.page.page_number + 1, pagePreview.highlightClause)}
                      className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:text-white disabled:opacity-40"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  aria-label="Close clause viewer"
                  onClick={closePagePreview}
                  className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:text-white transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {loadingPagePreview ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
                </div>
              ) : pagePreview && previewTab === "text" ? (
                <>
                  <pre className="whitespace-pre-wrap font-sans text-xs text-slate-300 leading-relaxed bg-slate-900/40 border border-slate-800 rounded-xl p-4">
                    {renderHighlightedText(pagePreview.data.page.text, pagePreview.highlightClause)}
                  </pre>
                  {pagePreview.data.page.tables && pagePreview.data.page.tables.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Extracted Tables</p>
                      {pagePreview.data.page.tables.map((tbl, idx) => (
                        <pre key={idx} className="overflow-x-auto rounded-xl bg-slate-900/60 border border-slate-800 p-3 font-mono text-[11px] text-emerald-300">
                          {tbl.markdown || ""}
                        </pre>
                      ))}
                    </div>
                  )}
                </>
              ) : pagePreview ? (() => {
                const pw = pagePreview.data.page.width || 612;
                const ph = pagePreview.data.page.height || 792;
                const elements = pagePreview.data.page.layout_elements || [];
                const tables = pagePreview.data.page.tables || [];
                return (
                  <div className="space-y-3">
                    <p className="text-[11px] text-slate-400">
                      Visual page coordinate map ({Math.round(pw)}x{Math.round(ph)} pt) — highlighted blocks indicate cited clause matches.
                    </p>
                    <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 flex justify-center">
                      <svg viewBox={`0 0 ${pw} ${ph}`} className="w-full max-w-md rounded-lg bg-slate-950 border border-slate-800 shadow-inner">
                        {elements.map((el) => {
                          const bbox = el.bbox && el.bbox.length === 4 ? el.bbox : [36, 40 + el.element_index * 24, pw - 36, 58 + el.element_index * 24];
                          const [x0, y0, x1, y1] = bbox;
                          const hit = matchesClause(el.text, pagePreview.highlightClause);
                          return (
                            <g key={el.element_index}>
                              <rect
                                x={x0}
                                y={y0}
                                width={Math.max(8, x1 - x0)}
                                height={Math.max(8, y1 - y0)}
                                rx="3"
                                fill={hit ? "rgba(99,102,241,0.35)" : el.type === "heading" ? "rgba(16,185,129,0.16)" : "rgba(51,65,85,0.35)"}
                                stroke={hit ? "#818cf8" : el.type === "heading" ? "#34d399" : "#475569"}
                                strokeWidth={hit ? "2" : "1"}
                              />
                              <title>{el.text}</title>
                            </g>
                          );
                        })}
                        {tables.map((t, idx) => {
                          const bbox = t.bbox && t.bbox.length === 4 ? t.bbox : [36, ph - 160, pw - 36, ph - 60];
                          const [x0, y0, x1, y1] = bbox;
                          return (
                            <rect
                              key={`tbl-${idx}`}
                              x={x0}
                              y={y0}
                              width={Math.max(12, x1 - x0)}
                              height={Math.max(12, y1 - y0)}
                              rx="4"
                              fill="rgba(245,158,11,0.18)"
                              stroke="#f59e0b"
                              strokeWidth="1.5"
                            />
                          );
                        })}
                      </svg>
                    </div>
                  </div>
                );
              })() : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
