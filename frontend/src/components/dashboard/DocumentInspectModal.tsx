"use client";

import React from "react";
import { FileText, Loader2, X } from "lucide-react";
import type { Document } from "@/lib/api";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface DocumentInspectModalProps {
  inspectLoading: boolean;
  inspectDoc: Document | null;
  dialogRef: React.RefObject<HTMLDivElement>;
  onClose: () => void;
}

export function DocumentInspectModal({
  inspectLoading,
  inspectDoc,
  dialogRef,
  onClose,
}: DocumentInspectModalProps) {
  if (!inspectLoading && !inspectDoc) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="manifest-viewer-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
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
            onClick={onClose}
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
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-block rounded bg-indigo-950/60 px-2 py-0.5 font-mono text-[10px] font-bold text-indigo-300 border border-indigo-900/40">
                    Page {pg.page_number}
                  </span>
                  {pg.layout_elements && pg.layout_elements.length > 0 && (
                    <span className="text-[10px] text-slate-500">
                      {pg.layout_elements.length} layout blocks
                    </span>
                  )}
                </div>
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
  );
}
