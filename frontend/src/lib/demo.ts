/**
 * AegisPact.AI — Client-Side Interactive Demo Store
 * Powers the live static GitHub Pages deployment when no backend API is connected.
 */

import type {
  AuditFinding,
  AuditJob,
  AuditSchedule,
  Document,
  Framework,
  OrgActivityEntry,
  OrganizationSettings,
  User,
} from "./api";

const DEMO_FLAG_KEY = "aegispact_demo_mode";
const DEMO_STATE_KEY = "aegispact_demo_state_v2";

interface DemoChunk {
  page_number: number;
  text: string;
}

interface DemoState {
  user: User;
  teamUsers?: User[];
  orgSettings?: OrganizationSettings;
  activityLog?: OrgActivityEntry[];
  documents: Document[];
  frameworks: Framework[];
  jobs: AuditJob[];
  findingsByJob: Record<number, AuditFinding[]>;
  schedules: AuditSchedule[];
  chunksByDoc: Record<number, DemoChunk[]>;
  nextId: number;
}

function buildInitialState(): DemoState {
  return {
    user: {
      id: 1,
      email: "demo@aegispact.ai",
      full_name: "Demo Legal Auditor",
      organization_id: 1,
      is_admin: true,
      role: "ADMIN",
      is_active: true,
    },
    teamUsers: [
      {
        id: 1,
        email: "demo@aegispact.ai",
        full_name: "Demo Legal Auditor",
        organization_id: 1,
        is_admin: true,
        role: "ADMIN",
        is_active: true,
      },
      {
        id: 2,
        email: "reviewer@aegispact.ai",
        full_name: "Sarah Legal Reviewer",
        organization_id: 1,
        is_admin: false,
        role: "AUDITOR",
        is_active: true,
      },
    ],
    orgSettings: {
      id: 1,
      name: "AegisPact Demo Legal",
      slack_webhook_url: null,
      notification_email: "compliance@aegispact.ai",
      notify_on_complete: true,
    },
    activityLog: [
      {
        id: 1,
        organization_id: 1,
        actor_id: 1,
        actor_email: "demo@aegispact.ai",
        action: "audit.started",
        resource_type: "audit_job",
        resource_id: "102",
        detail: "Completed audit of 'Acme_Master_SaaS_Agreement_v2.pdf'.",
        created_at: "2026-12-30T14:16:48Z",
      },
      {
        id: 2,
        organization_id: 1,
        actor_id: 1,
        actor_email: "demo@aegispact.ai",
        action: "document.uploaded",
        resource_type: "document",
        resource_id: "3",
        detail: "Uploaded 'EU_Subprocessor_DPA_Addendum.docx'.",
        created_at: "2026-12-31T08:00:00Z",
      },
    ],
    documents: [
      {
        id: 1,
        name: "Acme_Master_SaaS_Agreement_v1.pdf",
        file_type: ".pdf",
        size_bytes: 412890,
        status: "COMPLETED",
        created_at: "2026-12-28T09:30:00Z",
        organization_id: 1,
        uploader_id: 1,
      },
      {
        id: 2,
        name: "Acme_Master_SaaS_Agreement_v2.pdf",
        file_type: ".pdf",
        size_bytes: 428150,
        status: "COMPLETED",
        created_at: "2026-12-30T14:15:00Z",
        organization_id: 1,
        uploader_id: 1,
      },
      {
        id: 3,
        name: "EU_Subprocessor_DPA_Addendum.docx",
        file_type: ".docx",
        size_bytes: 194220,
        status: "COMPLETED",
        created_at: "2026-12-31T08:00:00Z",
        organization_id: 1,
        uploader_id: 1,
      },
    ],
    frameworks: [
      {
        id: 1,
        name: "SOC 2 & Enterprise SaaS Security",
        description: "Baseline vendor security, encryption, SLA, and breach notification controls.",
        organization_id: null,
        rules: [
          {
            rule_id: "SOC2-ENC-01",
            title: "Encryption at Rest & In Transit",
            description: "Customer data must be encrypted at rest using AES-256 and in transit using TLS 1.2+.",
            severity: "HIGH",
          },
          {
            rule_id: "SOC2-INC-02",
            title: "Security Incident Notification Window",
            description: "Vendor must notify Customer within 48 hours of confirming a security breach.",
            severity: "HIGH",
          },
          {
            rule_id: "SOC2-SLA-03",
            title: "Production Uptime Commitment",
            description: "Service availability SLA must guarantee at least 99.9% monthly uptime with service credits.",
            severity: "MEDIUM",
          },
          {
            rule_id: "SOC2-SUB-04",
            title: "Physical Media Destruction Clause",
            description: "Legacy magnetic tape disposal requirements if Vendor operates customer-managed hardware.",
            severity: "LOW",
          },
        ],
      },
      {
        id: 2,
        name: "GDPR Data Processing Addendum",
        description: "EU controller-processor obligations under Articles 28, 32, and Chapter V.",
        organization_id: null,
        rules: [
          {
            rule_id: "GDPR-ART28-01",
            title: "Subprocessor Prior Written Notice",
            description: "Processor must give at least 30 days prior notice before engaging new subprocessors.",
            severity: "HIGH",
          },
          {
            rule_id: "GDPR-XFER-02",
            title: "EU Standard Contractual Clauses",
            description: "Cross-border transfers outside the EEA must incorporate 2021 EU SCCs.",
            severity: "HIGH",
          },
          {
            rule_id: "GDPR-DEL-03",
            title: "Post-Termination Data Return & Deletion",
            description: "All personal data must be returned or securely purged within 30 days after termination.",
            severity: "MEDIUM",
          },
        ],
      },
    ],
    jobs: [
      {
        id: 101,
        document_id: 1,
        framework_id: 1,
        status: "COMPLETED",
        score: 33.3,
        started_at: "2026-12-28T09:32:00Z",
        completed_at: "2026-12-28T09:32:42Z",
        run_by_id: 1,
        telemetry: {
          provider: "openai",
          model: "gpt-4o-mini",
          rules_evaluated: 4,
          total_tokens: 3420,
          total_llm_ms: 1920,
          concurrency: 4,
        },
        eval_result: {
          faithfulness: 0.91,
          answer_relevance: 0.88,
          context_recall: 0.86,
          eval_mode: "ragas",
        },
      },
      {
        id: 102,
        document_id: 2,
        framework_id: 1,
        status: "COMPLETED",
        score: 100.0,
        started_at: "2026-12-30T14:16:10Z",
        completed_at: "2026-12-30T14:16:48Z",
        run_by_id: 1,
        telemetry: {
          provider: "openai",
          model: "gpt-4o-mini",
          rules_evaluated: 4,
          total_tokens: 3180,
          total_llm_ms: 1750,
          concurrency: 4,
        },
        eval_result: {
          faithfulness: 0.96,
          answer_relevance: 0.94,
          context_recall: 0.93,
          eval_mode: "ragas",
        },
      },
      {
        id: 103,
        document_id: 3,
        framework_id: 2,
        status: "COMPLETED",
        score: 66.7,
        started_at: "2026-12-31T08:05:00Z",
        completed_at: "2026-12-31T08:05:31Z",
        run_by_id: 1,
        telemetry: {
          provider: "gemini",
          model: "gemini-2.0-flash",
          rules_evaluated: 3,
          total_tokens: 2610,
          total_llm_ms: 1410,
          concurrency: 4,
        },
        eval_result: {
          faithfulness: 0.93,
          answer_relevance: 0.9,
          context_recall: 0.89,
          eval_mode: "llm_judge",
        },
      },
    ],
    findingsByJob: {
      101: [
        {
          id: 1001,
          audit_job_id: 101,
          rule_id: "SOC2-ENC-01",
          rule_title: "Encryption at Rest & In Transit",
          verdict: "COMPLIANT",
          severity: "INFO",
          page_number: 3,
          clause_text: "Section 6.1: Provider encrypts all Customer Data at rest using AES-256 and in transit via TLS 1.2 or higher.",
          explanation: "Section 6.1 explicitly satisfies both AES-256 storage encryption and TLS 1.2+ transport requirements.",
          remediation: null,
          is_overridden: false,
        },
        {
          id: 1002,
          audit_job_id: 101,
          rule_id: "SOC2-INC-02",
          rule_title: "Security Incident Notification Window",
          verdict: "NON_COMPLIANT",
          severity: "HIGH",
          page_number: 5,
          clause_text: "Section 8.2: Provider shall notify Customer within seven (7) business days after verifying an unauthorized disclosure.",
          explanation: "The 7 business day notice window exceeds the required 48-hour breach notification SLA.",
          remediation: "Amend Section 8.2 to: 'Provider shall notify Customer without undue delay and no later than forty-eight (48) hours after confirming a Security Incident affecting Customer Data.'",
          is_overridden: false,
        },
        {
          id: 1003,
          audit_job_id: 101,
          rule_id: "SOC2-SLA-03",
          rule_title: "Production Uptime Commitment",
          verdict: "WARNING",
          severity: "MEDIUM",
          page_number: 7,
          clause_text: "Section 10.1: Provider targets 99.5% availability on a best-efforts basis without explicit service credits.",
          explanation: "Targets 99.5% best-efforts uptime below the 99.9% threshold and omits credit remedies.",
          remediation: "Revise Section 10.1 to guarantee at least 99.9% monthly uptime backed by tiered service fee credits.",
          is_overridden: false,
        },
        {
          id: 1004,
          audit_job_id: 101,
          rule_id: "SOC2-SUB-04",
          rule_title: "Physical Media Destruction Clause",
          verdict: "NOT_APPLICABLE",
          severity: "INFO",
          page_number: 2,
          clause_text: "Section 2.4: Platform is delivered exclusively as a multi-tenant cloud SaaS offering with no on-premise customer hardware.",
          explanation: "Multi-tenant cloud SaaS scope makes physical media tape disposal controls not applicable.",
          remediation: null,
          is_overridden: false,
        },
      ],
      102: [
        {
          id: 1005,
          audit_job_id: 102,
          rule_id: "SOC2-ENC-01",
          rule_title: "Encryption at Rest & In Transit",
          verdict: "COMPLIANT",
          severity: "INFO",
          page_number: 3,
          clause_text: "Section 6.1: Provider encrypts all Customer Data at rest using AES-256-GCM and in transit via TLS 1.3.",
          explanation: "Upgraded to AES-256-GCM and TLS 1.3, exceeding baseline requirements.",
          is_overridden: false,
        },
        {
          id: 1006,
          audit_job_id: 102,
          rule_id: "SOC2-INC-02",
          rule_title: "Security Incident Notification Window",
          verdict: "COMPLIANT",
          severity: "INFO",
          page_number: 5,
          clause_text: "Section 8.2 (Revised): Provider will notify Customer within 36 hours of confirming any security breach affecting Customer Data.",
          explanation: "Redlined amendment tightens breach notice to 36 hours, within the 48-hour cap.",
          is_overridden: false,
        },
        {
          id: 1007,
          audit_job_id: 102,
          rule_id: "SOC2-SLA-03",
          rule_title: "Production Uptime Commitment",
          verdict: "COMPLIANT",
          severity: "INFO",
          page_number: 7,
          clause_text: "Section 10.1 (Revised): Provider guarantees 99.95% monthly uptime backed by a 10% service credit schedule.",
          explanation: "Guarantees 99.95% monthly availability with binding fee credits.",
          is_overridden: false,
        },
        {
          id: 1008,
          audit_job_id: 102,
          rule_id: "SOC2-SUB-04",
          rule_title: "Physical Media Destruction Clause",
          verdict: "NOT_APPLICABLE",
          severity: "INFO",
          page_number: 2,
          clause_text: "Section 2.4: Platform is delivered exclusively as a cloud SaaS offering.",
          explanation: "Not applicable for pure cloud-hosted SaaS delivery.",
          is_overridden: false,
        },
      ],
      103: [
        {
          id: 1009,
          audit_job_id: 103,
          rule_id: "GDPR-ART28-01",
          rule_title: "Subprocessor Prior Written Notice",
          verdict: "COMPLIANT",
          severity: "INFO",
          page_number: 2,
          clause_text: "Clause 4.2: Processor shall notify Controller in writing at least thirty (30) days before authorizing any new Subprocessor.",
          explanation: "Meets the 30-day advance written notice period and allows objection rights.",
          is_overridden: false,
        },
        {
          id: 1010,
          audit_job_id: 103,
          rule_id: "GDPR-XFER-02",
          rule_title: "EU Standard Contractual Clauses",
          verdict: "COMPLIANT",
          severity: "INFO",
          page_number: 4,
          clause_text: "Schedule 3 incorporates Commission Implementing Decision (EU) 2021/914 Module Two (Controller-to-Processor) SCCs.",
          explanation: "Valid 2021 EU SCC Module Two framework is incorporated into Schedule 3.",
          is_overridden: false,
        },
        {
          id: 1011,
          audit_job_id: 103,
          rule_id: "GDPR-DEL-03",
          rule_title: "Post-Termination Data Return & Deletion",
          verdict: "WARNING",
          severity: "MEDIUM",
          page_number: 6,
          clause_text: "Clause 9.3: Processor will delete backups in accordance with standard quarterly rotation schedules unless prohibited by law.",
          explanation: "Primary data deletion timeline is clear, but encrypted backup retention extends up to 90 days.",
          remediation: "Specify in Clause 9.3 that active customer data is purged within 30 days and backup archives remain isolated and encrypted until scheduled purge <= 60 days.",
          is_overridden: false,
        },
      ],
    },
    schedules: [
      {
        id: 1,
        document_id: 2,
        framework_id: 1,
        cron_expression: "0 9 * * 1",
        is_active: true,
        next_run_at: "2027-01-04T09:00:00Z",
        created_at: "2026-12-30T14:30:00Z",
      },
    ],
    chunksByDoc: {
      1: [
        { page_number: 2, text: "Section 2.4: Platform is delivered exclusively as a multi-tenant cloud SaaS offering with no on-premise customer hardware." },
        { page_number: 3, text: "Section 6.1: Provider encrypts all Customer Data at rest using AES-256 and in transit via TLS 1.2 or higher." },
        { page_number: 5, text: "Section 8.2: Provider shall notify Customer within seven (7) business days after verifying an unauthorized disclosure." },
        { page_number: 7, text: "Section 10.1: Provider targets 99.5% availability on a best-efforts basis without explicit service credits." },
      ],
      2: [
        { page_number: 2, text: "Section 2.4: Platform is delivered exclusively as a cloud SaaS offering." },
        { page_number: 3, text: "Section 6.1: Provider encrypts all Customer Data at rest using AES-256-GCM and in transit via TLS 1.3." },
        { page_number: 5, text: "Section 8.2 (Revised): Provider will notify Customer within 36 hours of confirming any security breach affecting Customer Data." },
        { page_number: 7, text: "Section 10.1 (Revised): Provider guarantees 99.95% monthly uptime backed by a 10% service credit schedule." },
      ],
      3: [
        { page_number: 2, text: "Clause 4.2: Processor shall notify Controller in writing at least thirty (30) days before authorizing any new Subprocessor." },
        { page_number: 4, text: "Schedule 3 incorporates Commission Implementing Decision (EU) 2021/914 Module Two (Controller-to-Processor) SCCs." },
        { page_number: 6, text: "Clause 9.3: Processor will delete backups in accordance with standard quarterly rotation schedules unless prohibited by law." },
      ],
    },
    nextId: 2000,
  };
}

let memoryState: DemoState | null = null;

function loadState(): DemoState {
  if (memoryState) return memoryState;
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(DEMO_STATE_KEY);
      if (raw) {
        memoryState = JSON.parse(raw) as DemoState;
        return memoryState;
      }
    } catch {
      // fall through
    }
  }
  memoryState = buildInitialState();
  return memoryState;
}

function saveState(state: DemoState): void {
  memoryState = state;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(DEMO_STATE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota limits
    }
  }
}

function pushActivity(state: DemoState, action: string, resource_type: string, resource_id: string | number, detail: string) {
  const list = state.activityLog ?? [];
  state.activityLog = [
    {
      id: ++state.nextId,
      organization_id: state.user.organization_id,
      actor_id: state.user.id,
      actor_email: state.user.email,
      action,
      resource_type,
      resource_id: String(resource_id),
      detail,
      created_at: new Date().toISOString(),
    },
    ...list,
  ].slice(0, 100);
}

function computeScore(findings: AuditFinding[]): number {
  const applicable = findings.filter((f) => f.verdict !== "NOT_APPLICABLE");
  if (applicable.length === 0) return 100.0;
  const compliant = applicable.filter((f) => f.verdict === "COMPLIANT").length;
  return Math.round((compliant / applicable.length) * 1000) / 10;
}

function escapePdfText(text: string): string {
  return text.replace(/[^\x20-\x7E]/g, " ").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildSimplePdfBlob(lines: string[]): Blob {
  const maxLines = lines.slice(0, 42);
  const ops: string[] = ["BT", "/F1 11 Tf", "50 750 Td", "15 TL"];
  maxLines.forEach((line, idx) => {
    const safe = escapePdfText(line.slice(0, 95));
    ops.push(idx === 0 ? `(${safe}) Tj` : `T* (${safe}) Tj`);
  });
  ops.push("ET");
  const stream = ops.join("\n");

  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new Blob([pdf], { type: "application/pdf" });
}

function triggerDownloadBlob(blob: Blob, filename: string): void {
  const url = window.URL.createObjectURL(blob);
  const a = window.document.createElement("a");
  a.href = url;
  a.download = filename;
  window.document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

function scoreTokens(query: string, text: string): number {
  const qTokens = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  if (qTokens.length === 0) return 0;
  const tLower = text.toLowerCase();
  let hits = 0;
  for (const tok of qTokens) {
    if (tLower.includes(tok)) hits += 1;
  }
  if (hits === 0) return 0;
  return Math.min(0.99, Math.round(((hits / qTokens.length) * 0.72 + 0.25) * 100) / 100);
}

export const DemoStore = {
  isEnabled: (): boolean => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem(DEMO_FLAG_KEY) === "1";
  },
  enable: (): void => {
    if (typeof window !== "undefined") {
      localStorage.setItem(DEMO_FLAG_KEY, "1");
    }
    loadState();
  },
  disable: (): void => {
    if (typeof window !== "undefined") {
      localStorage.removeItem(DEMO_FLAG_KEY);
    }
  },
  reset: (): void => {
    memoryState = buildInitialState();
    saveState(memoryState);
  },

  listDocuments: (): Document[] => [...loadState().documents],
  getMe: (): User => ({ ...loadState().user }),
  getDocumentPage: (id: number, pageNumber: number) => {
    const doc = DemoStore.getDocument(id);
    const pages = doc.parsing_result?.pages ?? [];
    const page = pages.find((p) => p.page_number === pageNumber);
    if (!page) {
      throw { error: "NotFound", message: `Page ${pageNumber} not found`, status_code: 404, request_id: "demo", path: `/documents/${id}/pages/${pageNumber}` };
    }
    return {
      document_id: doc.id,
      document_name: doc.name,
      total_pages: pages.length,
      page: {
        ...page,
        width: page.width ?? 612,
        height: page.height ?? 792,
        layout_elements: page.layout_elements ?? [],
      },
    };
  },
  getDocument: (id: number): Document => {
    const st = loadState();
    const doc = st.documents.find((d) => d.id === id);
    if (!doc) throw { error: "NotFound", message: `Document #${id} not found`, status_code: 404, request_id: "demo", path: `/documents/${id}` };
    const chunks = st.chunksByDoc[id] ?? [];
    const byPage = new Map<number, string[]>();
    for (const c of chunks) {
      const arr = byPage.get(c.page_number) ?? [];
      arr.push(c.text);
      byPage.set(c.page_number, arr);
    }
    const pages = Array.from(byPage.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([page_number, texts]) => ({
        page_number,
        width: 612,
        height: 792,
        text: texts.join("\n\n"),
        tables: [],
        layout_elements: texts.map((txt, idx) => ({
          element_index: idx,
          type: idx === 0 ? "heading" : "paragraph",
          text: txt,
          bbox: [54, 72 + idx * 92, 558, 140 + idx * 92],
        })),
      }));
    return {
      ...doc,
      parsing_result: {
        file_name: doc.name,
        pages,
      },
    };
  },
  uploadDocument: async (file: File): Promise<Document> => {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".pdf") && !lower.endsWith(".docx") && !lower.endsWith(".txt")) {
      throw { error: "BadRequest", message: "Only PDF, DOCX, and TXT files are supported.", status_code: 400, request_id: "demo", path: "/documents/upload" };
    }
    const st = loadState();
    const newId = ++st.nextId;
    const textPreview = lower.endsWith(".txt") ? (await file.text()).slice(0, 1200) : "";
    const doc: Document = {
      id: newId,
      name: file.name,
      file_type: lower.slice(lower.lastIndexOf(".")),
      size_bytes: file.size || 2048,
      status: "COMPLETED",
      created_at: new Date().toISOString(),
      organization_id: 1,
      uploader_id: 1,
    };
    st.documents.unshift(doc);
    st.chunksByDoc[newId] = textPreview
      ? [{ page_number: 1, text: textPreview }]
      : [
          { page_number: 1, text: `Ingested contract "${file.name}" covering security safeguards, breach notification within 48 hours, and AES-256 encryption.` },
          { page_number: 2, text: `Liability and service level commitments for "${file.name}" include 99.9% uptime and 30-day termination notice.` },
        ];
    pushActivity(st, "document.uploaded", "document", newId, `Uploaded '${file.name}'.`);
    saveState(st);
    return doc;
  },
  deleteDocument: (id: number): { status: string; message: string } => {
    const st = loadState();
    if (st.jobs.some((j) => j.document_id === id)) {
      throw { error: "BadRequest", message: "Cannot delete document referenced by audit jobs.", status_code: 400, request_id: "demo", path: `/documents/${id}` };
    }
    const existing = st.documents.find((d) => d.id === id);
    st.documents = st.documents.filter((d) => d.id !== id);
    delete st.chunksByDoc[id];
    pushActivity(st, "document.deleted", "document", id, `Deleted '${existing?.name || id}'.`);
    saveState(st);
    return { status: "success", message: `Document #${id} deleted successfully.` };
  },
  searchDocument: (id: number, query: string, limit: number): Array<{ score: number; text: string; page_number: number; section_heading?: string | null }> => {
    const st = loadState();
    const chunks = st.chunksByDoc[id] ?? [];
    return chunks
      .map((c) => ({
        score: scoreTokens(query, c.text),
        text: c.text,
        page_number: c.page_number,
        section_heading: c.text.split(":", 1)[0],
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  },
  chatDocument: (id: number, message: string): { answer: string; citations: Array<{ text: string; page_number: number; section_heading?: string | null }> } => {
    const doc = DemoStore.getDocument(id);
    const matches = DemoStore.searchDocument(id, message, 2);
    const top = matches[0];
    return {
      answer: top
        ? `Based on ${doc.name} (Page ${top.page_number}), the relevant contract provision states: "${top.text}"`
        : `No specific clause matched "${message}" in ${doc.name}. Try querying encryption, breach notice, SLA, or subprocessors.`,
      citations: matches.map((m) => ({ text: m.text, page_number: m.page_number, section_heading: m.section_heading })),
    };
  },

  listFrameworks: (): Framework[] => [...loadState().frameworks],
  seedDefaultFrameworks: (): { status: string; created: number } => {
    const st = loadState();
    const names = new Set(st.frameworks.map((f) => f.name));
    const extras: Array<Omit<Framework, "id">> = [
      {
        name: "HIPAA Business Associate Agreement",
        description: "Protected Health Information (PHI) safeguards and breach reporting obligations.",
        organization_id: null,
        rules: [
          {
            rule_id: "HIPAA-PHI-01",
            title: "Permitted PHI Uses & Disclosures",
            description: "Business Associate may use or disclose PHI only as permitted by the BAA or required by law.",
            severity: "HIGH",
          },
          {
            rule_id: "HIPAA-BR-02",
            title: "PHI Breach Reporting Timeline",
            description: "Must report unauthorized PHI disclosures or security incidents promptly without unreasonable delay.",
            severity: "HIGH",
          },
        ],
      },
      {
        name: "Mutual NDA Standard Playbook",
        description: "Standard commercial confidentiality, exclusions, term, and return/destruction checks.",
        organization_id: null,
        rules: [
          {
            rule_id: "NDA-DEF-01",
            title: "Confidential Information Exclusions",
            description: "Must include standard exclusions for public domain and prior independent knowledge.",
            severity: "MEDIUM",
          },
          {
            rule_id: "NDA-TERM-02",
            title: "Confidentiality Survival Period",
            description: "Confidentiality obligations should survive for 3 to 5 years.",
            severity: "MEDIUM",
          },
        ],
      },
    ];
    let created = 0;
    for (const item of extras) {
      if (!names.has(item.name)) {
        st.frameworks.push({ id: ++st.nextId, ...item });
        created += 1;
      }
    }
    pushActivity(st, "framework.seeded_defaults", "framework", "global", `Seeded ${created} starter templates.`);
    saveState(st);
    return { status: "success", created };
  },
  createFramework: (data: { name: string; description: string; rules: Framework["rules"] }): Framework => {
    const st = loadState();
    const fw: Framework = { id: ++st.nextId, name: data.name, description: data.description, organization_id: st.user.organization_id, rules: data.rules };
    st.frameworks.push(fw);
    pushActivity(st, "framework.created", "framework", fw.id, `Created framework '${fw.name}'.`);
    saveState(st);
    return fw;
  },
  updateFramework: (id: number, data: { name?: string; description?: string; rules?: Framework["rules"] }): Framework => {
    const st = loadState();
    const fw = st.frameworks.find((f) => f.id === id);
    if (!fw) throw { error: "NotFound", message: "Framework not found", status_code: 404, request_id: "demo", path: `/frameworks/${id}` };
    if (fw.organization_id == null) {
      throw { error: "Forbidden", message: "Global templates are read-only; clone to customize.", status_code: 403, request_id: "demo", path: `/frameworks/${id}` };
    }
    if (data.name !== undefined) fw.name = data.name;
    if (data.description !== undefined) fw.description = data.description;
    if (data.rules !== undefined) fw.rules = data.rules;
    pushActivity(st, "framework.updated", "framework", fw.id, `Updated framework '${fw.name}'.`);
    saveState(st);
    return { ...fw };
  },
  deleteFramework: (id: number): { status: string; message: string } => {
    const st = loadState();
    const fw = st.frameworks.find((f) => f.id === id);
    if (fw && fw.organization_id == null) {
      throw { error: "Forbidden", message: "Cannot delete global starter templates.", status_code: 403, request_id: "demo", path: `/frameworks/${id}` };
    }
    st.frameworks = st.frameworks.filter((f) => f.id !== id);
    pushActivity(st, "framework.deleted", "framework", id, `Deleted framework '${fw?.name || id}'.`);
    saveState(st);
    return { status: "success", message: `Framework #${id} deleted successfully.` };
  },

  listAudits: (): AuditJob[] => [...loadState().jobs],
  getAudit: (id: number): AuditJob => {
    const job = loadState().jobs.find((j) => j.id === id);
    if (!job) throw { error: "NotFound", message: `Audit Job #${id} not found`, status_code: 404, request_id: "demo", path: `/audits/${id}` };
    return job;
  },
  getFindings: (jobId: number): AuditFinding[] => [...(loadState().findingsByJob[jobId] ?? [])],

  runAudit: (docId: number, fwId: number): AuditJob => {
    const st = loadState();
    const doc = DemoStore.getDocument(docId);
    const fw = st.frameworks.find((f) => f.id === fwId);
    if (!fw) throw { error: "NotFound", message: "Framework not found", status_code: 404, request_id: "demo", path: "/audits/run" };
    const jobId = ++st.nextId;
    const chunks = st.chunksByDoc[docId] ?? [{ page_number: 1, text: doc.name }];
    const verdicts: AuditFinding["verdict"][] = ["COMPLIANT", "COMPLIANT", "WARNING", "COMPLIANT"];
    const findings: AuditFinding[] = fw.rules.map((rule, idx) => {
      const verdict = verdicts[idx % verdicts.length];
      const chunk = chunks[idx % chunks.length];
      return {
        id: ++st.nextId,
        audit_job_id: jobId,
        rule_id: rule.rule_id,
        rule_title: rule.title,
        verdict,
        severity: verdict === "COMPLIANT" ? "INFO" : rule.severity || "MEDIUM",
        page_number: chunk.page_number,
        clause_text: chunk.text,
        explanation: `Demo audit check against "${rule.title}" evaluated section on page ${chunk.page_number}.`,
        remediation: verdict === "COMPLIANT" ? null : `Consider adding explicit language addressing "${rule.title}" (${rule.rule_id}).`,
        is_overridden: false,
      };
    });
    const now = new Date().toISOString();
    const job: AuditJob = {
      id: jobId,
      document_id: docId,
      framework_id: fwId,
      status: "COMPLETED",
      score: computeScore(findings),
      started_at: now,
      completed_at: now,
      run_by_id: 1,
      telemetry: {
        provider: "openai",
        model: "gpt-4o-mini",
        rules_evaluated: fw.rules.length,
        total_tokens: fw.rules.length * 780,
        total_llm_ms: fw.rules.length * 420,
        concurrency: 4,
      },
      eval_result: { faithfulness: 0.94, answer_relevance: 0.91, context_recall: 0.89, eval_mode: "ragas" },
    };
    st.jobs.unshift(job);
    st.findingsByJob[jobId] = findings;
    pushActivity(st, "audit.started", "audit_job", jobId, `Ran audit of '${doc.name}' with '${fw.name}'.`);
    saveState(st);
    return job;
  },

  overrideFinding: (jobId: number, findingId: number, status: string, explanation: string): AuditFinding => {
    const st = loadState();
    const findings = st.findingsByJob[jobId] ?? [];
    const target = findings.find((f) => f.id === findingId);
    if (!target) throw { error: "NotFound", message: "Finding not found", status_code: 404, request_id: "demo", path: `/audits/${jobId}/findings/${findingId}/override` };
    const prevStatus = target.verdict;
    const prevExplanation = target.overridden_explanation || target.explanation;
    target.verdict = status as AuditFinding["verdict"];
    target.is_overridden = true;
    target.overridden_status = status;
    target.overridden_explanation = explanation;
    const historyMap = ((st as any).overrideHistoryByJob ??= {}) as Record<number, any[]>;
    historyMap[jobId] = [
      {
        id: ++st.nextId,
        audit_job_id: jobId,
        finding_id: findingId,
        actor_id: st.user.id,
        actor_email: st.user.email,
        previous_status: prevStatus,
        new_status: status,
        previous_explanation: prevExplanation,
        new_explanation: explanation,
        created_at: new Date().toISOString(),
      },
      ...(historyMap[jobId] ?? []),
    ];
    const job = st.jobs.find((j) => j.id === jobId);
    if (job) job.score = computeScore(findings);
    pushActivity(st, "audit.finding_overridden", "audit_finding", findingId, `Job #${jobId} rule ${target.rule_id}: ${prevStatus} -> ${status}.`);
    saveState(st);
    return { ...target };
  },
  getOverrideHistory: (jobId: number) => {
    const st = loadState() as any;
    return [...((st.overrideHistoryByJob ?? {})[jobId] ?? [])];
  },

  compareAudits: (jobAId: number, jobBId: number) => {
    const st = loadState();
    const jobA = DemoStore.getAudit(jobAId);
    const jobB = DemoStore.getAudit(jobBId);
    const docA = st.documents.find((d) => d.id === jobA.document_id);
    const docB = st.documents.find((d) => d.id === jobB.document_id);
    const fwA = st.frameworks.find((f) => f.id === jobA.framework_id);
    const fwB = st.frameworks.find((f) => f.id === jobB.framework_id);
    const fA = st.findingsByJob[jobAId] ?? [];
    const fB = st.findingsByJob[jobBId] ?? [];
    const mapB = new Map(fB.map((f) => [f.rule_id, f]));
    const seen = new Set<string>();
    const comparison: Array<Record<string, unknown>> = [];

    for (const a of fA) {
      seen.add(a.rule_id);
      const b = mapB.get(a.rule_id);
      comparison.push({
        rule_id: a.rule_id,
        rule_title: a.rule_title,
        verdict_a: a.verdict,
        verdict_b: b ? b.verdict : "NOT_APPLICABLE",
        clause_a: a.clause_text,
        clause_b: b?.clause_text ?? null,
        explanation_a: a.explanation,
        explanation_b: b?.explanation ?? null,
        remediation_a: a.remediation ?? null,
        remediation_b: b?.remediation ?? null,
      });
    }
    for (const b of fB) {
      if (!seen.has(b.rule_id)) {
        comparison.push({
          rule_id: b.rule_id,
          rule_title: b.rule_title,
          verdict_a: "NOT_APPLICABLE",
          verdict_b: b.verdict,
          clause_a: null,
          clause_b: b.clause_text,
          explanation_a: null,
          explanation_b: b.explanation,
          remediation_a: null,
          remediation_b: b.remediation ?? null,
        });
      }
    }

    return {
      job_a: { id: jobA.id, score: jobA.score ?? 0, document_name: docA?.name ?? `Doc #${jobA.document_id}`, framework_name: fwA?.name ?? `Framework #${jobA.framework_id}` },
      job_b: { id: jobB.id, score: jobB.score ?? 0, document_name: docB?.name ?? `Doc #${jobB.document_id}`, framework_name: fwB?.name ?? `Framework #${jobB.framework_id}` },
      findings_comparison: comparison,
    };
  },

  downloadPdf: (jobId: number): void => {
    const st = loadState();
    const job = DemoStore.getAudit(jobId);
    const doc = st.documents.find((d) => d.id === job.document_id);
    const fw = st.frameworks.find((f) => f.id === job.framework_id);
    const findings = st.findingsByJob[jobId] ?? [];
    const lines = [
      `AegisPact.AI Compliance Scorecard (Demo Export) - Job #${job.id}`,
      `Document: ${doc?.name ?? `Doc #${job.document_id}`}`,
      `Framework: ${fw?.name ?? `Framework #${job.framework_id}`}`,
      `Score: ${(job.score ?? 0).toFixed(1)}% | Status: ${job.status}`,
      "----------------------------------------------------------------",
      ...findings.flatMap((f) => [
        `[${f.verdict}] ${f.rule_id} - ${f.rule_title}`,
        `  Notes: ${f.overridden_explanation || f.explanation}`,
      ]),
    ];
    triggerDownloadBlob(buildSimplePdfBlob(lines), `aegispact-scorecard-${jobId}.pdf`);
  },

  downloadComparisonPdf: (jobAId: number, jobBId: number): void => {
    const cmp = DemoStore.compareAudits(jobAId, jobBId);
    const lines = [
      `AegisPact.AI Comparison Report (Demo) - Job #${jobAId} vs #${jobBId}`,
      `Job A: ${cmp.job_a.document_name} (${cmp.job_a.score.toFixed(1)}%)`,
      `Job B: ${cmp.job_b.document_name} (${cmp.job_b.score.toFixed(1)}%)`,
      "----------------------------------------------------------------",
      ...cmp.findings_comparison.map(
        (r) => `${String(r.rule_id)}: ${String(r.verdict_a)} -> ${String(r.verdict_b)} (${String(r.rule_title)})`
      ),
    ];
    triggerDownloadBlob(buildSimplePdfBlob(lines), `aegispact-comparison-${jobAId}-to-${jobBId}.pdf`);
  },

  downloadCsv: (): void => {
    const st = loadState();
    const header = "Audit Job ID,Document Name,Framework Name,Status,Score,Started At\n";
    const rows = st.jobs.map((j) => {
      const docName = st.documents.find((d) => d.id === j.document_id)?.name ?? `Doc #${j.document_id}`;
      const fwName = st.frameworks.find((f) => f.id === j.framework_id)?.name ?? `Framework #${j.framework_id}`;
      const safe = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      return [j.id, safe(docName), safe(fwName), j.status, j.score ?? 0, j.started_at].join(",");
    });
    const blob = new Blob([header + rows.join("\n")], { type: "text/csv;charset=utf-8" });
    triggerDownloadBlob(blob, "aegispact-compliance-logs.csv");
  },

  listSchedules: (): AuditSchedule[] =>
    loadState().schedules.map((s) => ({ ...s, is_active: s.is_active !== false })),
  createSchedule: (data: { document_id: number; framework_id: number; cron_expression: string }): AuditSchedule => {
    const st = loadState();
    const sched: AuditSchedule = {
      id: ++st.nextId,
      document_id: data.document_id,
      framework_id: data.framework_id,
      cron_expression: data.cron_expression,
      is_active: true,
      next_run_at: new Date(Date.now() + 3600_000).toISOString(),
      created_at: new Date().toISOString(),
    };
    st.schedules.unshift(sched);
    pushActivity(st, "schedule.created", "audit_schedule", sched.id, `Created schedule (${data.cron_expression}).`);
    saveState(st);
    return sched;
  },
  updateSchedule: (id: number, data: { cron_expression?: string; is_active?: boolean }): AuditSchedule => {
    const st = loadState();
    const idx = st.schedules.findIndex((s) => s.id === id);
    if (idx === -1) {
      throw { error: "NotFound", message: "Schedule not found", status_code: 404, request_id: "demo", path: `/schedules/${id}` };
    }
    const current = st.schedules[idx];
    const updated: AuditSchedule = {
      ...current,
      cron_expression: data.cron_expression ?? current.cron_expression,
      is_active: data.is_active !== undefined ? data.is_active : (current.is_active !== false),
      next_run_at: data.cron_expression ? new Date(Date.now() + 3600_000).toISOString() : current.next_run_at,
    };
    st.schedules[idx] = updated;
    pushActivity(st, "schedule.updated", "audit_schedule", id, `Updated schedule #${id}.`);
    saveState(st);
    return updated;
  },
  deleteSchedule: (id: number): { status: string; message: string } => {
    const st = loadState();
    st.schedules = st.schedules.filter((s) => s.id !== id);
    pushActivity(st, "schedule.deleted", "audit_schedule", id, `Deleted schedule #${id}.`);
    saveState(st);
    return { status: "success", message: `Schedule #${id} deleted.` };
  },

  listUsers: (): User[] => {
    const st = loadState();
    if (!Array.isArray(st.teamUsers) || st.teamUsers.length === 0) {
      st.teamUsers = [
        { ...st.user, is_active: true },
        {
          id: 2,
          email: "reviewer@aegispact.ai",
          full_name: "Sarah Legal Reviewer",
          organization_id: 1,
          is_admin: false,
          role: "AUDITOR",
          is_active: true,
        },
      ];
      saveState(st);
    }
    return [...st.teamUsers];
  },

  createUser: (data: { email: string; password: string; full_name: string; is_admin: boolean; role?: "ADMIN" | "AUDITOR" | "VIEWER" }): User => {
    const st = loadState();
    const list = DemoStore.listUsers();
    const cleanEmail = data.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      throw { error: "ValidationError", message: "Invalid email address format.", status_code: 422, request_id: "demo", path: "/users" };
    }
    if (data.password.length < 8) {
      throw { error: "ValidationError", message: "Password must be at least 8 characters long.", status_code: 422, request_id: "demo", path: "/users" };
    }
    if (list.some((u) => u.email.toLowerCase() === cleanEmail)) {
      throw { error: "BadRequest", message: "Email already registered", status_code: 400, request_id: "demo", path: "/users" };
    }
    const role = data.is_admin ? "ADMIN" : data.role || "AUDITOR";
    const member: User = {
      id: ++st.nextId,
      email: cleanEmail,
      full_name: data.full_name.trim(),
      organization_id: st.user.organization_id,
      is_admin: role === "ADMIN",
      role,
      is_active: true,
    };
    st.teamUsers = [...list, member];
    pushActivity(st, "team.member_created", "user", member.id, `Added ${member.email} (${role}).`);
    saveState(st);
    return member;
  },

  updateUser: (id: number, data: { is_active?: boolean; is_admin?: boolean; role?: "ADMIN" | "AUDITOR" | "VIEWER" }): User => {
    const st = loadState();
    const list = DemoStore.listUsers();
    const idx = list.findIndex((u) => u.id === id);
    if (idx === -1) {
      throw { error: "NotFound", message: "User not found", status_code: 404, request_id: "demo", path: `/users/${id}` };
    }
    if (id === st.user.id) {
      if (data.is_active === false) {
        throw { error: "BadRequest", message: "Admins cannot deactivate their own account.", status_code: 400, request_id: "demo", path: `/users/${id}` };
      }
      if (data.is_admin === false || (data.role && data.role !== "ADMIN")) {
        throw { error: "BadRequest", message: "Admins cannot remove their own administrator role.", status_code: 400, request_id: "demo", path: `/users/${id}` };
      }
    }
    const nextRole = data.role ?? (data.is_admin !== undefined ? (data.is_admin ? "ADMIN" : "AUDITOR") : list[idx].role || (list[idx].is_admin ? "ADMIN" : "AUDITOR"));
    const updated: User = {
      ...list[idx],
      ...(data.is_active !== undefined ? { is_active: data.is_active } : {}),
      role: nextRole,
      is_admin: nextRole === "ADMIN",
    };
    list[idx] = updated;
    st.teamUsers = list;
    pushActivity(st, "team.member_updated", "user", id, `Updated ${updated.email}.`);
    saveState(st);
    return updated;
  },

  getOrgSettings: (): OrganizationSettings => {
    const st = loadState();
    const raw = st.orgSettings ?? {
      id: 1,
      name: "AegisPact Demo Legal",
      slack_webhook_url: null,
      notification_email: "compliance@aegispact.ai",
      notify_on_complete: true,
    };
    const configured = Boolean(raw.slack_webhook_url);
    return {
      ...raw,
      slack_webhook_url: configured ? "https://hooks.slack.com/••••" : null,
      slack_webhook_configured: configured,
    };
  },

  updateOrgSettings: (data: {
    slack_webhook_url?: string | null;
    notification_email?: string | null;
    notify_on_complete?: boolean;
  }): OrganizationSettings => {
    const st = loadState();
    const currentRaw = st.orgSettings ?? {
      id: 1,
      name: "AegisPact Demo Legal",
      slack_webhook_url: null,
      notification_email: "compliance@aegispact.ai",
      notify_on_complete: true,
    };
    const nextRaw: OrganizationSettings = {
      ...currentRaw,
      ...(data.slack_webhook_url !== undefined ? { slack_webhook_url: data.slack_webhook_url || null } : {}),
      ...(data.notification_email !== undefined ? { notification_email: data.notification_email || null } : {}),
      ...(data.notify_on_complete !== undefined ? { notify_on_complete: data.notify_on_complete } : {}),
    };
    st.orgSettings = nextRaw;
    pushActivity(st, "organization.settings_updated", "organization", nextRaw.id, "Updated notification settings.");
    saveState(st);
    const configured = Boolean(nextRaw.slack_webhook_url);
    return {
      ...nextRaw,
      slack_webhook_url: configured ? "https://hooks.slack.com/••••" : null,
      slack_webhook_configured: configured,
    };
  },

  listActivity: (): OrgActivityEntry[] => [...(loadState().activityLog ?? [])],

  changePassword: (currentPassword: string, newPassword: string): { status: string; message: string } => {
    if (!currentPassword) {
      throw { error: "BadRequest", message: "Current password is required.", status_code: 400, request_id: "demo", path: "/auth/change-password" };
    }
    if (newPassword.length < 8) {
      throw { error: "ValidationError", message: "Password must be at least 8 characters long.", status_code: 422, request_id: "demo", path: "/auth/change-password" };
    }
    if (currentPassword === newPassword) {
      throw { error: "BadRequest", message: "New password must differ from current password.", status_code: 400, request_id: "demo", path: "/auth/change-password" };
    }
    return { status: "success", message: "Password updated (Demo Mode)." };
  },

  retryAudit: (id: number): AuditJob => {
    const st = loadState();
    const existing = st.jobs.find((j) => j.id === id);
    if (!existing) {
      throw { error: "NotFound", message: `Audit Job #${id} not found`, status_code: 404, request_id: "demo", path: `/audits/${id}/retry` };
    }
    const fresh = DemoStore.runAudit(existing.document_id, existing.framework_id);
    const stAfter = loadState();
    const newFindings = (stAfter.findingsByJob[fresh.id] ?? []).map((f) => ({ ...f, audit_job_id: id }));
    stAfter.jobs = stAfter.jobs.filter((j) => j.id !== fresh.id);
    delete stAfter.findingsByJob[fresh.id];
    const target = stAfter.jobs.find((j) => j.id === id);
    if (target) {
      target.status = "COMPLETED";
      target.score = fresh.score;
      target.started_at = fresh.started_at;
      target.completed_at = fresh.completed_at;
      target.telemetry = fresh.telemetry;
      target.eval_result = fresh.eval_result;
      stAfter.findingsByJob[id] = newFindings;
      saveState(stAfter);
      return { ...target };
    }
    return fresh;
  },

  deleteAudit: (id: number): { status: string; message: string } => {
    const st = loadState();
    if (!st.jobs.some((j) => j.id === id)) {
      throw { error: "NotFound", message: `Audit Job #${id} not found`, status_code: 404, request_id: "demo", path: `/audits/${id}` };
    }
    st.jobs = st.jobs.filter((j) => j.id !== id);
    delete st.findingsByJob[id];
    pushActivity(st, "audit.deleted", "audit_job", id, `Deleted audit job #${id}.`);
    saveState(st);
    return { status: "success", message: `Audit job #${id} deleted successfully.` };
  },
};
