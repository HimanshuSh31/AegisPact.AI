"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Users,
  UserPlus,
  Shield,
  ShieldOff,
  UserCheck,
  UserX,
  KeyRound,
  Loader2,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";
import { DASHBOARD_HREF, authApi, usersApi, type User } from "@/lib/api";

export default function TeamPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { success: toastSuccess, error: toastError } = useToast();

  const [members, setMembers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);

  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [changingPw, setChangingPw] = useState(false);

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
      const list = await usersApi.list();
      setMembers(list);
    } catch (e: any) {
      if (e?.status_code === 403) {
        setForbiddenMessage(e?.message || "Administrator privileges are required to manage team members.");
      } else {
        toastError("Failed to load team", e?.message || "Verify server connectivity.");
      }
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, toastError]);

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
        is_admin: isAdmin,
      });
      setMembers((prev) => [...prev, created]);
      setFullName("");
      setEmail("");
      setPassword("");
      setIsAdmin(false);
      toastSuccess("Member Added", `${created.full_name} added to your organization.`);
    } catch (e: any) {
      toastError("Add Member Failed", e?.message || "Verify administrator access and input fields.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (member: User, patch: { is_active?: boolean; is_admin?: boolean }) => {
    setUpdatingId(member.id);
    try {
      const updated = await usersApi.update(member.id, patch);
      setMembers((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      toastSuccess("Member Updated", `Permissions updated for ${updated.full_name}.`);
    } catch (e: any) {
      toastError("Update Failed", e?.message || "Action not permitted.");
    } finally {
      setUpdatingId(null);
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
    } catch (e: any) {
      toastError("Password Update Failed", e?.message || "Verify your current password.");
    } finally {
      setChangingPw(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-30 flex items-center gap-4 border-b border-slate-900 bg-slate-950/80 backdrop-blur-xl px-6 py-4">
        <a
          href={DASHBOARD_HREF}
          className="flex items-center gap-2 text-slate-400 hover:text-white transition-colors text-sm"
        >
          <ArrowLeft className="h-4 w-4" /> Dashboard
        </a>
        <div className="h-4 w-px bg-slate-800" />
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600/20 border border-indigo-900/40">
            <Users className="h-4 w-4 text-indigo-400" />
          </div>
          <span className="text-sm font-semibold text-slate-200">
            Team &amp; Access Management
          </span>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid gap-8 lg:grid-cols-12">
        {/* Invite Member Form */}
        <section className="lg:col-span-4 rounded-xl border border-slate-900 bg-slate-900/20 p-6 space-y-6 h-fit">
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

            <div className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-950/40 px-3.5 py-2.5 text-xs text-slate-300">
              <input
                id="team-is-admin"
                type="checkbox"
                checked={isAdmin}
                onChange={(e) => setIsAdmin(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
              />
              <label htmlFor="team-is-admin" className="cursor-pointer select-none">
                Grant Administrator Role (frameworks, documents &amp; user management)
              </label>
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

          {/* Self-service Password Change (available to all signed-in roles) */}
          <div className="border-t border-slate-900 pt-6 space-y-4">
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

        {/* Organization Members List */}
        <section className="lg:col-span-8 rounded-xl border border-slate-900 bg-slate-900/20 p-6 space-y-5">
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
                            m.is_admin
                              ? "bg-indigo-950/70 text-indigo-300 border border-indigo-800/50"
                              : "bg-slate-900 text-slate-400 border border-slate-800"
                          }`}
                        >
                          {m.is_admin ? "Admin" : "Reviewer"}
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

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggle(m, { is_admin: !m.is_admin })}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 hover:border-indigo-700/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white disabled:opacity-50 transition-colors"
                      >
                        {m.is_admin ? <ShieldOff className="h-3.5 w-3.5 text-amber-400" /> : <Shield className="h-3.5 w-3.5 text-indigo-400" />}
                        {m.is_admin ? "Make Reviewer" : "Make Admin"}
                      </button>

                      <button
                        type="button"
                        disabled={busy}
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
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
