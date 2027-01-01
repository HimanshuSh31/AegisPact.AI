"use client";

import React from "react";
import { Activity, BarChart3, TrendingUp } from "lucide-react";
import type { AuditJob } from "@/lib/api";

interface RagasMonitorViewProps {
  ragasMetrics: {
    evaluatedJobs: AuditJob[];
    faithfulness: number | null;
    answerRelevance: number | null;
    contextRecall: number | null;
  };
  trendSeries: AuditJob[];
}

export function RagasMonitorView({ ragasMetrics, trendSeries }: RagasMonitorViewProps) {
  return (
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
                {points.length > 1 && <polyline fill="none" stroke="#6366f1" strokeWidth="2.5" points={polyline} />}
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
          <Activity className="h-4 w-4 text-indigo-400" /> Per-Job Ragas &amp; Telemetry Breakdown
        </h3>
        {ragasMetrics.evaluatedJobs.length === 0 ? (
          <p className="text-slate-500 text-sm text-center py-8">No evaluated jobs yet.</p>
        ) : (
          <div className="space-y-3">
            {ragasMetrics.evaluatedJobs.map((job) => (
              <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 p-3 border border-slate-900 rounded-lg text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-slate-300 font-mono">Job #{job.id}</span>
                  {job.eval_result?.eval_mode && (
                    <span className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] font-mono text-indigo-300">
                      {job.eval_result.eval_mode}
                    </span>
                  )}
                  {job.telemetry?.provider && (
                    <span className="text-[10px] text-slate-500">
                      {job.telemetry.provider}/{job.telemetry.model}
                    </span>
                  )}
                </div>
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
  );
}
