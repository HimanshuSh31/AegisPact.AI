"use client";

import React from "react";
import Link from "next/link";
import { Loader2, Plus } from "lucide-react";
import type { Framework } from "@/lib/api";

interface FrameworksViewProps {
  frameworks: Framework[];
  apiLoading: boolean;
}

export function FrameworksView({ frameworks, apiLoading }: FrameworksViewProps) {
  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <Link
          href="/frameworks-builder"
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-800/50 bg-indigo-950/30 px-3 py-1.5 text-xs font-semibold text-indigo-300 hover:bg-indigo-900/40 transition-colors"
        >
          <Plus className="h-3.5 w-3.5" /> Manage Policies
        </Link>
      </div>
      {apiLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
        </div>
      ) : frameworks.length === 0 ? (
        <div className="text-center py-12 text-slate-500 text-sm rounded-xl border border-slate-900 bg-slate-900/20">
          No frameworks registered.
        </div>
      ) : (
        frameworks.map((fw) => (
          <div key={fw.id} className="rounded-xl border border-slate-900 bg-slate-900/20 p-6 space-y-4">
            <div className="pb-3 border-b border-slate-900 flex flex-wrap justify-between items-center gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-white">{fw.name}</h3>
                  {fw.organization_id == null && (
                    <span className="rounded-full border border-indigo-800/50 bg-indigo-950/50 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                      Starter Template
                    </span>
                  )}
                </div>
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
  );
}
