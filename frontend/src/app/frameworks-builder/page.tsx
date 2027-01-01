"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Shield, Plus, Trash2, Edit3, Save, Loader2,
  FileText, Copy, Sparkles
} from "lucide-react";
import { frameworksApi, type Framework, type ComplianceRule } from "@/lib/api";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SubpageHeader } from "@/components/SubpageHeader";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";

export default function PolicyBuilderPage() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const isAdmin = Boolean(user && (user.is_admin || user.role === "ADMIN"));

  const [frameworks, setFrameworks] = useState<Framework[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [deleteTarget, setDeleteTarget] = useState<Framework | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [seeding, setSeeding] = useState<boolean>(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState<string>("");
  const [description, setDescription] = useState<string>("");
  const [rules, setRules] = useState<ComplianceRule[]>([
    { rule_id: "RULE_01", title: "New Requirement Rule", description: "Verifies standard compliance conditions...", severity: "MEDIUM" },
  ]);
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) router.push("/login");
  }, [authLoading, isAuthenticated, router]);

  const loadFrameworks = useCallback(async () => {
    try {
      const list = await frameworksApi.listAll();
      setFrameworks(list);
    } catch (e: any) {
      toastError("Load Failed", e?.message || "Failed to load policy frameworks.");
    } finally {
      setLoading(false);
    }
  }, [toastError]);

  useEffect(() => {
    if (isAuthenticated) loadFrameworks();
  }, [isAuthenticated, loadFrameworks]);

  const handleAddRule = () => {
    const existingIds = new Set(rules.map((r) => r.rule_id.trim()));
    let nextIdx = rules.length + 1;
    let candidate = `RULE_${String(nextIdx).padStart(2, "0")}`;
    while (existingIds.has(candidate)) {
      nextIdx += 1;
      candidate = `RULE_${String(nextIdx).padStart(2, "0")}`;
    }
    setRules((prev) => [
      ...prev,
      {
        rule_id: candidate,
        title: "Policy Control Title",
        description: "Specify audit verification criteria text here...",
        severity: "MEDIUM",
      },
    ]);
  };

  const handleRemoveRule = (index: number) => {
    if (rules.length <= 1) {
      toastError("Rule Required", "Each framework must contain at least 1 audit rule.");
      return;
    }
    setRules((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleRuleChange = (index: number, key: keyof ComplianceRule, value: string) => {
    setRules((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [key]: value };
      return updated;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !description.trim()) {
      toastError("Fields Required", "Please provide a name and description.");
      return;
    }

    const seenRuleIds = new Set<string>();
    for (const r of rules) {
      const rid = r.rule_id.trim();
      if (!rid) {
        toastError("Invalid Rule ID", "Every rule must have a non-empty Rule ID.");
        return;
      }
      if (seenRuleIds.has(rid)) {
        toastError("Duplicate Rule ID", `Rule ID "${rid}" appears more than once.`);
        return;
      }
      seenRuleIds.add(rid);
    }

    setSaving(true);
    try {
      if (editingId) {
        await frameworksApi.update(editingId, { name, description, rules });
        toastSuccess("Framework Updated", `Successfully modified Policy Framework #${editingId}`);
      } else {
        const fw = await frameworksApi.create({ name, description, rules });
        toastSuccess("Framework Created", `Created new Policy Framework: ${fw.name}`);
      }

      setName("");
      setDescription("");
      setRules([{ rule_id: "RULE_01", title: "New Requirement Rule", description: "Verifies standard compliance conditions...", severity: "MEDIUM" }]);
      setEditingId(null);
      await loadFrameworks();
    } catch (e: any) {
      toastError("Save Failed", e?.message || "Failed to submit framework policy.");
    } finally {
      setSaving(false);
    }
  };

  const handleStartEdit = (fw: Framework) => {
    setEditingId(fw.id);
    setName(fw.name);
    setDescription(fw.description);
    setRules(fw.rules.map((r) => ({ ...r })));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleCloneTemplate = (fw: Framework) => {
    setEditingId(null);
    setName(`${fw.name} (Custom)`);
    setDescription(fw.description);
    setRules(fw.rules.map((r) => ({ ...r })));
    toastInfo("Template Loaded", "Customize the cloned rules below and save as a new organization framework.");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSeedDefaults = async () => {
    setSeeding(true);
    try {
      const res = await frameworksApi.seedDefaults();
      toastSuccess(
        "Starter Templates Synced",
        res.created > 0 ? `Added ${res.created} starter policy templates.` : "All starter templates are already loaded."
      );
      await loadFrameworks();
    } catch (e: any) {
      toastError("Seed Failed", e?.message || "Administrator privileges required.");
    } finally {
      setSeeding(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !isAdmin) return;
    setDeleting(true);
    try {
      await frameworksApi.delete(deleteTarget.id);
      if (editingId === deleteTarget.id) {
        setEditingId(null);
        setName("");
        setDescription("");
        setRules([{ rule_id: "RULE_01", title: "New Requirement Rule", description: "Verifies standard compliance conditions...", severity: "MEDIUM" }]);
      }
      toastSuccess("Framework Deleted", "Policy configuration deleted successfully.");
      setDeleteTarget(null);
      await loadFrameworks();
    } catch (e: any) {
      toastError("Delete Failed", e?.message || "Failed to remove framework.");
    } finally {
      setDeleting(false);
    }
  };

  if (authLoading || !isAuthenticated || loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <SubpageHeader
        title="Policy Framework Builder"
        icon={<Shield className="h-4 w-4 text-indigo-400" />}
        currentPath="/frameworks-builder"
        onDemoReset={loadFrameworks}
      />

      <div className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 overflow-y-auto">
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-xl border border-slate-900 bg-slate-950/40 p-6 space-y-6">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                {editingId ? <Edit3 className="h-4 w-4 text-amber-400" /> : <Plus className="h-4 w-4 text-indigo-400" />}
                {editingId ? `Edit Policy Framework #${editingId}` : "Create Compliance Policy Framework"}
              </h2>
              <p className="text-xs text-slate-500 mt-1 leading-normal">
                Define the ruleset checklist and compliance bounds that AegisPact.AI will audit documents against.
              </p>
            </div>

            {user && !isAdmin && (
              <div className="rounded-lg border border-amber-900/40 bg-amber-950/20 px-4 py-3 text-xs text-amber-300">
                Administrator privileges are required to create, modify, or delete compliance policy frameworks.
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-6">
              <fieldset disabled={!isAdmin || saving} className="space-y-6 disabled:opacity-60">
                <div className="space-y-2">
                  <label htmlFor="fw-name" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Framework Name</label>
                  <input
                    id="fw-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. EU-GDPR Compliance Checklist"
                    className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-4 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                    required
                  />
                </div>

                <div className="space-y-2">
                  <label htmlFor="fw-description" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Description</label>
                  <textarea
                    id="fw-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. Compliance audits for third party processor agreements evaluating security controls and subprocessor conditions."
                    rows={2}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-4 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                    required
                  />
                </div>

                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Audit Rules ({rules.length})</span>
                    <button
                      type="button"
                      onClick={handleAddRule}
                      className="flex items-center gap-1 text-[11px] font-bold text-indigo-400 hover:text-indigo-300 transition-colors"
                    >
                      <Plus className="h-3 w-3" /> Add Rule
                    </button>
                  </div>

                  <div className="space-y-4 max-h-[300px] overflow-y-auto pr-1">
                    {rules.map((rule, idx) => (
                      <div key={idx} className="rounded-lg border border-slate-900 bg-slate-900/10 p-4 space-y-3 relative">
                        <button
                          type="button"
                          aria-label={`Remove rule ${idx + 1}`}
                          onClick={() => handleRemoveRule(idx)}
                          className="absolute top-4 right-4 text-slate-600 hover:text-red-400 transition-colors"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>

                        <div className="grid grid-cols-12 gap-3">
                          <div className="col-span-4 space-y-1">
                            <label htmlFor={`rule-id-${idx}`} className="text-[10px] font-bold text-slate-500">RULE ID</label>
                            <input
                              id={`rule-id-${idx}`}
                              type="text"
                              value={rule.rule_id}
                              onChange={(e) => handleRuleChange(idx, "rule_id", e.target.value)}
                              placeholder="GDPR_01"
                              className="w-full rounded-md border border-slate-800 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none font-mono"
                              required
                            />
                          </div>
                          <div className="col-span-8 space-y-1">
                            <label htmlFor={`rule-title-${idx}`} className="text-[10px] font-bold text-slate-500">RULE TITLE</label>
                            <input
                              id={`rule-title-${idx}`}
                              type="text"
                              value={rule.title}
                              onChange={(e) => handleRuleChange(idx, "title", e.target.value)}
                              placeholder="Subprocessor Notification"
                              className="w-full rounded-md border border-slate-800 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                              required
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label htmlFor={`rule-desc-${idx}`} className="text-[10px] font-bold text-slate-500">COMPLIANCE CRITERIA DESCRIPTION</label>
                          <textarea
                            id={`rule-desc-${idx}`}
                            value={rule.description}
                            onChange={(e) => handleRuleChange(idx, "description", e.target.value)}
                            placeholder="Verifies that the processor must notify the controller of any updates..."
                            rows={2}
                            className="w-full rounded-md border border-slate-800 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                            required
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor={`rule-sev-${idx}`} className="text-[10px] font-bold text-slate-500">SEVERITY IMPACT</label>
                            <select
                              id={`rule-sev-${idx}`}
                              value={rule.severity}
                              onChange={(e) => handleRuleChange(idx, "severity", e.target.value)}
                              className="w-full rounded-md border border-slate-800 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                            >
                              <option value="HIGH">High</option>
                              <option value="MEDIUM">Medium</option>
                              <option value="LOW">Low</option>
                              <option value="INFO">Info</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-4 border-t border-slate-900">
                  {editingId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(null);
                        setName("");
                        setDescription("");
                        setRules([{ rule_id: "RULE_01", title: "New Requirement Rule", description: "Verifies standard compliance conditions...", severity: "MEDIUM" }]);
                      }}
                      className="rounded-lg border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white px-4 py-2.5 text-xs font-semibold transition-colors"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={saving || !isAdmin}
                    className="rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 text-white px-4 py-2.5 text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-lg"
                  >
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    {editingId ? "Save Changes" : "Create Framework"}
                  </button>
                </div>
              </fieldset>
            </form>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-slate-900 bg-slate-950/40 p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                  <FileText className="h-4 w-4 text-indigo-400" /> Loaded Policy Frameworks
                </h3>
                <p className="text-[10px] text-slate-500 mt-1 leading-normal">
                  Organization rulesets and built-in starter compliance templates.
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={handleSeedDefaults}
                  disabled={seeding}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-700/50 bg-indigo-950/30 px-2.5 py-1 text-[11px] font-semibold text-indigo-300 hover:bg-indigo-900/40 disabled:opacity-50 transition-colors"
                >
                  {seeding ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  Load Starter Templates
                </button>
              )}
            </div>

            <div className="space-y-4 max-h-[540px] overflow-y-auto pr-1">
              {frameworks.length === 0 ? (
                <div className="text-center py-10 text-slate-600 text-xs font-medium">
                  No policy frameworks registered yet.
                </div>
              ) : (
                frameworks.map((fw) => {
                  const isGlobalTemplate = fw.organization_id == null;
                  return (
                    <div key={fw.id} className="rounded-lg border border-slate-900 bg-slate-900/10 p-4 space-y-3 relative group">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-sm font-bold text-white leading-normal">{fw.name}</h4>
                          {isGlobalTemplate && (
                            <span className="shrink-0 rounded-full border border-indigo-800/50 bg-indigo-950/50 px-2 py-0.5 text-[9px] font-semibold text-indigo-300">
                              Starter Template
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 leading-normal mt-1">{fw.description}</p>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-slate-900/60 text-[10px] text-slate-500">
                        <span className="font-mono text-indigo-400 font-bold">{fw.rules.length} Rules Configured</span>
                        {isAdmin && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label={`Clone framework ${fw.name}`}
                              onClick={() => handleCloneTemplate(fw)}
                              className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300 transition-colors"
                              title="Clone into custom framework"
                            >
                              <Copy className="h-3.5 w-3.5" /> Clone
                            </button>
                            {!isGlobalTemplate && (
                              <>
                                <button
                                  type="button"
                                  aria-label={`Edit framework ${fw.name}`}
                                  onClick={() => handleStartEdit(fw)}
                                  className="text-slate-400 hover:text-white transition-colors"
                                  title="Edit Policy"
                                >
                                  <Edit3 className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete framework ${fw.name}`}
                                  onClick={() => setDeleteTarget(fw)}
                                  className="text-slate-500 hover:text-red-400 transition-colors"
                                  title="Delete Policy"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </>
                            )}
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
        title={`Delete Policy Framework #${deleteTarget?.id ?? ""}?`}
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.name}"? Existing audit scorecards are preserved, but future audits cannot select this policy.`
            : ""
        }
        confirmLabel="Delete Framework"
        busy={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
