import os
import re
import time
from typing import Dict, Any, List, Optional

from app.logger import get_logger

logger = get_logger("contract_auditor.evaluator")


class AuditEvaluator:
    """
    Evaluation suite using Ragas to measure Faithfulness, Answer Relevance, and Context Recall.
    Integrates structured JSON logging to record performance and quality metrics.
    """

    def __init__(self, ollama_base_url: str):
        self.ollama_base_url = ollama_base_url

    def log_job_lifecycle(self, stage: str, job_id: int, duration_ms: float, metadata: Dict[str, Any]):
        """
        Structured JSON logging for audit job trace monitoring.
        """
        logger.info(
            "audit_job_trace",
            stage=stage,
            job_id=job_id,
            duration_ms=duration_ms,
            timestamp=time.time(),
            **metadata
        )

    async def evaluate_audit(
        self,
        audit_job_id: int,
        questions: List[str],
        retrieved_contexts: List[List[str]],
        answers: List[str],
        ground_truths: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """
        Runs Ragas evaluation on the audit output dataset.
        Returns scores (`faithfulness`, `answer_relevance`, `context_recall`) and `eval_mode`.
        """
        start_time = time.time()
        logger.info("evaluation_started", job_id=audit_job_id, size=len(questions))

        if not ground_truths:
            ground_truths = ["Explicit contract compliance details." for _ in questions]

        try:
            import asyncio
            from datasets import Dataset
            from ragas import evaluate
            from ragas.metrics import faithfulness, answer_relevance, context_recall

            eval_dict = {
                "question": questions,
                "contexts": retrieved_contexts,
                "answer": answers,
                "ground_truth": ground_truths
            }
            dataset = Dataset.from_dict(eval_dict)

            result = await asyncio.to_thread(
                evaluate,
                dataset=dataset,
                metrics=[faithfulness, answer_relevance, context_recall],
            )

            scores: Dict[str, Any] = {
                "faithfulness": float(result.get("faithfulness", 0.0)),
                "answer_relevance": float(result.get("answer_relevance", 0.0)),
                "context_recall": float(result.get("context_recall", 0.0)),
                "eval_mode": "ragas",
            }

        except Exception as e:
            logger.warning("ragas_library_fallback", job_id=audit_job_id, reason=str(e))
            scores = self._compute_fallback_scores(questions, retrieved_contexts, answers)

        duration = (time.time() - start_time) * 1000.0
        self.log_job_lifecycle("evaluation_completed", audit_job_id, duration, scores)

        return scores

    @staticmethod
    def _tokenize(text: str) -> set[str]:
        return set(re.findall(r"[a-z0-9]+", text.lower()))

    def _compute_fallback_scores(
        self,
        questions: List[str],
        contexts: List[List[str]],
        answers: List[str]
    ) -> Dict[str, Any]:
        """
        Deterministic lexical overlap fallback when Ragas / LLM evaluators are unavailable.
        Marks output with eval_mode='fallback'.
        """
        faithfulness_scores = []
        relevance_scores = []
        recall_scores = []

        for q, ctx_list, ans in zip(questions, contexts, answers):
            ans_words = self._tokenize(ans)
            ctx_words = self._tokenize(" ".join(ctx_list))
            q_words = self._tokenize(q)

            if ans_words and ctx_words:
                faithfulness_scores.append(len(ans_words & ctx_words) / len(ans_words))
            else:
                faithfulness_scores.append(0.0)

            if q_words and ans_words:
                relevance_scores.append(min(1.0, len(ans_words & q_words) / len(q_words)))
            else:
                relevance_scores.append(0.0)

            if q_words and ctx_words:
                recall_scores.append(min(1.0, len(ctx_words & q_words) / len(q_words)))
            else:
                recall_scores.append(0.0)

        count = len(questions) if questions else 1
        return {
            "faithfulness": round(sum(faithfulness_scores) / count, 2),
            "answer_relevance": round(sum(relevance_scores) / count, 2),
            "context_recall": round(sum(recall_scores) / count, 2),
            "eval_mode": "fallback",
        }
