"""Retrieval orchestration service coordinating hybrid BM25 + vector + exact/regex search and entity lookup."""

from dataclasses import dataclass, field
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from app.core.embedding import BaseEmbeddingModel, MockEmbeddingModel
from app.models.chunk import AstCodeChunk, AstNodeType
from app.schemas.ast_chunk import EntityLookupResponse, HealthResponse, SearchModeType, SearchResponse
from app.vector_store.base import BaseVectorStore
from app.vector_store.fts_index import SQLiteFTSIndex, extract_match_line_previews

_EXPLICIT_SYMBOL_QUERY_RE = re.compile(
    r"^(?:[a-z]+_[a-z0-9_]{3,}|[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*|[A-Z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*)$"
)

_STOPWORDS: Set[str] = {
    "a", "an", "and", "are", "as", "at", "be", "by", "class", "code", "def",
    "define", "defined", "do", "does", "explain", "file", "find", "for", "from",
    "function", "how", "in", "into", "is", "it", "method", "of", "on", "or",
    "show", "that", "the", "this", "to", "what", "where", "which", "with", "work",
}

_SYMBOL_CANDIDATE_RE = re.compile(r"\b(?:[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*|[A-Z][a-zA-Z0-9]{2,}|[a-z]+_[a-z0-9_]+)\b")

_TYPE_ALIAS_MAP: Dict[str, AstNodeType] = {
    "fn": "FunctionDef",
    "func": "FunctionDef",
    "function": "FunctionDef",
    "functiondef": "FunctionDef",
    "async": "AsyncFunctionDef",
    "asyncfn": "AsyncFunctionDef",
    "asyncfunctiondef": "AsyncFunctionDef",
    "class": "ClassDef",
    "classdef": "ClassDef",
    "mod": "Module",
    "module": "Module",
    "var": "Assign",
    "const": "Assign",
    "assign": "Assign",
    "block": "Block",
}


@dataclass
class ParsedSearchQuery:
    raw_query: str
    free_text: str
    quoted_phrases: List[str] = field(default_factory=list)
    repo_ids: Optional[List[str]] = None
    path_filter: Optional[str] = None
    exclude_paths: List[str] = field(default_factory=list)
    language: Optional[str] = None
    ast_node_type: Optional[AstNodeType] = None
    regex_pattern: Optional[str] = None

    def to_metadata_dict(self) -> Dict[str, Any]:
        return {
            "repos": self.repo_ids,
            "path": self.path_filter,
            "excludePaths": self.exclude_paths or None,
            "language": self.language,
            "astNodeType": self.ast_node_type,
            "regex": self.regex_pattern,
            "quoted": self.quoted_phrases or None,
        }


def parse_search_operators(raw_query: str) -> ParsedSearchQuery:
    """Parse developer code-search operators (repo:, path:, -path:, lang:, type:, "...", /regex/)."""
    working = raw_query.strip()
    quoted_phrases: List[str] = []

    def _collect_quote(match: re.Match[str]) -> str:
        inner = match.group(1).strip()
        if inner:
            quoted_phrases.append(inner)
        return " "

    working = re.sub(r'"([^"]{1,160})"', _collect_quote, working)

    regex_pattern: Optional[str] = None
    _SLASH_COMMANDS = ("/search", "/chat", "/overview", "/status", "/help")
    # Explicit /pattern/ when entire query is a single-segment regex (supports spaces inside /foo bar/)
    regex_match = re.match(r"^/([^/\n]{1,160})/$", working.strip())
    if regex_match and working.strip().lower() not in _SLASH_COMMANDS:
        regex_pattern = regex_match.group(1)
        working = ""

    repo_ids: Optional[List[str]] = None
    path_filter: Optional[str] = None
    exclude_paths: List[str] = []
    language: Optional[str] = None
    ast_node_type: Optional[AstNodeType] = None
    remaining_tokens: List[str] = []

    for tok in working.split():
        low = tok.lower()
        if low.startswith("repo:") and len(tok) > 5:
            val = tok[5:].strip()
            if val in ("*", "all", "__all__"):
                repo_ids = ["__all__"]
            else:
                repo_ids = [r.strip() for r in val.split(",") if r.strip()]
        elif low.startswith("path:") and len(tok) > 5:
            path_filter = tok[5:].strip()
        elif low.startswith("-path:") and len(tok) > 6:
            exclude_paths.append(tok[6:].strip())
        elif (low.startswith("lang:") or low.startswith("language:")) and ":" in tok:
            val = tok.split(":", 1)[1].strip().lower()
            if val:
                lang_aliases = {"py": "python", "ts": "typescript", "js": "javascript", "md": "markdown", "yml": "yaml", "rs": "rust"}
                language = lang_aliases.get(val, val)
        elif low.startswith("type:") and len(tok) > 5:
            mapped = _TYPE_ALIAS_MAP.get(tok[5:].strip().lower())
            if mapped:
                ast_node_type = mapped
        elif low.startswith("re:/") and low.endswith("/") and len(tok) > 5:
            regex_pattern = tok[4:-1]
        elif (
            len(tok) > 2
            and tok.startswith("/")
            and tok.endswith("/")
            and "/" not in tok[1:-1]
            and low not in _SLASH_COMMANDS
        ):
            regex_pattern = tok[1:-1]
        else:
            remaining_tokens.append(tok)

    has_non_quoted_text = bool(" ".join(remaining_tokens).strip())
    free_text = " ".join(remaining_tokens).strip()
    if not free_text and quoted_phrases:
        free_text = " ".join(quoted_phrases)
    elif not free_text and regex_pattern:
        free_text = regex_pattern
    elif not free_text:
        free_text = raw_query.strip()

    parsed_result = ParsedSearchQuery(
        raw_query=raw_query,
        free_text=free_text,
        quoted_phrases=quoted_phrases,
        repo_ids=repo_ids,
        path_filter=path_filter,
        exclude_paths=exclude_paths,
        language=language,
        ast_node_type=ast_node_type,
        regex_pattern=regex_pattern,
    )
    # Track whether the query consists solely of quoted literal phrases (no extra semantic terms)
    parsed_result._pure_quoted = bool(quoted_phrases) and not has_non_quoted_text  # type: ignore[attr-defined]
    return parsed_result


def _split_identifier_tokens(text: str) -> Set[str]:
    """Split camelCase, snake_case, and dotted identifiers into normalized lowercase tokens."""
    # Insert space before camelCase transitions
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)
    raw_tokens = re.findall(r"[A-Za-z0-9_]+", spaced.lower())
    out: Set[str] = set()
    for tok in raw_tokens:
        if len(tok) >= 2 and tok not in _STOPWORDS:
            out.add(tok)
        if "_" in tok:
            for sub in tok.split("_"):
                if len(sub) >= 2 and sub not in _STOPWORDS:
                    out.add(sub)
    return out


def _compute_lexical_boost(query: str, chunk: AstCodeChunk) -> float:
    """Compute bounded lexical/identifier relevance boost in [0.0, 0.45]."""
    q_lower = query.strip().lower()
    if not q_lower:
        return 0.0

    ident = (chunk.identifier or "").strip()
    ident_lower = ident.lower()
    base_ident = ident_lower.split(".")[-1]

    boost = 0.0

    # 1. Exact or qualified symbol mention in query
    if ident_lower and (q_lower == ident_lower or re.search(rf"(?<![a-z0-9_]){re.escape(ident_lower)}(?![a-z0-9_])", q_lower)):
        boost += 0.35
    elif base_ident and len(base_ident) >= 3 and re.search(rf"(?<![a-z0-9_]){re.escape(base_ident)}(?![a-z0-9_])", q_lower):
        boost += 0.22

    # 2. Token overlap across identifier, filePath, and docstring
    q_tokens = _split_identifier_tokens(query)
    if q_tokens:
        ident_tokens = _split_identifier_tokens(ident)
        file_tokens = _split_identifier_tokens(chunk.filePath or "")
        doc_tokens = _split_identifier_tokens((chunk.docstring or "")[:300])

        if ident_tokens:
            ident_overlap = len(q_tokens & ident_tokens) / len(q_tokens)
            boost += 0.12 * ident_overlap
        if file_tokens:
            file_overlap = len(q_tokens & file_tokens) / len(q_tokens)
            boost += 0.05 * file_overlap
        if doc_tokens:
            doc_overlap = len(q_tokens & doc_tokens) / len(q_tokens)
            boost += 0.05 * doc_overlap

    return min(0.45, boost)


def _matches_file_or_repo(
    chunk: AstCodeChunk,
    file_path: str,
    *,
    norm_target: Optional[str] = None,
    target_basename: Optional[str] = None,
    target_dir_path: Optional[Path] = None,
) -> bool:
    """Check whether a chunk belongs to the requested file path or repository scope."""
    if norm_target is None:
        norm_target = file_path.replace("\\", "/").strip().lower().rstrip("/")
    if target_basename is None:
        target_basename = norm_target.split("/")[-1]
    c_norm = (chunk.filePath or "").replace("\\", "/").lower()
    c_repo = (chunk.repoFullName or "").strip().lower()

    if c_repo and c_repo != "local" and (c_repo == norm_target or c_repo == target_basename):
        return True
    if norm_target == c_norm or norm_target in c_norm or c_norm.endswith(norm_target):
        return True
    if target_dir_path is not None and (target_dir_path / chunk.filePath).exists():
        return True
    if c_norm == target_basename or c_norm.endswith(f"/{target_basename}"):
        return True
    return False


class RetrievalService:
    """Service coordinating hybrid BM25 + vector + exact/regex search and entity lookup."""

    @staticmethod
    def _is_unsafe_regex(pattern: str) -> bool:
        """Detect common catastrophic backtracking (ReDoS) regex structures before compilation."""
        # Strip escaped characters and character classes so literal metacharacters don't false-positive
        cleaned_chars: List[str] = []
        i = 0
        n = len(pattern)
        in_class = False
        while i < n:
            ch = pattern[i]
            if ch == "\\" and i + 1 < n:
                nxt = pattern[i + 1]
                # Preserve backreferences (\1-\9) as a special marker; replace other escapes with 'x'
                if nxt.isdigit() and nxt != "0":
                    cleaned_chars.append("\\1")
                else:
                    cleaned_chars.append("x")
                i += 2
                continue
            if ch == "[" and not in_class:
                in_class = True
                cleaned_chars.append("x")
                i += 1
                continue
            if ch == "]" and in_class:
                in_class = False
                i += 1
                continue
            if not in_class:
                cleaned_chars.append(ch)
            i += 1
        s = "".join(cleaned_chars)

        # 1. Check any parenthesized group (including nested groups) followed by a quantifier (+, *, {)
        stack: List[int] = []
        for idx, ch in enumerate(s):
            if ch == "(":
                stack.append(idx)
            elif ch == ")" and stack:
                start = stack.pop()
                nxt_idx = idx + 1
                if nxt_idx < len(s) and s[nxt_idx] in ("+", "*", "{"):
                    inner = s[start + 1 : idx]
                    # Nested quantifiers (e.g. (a+)+, ((a+)b)+), alternation inside repeated group
                    # (e.g. (a|a)+, (a|ab)*), or backreference inside repeated group
                    if any(q in inner for q in ("+", "*", "{", "|")) or "\\1" in inner:
                        return True

        # 2. Catch 3+ adjacent quantified atoms (e.g. a*a*a*a*b, .*.*.*x)
        if re.search(r"(?:[^()|+*?{}][+*]){3,}", s):
            return True

        return False

    def __init__(
        self,
        vector_store: BaseVectorStore,
        embedder: BaseEmbeddingModel,
        fts_index: Optional[SQLiteFTSIndex] = None,
    ):
        self.vector_store = vector_store
        self.embedder = embedder
        self.fts_index = fts_index

    def _matches_repo_scope(self, chunk: AstCodeChunk, scoped_repos: Optional[Sequence[str]]) -> bool:
        if not scoped_repos:
            return True
        c_repo = (chunk.repoFullName or "").strip().lower()
        c_path = (chunk.filePath or "").replace("\\", "/").lower()
        for target in scoped_repos:
            t = target.strip().lower()
            if not t or t in ("__all__", "*"):
                return True
            if t in ("requests", "psf/requests"):
                if c_repo in ("requests", "psf/requests") or (
                    c_repo == "local" and "sample_codebase" not in c_path and "sample_service" not in c_path
                ):
                    return True
            elif c_repo == t:
                return True
        return False

    def search_semantic(
        self,
        query: str,
        top_k: int = 10,
        ast_node_type: Optional[AstNodeType] = None,
        file_path: Optional[str] = None,
        repo_id: Optional[str] = None,
        search_mode: SearchModeType = "hybrid",
        language: Optional[str] = None,
        offset: int = 0,
    ) -> SearchResponse:
        """Perform hybrid BM25 + dense semantic + exact/regex code retrieval."""
        start_time = time.perf_counter()

        safe_top_k = max(1, min(top_k, 100))
        safe_offset = max(0, offset)
        parsed = parse_search_operators(query)

        effective_query = parsed.free_text
        effective_type = ast_node_type or parsed.ast_node_type
        # Explicit path: operator always wins; explicit repo: operator clears default active-repo file_path
        effective_file_path = parsed.path_filter or (None if parsed.repo_ids is not None else file_path)
        effective_language = (language or parsed.language or "").strip().lower() or None
        effective_exclude_paths = parsed.exclude_paths

        # Resolve single vs multi-repo vs all-repos scope
        scoped_repos: Optional[List[str]] = None
        if parsed.repo_ids is not None:
            if "__all__" not in parsed.repo_ids:
                scoped_repos = parsed.repo_ids
        elif repo_id and repo_id.strip() and repo_id.strip() not in ("__all__", "*"):
            scoped_repos = [r.strip() for r in repo_id.split(",") if r.strip()]

        single_repo_arg: Optional[str] = (
            scoped_repos[0] if scoped_repos and len(scoped_repos) == 1 else None
        )

        # Ensure pre-existing vector stores backfill FTS5 seamlessly if attached
        if self.fts_index is not None:
            self.fts_index.ensure_synced_from_store(self.vector_store)

        is_pure_quoted = bool(getattr(parsed, "_pure_quoted", False))
        effective_mode: SearchModeType = (
            "regex"
            if parsed.regex_pattern and search_mode == "hybrid"
            else "exact"
            if is_pure_quoted and search_mode == "hybrid"
            else search_mode
        )

        # Validate regex upfront so invalid syntax or catastrophic patterns surface a clear regex_error
        if effective_mode == "regex" or parsed.regex_pattern:
            pat_to_check = (parsed.regex_pattern or effective_query or query).strip()
            regex_err_msg: Optional[str] = None
            if len(pat_to_check) > 200:
                regex_err_msg = f"Regular expression exceeds 200-character limit ({len(pat_to_check)} chars)."
            elif self._is_unsafe_regex(pat_to_check):
                regex_err_msg = f"Unsafe nested quantifier or backtracking pattern in regular expression '{pat_to_check}'."
            else:
                try:
                    re.compile(pat_to_check, re.IGNORECASE)
                except re.error as exc:
                    regex_err_msg = f"Invalid regular expression '{pat_to_check}': {exc}"
            if regex_err_msg:
                elapsed_ms = (time.perf_counter() - start_time) * 1000.0
                applied_ops = parsed.to_metadata_dict()
                has_ops = any(v is not None for v in applied_ops.values())
                return SearchResponse(
                    query=query,
                    total_results=0,
                    chunks=[],
                    latency_ms=round(elapsed_ms, 2),
                    applied_operators=applied_ops if has_ops else None,
                    regex_error=regex_err_msg,
                )

        fetch_k = max((safe_top_k + safe_offset) * 5, 50)
        chunk_by_id: Dict[str, AstCodeChunk] = {}
        rrf_scores: Dict[str, float] = {}
        fts_matched_ids: Set[str] = set()
        exact_matched_ids: Set[str] = set()

        def _register_hit(hit: AstCodeChunk, rank: int, weight: float, kind: str) -> None:
            if not self._matches_repo_scope(hit, scoped_repos):
                return
            if effective_type and hit.astNodeType != effective_type:
                return
            if effective_language and (hit.language or "python").lower() != effective_language:
                return
            if hit.id not in chunk_by_id:
                chunk_by_id[hit.id] = hit
            elif hit.matchLines and not chunk_by_id[hit.id].matchLines:
                chunk_by_id[hit.id].matchLines = hit.matchLines
            if not chunk_by_id[hit.id].matchKind:
                chunk_by_id[hit.id].matchKind = kind
            rrf_scores[hit.id] = rrf_scores.get(hit.id, 0.0) + weight * (1.0 / (40.0 + rank))

        # 1. Exact or Regex dedicated path (also triggered automatically by /regex/ or "quoted")
        if effective_mode == "regex" or parsed.regex_pattern:
            pat = parsed.regex_pattern or effective_query.strip() or query.strip()
            if self.fts_index is not None:
                regex_hits = self.fts_index.search_exact_or_regex(
                    pat,
                    is_regex=True,
                    top_k=fetch_k,
                    repo_ids=scoped_repos,
                    ast_node_type=effective_type,
                    language=effective_language,
                    file_path=effective_file_path,
                    exclude_paths=effective_exclude_paths,
                )
            else:
                regex_hits = []
                try:
                    compiled = re.compile(pat, re.IGNORECASE)
                    raw_pool = self.vector_store.list_by_repo(single_repo_arg or "", limit=2000)
                    for item in raw_pool:
                        if compiled.search(item.code or "") or compiled.search(item.identifier or ""):
                            item.matchKind = "regex"
                            item.matchLines = extract_match_line_previews(item, [compiled])
                            regex_hits.append(item)
                except re.error:
                    regex_hits = []

            for r_idx, hit in enumerate(regex_hits, start=1):
                exact_matched_ids.add(hit.id)
                _register_hit(hit, r_idx, 2.0, "regex")

        elif effective_mode == "exact" or parsed.quoted_phrases:
            literal_targets = parsed.quoted_phrases if parsed.quoted_phrases else [effective_query]
            for lit in literal_targets:
                if self.fts_index is not None:
                    exact_hits = self.fts_index.search_exact_or_regex(
                        lit,
                        is_regex=False,
                        top_k=fetch_k,
                        repo_ids=scoped_repos,
                        ast_node_type=effective_type,
                        language=effective_language,
                        file_path=effective_file_path,
                        exclude_paths=effective_exclude_paths,
                    )
                else:
                    exact_hits = []
                    try:
                        compiled = re.compile(re.escape(lit), re.IGNORECASE)
                        raw_pool = self.vector_store.list_by_repo(single_repo_arg or "", limit=2000)
                        for item in raw_pool:
                            if compiled.search(item.code or "") or compiled.search(item.identifier or ""):
                                item.matchKind = "exact"
                                item.matchLines = extract_match_line_previews(item, [compiled])
                                exact_hits.append(item)
                    except Exception:
                        exact_hits = []

                for e_idx, hit in enumerate(exact_hits, start=1):
                    exact_matched_ids.add(hit.id)
                    _register_hit(hit, e_idx, 2.0, "exact")

        # 2. Hybrid & BM25 + Vector Retrieval Paths
        if effective_mode in ("hybrid", "semantic") and not (parsed.regex_pattern and not effective_query):
            # 2A. Dense Semantic Vector Search
            query_vector = self.embedder.embed_query(effective_query)
            semantic_hits = self.vector_store.search_semantic(
                query_vector=query_vector,
                top_k=fetch_k,
                ast_node_type=effective_type,
                repo_id=single_repo_arg,
            )
            for s_idx, cand in enumerate(semantic_hits, start=1):
                _register_hit(cand, s_idx, 1.0, "semantic")

            # 2B. Exact Entity Symbol Lookup
            for sym in _SYMBOL_CANDIDATE_RE.findall(effective_query)[:4]:
                try:
                    sym_hits = self.vector_store.search_exact(sym, repo_id=single_repo_arg)
                except Exception:
                    sym_hits = []
                for sym_idx, hit in enumerate(sym_hits, start=1):
                    hit.relevanceScore = max(0.68, min(0.88, hit.relevanceScore))
                    exact_matched_ids.add(hit.id)
                    _register_hit(hit, sym_idx, 1.5, "exact")

            # 2C. SQLite FTS5 BM25 Sparse Retrieval + Literal Substring Boost
            if effective_mode == "hybrid" and self.fts_index is not None:
                bm25_hits = self.fts_index.search_bm25(
                    effective_query,
                    top_k=fetch_k,
                    repo_ids=scoped_repos,
                    ast_node_type=effective_type,
                    language=effective_language,
                    file_path=effective_file_path,
                    exclude_paths=effective_exclude_paths,
                )
                for b_idx, hit in enumerate(bm25_hits, start=1):
                    fts_matched_ids.add(hit.id)
                    _register_hit(hit, b_idx, 1.25, "fts")

                # If query looks like a short literal phrase, config constant, or error text, also check exact substring
                trimmed_q = effective_query.strip()
                if 3 <= len(trimmed_q) <= 120 and (
                    "_" in trimmed_q or "-" in trimmed_q or "." in trimmed_q or " " in trimmed_q or trimmed_q.isupper()
                ):
                    sub_hits = self.fts_index.search_exact_or_regex(
                        trimmed_q,
                        is_regex=False,
                        top_k=min(20, fetch_k),
                        repo_ids=scoped_repos,
                        ast_node_type=effective_type,
                        language=effective_language,
                        file_path=effective_file_path,
                        exclude_paths=effective_exclude_paths,
                    )
                    for sub_idx, hit in enumerate(sub_hits, start=1):
                        exact_matched_ids.add(hit.id)
                        _register_hit(hit, sub_idx, 1.75, "exact")

        candidates = list(chunk_by_id.values())

        # Optional file_path filter & -path exclusions (pure string matching; never probe arbitrary server disk paths)
        if effective_file_path:
            norm_target = effective_file_path.replace("\\", "/").strip().lower().rstrip("/")
            target_basename = norm_target.split("/")[-1]
            candidates = [
                c
                for c in candidates
                if _matches_file_or_repo(
                    c,
                    effective_file_path,
                    norm_target=norm_target,
                    target_basename=target_basename,
                    target_dir_path=None,
                )
            ]

        if effective_exclude_paths:
            low_excludes = [ex.replace("\\", "/").lower() for ex in effective_exclude_paths if ex]
            candidates = [
                c
                for c in candidates
                if not any(ex in (c.filePath or "").replace("\\", "/").lower() for ex in low_excludes)
            ]

        # Hybrid rerank combining dense vector score, RRF rank signal, and lexical identifier boost
        use_semantic_floor = (
            not isinstance(self.embedder, MockEmbeddingModel)
            and effective_mode in ("hybrid", "semantic")
            and not parsed.regex_pattern
            and not parsed.quoted_phrases
        )
        q_tokens = _split_identifier_tokens(effective_query)
        code_token_patterns = [
            re.compile(rf"(?<![a-z0-9_]){re.escape(tok)}(?![a-z0-9_])", re.IGNORECASE)
            for tok in q_tokens
            if len(tok) >= 3
        ]
        highlight_regex_src = parsed.regex_pattern or effective_query.strip() or query.strip()
        highlight_patterns = (
            [re.compile(highlight_regex_src, re.IGNORECASE)]
            if effective_mode == "regex"
            else [re.compile(re.escape(p), re.IGNORECASE) for p in parsed.quoted_phrases]
            if parsed.quoted_phrases
            else code_token_patterns or [re.compile(re.escape(effective_query), re.IGNORECASE)]
        )

        max_rrf = max((rrf_scores.get(c.id, 0.0) for c in candidates), default=1.0) or 1.0
        stripped_query = effective_query.strip()
        is_explicit_symbol = bool(_EXPLICIT_SYMBOL_QUERY_RE.match(stripped_query))
        scored_candidates: List[AstCodeChunk] = []

        wants_docs = bool(
            effective_language in ("markdown", "mdx")
            or (effective_file_path and any(k in effective_file_path.lower() for k in ("doc", "readme", "changelog")))
            or any(k in stripped_query.lower() for k in ("readme", "changelog", "documentation"))
        )
        wants_tests = bool(
            (effective_file_path and "test" in effective_file_path.lower())
            or "test" in stripped_query.lower()
        )

        for c in candidates:
            base_score = float(c.relevanceScore)
            lex_boost = _compute_lexical_boost(effective_query, c)
            norm_rrf = rrf_scores.get(c.id, 0.0) / max_rrf
            has_strong_lexical_signal = c.id in exact_matched_ids or c.id in fts_matched_ids

            if effective_mode == "hybrid" and has_strong_lexical_signal:
                combined = min(1.0, max(base_score, 0.52 * base_score + 0.35 * norm_rrf + lex_boost))
                if c.id in chunk_by_id and c.matchKind not in ("exact", "regex"):
                    c.matchKind = "hybrid"
            else:
                combined = min(1.0, max(0.0, base_score + lex_boost + (0.15 * norm_rrf if has_strong_lexical_signal else 0.0)))

            # Down-rank changelogs, docs, and test files behind source implementations unless explicitly requested
            if not wants_docs:
                path_low = (c.filePath or "").replace("\\", "/").lower()
                fname_low = (c.fileName or "").lower()
                lang_low = (c.language or "python").lower()
                if any(k in fname_low for k in ("changelog", "changes", "history")):
                    combined = max(0.05, combined - 0.28)
                elif lang_low in ("markdown", "mdx") or path_low.startswith("docs/") or "/docs/" in path_low:
                    combined = max(0.10, combined - 0.14)
            if not wants_tests:
                path_low = (c.filePath or "").replace("\\", "/").lower()
                if path_low.startswith("tests/") or "/tests/" in path_low or path_low.endswith("_test.go"):
                    combined = max(0.10, combined - 0.05)

            if use_semantic_floor and not has_strong_lexical_signal:
                code_lower = (c.code or "").lower()
                has_code_token_hit = (
                    any(pat.search(code_lower) for pat in code_token_patterns)
                    if code_token_patterns
                    else False
                )
                if is_explicit_symbol and lex_boost == 0.0 and not has_code_token_hit and base_score < 0.72:
                    continue
                if lex_boost == 0.0 and not has_code_token_hit and combined < 0.62:
                    continue

            if not c.matchLines and c.code and highlight_patterns:
                try:
                    c.matchLines = extract_match_line_previews(c, highlight_patterns, max_lines=3)
                except re.error:
                    pass

            c.relevanceScore = round(combined, 4)
            scored_candidates.append(c)

        scored_candidates.sort(key=lambda c: c.relevanceScore, reverse=True)

        # In multi-repo Group queries, ensure every matching member repo gets fair representation consistently across pages
        ordered_candidates = scored_candidates
        if scoped_repos and len(scoped_repos) > 1 and len(scored_candidates) > 1:
            by_repo: Dict[str, List[AstCodeChunk]] = {}
            for item in scored_candidates:
                key = (item.repoFullName or "local").lower()
                by_repo.setdefault(key, []).append(item)
            if len(by_repo) > 1:
                balanced: List[AstCodeChunk] = []
                buckets = list(by_repo.values())
                idx = 0
                while len(balanced) < len(scored_candidates):
                    added_any = False
                    for bucket in buckets:
                        if idx < len(bucket):
                            balanced.append(bucket[idx])
                            added_any = True
                    if not added_any:
                        break
                    idx += 1
                ordered_candidates = balanced

        chunks = ordered_candidates[safe_offset : safe_offset + safe_top_k]

        elapsed_ms = (time.perf_counter() - start_time) * 1000.0

        applied_ops = parsed.to_metadata_dict()
        has_ops = any(v is not None for v in applied_ops.values())

        return SearchResponse(
            query=query,
            total_results=len(ordered_candidates),
            chunks=chunks,
            latency_ms=round(elapsed_ms, 2),
            applied_operators=applied_ops if has_ops else None,
        )

    def search_exact(
        self,
        identifier: str,
        repo_id: Optional[str] = None,
    ) -> EntityLookupResponse:
        """Perform exact-match entity lookup for multi-hop dependency resolution."""
        clean_id = identifier.strip()
        if repo_id and ("," in repo_id or repo_id.strip() in ("__all__", "*")):
            raw_chunks = self.vector_store.search_exact(clean_id, repo_id=None)
            if repo_id.strip() in ("__all__", "*"):
                chunks = raw_chunks
            else:
                scoped = [r.strip() for r in repo_id.split(",") if r.strip()]
                chunks = [c for c in raw_chunks if self._matches_repo_scope(c, scoped)]
        else:
            chunks = self.vector_store.search_exact(clean_id, repo_id=repo_id)
        return EntityLookupResponse(
            identifier=identifier,
            count=len(chunks),
            chunks=chunks,
        )

    def get_chunk_by_id(self, chunk_id: str) -> Optional[AstCodeChunk]:
        """Fetch a specific AST code chunk by its unique ID."""
        return self.vector_store.get_by_id(chunk_id.strip())

    def find_similar_chunks(
        self,
        chunk_id: str,
        top_k: int = 5,
        repo_id: Optional[str] = None,
    ) -> Optional[List[AstCodeChunk]]:
        """Find semantically similar code chunks via dense vector neighbors, excluding self."""
        source = self.get_chunk_by_id(chunk_id)
        if source is None:
            return None

        safe_top_k = max(1, min(int(top_k), 12))
        query_text = f"{source.identifier}\n{source.docstring or ''}\n{(source.code or '')[:1200]}"
        query_vector = self.embedder.embed_query(query_text)

        scoped_repos: Optional[List[str]] = None
        single_repo_arg: Optional[str] = None
        if repo_id and repo_id.strip() not in ("__all__", "*"):
            parts = [r.strip() for r in repo_id.split(",") if r.strip()]
            if len(parts) == 1:
                single_repo_arg = parts[0]
                scoped_repos = parts
            elif len(parts) > 1:
                scoped_repos = parts

        fetch_k = max(safe_top_k * 5, 25)
        raw_hits = self.vector_store.search_semantic(
            query_vector=query_vector,
            top_k=fetch_k,
            repo_id=single_repo_arg,
        )

        results: List[AstCodeChunk] = []
        seen_ids = {source.id}
        src_path = (source.filePath or "").replace("\\", "/").lower()
        for cand in raw_hits:
            if not cand.id or cand.id in seen_ids:
                continue
            if scoped_repos and not self._matches_repo_scope(cand, scoped_repos):
                continue
            # Exclude overlapping slices from the exact same definition range
            cand_path = (cand.filePath or "").replace("\\", "/").lower()
            if (
                cand_path == src_path
                and not (cand.endLine < source.startLine or cand.startLine > source.endLine)
            ):
                continue
            seen_ids.add(cand.id)
            results.append(cand)
            if len(results) >= safe_top_k:
                break

        return results

    def get_health_stats(self) -> HealthResponse:
        """Return system health information and vector store metrics."""
        store_name = self.vector_store.__class__.__name__.replace("VectorStore", "")
        if not store_name:
            store_name = "VectorStore"
        total_chunks = self.vector_store.count()
        dim = getattr(self.embedder, "dimension", 384)
        model_name = getattr(self.embedder, "model_name", "all-MiniLM-L6-v2")
        return HealthResponse(
            status="healthy",
            vector_db=store_name,
            total_chunks=total_chunks,
            embedding_dimension=dim,
            embedding_model=model_name,
        )
