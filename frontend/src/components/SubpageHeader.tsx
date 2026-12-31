"use client";

import React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Search,
  Shield,
  Clock,
  MessageSquare,
  GitCompare,
  Users,
} from "lucide-react";
import { APP_BASE_PATH, DASHBOARD_HREF, DemoStore } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";

interface SubpageHeaderProps {
  title: string;
  icon: React.ReactNode;
  currentPath?: string;
  rightContent?: React.ReactNode;
  onDemoReset?: () => void;
}

const NAV_ITEMS = [
  { href: "/search", label: "Explorer", icon: Search },
  { href: "/frameworks-builder", label: "Policies", icon: Shield },
  { href: "/scheduler", label: "Scheduler", icon: Clock },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/compare", label: "Compare", icon: GitCompare },
  { href: "/team", label: "Team", icon: Users },
];

export function SubpageHeader({
  title,
  icon,
  currentPath,
  rightContent,
  onDemoReset,
}: SubpageHeaderProps) {
  const { isDemo, logout } = useAuth();
  const { info: toastInfo } = useToast();

  return (
    <>
      <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-900 bg-slate-950/85 backdrop-blur-xl px-4 sm:px-6 py-3.5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <a
            href={DASHBOARD_HREF}
            className="flex items-center gap-1.5 text-slate-400 hover:text-white transition-colors text-xs sm:text-sm font-medium shrink-0"
          >
            <ArrowLeft className="h-4 w-4" /> Dashboard
          </a>
          <div className="h-4 w-px bg-slate-800 shrink-0" />
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600/20 border border-indigo-900/40 shrink-0">
              {icon}
            </div>
            <span className="text-sm font-semibold text-slate-200 truncate">{title}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <nav className="hidden md:flex items-center gap-1.5" aria-label="Workspace tools">
            {NAV_ITEMS.map(({ href, label, icon: NavIcon }) => {
              const active = currentPath === href;
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "border-indigo-700/60 bg-indigo-950/60 text-indigo-200"
                      : "border-slate-800/80 text-slate-400 hover:text-white hover:border-slate-700"
                  }`}
                >
                  <NavIcon className="h-3.5 w-3.5" />
                  {label}
                </Link>
              );
            })}
          </nav>
          {rightContent}
        </div>
      </header>

      {isDemo && (
        <div className="border-b border-indigo-900/40 bg-indigo-950/30 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <p className="text-indigo-200">
            <span className="font-semibold text-indigo-300">Interactive Demo Mode:</span>{" "}
            Changes persist locally in browser storage.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                DemoStore.reset();
                toastInfo("Demo reset", "Sample contracts and audits restored.");
                if (onDemoReset) {
                  onDemoReset();
                } else {
                  window.location.reload();
                }
              }}
              className="rounded-md border border-indigo-700/50 bg-indigo-950/60 px-2.5 py-1 font-medium text-indigo-200 hover:bg-indigo-900/60 transition-colors"
            >
              Reset Demo
            </button>
            <button
              type="button"
              onClick={() => {
                logout();
                window.location.assign(`${APP_BASE_PATH}/login/`);
              }}
              className="rounded-md border border-slate-700 bg-slate-900/70 px-2.5 py-1 font-medium text-slate-300 hover:text-white transition-colors"
            >
              Exit Demo
            </button>
          </div>
        </div>
      )}
    </>
  );
}
