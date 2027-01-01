"use client";

import { useState, useEffect } from "react";
import { Shield, Eye, EyeOff, LogIn, UserPlus, Loader2, Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { DASHBOARD_HREF } from "@/lib/api";

export default function LoginPage() {
  const { login, register, enterDemo, error, clearError, isLoading, isAuthenticated } = useAuth();

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      window.location.assign(DASHBOARD_HREF);
    }
  }, [isLoading, isAuthenticated]);

  const [mode, setMode] = useState<"login" | "register">("login");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [form, setForm] = useState({
    email: "",
    password: "",
    full_name: "",
    organization_name: "",
  });

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    clearError();
    setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      if (mode === "login") {
        await login(form.email, form.password);
      } else {
        await register(form);
      }
      window.location.assign(DASHBOARD_HREF);
    } catch {
      // error is surfaced via useAuth().error
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
      {/* Gradient orbs */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-40 -left-40 w-96 h-96 bg-indigo-600/10 rounded-full blur-3xl" />
        <div className="absolute -bottom-40 -right-40 w-96 h-96 bg-violet-600/10 rounded-full blur-3xl" />
      </div>

      <div className="relative w-full max-w-md">
        {/* Logo */}
        <div className="flex items-center justify-center gap-3 mb-8">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 shadow-lg shadow-indigo-600/30">
            <Shield className="h-7 w-7 text-white" />
          </div>
          <div>
            <p className="text-2xl font-bold tracking-tight bg-gradient-to-r from-white to-slate-400 bg-clip-text text-transparent">
              AegisPact.AI
            </p>
            <p className="text-xs text-indigo-400 font-semibold tracking-widest uppercase">
              Enterprise Compliance Auditor
            </p>
          </div>
        </div>

        {/* Card */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 backdrop-blur-xl p-8 shadow-2xl">
          {/* Mode Toggle */}
          <div className="flex rounded-lg border border-slate-800 bg-slate-950/50 p-1 mb-6">
            <button
              type="button"
              onClick={() => { setMode("login"); clearError(); }}
              className={`flex-1 flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition-all ${
                mode === "login"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <LogIn className="h-4 w-4" /> Sign In
            </button>
            <button
              type="button"
              onClick={() => { setMode("register"); clearError(); }}
              className={`flex-1 flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition-all ${
                mode === "register"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <UserPlus className="h-4 w-4" /> Register
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" && (
              <>
                <div>
                  <label htmlFor="register-full-name" className="block text-xs font-semibold text-slate-400 mb-1.5">Full Name</label>
                  <input
                    id="register-full-name"
                    name="full_name"
                    type="text"
                    autoComplete="name"
                    required
                    value={form.full_name}
                    onChange={handleChange}
                    placeholder="Jane Doe"
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-4 py-2.5 text-sm text-slate-200 placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="register-org-name" className="block text-xs font-semibold text-slate-400 mb-1.5">Organization Name</label>
                  <input
                    id="register-org-name"
                    name="organization_name"
                    type="text"
                    autoComplete="organization"
                    required
                    value={form.organization_name}
                    onChange={handleChange}
                    placeholder="Acme Corp"
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-4 py-2.5 text-sm text-slate-200 placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-colors"
                  />
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-400 mb-1.5">Email Address</label>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={form.email}
                onChange={handleChange}
                placeholder="jane@acmecorp.com"
                className="w-full rounded-lg border border-slate-800 bg-slate-900 px-4 py-2.5 text-sm text-slate-200 placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-colors"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-400 mb-1.5">Password</label>
              <div className="relative">
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  required
                  minLength={mode === "register" ? 8 : undefined}
                  value={form.password}
                  onChange={handleChange}
                  placeholder="••••••••••••"
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-4 py-2.5 pr-10 text-sm text-slate-200 placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-colors"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-900/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-400">
                <p>{error}</p>
                {(error.toLowerCase().includes("fetch") ||
                  error.toLowerCase().includes("network") ||
                  error.toLowerCase().includes("load failed")) && (
                  <p className="mt-1.5 text-xs text-slate-300">
                    Backend server unavailable? You can explore the full UI below in Interactive Demo Mode.
                  </p>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed transition-all mt-2"
            >
              {isSubmitting ? (
                <><Loader2 className="h-4 w-4 animate-spin" /> {mode === "login" ? "Signing in..." : "Creating account..."}</>
              ) : (
                mode === "login" ? "Sign In to Dashboard" : "Create Account"
              )}
            </button>
          </form>

          <div className="relative my-5 flex items-center">
            <div className="flex-grow border-t border-slate-800" />
            <span className="mx-3 text-[11px] font-medium uppercase tracking-wider text-slate-500">or</span>
            <div className="flex-grow border-t border-slate-800" />
          </div>

          <button
            type="button"
            onClick={() => { enterDemo(); window.location.assign(DASHBOARD_HREF); }}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-indigo-500/40 bg-indigo-950/30 px-4 py-2.5 text-sm font-semibold text-indigo-300 hover:bg-indigo-900/40 hover:text-white transition-all"
          >
            <Sparkles className="h-4 w-4 text-indigo-400" />
            Explore Interactive Demo (No Backend Required)
          </button>

          <p className="mt-6 text-center text-xs text-slate-500">
            Enterprise legal compliance powered by Hybrid RAG + Ragas MLOps
          </p>
        </div>
      </div>
    </div>
  );
}
