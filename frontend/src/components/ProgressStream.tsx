"use client";

import React, { useState, useEffect, useRef } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { auditsApi, type StreamProgressEvent } from "@/lib/api";

interface ProgressStreamProps {
  jobId: number;
  onComplete: () => void;
  onError: () => void;
}

export function ProgressStream({ jobId, onComplete, onError }: ProgressStreamProps) {
  const [steps, setSteps] = useState<StreamProgressEvent[]>([]);
  const [done, setDone] = useState(false);
  const onCompleteRef = useRef(onComplete);
  const onErrorRef = useRef(onError);
  onCompleteRef.current = onComplete;
  onErrorRef.current = onError;

  useEffect(() => {
    setSteps([]);
    setDone(false);
    const stream = auditsApi.streamProgress(
      jobId,
      (data) => {
        setSteps((prev) =>
          [...prev.filter((s) => s.step !== data.step), data].sort((a, b) => a.step - b.step)
        );
        if (data.done) {
          setDone(true);
        }
      },
      () => onCompleteRef.current(),
      () => onErrorRef.current(),
      { preferWebSocket: true }
    );
    return () => stream.close();
  }, [jobId]);

  if (steps.length === 0) {
    return (
      <div className="flex items-center gap-2 text-xs text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
        Connecting to live audit stream...
      </div>
    );
  }

  const terminalEvent =
    steps.find((s) => s.status === "FAILED" || s.status === "TIMEOUT") ??
    steps.find((s) => s.done) ??
    steps[steps.length - 1];
  const maxStep = Math.max(...steps.map((s) => s.step));
  const total = Math.max(terminalEvent.total || 1, maxStep);
  const isFailure = terminalEvent.status === "FAILED" || terminalEvent.status === "TIMEOUT";
  const pct = done || isFailure ? 100 : Math.min(99, Math.round((maxStep / total) * 100));

  return (
    <div className="space-y-2.5">
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>
            Step {Math.min(maxStep, total)} of {total}
          </span>
          <span className={`font-semibold ${isFailure ? "text-rose-400" : "text-indigo-300"}`}>
            {terminalEvent.status || (done ? "COMPLETED" : "PROCESSING")} ({pct}%)
          </span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              isFailure ? "bg-rose-500" : "bg-gradient-to-r from-indigo-500 to-emerald-500"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        {steps.map((s) => {
          const stepFailed = s.status === "FAILED" || s.status === "TIMEOUT";
          const stepDone = !stepFailed && ((done && s.step === maxStep) || s.step < maxStep);
          return (
            <div key={s.step} className="flex items-center gap-2 text-xs">
              {stepFailed ? (
                <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
              ) : stepDone ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400 shrink-0" />
              )}
              <span
                className={
                  stepFailed
                    ? "text-rose-300 font-medium"
                    : stepDone
                      ? "text-slate-400"
                      : "text-slate-200 font-medium"
                }
              >
                {s.message}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
