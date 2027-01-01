"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Clock, Calendar, Trash2, Plus, Loader2, Play, Pause } from "lucide-react";
import {
  schedulesApi, documentsApi, frameworksApi, parseUtcDate,
  type AuditSchedule, type Document, type Framework
} from "@/lib/api";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SubpageHeader } from "@/components/SubpageHeader";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";

const PRESET_CRONS = new Set(["hourly", "daily", "weekly"]);

export default function SchedulerPage() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { success: toastSuccess, error: toastError } = useToast();
  const isAdmin = Boolean(user && (user.is_admin || user.role === "ADMIN"));

  const [schedules, setSchedules] = useState<AuditSchedule[]>([]);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [frameworks, setFrameworks] = useState<Framework[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [selectedFwId, setSelectedFwId] = useState<string>("");
  const [cronMode, setCronMode] = useState<"hourly" | "daily" | "weekly" | "custom">("daily");
  const [customCron, setCustomCron] = useState<string>("0 9 * * 1");
  const [creating, setCreating] = useState<boolean>(false);

  const [deleteTarget, setDeleteTarget] = useState<AuditSchedule | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [editingCronId, setEditingCronId] = useState<number | null>(null);
  const [editingCronValue, setEditingCronValue] = useState<string>("");

  useEffect(() => {
    if (!authLoading && !isAuthenticated) router.push("/login");
  }, [authLoading, isAuthenticated, router]);

  const loadData = useCallback(async () => {
    try {
      const [schedList, docList, fwList] = await Promise.all([
        schedulesApi.list(),
        documentsApi.listAll(),
        frameworksApi.listAll(),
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
    if (!isAdmin) return;
    if (!selectedDocId || !selectedFwId) {
      toastError("Selection Required", "Please select both a contract and policy framework.");
      return;
    }
    const cronStr = cronMode === "custom" ? customCron.trim() : cronMode;
    if (!cronStr) {
      toastError("Cron Required", "Please provide a valid 5-field cron expression.");
      return;
    }
    setCreating(true);
    try {
      await schedulesApi.create({
        document_id: Number(selectedDocId),
        framework_id: Number(selectedFwId),
        cron_expression: cronStr,
      });
      toastSuccess("Schedule Created", "Recurring audit schedule registered successfully.");
      setSelectedDocId("");
      setSelectedFwId("");
      setCronMode("daily");
      await loadData();
    } catch (e: any) {
      toastError("Create Failed", e?.message || "Failed to schedule recurring audit.");
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !isAdmin) return;
    setDeleting(true);
    try {
      await schedulesApi.delete(deleteTarget.id);
      toastSuccess("Schedule Deleted", "Schedule removed from background monitor.");
      setDeleteTarget(null);
      await loadData();
    } catch (e: any) {
      toastError("Delete Failed", e?.message || "Failed to remove schedule.");
    } finally {
      setDeleting(false);
    }
  };

  const handleUpdateSchedule = async (
    id: number,
    patch: { is_active?: boolean; cron_expression?: string }
  ) => {
    if (!isAdmin) return;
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

  const docMap = new Map(documents.map((d) => [d.id, d.name]));
  const fwMap = new Map(frameworks.map((f) => [f.id, f.name]));

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <SubpageHeader
        title="Audit Cron Scheduler"
        icon={<Clock className="h-4 w-4 text-indigo-400" />}
        currentPath="/scheduler"
        onDemoReset={loadData}
      />

      <div className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 overflow-y-auto">
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-slate-900 bg-slate-950/40 p-6 space-y-6">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Plus className="h-4 w-4 text-indigo-400" /> Schedule Recurring Audit
              </h2>
              <p className="text-xs text-slate-500 mt-1 leading-normal">
                Establish automated periodic compliance scans for contracts using preset cadences or 5-field Vixie cron expressions.
              </p>
            </div>

            {user && !isAdmin && (
              <div className="rounded-lg border border-amber-900/40 bg-amber-950/20 px-4 py-3 text-xs text-amber-300">
                Administrator privileges are required to create, pause, modify, or delete recurring schedules.
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-6">
              <fieldset disabled={!isAdmin || creating} className="space-y-6 disabled:opacity-60">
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
                    value={cronMode}
                    onChange={(e) => setCronMode(e.target.value as any)}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-4 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="hourly">Hourly (Every 60 minutes)</option>
                    <option value="daily">Daily (At 12:00 AM UTC)</option>
                    <option value="weekly">Weekly (Sunday at 12:00 AM UTC)</option>
                    <option value="custom">Custom 5-field Cron Expression</option>
                  </select>
                </div>

                {cronMode === "custom" && (
                  <div className="space-y-2">
                    <label htmlFor="sched-custom-cron" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Cron Expression (min hour dom mon dow)
                    </label>
                    <input
                      id="sched-custom-cron"
                      type="text"
                      value={customCron}
                      onChange={(e) => setCustomCron(e.target.value)}
                      placeholder="0 9 * * 1"
                      className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-4 py-2.5 font-mono text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                      required
                    />
                    <p className="text-[11px] text-slate-500">
                      Example: <code className="text-indigo-300">0 9 * * 1</code> runs Mondays at 09:00 UTC.
                    </p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={creating || !isAdmin}
                  className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 text-white py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-lg"
                >
                  {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  Establish Schedule
                </button>
              </fieldset>
            </form>
          </div>
        </div>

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
                            Schedule #{s.id} — Cron: {s.cron_expression}
                          </span>
                          <h4 className="text-sm font-bold text-white leading-normal">{docName}</h4>
                          <p className="text-xs text-slate-400 leading-normal">
                            Policy framework: <span className="font-semibold">{fwName}</span>
                          </p>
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
                        <span>
                          Next Run: <span className="text-slate-300 font-semibold">{isActive ? nextRun : "Paused"}</span>
                        </span>
                        {isAdmin && (
                          <div className="flex items-center gap-2">
                            <label htmlFor={`sched-freq-${s.id}`} className="sr-only">Update schedule #{s.id} frequency</label>
                            <select
                              id={`sched-freq-${s.id}`}
                              value={PRESET_CRONS.has(s.cron_expression) ? s.cron_expression : ""}
                              onChange={(e) => {
                                if (e.target.value) handleUpdateSchedule(s.id, { cron_expression: e.target.value });
                              }}
                              className="rounded border border-slate-800 bg-slate-950 px-2 py-1 text-[10px] text-slate-300 focus:border-indigo-500 focus:outline-none"
                            >
                              {!PRESET_CRONS.has(s.cron_expression) && (
                                <option value="">Custom ({s.cron_expression})</option>
                              )}
                              <option value="hourly">Hourly</option>
                              <option value="daily">Daily</option>
                              <option value="weekly">Weekly</option>
                            </select>
                            {editingCronId === s.id ? (
                              <div className="inline-flex items-center gap-1">
                                <label htmlFor={`sched-custom-edit-${s.id}`} className="sr-only">
                                  Custom cron expression for schedule #{s.id}
                                </label>
                                <input
                                  id={`sched-custom-edit-${s.id}`}
                                  type="text"
                                  value={editingCronValue}
                                  onChange={(e) => setEditingCronValue(e.target.value)}
                                  placeholder="0 9 * * 1"
                                  className="w-28 rounded border border-indigo-700 bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-slate-200 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const trimmed = editingCronValue.trim();
                                    if (!trimmed) return;
                                    await handleUpdateSchedule(s.id, { cron_expression: trimmed });
                                    setEditingCronId(null);
                                  }}
                                  className="rounded border border-indigo-700 bg-indigo-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300 hover:bg-indigo-900/60"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingCronId(null)}
                                  className="rounded border border-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-white"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCronId(s.id);
                                  setEditingCronValue(s.cron_expression);
                                }}
                                className="rounded border border-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-400 hover:text-indigo-300 hover:border-indigo-700/60 transition-colors"
                              >
                                Custom
                              </button>
                            )}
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
                              onClick={() => setDeleteTarget(s)}
                              className="p-1 text-slate-500 hover:text-red-400 transition-colors"
                              title="Delete Schedule"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete Schedule #${deleteTarget?.id ?? ""}?`}
        description="This permanently stops and removes this recurring compliance audit schedule."
        confirmLabel="Delete Schedule"
        busy={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
