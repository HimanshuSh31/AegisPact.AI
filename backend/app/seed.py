from typing import List, Dict, Any
from sqlmodel import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ComplianceFramework

STARTER_FRAMEWORKS: List[Dict[str, Any]] = [
    {
        "name": "SOC 2 & Enterprise SaaS Security",
        "description": "Baseline vendor security, encryption, SLA, and breach notification controls.",
        "rules": [
            {
                "rule_id": "SOC2-ENC-01",
                "title": "Encryption at Rest & In Transit",
                "description": "Customer data must be encrypted at rest using AES-256 and in transit using TLS 1.2+.",
                "severity": "HIGH",
            },
            {
                "rule_id": "SOC2-INC-02",
                "title": "Security Incident Notification Window",
                "description": "Vendor must notify Customer within 48 hours of confirming a security breach.",
                "severity": "HIGH",
            },
            {
                "rule_id": "SOC2-SLA-03",
                "title": "Production Uptime Commitment",
                "description": "Service availability SLA must guarantee at least 99.9% monthly uptime with service credits.",
                "severity": "MEDIUM",
            },
            {
                "rule_id": "SOC2-SUB-04",
                "title": "Audit Rights & SOC 2 Report",
                "description": "Vendor must maintain an annual SOC 2 Type II report and provide summaries on request.",
                "severity": "MEDIUM",
            },
        ],
    },
    {
        "name": "GDPR Data Processing Addendum",
        "description": "EU controller-processor obligations under Articles 28, 32, and Chapter V.",
        "rules": [
            {
                "rule_id": "GDPR-ART28-01",
                "title": "Subprocessor Prior Written Notice",
                "description": "Processor must give at least 30 days prior written notice before engaging new subprocessors.",
                "severity": "HIGH",
            },
            {
                "rule_id": "GDPR-XFER-02",
                "title": "EU Standard Contractual Clauses",
                "description": "Cross-border transfers outside the EEA must incorporate 2021 EU SCCs.",
                "severity": "HIGH",
            },
            {
                "rule_id": "GDPR-DEL-03",
                "title": "Post-Termination Data Return & Deletion",
                "description": "All personal data must be returned or securely deleted within 30 days after termination.",
                "severity": "MEDIUM",
            },
            {
                "rule_id": "GDPR-DSR-04",
                "title": "Data Subject Rights Assistance",
                "description": "Processor must assist Controller in responding to GDPR access, erasure, and portability requests.",
                "severity": "MEDIUM",
            },
        ],
    },
    {
        "name": "HIPAA Business Associate Agreement",
        "description": "Protected Health Information (PHI) safeguards and breach reporting obligations.",
        "rules": [
            {
                "rule_id": "HIPAA-PHI-01",
                "title": "Permitted PHI Uses & Disclosures",
                "description": "Business Associate may use or disclose PHI only as permitted by the BAA or required by law.",
                "severity": "HIGH",
            },
            {
                "rule_id": "HIPAA-SEC-02",
                "title": "Administrative & Technical Safeguards",
                "description": "Must implement HIPAA Security Rule safeguards including access controls and audit logs.",
                "severity": "HIGH",
            },
            {
                "rule_id": "HIPAA-BR-03",
                "title": "PHI Breach Reporting Timeline",
                "description": "Must report unauthorized PHI disclosures or security incidents promptly without unreasonable delay.",
                "severity": "HIGH",
            },
            {
                "rule_id": "HIPAA-SUB-04",
                "title": "Subcontractor BAA Flow-Down",
                "description": "Subcontractors handling PHI must agree in writing to the same restrictions and safeguards.",
                "severity": "MEDIUM",
            },
        ],
    },
    {
        "name": "Mutual NDA Standard Playbook",
        "description": "Standard commercial confidentiality, exclusions, term, and injunctive relief checks.",
        "rules": [
            {
                "rule_id": "NDA-DEF-01",
                "title": "Confidential Information Definition & Exclusions",
                "description": "Must include standard exclusions for public domain, prior knowledge, and independent development.",
                "severity": "MEDIUM",
            },
            {
                "rule_id": "NDA-TERM-02",
                "title": "Confidentiality Survival Period",
                "description": "Confidentiality obligations should survive for 3 to 5 years (longer for trade secrets).",
                "severity": "MEDIUM",
            },
            {
                "rule_id": "NDA-COMP-03",
                "title": "Compelled Legal Disclosure Notice",
                "description": "Requires prompt prior notice before compelled court/regulatory disclosure where legally permitted.",
                "severity": "LOW",
            },
            {
                "rule_id": "NDA-RET-04",
                "title": "Return or Destruction on Request",
                "description": "Receiving party must return or certify destruction of Confidential Information upon request.",
                "severity": "LOW",
            },
        ],
    },
]


async def seed_starter_frameworks(db: AsyncSession) -> int:
    """Ensure global starter compliance frameworks exist (idempotent). Returns number created."""
    existing_stmt = select(ComplianceFramework.name).where(
        ComplianceFramework.organization_id.is_(None)
    )
    existing_names = set((await db.execute(existing_stmt)).scalars().all())

    created = 0
    for item in STARTER_FRAMEWORKS:
        if item["name"] in existing_names:
            continue
        db.add(
            ComplianceFramework(
                name=item["name"],
                description=item["description"],
                organization_id=None,
                rules=item["rules"],
            )
        )
        created += 1

    if created:
        await db.commit()
    return created
