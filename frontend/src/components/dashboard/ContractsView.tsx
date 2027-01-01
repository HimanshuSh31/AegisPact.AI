"use client";

import React from "react";
import { Eye, FileText, Trash2 } from "lucide-react";
import { parseUtcDate, type Document } from "@/lib/api";
import { DocumentRowSkeleton } from "@/lib/skeletons";
import { StatusBadge } from "./AuditQueueTable";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string): string {
  const dt = parseUtcDate(iso);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface ContractsViewProps {
  documents: Document[];
  apiLoading: boolean;
  docSearch: string;
  onDocSearchChange: (val: string) => void;
  isAdmin: boolean;
  onInspectDocument: (docId: number) => void;
  onRequestDeleteDocument: (docId: number, docName: string) => void;
}

export function ContractsView({
  documents,
  apiLoading,
  docSearch,
  onDocSearchChange,
  isAdmin,
  onInspectDocument,
  onRequestDeleteDocument,
}: ContractsViewProps) {
  return (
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
            onChange={(e) => onDocSearchChange(e.target.value)}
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
            <div
              key={doc.id}
              className="flex justify-between items-center p-4 border border-slate-900 rounded-xl bg-slate-950/20 hover:border-slate-800 transition-all"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-950/50 border border-indigo-900/30 text-indigo-400 shrink-0">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h4 className="font-semibold text-slate-200 text-sm truncate">{doc.name}</h4>
                  <p className="text-[10px] text-slate-500">
                    {formatBytes(doc.size_bytes)} · {doc.file_type} · {formatDate(doc.created_at)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <StatusBadge status={doc.status} />
                <button
                  type="button"
                  aria-label={`Inspect parsed text of ${doc.name}`}
                  onClick={() => onInspectDocument(doc.id)}
                  className="p-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-indigo-300 hover:border-indigo-800/60 transition-colors"
                  title="Inspect parsed text & tables"
                >
                  <Eye className="h-4 w-4" />
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    aria-label={`Delete ${doc.name}`}
                    onClick={() => onRequestDeleteDocument(doc.id, doc.name)}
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
  );
}
