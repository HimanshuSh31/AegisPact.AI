"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Shield, Clock, Calendar, Trash2, Plus, Loader2,
  FileText, CheckCircle2, Play, Pause, BookOpen, AlertTriangle
} from "lucide-react";
import {
  schedulesApi, documentsApi, frameworksApi, parseUtcDate,
  type AuditSchedule, type Document, type Framework
} from "@/lib/api";
import { SubpageHeader } from "@/components/SubpageHeader";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";

export default function SchedulerPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { success: toastSuccess, error: toastError } = useToast();

  const [schedules, setSchedules] = useState<AuditSchedule[]>([]);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [frameworks, setFrameworks] = useState<Framework[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Form State
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [selectedFwId, setSelectedFwId] = useState<string>("");
  const [cronExpression, setCronExpression] = useState<string>("daily");
  const [creating, setCreating] = useState<boolean>(false);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) router.push("/login");
  }, [authLoading, isAuthenticated, router]);

  const loadData = useCallback(async () => {
    try {
      const [schedList, docList, fwList] = await Promise.all([
        schedulesApi.list(),
        documentsApi.listAll(),
        frameworksApi.listAll()
      ]);
      setSchedules(schedList);
      setDocuments(docList.filter((d) => d.status === "COMPLETED"));
      setFrameworks(fwList);
    } catch (e: any) {
      toastError("Load Failed", e?.message || "Failed to load scheduling parameters.");
    } finally {
      setLoading(false);
    }
  }, [toastError]);

  useEffect(() => {
    if (isAuthenticated) loadData();
  }, [isAuthenticated, loadData]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDocId || !selectedFwId) {
      toastError("Selection Required", "Please select both a contract and policy framework.");
      return;
    }
    setCreating(true);
    try {
      const cronStr = cronExpression === "hourly" ? "hourly" : cronExpression === "weekly" ? "weekly" : "daily";
      await schedulesApi.create({
        document_id: Number(selectedDocId),
        framework_id: Number(selectedFwId),
        cron_expression: cronStr
      });
      toastSuccess("Schedule Created", "Recurring audit schedule registered successfully.");
      
      // Reset Form & Reload
      setSelectedDocId("");
      setSelectedFwId("");
      setCronExpression("daily");
      await loadData();
    } catch (e: any) {
      toastError("Create Failed", e?.message || "Failed to schedule recurring audit.");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm("Are you sure you want to delete this recurring audit schedule?")) return;
    try {
      await schedulesApi.delete(id);
      toastSuccess("Schedule Deleted", "Schedule removed from background monitor.");
      await loadData();
    } catch (e: any) {
      toastError("Delete Failed", e?.message || "Failed to remove schedule.");
    }
  };

  const handleUpdateSchedule = async (
    id: number,
    patch: { is_active?: boolean; cron_expression?: string }
  ) => {
    try {
      const updated = await schedulesApi.update(id, patch);
      setSchedules((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      if (patch.is_active !== undefined) {
        toastSuccess(
          patch.is_active ? "Schedule Resumed" : "Schedule Paused",
          `Schedule #${id} is now ${patch.is_active ? "active" : "paused"}.`
        );
      } else {
        toastSuccess("Schedule Updated", `Frequency updated for schedule #${id}.`);
      }
    } catch (e: any) {
      toastError("Update Failed", e?.message || "Administrator privileges required.");
    }
  };

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
      </div>
    );
  }

  // Maps for display names
  const docMap = new Map(documents.map((d) => [d.id, d.name]));
  const fwMap = new Map(frameworks.map((f) => [f.id, f.name]));

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top nav */}
      <SubpageHeader
        title="Audit Cron Scheduler"
        icon={<Clock className="h-4 w-4 text-indigo-400" />}
        currentPath="/scheduler"
        onDemoReset={loadData}
      />

      {/* Main Container Split View */}
      <div className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 overflow-y-auto">
        
        {/* Left Side: Schedule Creator Form */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-slate-900 bg-slate-950/40 p-6 space-y-6">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Plus className="h-4 w-4 text-indigo-400" /> Schedule Recurring Audit
              </h2>
              <p className="text-xs text-slate-500 mt-1 leading-normal">
                Establish automated periodic compliance scans for contracts to catch version discrepancies or regressions.
              </p>
            </div>

            <form onSubmit={handleCreate} className="space-y-6">
              <div className="space-y-2">
                <label htmlFor="sched-doc-select" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Select Contract</label>
                <select
                  id="sched-doc-select"
                  value={selectedDocId}
                  onChange={(e) => setSelectedDocId(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-4 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                  required
                >
                  <option value="">— Select Document —</option>
                  {documents.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="sched-fw-select" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Select Policy Framework</label>
                <select
                  id="sched-fw-select"
                  value={selectedFwId}
                  onChange={(e) => setSelectedFwId(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-4 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                  required
                >
                  <option value="">— Select Framework —</option>
                  {frameworks.map((f) => (
                    <option key={f.id} value={f.id}>{f.name}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="sched-cron-select" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Audit Frequency</label>
                <select
                  id="sched-cron-select"
                  value={cronExpression}
                  onChange={(e) => setCronExpression(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-4 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="hourly">Hourly (Every 60 minutes)</option>
                  <option value="daily">Daily (At 12:00 AM UTC)</option>
                  <option value="weekly">Weekly (Sunday at 12:00 AM UTC)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={creating}
                className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 text-white py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-lg"
              >
                {creating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Establish Schedule
              </button>
            </form>
          </div>
        </div>

        {/* Right Side: Active Schedules list */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-xl border border-slate-900 bg-slate-950/40 p-6 space-y-4">
            <div>
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-indigo-400" /> Active Recurring Schedules
              </h3>
              <p className="text-[10px] text-slate-500 mt-1 leading-normal">
                Periodic audits currently monitored by the background cron executor.
              </p>
            </div>

            <div className="space-y-4 max-h-[500px] overflow-y-auto pr-1">
              {schedules.length === 0 ? (
                <div className="text-center py-12 text-slate-600 text-xs font-medium">
                  No active cron schedules registered.
                </div>
              ) : (
                schedules.map((s) => {
                  const docName = docMap.get(s.document_id) || `Contract #${s.document_id}`;
                  const fwName = fwMap.get(s.framework_id) || `Framework #${s.framework_id}`;
                  const nextRun = parseUtcDate(s.next_run_at).toLocaleString();
                  const isActive = s.is_active !== false;
                  
                  return (
                    <div key={s.id} className="rounded-lg border border-slate-900 bg-slate-900/10 p-4 space-y-3 relative group">
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-wider font-mono">
                            Schedule #{s.id} — Frequency: {s.cron_expression.toUpperCase()}
                          </span>
                          <h4 className="text-sm font-bold text-white leading-normal">{docName}</h4>
                          <p className="text-xs text-slate-400 leading-normal">Policy framework: <span className="font-semibold">{fwName}</span></p>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase border ${
                            isActive
                              ? "bg-emerald-950/50 text-emerald-400 border-emerald-900/40"
                              : "bg-amber-950/50 text-amber-400 border-amber-900/40"
                          }`}
                        >
                          {isActive ? "Active" : "Paused"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-900/60 text-[10px] text-slate-500">
                        <span>Next Run: <span className="text-slate-300 font-semibold">{isActive ? nextRun : "Paused"}</span></span>
                        <div className="flex items-center gap-2">
                          <label htmlFor={`sched-freq-${s.id}`} className="sr-only">Update schedule #{s.id} frequency</label>
                          <select
                            id={`sched-freq-${s.id}`}
                            value={["hourly", "daily", "weekly"].includes(s.cron_expression) ? s.cron_expression : ""}
                            onChange={(e) => {
                              if (e.target.value) handleUpdateSchedule(s.id, { cron_expression: e.target.value });
                            }}
                            className="rounded border border-slate-800 bg-slate-950 px-2 py-1 text-[10px] text-slate-300 focus:border-indigo-500 focus:outline-none"
                          >
                            {!["hourly", "daily", "weekly"].includes(s.cron_expression) && (
                              <option value="">Custom ({s.cron_expression})</option>
                            )}
                            <option value="hourly">Hourly</option>
                            <option value="daily">Daily</option>
                            <option value="weekly">Weekly</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleUpdateSchedule(s.id, { is_active: !isActive })}
                            className="inline-flex items-center gap-1 rounded border border-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:text-white hover:border-indigo-700/60 transition-colors"
                          >
                            {isActive ? <Pause className="h-3 w-3 text-amber-400" /> : <Play className="h-3 w-3 text-emerald-400" />}
                            {isActive ? "Pause" : "Resume"}
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete schedule ${s.id}`}
                            onClick={() => handleDelete(s.id)}
                            className="p-1 text-slate-500 hover:text-red-400 transition-colors"
                            title="Delete Schedule"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
