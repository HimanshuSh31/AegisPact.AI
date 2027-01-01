"use client";

import React, { useState, useEffect, useRef } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { auditsApi } from "@/lib/api";

interface ProgressStreamProps {
  jobId: number;
  onComplete: () => void;
  onError: () => void;
}

export function ProgressStream({ jobId, onComplete, onError }: ProgressStreamProps) {
  const [steps, setSteps] = useState<Array<{ message: string; step: number; total: number }>>([]);
  const [done, setDone] = useState(false);
  const onCompleteRef = useRef(onComplete);
  const onErrorRef = useRef(onError);
  onCompleteRef.current = onComplete;
  onErrorRef.current = onError;

  useEffect(() => {
    const es = auditsApi.streamProgress(
      jobId,
      (data) => {
        setSteps((prev) => [...prev.filter((s) => s.step !== data.step), data]);
        if (data.done) {
          setDone(true);
        }
      },
      () => onCompleteRef.current(),
      () => onErrorRef.current()
    );
    return () => es.close();
  }, [jobId]);

  if (steps.length === 0) {
    return (
      <div className="flex items-center gap-2 text-xs text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
        Connecting to audit stream...
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {steps.map((s) => (
        <div key={s.step} className="flex items-center gap-2 text-xs">
          {done || s.step < steps.length ? (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400 shrink-0" />
          )}
          <span className={done || s.step < steps.length ? "text-slate-400" : "text-slate-200 font-medium"}>
            {s.message}
          </span>
        </div>
      ))}
    </div>
  );
}
