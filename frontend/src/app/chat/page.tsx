"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Shield, MessageSquare, Send, Loader2,
  BookOpen, HelpCircle, FileText, CheckCircle2, PanelRightOpen, X
} from "lucide-react";
import { documentsApi, type Document } from "@/lib/api";
import { SubpageHeader } from "@/components/SubpageHeader";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";

interface Message {
  role: "user" | "assistant";
  content: string;
  citations?: Array<{ text: string; page_number: number }>;
}

export default function ContractChatPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { error: toastError } = useToast();

  const [documents, setDocuments] = useState<Document[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [loadingDocs, setLoadingDocs] = useState<boolean>(true);
  
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState<string>("");
  const [sending, setSending] = useState<boolean>(false);
  const [citationsOpen, setCitationsOpen] = useState<boolean>(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const selectedDocIdRef = useRef<string>("");
  selectedDocIdRef.current = selectedDocId;

  useEffect(() => {
    if (!authLoading && !isAuthenticated) router.push("/login");
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    const fetchDocs = async () => {
      if (!isAuthenticated) return;
      try {
        const list = await documentsApi.listAll();
        const completed = list.filter((d) => d.status === "COMPLETED");
        setDocuments(completed);
        if (completed.length > 0) {
          setSelectedDocId(String(completed[0].id));
        }
      } catch (e: any) {
        toastError("Failed to load documents", e?.message || "Check API connection.");
      } finally {
        setLoadingDocs(false);
      }
    };
    fetchDocs();
  }, [isAuthenticated, toastError]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDocId) {
      toastError("Selection Required", "Please select a contract to converse with.");
      return;
    }
    if (!input.trim()) return;

    const targetDocId = selectedDocId;
    const userMessage: Message = { role: "user", content: input };
    const historyPayload = messages.map((m) => ({
      role: m.role,
      content: m.content
    }));
    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setSending(true);

    try {
      const res = await documentsApi.chat(Number(targetDocId), userMessage.content, historyPayload);
      if (selectedDocIdRef.current !== targetDocId) return;

      const assistantMessage: Message = {
        role: "assistant",
        content: res.answer,
        citations: res.citations
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (e: any) {
      toastError("Message Failed", e?.message || "Chat helper is offline.");
    } finally {
      setSending(false);
    }
  };

  const activeDoc = documents.find((d) => String(d.id) === selectedDocId);

  if (authLoading || !isAuthenticated || loadingDocs) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
      </div>
    );
  }

  // Get citations from the last assistant message
  const lastAssistantMsg = [...messages].reverse().find((m) => m.role === "assistant");
  const activeCitations = lastAssistantMsg?.citations || [];

  return (
    <div className="h-dvh overflow-hidden bg-slate-950 text-slate-100 flex flex-col">
      {/* Top nav */}
      <SubpageHeader
        title="Conversational RAG Chat"
        icon={<MessageSquare className="h-4 w-4 text-indigo-400" />}
        currentPath="/chat"
      />

      {/* Main chat workspace split layout */}
      <div className="flex-1 flex overflow-hidden min-h-0 relative">
        {/* Left Side: Chat Panel */}
        <main className="flex-1 flex flex-col bg-slate-950/40 border-r border-slate-900 min-w-0 min-h-0">
          {/* Contract Selector Header */}
          <div className="border-b border-slate-900 bg-slate-950/40 p-4 shrink-0">
            <div className="max-w-3xl mx-auto flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3 flex-wrap">
                <label htmlFor="chat-doc-select" className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Select Document:</label>
                <select
                  id="chat-doc-select"
                  value={selectedDocId}
                  disabled={sending}
                  onChange={(e) => {
                    setSelectedDocId(e.target.value);
                    setMessages([]); // Clear chat history on document switch
                  }}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-200 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                >
                  <option value="">— Select Contract —</option>
                  {documents.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => setCitationsOpen((v) => !v)}
                className="lg:hidden inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white transition-colors"
              >
                <PanelRightOpen className="h-3.5 w-3.5 text-indigo-400" />
                Citations ({activeCitations.length})
              </button>
            </div>
          </div>

          {/* Messages list */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.length === 0 ? (
                <div className="text-center py-20 space-y-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600/10 border border-indigo-900/30 mx-auto">
                    <MessageSquare className="h-6 w-6 text-indigo-400" />
                  </div>
                  <h3 className="text-sm font-bold text-white">Chat with {activeDoc?.name || "your contract"}</h3>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto leading-normal">
                    Ask questions about service levels, liabilities, warranties, or specific policy rules.
                  </p>
                </div>
              ) : (
                messages.map((m, idx) => {
                  const isUser = m.role === "user";
                  return (
                    <div
                      key={idx}
                      className={`flex gap-4 ${isUser ? "justify-end" : "justify-start"}`}
                    >
                      {!isUser && (
                        <div className="h-8 w-8 rounded-lg bg-indigo-600/20 border border-indigo-900/30 shrink-0 flex items-center justify-center">
                          <Shield className="h-4 w-4 text-indigo-400" />
                        </div>
                      )}
                      <div className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                        isUser
                          ? "bg-indigo-600 text-white font-medium"
                          : "bg-slate-900 border border-slate-800 text-slate-200"
                      }`}>
                        {m.content}
                      </div>
                    </div>
                  );
                })
              )}

              {sending && (
                <div className="flex gap-4 justify-start">
                  <div className="h-8 w-8 rounded-lg bg-indigo-600/20 border border-indigo-900/30 shrink-0 flex items-center justify-center">
                    <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                  </div>
                  <div className="rounded-xl px-4 py-3 bg-slate-900 border border-slate-800 text-slate-400 text-sm flex items-center gap-2">
                    <span className="flex gap-1">
                      <span className="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
                      <span className="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                      <span className="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
                    </span>
                    Auditing context...
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* Chat input footer */}
          <div className="border-t border-slate-900 bg-slate-950/40 p-4 shrink-0">
            <form onSubmit={handleSend} className="max-w-3xl mx-auto flex gap-3">
              <input
                aria-label="Ask a compliance question about the contract"
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={selectedDocId ? "Ask a question about the contract clauses..." : "Select a contract above to start chatting"}
                disabled={!selectedDocId || sending}
                className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-4 py-3 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                aria-label="Send message"
                disabled={!selectedDocId || sending || !input.trim()}
                className="rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 text-white px-4 flex items-center justify-center transition-colors shadow-lg"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </main>

        {/* Mobile Citations backdrop */}
        {citationsOpen && (
          <div
            aria-hidden="true"
            className="fixed inset-0 z-30 bg-black/60 lg:hidden"
            onClick={() => setCitationsOpen(false)}
          />
        )}

        {/* Right Side: Citations sidebar panel */}
        <aside className={`${citationsOpen ? "flex fixed inset-y-0 right-0 z-40 shadow-2xl" : "hidden"} lg:static lg:z-auto lg:flex w-80 max-w-full bg-slate-950 lg:bg-slate-950/20 border-l border-slate-900 flex-col overflow-hidden`}>
          <div className="p-4 border-b border-slate-900 shrink-0 flex items-start justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                <BookOpen className="h-4 w-4" /> Grounding Citations
              </h3>
              <p className="text-[10px] text-slate-500 mt-1 leading-normal">
                Direct verbatim proofs matched from the contract to answer the query.
              </p>
            </div>
            <button
              type="button"
              aria-label="Close citations drawer"
              onClick={() => setCitationsOpen(false)}
              className="lg:hidden rounded-lg border border-slate-800 p-1 text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {activeCitations.length === 0 ? (
              <div className="text-center py-20 space-y-2">
                <FileText className="h-8 w-8 text-slate-800 mx-auto" />
                <p className="text-[10px] text-slate-600 font-medium">No citations loaded yet</p>
              </div>
            ) : (
              activeCitations.map((c, index) => (
                <div key={index} className="rounded-lg border border-slate-900 bg-slate-900/20 p-3.5 space-y-2">
                  <div className="flex justify-between items-center text-[10px] font-mono">
                    <span className="text-indigo-400 font-bold">Citation #{index + 1}</span>
                    <span className="text-slate-500">Page {c.page_number}</span>
                  </div>
                  <blockquote className="border-l border-indigo-600/30 pl-2 text-xs text-slate-400 leading-relaxed italic">
                    "{c.text}"
                  </blockquote>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
