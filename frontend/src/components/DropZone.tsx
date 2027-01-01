"use client";

import React, { useState, useCallback, useRef } from "react";
import { Loader2, UploadCloud } from "lucide-react";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const ALLOWED_EXTENSIONS = [".pdf", ".docx", ".txt"];

interface DropZoneProps {
  onUpload?: (file: File) => void;
  onUploadFiles?: (files: File[]) => void;
  onValidationError?: (message: string) => void;
  isUploading: boolean;
  uploadProgress: number;
  uploadLabel?: string;
}

export function DropZone({
  onUpload,
  onUploadFiles,
  onValidationError,
  isUploading,
  uploadProgress,
  uploadLabel,
}: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const validateAndDispatch = useCallback(
    (fileList: FileList | null | undefined) => {
      if (!fileList || fileList.length === 0) return;
      const validFiles: File[] = [];
      for (const file of Array.from(fileList)) {
        const lower = file.name.toLowerCase();
        if (!ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
          onValidationError?.("Only PDF, DOCX, and TXT contracts are supported.");
          continue;
        }
        if (file.size === 0) {
          onValidationError?.(`"${file.name}" is empty.`);
          continue;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          onValidationError?.(`"${file.name}" exceeds the 50 MB client limit.`);
          continue;
        }
        validFiles.push(file);
      }
      if (validFiles.length === 0) return;
      if (onUploadFiles) {
        onUploadFiles(validFiles);
      } else if (onUpload) {
        onUpload(validFiles[0]);
      }
    },
    [onUpload, onUploadFiles, onValidationError]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      validateAndDispatch(e.dataTransfer.files);
    },
    [validateAndDispatch]
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    validateAndDispatch(files);
    e.target.value = "";
  };

  return (
    <div
      role="button"
      tabIndex={isUploading ? -1 : 0}
      aria-disabled={isUploading}
      aria-label="Dropzone for contract upload"
      onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragging(false);
        }
      }}
      onDrop={handleDrop}
      onClick={() => !isUploading && inputRef.current?.click()}
      onKeyDown={(e) => {
        if (!isUploading && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      className={`relative flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 text-center cursor-pointer transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
        isDragging
          ? "border-indigo-400 bg-indigo-950/20 scale-[1.01]"
          : "border-slate-800 bg-slate-900/20 hover:border-indigo-700 hover:bg-indigo-950/10"
      } ${isUploading ? "pointer-events-none" : ""}`}
    >
      <label htmlFor="contract-file-input" className="sr-only">
        Upload contract file (PDF, DOCX, or TXT)
      </label>
      <input
        id="contract-file-input"
        ref={inputRef}
        aria-label="Upload contract file (PDF, DOCX, or TXT)"
        type="file"
        multiple={Boolean(onUploadFiles)}
        accept=".pdf,.docx,.txt"
        className="hidden"
        onClick={(e) => e.stopPropagation()}
        onChange={handleChange}
      />

      {isUploading ? (
        <>
          <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
          <div className="w-full max-w-xs">
            <div className="flex justify-between text-xs text-slate-400 mb-1.5">
              <span className="truncate">{uploadLabel || "Uploading & parsing layout..."}</span>
              <span className="font-semibold text-white shrink-0 ml-2">{uploadProgress}%</span>
            </div>
            <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-300"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-indigo-950/50 border border-indigo-900/30">
            <UploadCloud className="h-7 w-7 text-indigo-400" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-200">
              Drop contract file{onUploadFiles ? "s" : ""} here
            </p>
            <p className="text-xs text-slate-500 mt-1">
              PDF, DOCX, or TXT — max 50 MB each
            </p>
          </div>
          <span className="text-xs text-indigo-400 font-semibold border border-indigo-900/30 bg-indigo-950/20 rounded-lg px-3 py-1">
            Browse files
          </span>
        </>
      )}
    </div>
  );
}
