"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Users,
  UserPlus,
  UserCheck,
  UserX,
  KeyRound,
  Bell,
  History,
  Loader2,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";
import {
  authApi,
  organizationApi,
  parseUtcDate,
  usersApi,
  type OrgActivityEntry,
  type User,
} from "@/lib/api";
import { SubpageHeader } from "@/components/SubpageHeader";

export default function TeamPage() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { success: toastSuccess, error: toastError } = useToast();
  const isAdmin = Boolean(user && (user.is_admin || user.role === "ADMIN"));

  const [members, setMembers] = useState<User[]>([]);
  const [activity, setActivity] = useState<OrgActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"ADMIN" | "AUDITOR" | "VIEWER">("AUDITOR");

  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [changingPw, setChangingPw] = useState(false);

  const [slackWebhook, setSlackWebhook] = useState("");
  const [slackConfigured, setSlackConfigured] = useState(false);
  const [slackMasked, setSlackMasked] = useState<string | null>(null);
  const [slackDirty, setSlackDirty] = useState(false);
  const [notifEmail, setNotifEmail] = useState("");
  const [notifyOnComplete, setNotifyOnComplete] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push("/login");
    }
  }, [authLoading, isAuthenticated, router]);

  const loadMembers = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setForbiddenMessage(null);
    try {
      if (user && !isAdmin) {
        setMembers([]);
        setActivity([]);
        setForbiddenMessage("Administrator privileges are required to view or manage team members.");
        setLoading(false);
        return;
      }

      const [list, actList, orgCfg] = await Promise.all([
        usersApi.list(),
        organizationApi.listActivity(1, 30).catch(() => [] as OrgActivityEntry[]),
        organizationApi.getSettings().catch(() => null),
      ]);
      setMembers(list);
      setActivity(actList);
      if (orgCfg) {
        setSlackWebhook("");
        setSlackConfigured(Boolean(orgCfg.slack_webhook_configured || orgCfg.slack_webhook_url));
        setSlackMasked(orgCfg.slack_webhook_url || null);
        setSlackDirty(false);
        setNotifEmail(orgCfg.notification_email || "");
        setNotifyOnComplete(orgCfg.notify_on_complete);
      }
    } catch (e: any) {
      if (e?.status_code === 403) {
        setForbiddenMessage(e?.message || "Administrator privileges are required to manage team members.");
      } else {
        toastError("Failed to load team", e?.message || "Verify server connectivity.");
      }
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, user, isAdmin, toastError]);

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const created = await usersApi.create({
        full_name: fullName,
        email,
        password,
        is_admin: role === "ADMIN",
        role,
      });
      setMembers((prev) => [...prev, created]);
      setFullName("");
      setEmail("");
      setPassword("");
      setRole("AUDITOR");
      toastSuccess("Member Added", `${created.full_name} added to your organization.`);
      organizationApi.listActivity(1, 30).then(setActivity).catch(() => {});
    } catch (e: any) {
      toastError("Add Member Failed", e?.message || "Verify administrator access and input fields.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (
    member: User,
    patch: { is_active?: boolean; is_admin?: boolean; role?: "ADMIN" | "AUDITOR" | "VIEWER" }
  ) => {
    setUpdatingId(member.id);
    try {
      const updated = await usersApi.update(member.id, patch);
      setMembers((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      toastSuccess("Member Updated", `Permissions updated for ${updated.full_name}.`);
      organizationApi.listActivity(1, 30).then(setActivity).catch(() => {});
    } catch (e: any) {
      toastError("Update Failed", e?.message || "Action not permitted.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveOrgSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const payload: {
        slack_webhook_url?: string | null;
        notification_email?: string | null;
        notify_on_complete?: boolean;
      } = {
        notification_email: notifEmail.trim() || null,
        notify_on_complete: notifyOnComplete,
      };
      if (slackDirty) {
        payload.slack_webhook_url = slackWebhook.trim() || null;
      }
      const updated = await organizationApi.updateSettings(payload);
      setSlackWebhook("");
      setSlackConfigured(Boolean(updated.slack_webhook_configured || updated.slack_webhook_url));
      setSlackMasked(updated.slack_webhook_url || null);
      setSlackDirty(false);
      setNotifEmail(updated.notification_email || "");
      setNotifyOnComplete(updated.notify_on_complete);
      toastSuccess("Settings Saved", "Organization alert preferences updated.");
      organizationApi.listActivity(1, 30).then(setActivity).catch(() => {});
    } catch (e: any) {
      toastError("Save Failed", e?.message || "Ensure Slack webhook uses HTTPS.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleClearWebhook = async () => {
    setSavingSettings(true);
    try {
      const updated = await organizationApi.updateSettings({ slack_webhook_url: null });
      setSlackWebhook("");
      setSlackConfigured(Boolean(updated.slack_webhook_configured));
      setSlackMasked(null);
      setSlackDirty(false);
      toastSuccess("Webhook Cleared", "Slack webhook removed.");
      organizationApi.listActivity(1, 30).then(setActivity).catch(() => {});
    } catch (e: any) {
      toastError("Clear Failed", e?.message || "Could not clear Slack webhook.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw.length < 8) {
      toastError("Invalid Password", "New password must be at least 8 characters long.");
      return;
    }
    if (newPw !== confirmPw) {
      toastError("Password Mismatch", "New password and confirmation do not match.");
      return;
    }
    setChangingPw(true);
    try {
      const res = await authApi.changePassword(currentPw, newPw);
      setCurrentPw("");
      setNewPw("");
      setConfirmPw("");
      toastSuccess("Password Updated", res.message);
      organizationApi.listActivity(1, 30).then(setActivity).catch(() => {});
    } catch (e: any) {
      toastError("Password Update Failed", e?.message || "Verify your current password.");
    } finally {
      setChangingPw(false);
    }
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
        title="Team & Access Management"
        icon={<Users className="h-4 w-4 text-indigo-400" />}
        currentPath="/team"
        onDemoReset={loadMembers}
      />

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid gap-8 lg:grid-cols-12">
        <section className="lg:col-span-4 rounded-xl border border-slate-900 bg-slate-900/20 p-6 space-y-6 h-fit">
          {isAdmin ? (
            <>
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <UserPlus className="h-4 w-4 text-indigo-400" /> Add Team Member
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Onboard reviewers or administrators within your organization tenant.
                </p>
              </div>

              <form onSubmit={handleCreate} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="team-full-name" className="text-xs font-semibold text-slate-400">Full Name</label>
                  <input
                    id="team-full-name"
                    name="full_name"
                    type="text"
                    autoComplete="name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Sarah Chen"
                    className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="team-email" className="text-xs font-semibold text-slate-400">Email Address</label>
                  <input
                    id="team-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="sarah@acmecorp.com"
                    className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="team-password" className="text-xs font-semibold text-slate-400">Temporary Password</label>
                  <input
                    id="team-password"
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="team-role-select" className="text-xs font-semibold text-slate-400">Access Role</label>
                  <select
                    id="team-role-select"
                    value={role}
                    onChange={(e) => setRole(e.target.value as "ADMIN" | "AUDITOR" | "VIEWER")}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="AUDITOR">Auditor / Reviewer (Run audits &amp; override findings)</option>
                    <option value="VIEWER">Viewer (Read-only access)</option>
                    <option value="ADMIN">Administrator (Full org &amp; policy controls)</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={submitting || Boolean(forbiddenMessage)}
                  className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 text-white py-2.5 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                  Add Team Member
                </button>
              </form>
            </>
          ) : (
            <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-4 text-xs text-slate-400">
              Only organization administrators can add or modify team members. You can manage your own password below.
            </div>
          )}

          {isAdmin && (
            <div className="border-t border-slate-900 pt-6 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Bell className="h-4 w-4 text-indigo-400" /> Alert Notifications
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure org-scoped Slack webhook and alert routing.
                </p>
              </div>
              <form onSubmit={handleSaveOrgSettings} className="space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="org-slack-webhook" className="text-xs font-semibold text-slate-400">Slack Webhook URL (HTTPS)</label>
                    {slackConfigured && (
                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={handleClearWebhook}
                        className="text-[10px] font-semibold text-rose-400 hover:text-rose-300 disabled:opacity-50"
                      >
                        Clear stored webhook
                      </button>
                    )}
                  </div>
                  <input
                    id="org-slack-webhook"
                    type="url"
                    value={slackWebhook}
                    onChange={(e) => {
                      setSlackWebhook(e.target.value);
                      setSlackDirty(true);
                    }}
                    placeholder={
                      slackConfigured
                        ? `Configured (${slackMasked || "masked"}) — paste new URL to rotate`
                        : "https://hooks.slack.com/services/..."
                    }
                    className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="org-notif-email" className="text-xs font-semibold text-slate-400">Notification Email Override</label>
                  <input
                    id="org-notif-email"
                    type="email"
                    value={notifEmail}
                    onChange={(e) => setNotifEmail(e.target.value)}
                    placeholder="compliance@company.com"
                    className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifyOnComplete}
                    onChange={(e) => setNotifyOnComplete(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-950 text-indigo-600"
                  />
                  Send alerts when audits complete or fail
                </label>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="w-full rounded-lg border border-indigo-700/50 bg-indigo-950/30 hover:bg-indigo-900/40 disabled:opacity-50 text-indigo-200 py-2 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  {savingSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bell className="h-3.5 w-3.5" />}
                  Save Alert Settings
                </button>
              </form>
            </div>
          )}

          <div className={isAdmin ? "border-t border-slate-900 pt-6 space-y-4" : "space-y-4"}>
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-emerald-400" /> Account Security
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Update your own login password.
              </p>
            </div>

            <form onSubmit={handleChangePassword} className="space-y-3">
              <label htmlFor="sec-username" className="sr-only">Account username</label>
              <input
                id="sec-username"
                type="text"
                name="username"
                autoComplete="username"
                value=""
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                className="hidden"
              />
              <div className="space-y-1">
                <label htmlFor="sec-current-pw" className="text-xs font-semibold text-slate-400">Current Password</label>
                <input
                  id="sec-current-pw"
                  name="current_password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="sec-new-pw" className="text-xs font-semibold text-slate-400">New Password</label>
                <input
                  id="sec-new-pw"
                  name="new_password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="sec-confirm-pw" className="text-xs font-semibold text-slate-400">Confirm New Password</label>
                <input
                  id="sec-confirm-pw"
                  name="confirm_password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  placeholder="Repeat new password"
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={changingPw}
                className="w-full rounded-lg border border-emerald-800/50 bg-emerald-950/30 hover:bg-emerald-900/40 disabled:opacity-50 text-emerald-300 py-2 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {changingPw ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                Update My Password
              </button>
            </form>
          </div>
        </section>

        <div className="lg:col-span-8 space-y-8">
          <section className="rounded-xl border border-slate-900 bg-slate-900/20 p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-900 pb-4">
              <div>
                <h2 className="text-base font-bold text-white">Organization Members</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Active users scoped to your organization workspace.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">{members.length} users</span>
            </div>

            {loading ? (
              <div className="flex justify-center py-16">
                <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
              </div>
            ) : forbiddenMessage ? (
              <div className="rounded-xl border border-amber-900/40 bg-amber-950/20 p-6 text-sm text-amber-300">
                {forbiddenMessage}
              </div>
            ) : members.length === 0 ? (
              <div className="text-center py-16 text-sm text-slate-500">
                No organization members found.
              </div>
            ) : (
              <div className="space-y-3">
                {members.map((m) => {
                  const active = m.is_active !== false;
                  const busy = updatingId === m.id;
                  const memberRole = m.role || (m.is_admin ? "ADMIN" : "AUDITOR");
                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-900 bg-slate-950/40 p-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-white">{m.full_name}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              memberRole === "ADMIN"
                                ? "bg-indigo-950/70 text-indigo-300 border border-indigo-800/50"
                                : memberRole === "VIEWER"
                                  ? "bg-amber-950/60 text-amber-300 border border-amber-800/50"
                                  : "bg-slate-900 text-slate-400 border border-slate-800"
                            }`}
                          >
                            {memberRole === "ADMIN" ? "Admin" : memberRole === "VIEWER" ? "Viewer" : "Auditor"}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              active
                                ? "bg-emerald-950/60 text-emerald-400 border border-emerald-900/40"
                                : "bg-rose-950/60 text-rose-400 border border-rose-900/40"
                            }`}
                          >
                            {active ? "Active" : "Disabled"}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 font-mono">{m.email}</p>
                      </div>

                      {isAdmin && (
                        <div className="flex items-center gap-2">
                          <label htmlFor={`member-role-${m.id}`} className="sr-only">Role for {m.full_name}</label>
                          <select
                            id={`member-role-${m.id}`}
                            disabled={busy || m.id === user?.id}
                            title={m.id === user?.id ? "You cannot modify your own administrator role." : undefined}
                            value={memberRole}
                            onChange={(e) => {
                              const next = e.target.value as "ADMIN" | "AUDITOR" | "VIEWER";
                              handleToggle(m, { role: next, is_admin: next === "ADMIN" });
                            }}
                            className="rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-xs font-medium text-slate-300 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                          >
                            <option value="ADMIN">Admin</option>
                            <option value="AUDITOR">Auditor</option>
                            <option value="VIEWER">Viewer</option>
                          </select>

                          <button
                            type="button"
                            disabled={busy || m.id === user?.id}
                            title={m.id === user?.id ? "You cannot deactivate your own account." : undefined}
                            onClick={() => handleToggle(m, { is_active: !active })}
                            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50 transition-colors ${
                              active
                                ? "border-rose-900/40 bg-rose-950/20 text-rose-300 hover:bg-rose-950/40"
                                : "border-emerald-900/40 bg-emerald-950/20 text-emerald-300 hover:bg-emerald-950/40"
                            }`}
                          >
                            {active ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                            {active ? "Disable" : "Activate"}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {isAdmin && (
          <section className="rounded-xl border border-slate-900 bg-slate-900/20 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-900 pb-4">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <History className="h-4 w-4 text-indigo-400" /> Organization Activity Log
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Immutable record of security, access, policy, and audit actions.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">{activity.length} events</span>
            </div>

            {activity.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No activity events logged yet.</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {activity.map((entry) => (
                  <div key={entry.id} className="rounded-lg border border-slate-900 bg-slate-950/40 px-4 py-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-indigo-950/60 border border-indigo-900/40 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-300">
                          {entry.action}
                        </span>
                        <span className="font-mono text-slate-300">{entry.actor_email}</span>
                      </div>
                      <span className="text-slate-500">{parseUtcDate(entry.created_at).toLocaleString()}</span>
                    </div>
                    {entry.detail && <p className="text-slate-400">{entry.detail}</p>}
                  </div>
                ))}
              </div>
            )}
          </section>
          )}
        </div>
      </div>
    </div>
  );
}
