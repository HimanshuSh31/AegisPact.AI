"use client";

import React from "react";
import Link from "next/link";
import { ChevronDown, Download, Menu, RefreshCw, UserCheck } from "lucide-react";
import type { User } from "@/lib/api";
import { WORKSPACE_NAV_ITEMS } from "@/lib/nav";
import type { DashboardView } from "./Sidebar";

interface WorkspaceHeaderProps {
  currentView: DashboardView;
  user: User | null;
  isDemo: boolean;
  mobileNavOpen: boolean;
  onOpenSidebar: () => void;
  onToggleMobileNav: () => void;
  onCloseMobileNav: () => void;
  onRefresh: () => void;
  onExportCsv: () => void;
}

const VIEW_META: Record<DashboardView, { title: string; subtitle: string }> = {
  dashboard: {
    title: "Compliance Workspace",
    subtitle: "Upload contracts, trigger RAG audits, and track live worker progress.",
  },
  contracts: {
    title: "Legal Contracts",
    subtitle: "Manage uploaded documents and parsed structure manifests.",
  },
  frameworks: {
    title: "Policy Frameworks",
    subtitle: "Manage policy control checklists and compliance rule configurations.",
  },
  ragas: {
    title: "Ragas Monitor",
    subtitle: "Faithfulness, answer relevance, and context precision analysis.",
  },
};

export function WorkspaceHeader({
  currentView,
  user,
  isDemo,
  mobileNavOpen,
  onOpenSidebar,
  onToggleMobileNav,
  onCloseMobileNav,
  onRefresh,
  onExportCsv,
}: WorkspaceHeaderProps) {
  const meta = VIEW_META[currentView];
  const roleLabel = user?.role || (user?.is_admin ? "ADMIN" : "AUDITOR");

  return (
    <header className="flex items-center justify-between gap-2 border-b border-slate-900 px-4 sm:px-8 py-4 sm:py-5 shrink-0 bg-slate-950/40 relative">
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Open navigation menu"
          onClick={onOpenSidebar}
          className="lg:hidden p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-white transition-all"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">{meta.title}</h1>
          <p className="text-xs text-slate-400 mt-0.5 hidden sm:block">{meta.subtitle}</p>
        </div>
      </div>

      <div className="hidden md:flex flex-wrap items-center justify-end gap-2 sm:gap-3">
        {WORKSPACE_NAV_ITEMS.map(({ href, label, icon: NavIcon }) => (
          <Link
            key={href}
            href={href}
            className="flex items-center gap-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 px-3 py-1.5 text-xs font-semibold transition-all"
          >
            <NavIcon className="h-4 w-4" /> {label}
          </Link>
        ))}
        <button
          type="button"
          onClick={onExportCsv}
          className="flex items-center gap-1.5 rounded-lg border border-slate-800 text-indigo-400 hover:text-indigo-300 hover:border-slate-700 px-3 py-1.5 text-xs font-semibold transition-all"
        >
          <Download className="h-4 w-4" /> Export CSV
        </button>
        <button
          type="button"
          aria-label="Refresh workspace data"
          onClick={onRefresh}
          className="p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 transition-all"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
        <div
          className={`hidden sm:flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs ${
            isDemo
              ? "border-indigo-500/40 bg-indigo-950/40 text-indigo-200"
              : "border-slate-800 bg-slate-900/40 text-slate-300"
          }`}
        >
          <UserCheck className={`h-4 w-4 ${isDemo ? "text-indigo-400" : "text-emerald-500"}`} />
          <span>{isDemo ? "Demo Mode" : user?.full_name || "Authenticated"}</span>
          {!isDemo && user && (
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold text-indigo-300">
              {roleLabel}
            </span>
          )}
        </div>
      </div>

      <div className="flex md:hidden items-center gap-2 shrink-0">
        <button
          type="button"
          aria-label="Refresh workspace data"
          onClick={onRefresh}
          className="p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-white transition-all"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-expanded={mobileNavOpen}
          aria-controls="mobile-routes-menu"
          onClick={onToggleMobileNav}
          className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/50 px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
        >
          Tools <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </div>

      {mobileNavOpen && (
        <nav
          id="mobile-routes-menu"
          aria-label="Workspace tools"
          className="md:hidden absolute right-4 top-full mt-2 w-52 rounded-xl border border-slate-800 bg-slate-950 p-2 shadow-2xl z-40 space-y-1"
        >
          {WORKSPACE_NAV_ITEMS.map(({ href, icon: NavIcon, label }) => (
            <Link
              key={href}
              href={href}
              onClick={onCloseMobileNav}
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-900 hover:text-white"
            >
              <NavIcon className="h-4 w-4 text-indigo-400" />
              {label}
            </Link>
          ))}
          <button
            type="button"
            onClick={() => {
              onCloseMobileNav();
              onExportCsv();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-indigo-300 hover:bg-slate-900"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
        </nav>
      )}
    </header>
  );
}
