# Ported from xtensionlabs data-track/ai_layer/rag.py (branch brian-terer, 3537ce9).
"""Tiny dependency-free BM25 retriever over the repo's knowledge-base/*.md, split into heading sections.

Scope on purpose: hospital knowledge only. Patient facts are NEVER retrieved by similarity
(no cross-patient leakage). The index is built once and cached.
"""
from __future__ import annotations

import math
import re
from collections import Counter
from functools import lru_cache
from pathlib import Path

KB_DIR = Path(__file__).resolve().parents[3] / "knowledge-base"

_TOKEN = re.compile(r"[a-z0-9]+")
_STOP = {"the", "a", "an", "of", "to", "and", "or", "in", "is", "are", "for", "on", "at", "i", "my", "me", "you",
         "your", "do", "does", "how", "what", "can", "we", "it", "be", "with", "this", "that"}
_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")


def tokenize(text: str) -> list[str]:
    return [t for t in _TOKEN.findall(text.lower()) if t not in _STOP and len(t) > 1]


class BM25Index:
    def __init__(self, docs: list[dict], k1: float = 1.5, b: float = 0.75):
        self.docs = docs
        self.k1, self.b = k1, b
        self.tf = [Counter(tokenize(f"{d.get('title', '')} {d['text']}")) for d in docs]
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
                    s += self.idf.get(t, 0) * f * (self.k1 + 1) / (
                        f + self.k1 * (1 - self.b + self.b * self.len[i] / (self.avg or 1)))
            if s > 0:
                scored.append((s, i))
        scored.sort(key=lambda x: (-x[0], x[1]))
        return [{"score": round(s, 3), **self.docs[i]} for s, i in scored[:k]]


def split_sections(source: str, markdown: str) -> list[dict]:
    """One doc per heading section; the heading trail (H1 > H2) becomes the title."""
    docs: list[dict] = []
    trail: list[str] = []
    buf: list[str] = []

    def flush():
        text = "\n".join(buf).strip()
        if text:
            docs.append({"id": f"{source}#{len(docs)}", "source": source,
                         "title": " > ".join(trail) or source, "text": text})
        buf.clear()

    for line in markdown.splitlines():
        m = _HEADING.match(line)
        if m:
            flush()
            level = len(m.group(1))
            trail[:] = trail[: level - 1] + [m.group(2).strip()]
        else:
            buf.append(line)
    flush()
    return docs


def load_docs(kb_dir: Path = KB_DIR) -> list[dict]:
    docs: list[dict] = []
    if kb_dir.is_dir():
        for p in sorted(kb_dir.rglob("*.md")):
            docs.extend(split_sections(p.relative_to(kb_dir).as_posix(), p.read_text(encoding="utf-8")))
    return docs


@lru_cache(maxsize=1)
def get_index() -> BM25Index:
    return BM25Index(load_docs())


def search(query: str, k: int = 4) -> list[dict]:
    k = max(1, min(int(k), 10))
    return [{**d, "text": d["text"][:600]} for d in get_index().search(query, k)]
