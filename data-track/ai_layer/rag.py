"""Tiny dependency-free BM25 retriever over data/rag/corpus.jsonl.

Scope on purpose: hospital knowledge-base + lab-test glossary only. Patient facts are NEVER retrieved
by similarity - they come from the data API for one identified patient (no cross-patient leakage).
Swap in embeddings later behind the same `search()` signature if you want semantic matching.
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path

from .config import settings

_TOKEN = re.compile(r"[a-z0-9]+")
_STOP = {"the", "a", "an", "of", "to", "and", "or", "in", "is", "are", "for", "on", "at", "i", "my", "me", "you",
         "your", "do", "does", "how", "what", "can", "we", "it", "be", "with", "this", "that"}
RETRIEVABLE = {"hospital_kb", "test_glossary"}


def tokenize(text: str) -> list[str]:
    return [t for t in _TOKEN.findall(text.lower()) if t not in _STOP and len(t) > 1]


class BM25Index:
    def __init__(self, docs: list[dict], k1: float = 1.5, b: float = 0.75):
        self.docs = docs
        self.k1, self.b = k1, b
        self.tf = [Counter(tokenize(d["text"])) for d in docs]
        self.len = [sum(c.values()) for c in self.tf]
        self.avg = (sum(self.len) / len(docs)) if docs else 0.0
        df: Counter = Counter()
        for c in self.tf:
            df.update(c.keys())
        n = len(docs)
        self.idf = {t: math.log(1 + (n - f + 0.5) / (f + 0.5)) for t, f in df.items()}

    def search(self, query: str, k: int = 4) -> list[dict]:
        q = tokenize(query)
        scored = []
        for i, c in enumerate(self.tf):
            s = 0.0
            for t in q:
                f = c.get(t, 0)
                if f:
                    s += self.idf.get(t, 0) * f * (self.k1 + 1) / (f + self.k1 * (1 - self.b + self.b * self.len[i] / (self.avg or 1)))
            if s > 0:
                scored.append((s, i))
        scored.sort(reverse=True)
        return [{"score": round(s, 3), **{k_: self.docs[i][k_] for k_ in ("id", "kind", "text", "metadata")}}
                for s, i in scored[:k]]


_index: BM25Index | None = None


def load(path: str | None = None) -> BM25Index:
    global _index
    p = Path(path or settings.corpus_path)
    docs = []
    if p.exists():
        for line in p.read_text(encoding="utf8").splitlines():
            d = json.loads(line)
            if d["kind"] in RETRIEVABLE:
                docs.append(d)
    _index = BM25Index(docs)
    return _index


def search(query: str, k: int = 4) -> list[dict]:
    idx = _index or load()
    return idx.search(query, k)
