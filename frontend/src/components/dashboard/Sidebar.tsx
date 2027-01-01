"use client";

import React from "react";
import {
  Activity,
  BarChart3,
  BookOpen,
  Database,
  FileText,
  LogOut,
  Shield,
  X,
} from "lucide-react";

export type DashboardView = "dashboard" | "contracts" | "frameworks" | "ragas";

interface SidebarProps {
  currentView: DashboardView;
  onSelectView: (view: DashboardView) => void;
  sidebarOpen: boolean;
  onCloseSidebar: () => void;
  isDemo: boolean;
  apiStatus: "online" | "degraded" | "offline";
  onSignOut: () => void;
}

const NAV_VIEWS: Array<{ id: DashboardView; icon: typeof Database; label: string }> = [
  { id: "dashboard", icon: Database, label: "Dashboard" },
  { id: "contracts", icon: FileText, label: "Legal Contracts" },
  { id: "frameworks", icon: BookOpen, label: "Frameworks" },
  { id: "ragas", icon: BarChart3, label: "MLOps Quality Ragas" },
];

export function Sidebar({
  currentView,
  onSelectView,
  sidebarOpen,
  onCloseSidebar,
  isDemo,
  apiStatus,
  onSignOut,
}: SidebarProps) {
  return (
    <aside
      className={`
        fixed lg:static inset-y-0 left-0 z-50
        w-64 border-r border-slate-900 bg-slate-950 lg:bg-slate-950/80
        p-6 flex flex-col gap-8 shrink-0
        transition-transform duration-300 ease-in-out
        ${sidebarOpen ? "translate-x-0 visible" : "-translate-x-full invisible lg:visible lg:translate-x-0"}
      `}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 shadow-lg shadow-indigo-600/30">
            <Shield className="h-6 w-6 text-white" />
          </div>
          <div>
            <span className="text-xl font-bold tracking-tight bg-gradient-to-r from-white to-slate-400 bg-clip-text text-transparent">
              AEGISPACT
            </span>
            <span className="text-xs block text-indigo-500 font-semibold tracking-widest uppercase">
              AUDITOR
            </span>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={onCloseSidebar}
          className="lg:hidden text-slate-500 hover:text-white p-1"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex flex-col gap-1.5 flex-1">
        <p className="text-[10px] font-bold text-slate-500 tracking-wider uppercase mb-2">Workspace</p>
        {NAV_VIEWS.map(({ id, icon: Icon, label }) => (
          <button
            type="button"
            key={id}
            onClick={() => {
              onSelectView(id);
              onCloseSidebar();
            }}
            className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-all text-left ${
              currentView === id
                ? "bg-indigo-950/40 border border-indigo-900/30 text-indigo-200"
                : "text-slate-400 hover:bg-slate-900/50 hover:text-white"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </nav>

      <div className="space-y-3">
        <div className="rounded-xl border border-indigo-900/30 bg-indigo-950/20 p-4">
          <div className="flex items-center gap-2 mb-2 text-indigo-400 text-xs font-semibold">
            <Activity className="h-4 w-4" /> System
          </div>
          <p className="text-[10px] text-slate-400">API Status</p>
          <p
            className={`text-sm font-bold mt-0.5 ${
              isDemo
                ? "text-indigo-400"
                : apiStatus === "online"
                  ? "text-emerald-400"
                  : apiStatus === "degraded"
                    ? "text-amber-400"
                    : "text-rose-400"
            }`}
          >
            {isDemo ? "● Demo Mode" : apiStatus === "online" ? "● Online" : apiStatus === "degraded" ? "● Degraded" : "● Offline"}
          </p>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="flex w-full items-center gap-2 rounded-lg px-3.5 py-2.5 text-sm text-slate-500 hover:text-rose-400 hover:bg-rose-950/20 transition-all"
        >
          <LogOut className="h-4 w-4" /> {isDemo ? "Exit Demo" : "Sign Out"}
        </button>
      </div>
    </aside>
  );
}
