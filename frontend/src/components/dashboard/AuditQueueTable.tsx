"use client";

import React from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, ChevronLeft, ChevronRight, Clock, RotateCcw, Trash2 } from "lucide-react";
import type { AuditJob } from "@/lib/api";
import { TableRowSkeleton } from "@/lib/skeletons";

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    COMPLETED: "bg-emerald-950/50 text-emerald-400 border border-emerald-900/40",
    PENDING: "bg-amber-950/40 text-amber-400 border border-amber-900/30",
    PROCESSING: "bg-indigo-950/40 text-indigo-400 border border-indigo-900/30",
    FAILED: "bg-rose-950/40 text-rose-400 border border-rose-900/30",
  };
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold ${map[status] || map.PENDING}`}>
      {status}
    </span>
  );
}

interface AuditQueueTableProps {
  jobsCount: number;
  filteredCount: number;
  paginatedJobs: AuditJob[];
  apiLoading: boolean;
  jobSearch: string;
  onJobSearchChange: (value: string) => void;
  jobStatusFilter: "ALL" | "COMPLETED" | "PROCESSING" | "PENDING" | "FAILED";
  onJobStatusFilterChange: (value: "ALL" | "COMPLETED" | "PROCESSING" | "PENDING" | "FAILED") => void;
  safeJobPage: number;
  totalJobPages: number;
  onPageChange: (nextPage: number) => void;
  docNameMap: Map<number, string>;
  fwNameMap: Map<number, string>;
  canWrite: boolean;
  isAdmin: boolean;
  onInspectDocument: (docId: number) => void;
  onRetryAudit: (jobId: number) => void;
  onRequestDeleteAudit: (jobId: number) => void;
}

export function AuditQueueTable({
  jobsCount,
  filteredCount,
  paginatedJobs,
  apiLoading,
  jobSearch,
  onJobSearchChange,
  jobStatusFilter,
  onJobStatusFilterChange,
  safeJobPage,
  totalJobPages,
  onPageChange,
  docNameMap,
  fwNameMap,
  canWrite,
  isAdmin,
  onInspectDocument,
  onRetryAudit,
  onRequestDeleteAudit,
}: AuditQueueTableProps) {
  return (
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
            onChange={(e) => onJobSearchChange(e.target.value)}
            placeholder="Filter by contract or framework..."
            className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:border-indigo-500 focus:outline-none w-52"
          />
          <label htmlFor="audit-status-filter" className="sr-only">Filter by status</label>
          <select
            id="audit-status-filter"
            value={jobStatusFilter}
            onChange={(e) => onJobStatusFilterChange(e.target.value as any)}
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
          {jobsCount === 0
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
                        onClick={() => onInspectDocument(job.document_id)}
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
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            job.score >= 80
                              ? "bg-emerald-950/50 text-emerald-400 border border-emerald-900/40"
                              : "bg-amber-950/50 text-amber-400 border border-amber-900/40"
                          }`}
                        >
                          {job.score.toFixed(1)}%
                        </span>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-center">
                      <div className="inline-flex flex-col items-center gap-1">
                        <StatusBadge status={job.status} />
                        {job.status === "FAILED" && job.error_message && (
                          <span
                            title={job.error_message}
                            className="inline-flex items-center gap-1 max-w-[180px] truncate text-[10px] text-rose-400"
                          >
                            <AlertCircle className="h-3 w-3 shrink-0" />
                            {job.error_message}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        {canWrite && (job.status === "COMPLETED" || job.status === "FAILED") && (
                          <button
                            type="button"
                            aria-label={`Retry audit job ${job.id}`}
                            onClick={() => onRetryAudit(job.id)}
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
                            onClick={() => onRequestDeleteAudit(job.id)}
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
                Page {safeJobPage} of {totalJobPages} ({filteredCount} jobs)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeJobPage <= 1}
                  onClick={() => onPageChange(Math.max(1, safeJobPage - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-800 px-2.5 py-1 hover:border-slate-700 hover:text-white disabled:opacity-40 transition-colors"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={safeJobPage >= totalJobPages}
                  onClick={() => onPageChange(Math.min(totalJobPages, safeJobPage + 1))}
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
  );
}
