"""Service for Graph-Theoretic Architectural Layering (Tarjan SCC + Topological Condensation)
and Module/Symbol Dependency Modeling for CodeSeek AI's Dual-Mode Code Map."""

import logging
import posixpath
from collections import Counter, deque
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Set, Tuple

from app.models.chunk import AstCodeChunk
from app.schemas.strata import (
    StrataCycleInfo,
    StrataEdge,
    StrataGraphResponse,
    StrataModuleEdge,
    StrataModuleNode,
    StrataNode,
    StrataTierInfo,
)

logger = logging.getLogger(__name__)

# Canonical Repo-Agnostic Topological Tier Metadata conforming to Precision Dark Slate IDE palette.
# Note: Electric Sky (#38bdf8) is reserved exclusively for active AI citations & selection.
TIER_DEFINITIONS = [
    {
        "tier": 0,
        "name": "Foundations",
        "description": "Leaf modules: data models, types, constants, and shared utilities",
        "color": "#818cf8",
    },
    {
        "tier": 1,
        "name": "Shared Modules",
        "description": "Reusable core modules, storage/transport layers, and helpers",
        "color": "#a855f7",
    },
    {
        "tier": 2,
        "name": "Core Flows",
        "description": "Primary domain logic, request pipelines, and coordinating modules",
        "color": "#f59e0b",
    },
    {
        "tier": 3,
        "name": "Entrypoints",
        "description": "Top-level public APIs, routers, CLI commands, and app entrypoints",
        "color": "#34d399",
    },
]

# Ubiquitous Python/JS/TS stdlib, container, and React hook names that cause false-positive
# cross-file spiderweb edges when matched purely by unqualified base name.
_AMBIGUOUS_METHOD_NAMES: Set[str] = {
    "get", "set", "items", "keys", "values", "pop", "copy", "update", "clear",
    "close", "append", "extend", "insert", "remove", "sort", "reverse", "count",
    "index", "find", "replace", "strip", "lstrip", "rstrip", "split", "rsplit",
    "join", "format", "lower", "upper", "startswith", "endswith", "encode",
    "decode", "read", "write", "seek", "tell", "flush", "add", "discard",
    # JS / TS / React common builtins & hooks
    "map", "filter", "reduce", "forEach", "push", "slice", "splice", "includes",
    "some", "every", "then", "catch", "finally", "toString", "trim", "log",
    "warn", "error", "useState", "useEffect", "useMemo", "useCallback", "useRef",
    "useContext", "memo", "forwardRef", "createElement",
}


def _normalize_file_path(file_path: Optional[str]) -> str:
    """Normalize a repository file path to forward-slash canonical form."""
    cleaned = (file_path or "").replace("\\", "/").strip().strip("/")
    return cleaned or "module"


def _extract_module_label_and_dir(norm_path: str) -> Tuple[str, str]:
    """Extract concise display label and parent directory from a normalized file path."""
    parts = [p for p in norm_path.split("/") if p]
    if not parts:
        return "module", ""
    file_name = parts[-1]
    parent_dir = "/".join(parts[:-1])
    if file_name in ("__init__.py", "index.ts", "index.tsx", "index.js", "mod.rs") and len(parts) >= 2:
        label = f"{parts[-2]}/{file_name}"
    else:
        label = file_name
    return label, parent_dir


def _classify_chunk_tier_with_confidence(chunk: AstCodeChunk) -> Tuple[int, bool]:
    """Semantic fallback heuristic for isolated (0-edge) chunks and standalone unit inspection.

    Returns (tier, is_strong_signal) where is_strong_signal is False only when
    classification fell through to the generic Tier 2 fallback.
    """
    path_lower = (chunk.filePath or "").replace("\\", "/").lower()
    file_name = (chunk.fileName or "").lower()
    ident = chunk.identifier
    ident_lower = ident.lower()
    ast_type = chunk.astNodeType

    path_parts = [p for p in path_lower.split("/") if p]
    base_name = file_name.rsplit(".", 1)[0] if "." in file_name else file_name

    # 1. Tier 3: Entrypoints (api, main, cli)
    entrypoint_path_tokens = {"api", "endpoints", "routes", "routers", "cli"}
    if any(token in path_parts for token in entrypoint_path_tokens):
        if not (any(k in ident_lower for k in ("model", "schema", "config")) and ast_type == "ClassDef"):
            return 3, True

    if base_name in ("main", "cli", "app", "server", "entrypoint", "wsgi", "asgi", "router"):
        return 3, True

    if ident_lower in ("main", "cli", "run_server", "create_app", "get_app", "lifespan"):
        return 3, True

    # 2. Tier 0: Leaf / Primitives (models, types, config)
    foundation_path_tokens = {
        "models", "model", "schemas", "schema", "types", "type",
        "config", "settings", "constants", "consts", "exceptions",
        "structures", "compat", "certs", "status_codes", "primitives",
    }
    if any(token in path_parts or base_name == token for token in foundation_path_tokens):
        return 0, True

    if any(ident_lower.endswith(suffix) for suffix in (
        "model", "schema", "config", "settings", "type", "types",
        "exception", "error", "entity", "enum", "dto", "state",
    )):
        return 0, True

    if ast_type == "Assign":
        return 0, True

    # 3. Tier 1: Core / Adapters / Transport (services, vector store, db)
    adapter_path_tokens = {
        "adapters", "adapter", "transport", "transports", "services", "service",
        "vector_store", "vectorstore", "store", "stores", "db", "database",
        "storage", "client", "clients", "connection", "pool", "retrieval",
        "embedder", "lance", "sqlite",
    }
    if any(token in path_parts or base_name == token for token in adapter_path_tokens):
        if "parser" in ident_lower or "extractor" in ident_lower or "calc" in ident_lower:
            return 2, True
        return 1, True

    if any(ident_lower.endswith(suffix) for suffix in (
        "adapter", "store", "database", "service", "client",
        "connection", "pool", "embedder", "repository", "registry",
    )):
        return 1, True

    if any(term in ident_lower for term in (
        "fetch", "remote", "client", "adapter", "store", "send", "download",
    )):
        return 1, True

    # 4. Tier 2: Domain / Core Logic (parser, processing)
    core_path_tokens = {
        "parser", "parsers", "extractor", "scanner", "processing", "processor",
        "calculator", "calc", "core", "engine", "workflow", "compiler",
        "algorithms", "algorithm", "transform", "transformer", "utils", "util",
        "helpers", "helper", "sessions", "session", "cookies", "auth", "hooks",
    }
    if any(token in path_parts or base_name == token for token in core_path_tokens):
        return 2, True

    if any(term in ident_lower for term in (
        "parse", "extract", "scan", "process", "calculate", "compute",
        "transform", "compile", "workflow", "session", "cookie", "auth",
        "validate", "format", "helper", "util",
    )):
        return 2, True

    return 2, False


def classify_chunk_tier(chunk: AstCodeChunk) -> int:
    """Classify an isolated AST code chunk into a fallback tier (0 to 3)."""
    tier, _ = _classify_chunk_tier_with_confidence(chunk)
    return tier


def _import_tokens(imports: Optional[List[str]]) -> Set[str]:
    """Extract normalized module/symbol tokens from a chunk's import list."""
    tokens: Set[str] = set()
    for raw in imports or []:
        cleaned = raw.strip().lstrip(".")
        if not cleaned:
            continue
        for part in cleaned.split("."):
            if part:
                tokens.add(part.lower())
    return tokens


def _candidate_matches_imports(cand: AstCodeChunk, caller_import_tokens: Set[str]) -> bool:
    """Check whether a candidate chunk belongs to a module or symbol imported by caller."""
    cand_stem = Path((cand.filePath or "").replace("\\", "/")).stem.lower()
    cand_ident = cand.identifier.lower()
    cand_owner = cand_ident.split(".", 1)[0]
    if cand_stem and cand_stem in caller_import_tokens:
        return True
    if cand_owner in caller_import_tokens or cand_ident.split(".")[-1] in caller_import_tokens:
        return True
    return False


def _compute_tarjan_sccs(
    node_ids: Iterable[str],
    adjacency: Dict[str, Set[str]],
) -> Tuple[List[List[str]], Dict[str, int]]:
    """Iterative Tarjan's Strongly Connected Components algorithm in O(V + E).

    Returns deterministic (sccs, scc_id_by_node) sorted by minimum node ID per SCC.
    """
    sorted_nodes = sorted(set(node_ids))
    index_counter = 0
    indices: Dict[str, int] = {}
    lowlink: Dict[str, int] = {}
    on_stack: Set[str] = set()
    tarjan_stack: List[str] = []
    raw_sccs: List[List[str]] = []

    for start in sorted_nodes:
        if start in indices:
            continue

        # Explicit DFS frame: (node, sorted_neighbors, next_neighbor_idx)
        call_stack: List[Tuple[str, List[str], int]] = []
        indices[start] = lowlink[start] = index_counter
        index_counter += 1
        tarjan_stack.append(start)
        on_stack.add(start)
        call_stack.append((start, sorted(adjacency.get(start, set())), 0))

        while call_stack:
            v, neighbors, idx = call_stack[-1]
            if idx < len(neighbors):
                call_stack[-1] = (v, neighbors, idx + 1)
                w = neighbors[idx]
                if w not in indices:
                    indices[w] = lowlink[w] = index_counter
                    index_counter += 1
                    tarjan_stack.append(w)
                    on_stack.add(w)
                    call_stack.append((w, sorted(adjacency.get(w, set())), 0))
                elif w in on_stack:
                    if indices[w] < lowlink[v]:
                        lowlink[v] = indices[w]
            else:
                call_stack.pop()
                if call_stack:
                    parent = call_stack[-1][0]
                    if lowlink[v] < lowlink[parent]:
                        lowlink[parent] = lowlink[v]

                if lowlink[v] == indices[v]:
                    comp: List[str] = []
                    while True:
                        w = tarjan_stack.pop()
                        on_stack.remove(w)
                        comp.append(w)
                        if w == v:
                            break
                    comp.sort()
                    raw_sccs.append(comp)

    raw_sccs.sort(key=lambda comp: comp[0])
    scc_id_by_node: Dict[str, int] = {}
    for scc_idx, comp in enumerate(raw_sccs):
        for n in comp:
            scc_id_by_node[n] = scc_idx

    return raw_sccs, scc_id_by_node


def _compute_condensation_dag_depths(
    sccs: List[List[str]],
    scc_id_by_node: Dict[str, int],
    adjacency: Dict[str, Set[str]],
) -> Tuple[Dict[int, int], Dict[int, Set[int]], Dict[int, int]]:
    """Compute longest-path topological depth to sinks on the SCC condensation DAG.

    Sink SCCs (no outgoing inter-SCC dependencies) have depth 0; callers sit at
    strictly higher depths than every SCC they depend on.
    Returns (depth_by_scc, dag_adj, dag_in_degree).
    """
    num_sccs = len(sccs)
    dag_adj: Dict[int, Set[int]] = {i: set() for i in range(num_sccs)}
    dag_rev: Dict[int, Set[int]] = {i: set() for i in range(num_sccs)}

    for u, targets in adjacency.items():
        su = scc_id_by_node.get(u)
        if su is None:
            continue
        for v in targets:
            sv = scc_id_by_node.get(v)
            if sv is not None and sv != su:
                dag_adj[su].add(sv)
                dag_rev[sv].add(su)

    dag_in_degree: Dict[int, int] = {i: len(dag_rev[i]) for i in range(num_sccs)}
    remaining_out: Dict[int, int] = {i: len(dag_adj[i]) for i in range(num_sccs)}

    # Reverse Kahn topological pass starting from sinks (out-degree 0)
    queue: deque[int] = deque(sorted(i for i in range(num_sccs) if remaining_out[i] == 0))
    depth_by_scc: Dict[int, int] = {i: 0 for i in range(num_sccs)}

    while queue:
        curr = queue.popleft()
        curr_depth = depth_by_scc[curr]
        for parent in dag_rev[curr]:
            if curr_depth + 1 > depth_by_scc[parent]:
                depth_by_scc[parent] = curr_depth + 1
            remaining_out[parent] -= 1
            if remaining_out[parent] == 0:
                queue.append(parent)

    return depth_by_scc, dag_adj, dag_in_degree


def _quantize_depth_to_tier(
    depth: int,
    max_depth: int,
    dag_in_deg: int,
    dag_out_deg: int,
    in_cycle: bool,
    fallback_tier: int,
) -> int:
    """Map condensation DAG longest-path depth cleanly into architectural strata 0..3.

    - Completely isolated (0 incoming, 0 outgoing, non-cycle) nodes use semantic fallback.
    - Pure dependency sinks map to Tier 0.
    - Pure top-level roots at max depth map to Tier 3.
    - Intermediate ranks distribute proportionally across Tiers 0..3.
    """
    if dag_in_deg == 0 and dag_out_deg == 0:
        if in_cycle:
            return 1
        return max(0, min(3, fallback_tier))

    if depth == 0 and dag_out_deg == 0:
        return 0

    if max_depth <= 0:
        return max(0, min(3, fallback_tier))

    if dag_in_deg == 0 and depth == max_depth:
        return 3

    if max_depth == 1:
        return 3 if depth >= 1 else 0

    if max_depth == 2:
        if depth <= 0:
            return 0
        if depth >= 2:
            return 3
        return 1 if dag_in_deg > dag_out_deg else 2

    scaled = round((depth / max_depth) * 3.0)
    return max(0, min(3, int(scaled)))


def _edge_direction(src_tier: int, tgt_tier: int) -> str:
    """Classify edge vertical direction across architectural tiers."""
    if src_tier > tgt_tier:
        return "downward"
    if src_tier < tgt_tier:
        return "upward"
    return "lateral"


def _build_module_import_lookup(module_ids: Iterable[str]) -> Tuple[Dict[str, str], Dict[str, str]]:
    """Build dotted-path and unique-stem lookup tables for resolving file-level imports."""
    dotted_map: Dict[str, Set[str]] = {}
    stem_map: Dict[str, Set[str]] = {}

    for mod_id in module_ids:
        p = Path(mod_id)
        no_ext = mod_id.rsplit(".", 1)[0] if "." in p.name else mod_id
        parts = [seg.lower() for seg in no_ext.split("/") if seg]
        if not parts:
            continue

        # Register package path when file is __init__ / index / mod
        if parts[-1] in ("__init__", "index", "mod") and len(parts) >= 2:
            pkg_parts = parts[:-1]
            for start in range(len(pkg_parts)):
                dotted = ".".join(pkg_parts[start:])
                dotted_map.setdefault(dotted, set()).add(mod_id)

        for start in range(len(parts)):
            dotted = ".".join(parts[start:])
            dotted_map.setdefault(dotted, set()).add(mod_id)

        stem = parts[-1]
        if stem not in ("__init__", "index", "mod", "main", "utils"):
            stem_map.setdefault(stem, set()).add(mod_id)

    unique_dotted = {k: next(iter(v)) for k, v in dotted_map.items() if len(v) == 1}
    unique_stems = {k: next(iter(v)) for k, v in stem_map.items() if len(v) == 1}
    return unique_dotted, unique_stems


_STDLIB_IMPORT_ROOTS: Set[str] = {
    "os", "sys", "re", "json", "math", "time", "datetime", "pathlib", "typing",
    "collections", "functools", "itertools", "logging", "subprocess", "shutil",
    "tempfile", "hashlib", "socket", "ssl", "io", "abc", "dataclasses", "enum",
    "asyncio", "threading", "http", "urllib", "unittest", "pytest", "react",
    "node", "fs", "path", "crypto", "url", "util",
}


def _resolve_import_target(
    raw_import: str,
    src_mod: str,
    unique_dotted: Dict[str, str],
    unique_stems: Dict[str, str],
) -> Optional[str]:
    """Resolve an import string to a target repository module ID if unambiguous."""
    cleaned = raw_import.strip().strip("\"'")
    if not cleaned:
        return None

    # Handle JS/TS relative imports (`./models`, `../utils/foo`, `../hooks/useTheme.ts`)
    if cleaned.startswith("./") or cleaned.startswith("../"):
        src_dir = posixpath.dirname(src_mod)
        joined = posixpath.normpath(posixpath.join(src_dir, cleaned))
        for ext in (".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs"):
            if joined.lower().endswith(ext):
                joined = joined[: -len(ext)]
                break
        rel_norm = _normalize_file_path(joined)
        rel_parts = [seg.lower() for seg in rel_norm.split("/") if seg and seg not in (".", "..")]
        if rel_parts:
            dotted = ".".join(rel_parts)
            target = unique_dotted.get(dotted)
            if target and target != src_mod:
                return target

    # Handle Python leading-dot relative imports (`.models`, `..utils.helpers`)
    if cleaned.startswith(".") and not cleaned.startswith("./") and not cleaned.startswith("../"):
        dot_count = len(cleaned) - len(cleaned.lstrip("."))
        remainder = cleaned[dot_count:].replace(".", "/")
        src_dir = posixpath.dirname(src_mod)
        up = "../" * max(0, dot_count - 1)
        joined = posixpath.normpath(posixpath.join(src_dir, up, remainder)) if remainder else posixpath.normpath(posixpath.join(src_dir, up))
        rel_norm = _normalize_file_path(joined)
        rel_parts = [seg.lower() for seg in rel_norm.split("/") if seg and seg not in (".", "..")]
        if rel_parts:
            dotted = ".".join(rel_parts)
            target = unique_dotted.get(dotted)
            if target and target != src_mod:
                return target

    stripped = cleaned.lstrip(".").replace("/", ".").lower()
    if not stripped:
        return None

    parts = [p for p in stripped.split(".") if p]
    if not parts:
        return None

    # Never match known stdlib/runtime roots via loose stem fallback (e.g., logging.handlers -> handlers.py)
    is_stdlib_root = parts[0] in _STDLIB_IMPORT_ROOTS and not cleaned.startswith(".")

    # Try full dotted match, then progressively shorter prefixes (handles `from a.b import Symbol`)
    for end in range(len(parts), 0, -1):
        cand_key = ".".join(parts[:end])
        target = unique_dotted.get(cand_key)
        if target and target != src_mod:
            return target

    # Fallback: match trailing module stem only for non-stdlib single/relative imports
    if not is_stdlib_root:
        for seg in reversed(parts):
            target = unique_stems.get(seg)
            if target and target != src_mod:
                return target

    return None


def build_strata_graph(chunks: List[AstCodeChunk], repo_id: str) -> StrataGraphResponse:
    """Build a unified Dual-Mode dependency graph (Modules + Symbols) using
    Tarjan SCC condensation and longest-path topological layering.
    """
    if not chunks:
        tiers_info = [
            StrataTierInfo(
                tier=t["tier"],
                name=t["name"],
                description=t["description"],
                color=t["color"],
                nodeCount=0,
                moduleCount=0,
            )
            for t in TIER_DEFINITIONS
        ]
        return StrataGraphResponse(
            repo_id=repo_id,
            nodes=[],
            edges=[],
            tiers=tiers_info,
            total_nodes=0,
            total_edges=0,
            modules=[],
            moduleEdges=[],
            cycles=[],
            layeringMethod="topological_scc",
        )

    # 1. Pre-compute semantic fallback tiers (used ONLY for isolated 0-edge nodes/modules)
    fallback_tiers: Dict[str, int] = {}
    class_fallback_tiers: Dict[Tuple[str, str], int] = {}
    chunk_mod: Dict[str, str] = {}
    chunks_by_mod: Dict[str, List[AstCodeChunk]] = {}

    for chunk in chunks:
        norm_path = _normalize_file_path(chunk.filePath)
        chunk_mod[chunk.id] = norm_path
        chunks_by_mod.setdefault(norm_path, []).append(chunk)
        tier, _ = _classify_chunk_tier_with_confidence(chunk)
        fallback_tiers[chunk.id] = tier
        if chunk.astNodeType == "ClassDef":
            class_fallback_tiers[(norm_path, chunk.identifier)] = tier

    # Preserve class-method cohesion in semantic fallback
    for chunk in chunks:
        if "." in chunk.identifier:
            owner_class = chunk.identifier.split(".", 1)[0]
            norm_path = chunk_mod[chunk.id]
            if (norm_path, owner_class) in class_fallback_tiers:
                fallback_tiers[chunk.id] = class_fallback_tiers[(norm_path, owner_class)]

    # 2. Build callee lookup tables for symbol-level edge extraction
    by_exact_ident: Dict[str, List[AstCodeChunk]] = {}
    by_base_ident: Dict[str, List[AstCodeChunk]] = {}
    local_module_stems: Set[str] = set()
    classes_by_ident: Dict[str, List[AstCodeChunk]] = {}

    for c in chunks:
        by_exact_ident.setdefault(c.identifier, []).append(c)
        base = c.identifier.split(".")[-1]
        by_base_ident.setdefault(base, []).append(c)
        stem = Path(chunk_mod[c.id]).stem.lower()
        if stem and stem != "__init__":
            local_module_stems.add(stem)
        if c.astNodeType == "ClassDef":
            classes_by_ident.setdefault(c.identifier, []).append(c)

    # 3. Extract symbol-level edges (inherits + calls)
    raw_sym_edges: List[Tuple[str, str, str, str]] = []  # (src_id, tgt_id, callName, edgeType)
    seen_sym_edges: Set[Tuple[str, str, str]] = set()
    sym_adj: Dict[str, Set[str]] = {c.id: set() for c in chunks}
    sym_in_deg: Dict[str, int] = {c.id: 0 for c in chunks}
    sym_out_deg: Dict[str, int] = {c.id: 0 for c in chunks}
    exact_ident_lower: Set[str] = {k.lower() for k in by_exact_ident}

    for caller in chunks:
        caller_import_tokens = _import_tokens(caller.imports)
        caller_import_roots = {
            raw.strip().lstrip(".").split(".")[0].lower()
            for raw in (caller.imports or [])
            if raw.strip().lstrip(".")
        }

        # 3a. Inheritance edges
        if caller.astNodeType == "ClassDef" and caller.bases:
            for base_expr in caller.bases:
                base_name = base_expr.split("[", 1)[0].strip().split(".")[-1]
                if not base_name or base_name == caller.identifier:
                    continue
                base_cands = [b for b in classes_by_ident.get(base_name, []) if b.id != caller.id]
                if not base_cands:
                    continue
                same_file_bases = [b for b in base_cands if b.filePath == caller.filePath]
                chosen_bases = same_file_bases
                if not chosen_bases and caller_import_tokens:
                    chosen_bases = [
                        b for b in base_cands if _candidate_matches_imports(b, caller_import_tokens)
                    ]
                if not chosen_bases:
                    chosen_bases = base_cands if len(base_cands) == 1 else []
                for target_cls in chosen_bases:
                    edge_key = (caller.id, target_cls.id, f"extends:{base_name}")
                    if edge_key not in seen_sym_edges:
                        seen_sym_edges.add(edge_key)
                        raw_sym_edges.append((caller.id, target_cls.id, f"extends {target_cls.identifier}", "inherits"))
                        sym_adj[caller.id].add(target_cls.id)
                        sym_out_deg[caller.id] += 1
                        sym_in_deg[target_cls.id] += 1

        # 3b. Call edges
        for raw_call in caller.calls or []:
            call_str = raw_call.strip()
            if not call_str:
                continue

            call_clean = call_str.rstrip("()")
            call_base = call_clean.split(".")[-1]
            is_self_call = call_clean.startswith("self.")
            caller_class = caller.identifier.split(".")[0] if "." in caller.identifier else None

            if "." in call_clean and not is_self_call:
                receiver_root = call_clean.split(".", 1)[0].lower()
                if (
                    receiver_root in caller_import_roots
                    and receiver_root not in local_module_stems
                    and receiver_root not in exact_ident_lower
                ):
                    continue

            candidates: List[AstCodeChunk] = []
            if call_clean in by_exact_ident:
                candidates = by_exact_ident[call_clean]
            elif is_self_call and caller_class and f"{caller_class}.{call_base}" in by_exact_ident:
                candidates = by_exact_ident[f"{caller_class}.{call_base}"]
            elif call_base in by_base_ident:
                raw_cands = by_base_ident[call_base]
                if call_base in _AMBIGUOUS_METHOD_NAMES:
                    same_file_only = [cand for cand in raw_cands if cand.filePath == caller.filePath]
                    candidates = same_file_only if same_file_only else []
                else:
                    candidates = raw_cands

            if not candidates:
                continue

            valid_candidates = [cand for cand in candidates if cand.id != caller.id]
            if not valid_candidates:
                continue

            same_file_cands = [cand for cand in valid_candidates if cand.filePath == caller.filePath]
            if same_file_cands:
                chosen = same_file_cands
            elif caller_import_tokens:
                import_matched = [
                    cand for cand in valid_candidates if _candidate_matches_imports(cand, caller_import_tokens)
                ]
                chosen = import_matched if import_matched else (valid_candidates if len(valid_candidates) == 1 else [])
            else:
                chosen = valid_candidates if len(valid_candidates) == 1 else []

            for target in chosen:
                edge_key = (caller.id, target.id, call_clean)
                if edge_key not in seen_sym_edges:
                    seen_sym_edges.add(edge_key)
                    raw_sym_edges.append((caller.id, target.id, call_clean, "call"))
                    sym_adj[caller.id].add(target.id)
                    sym_out_deg[caller.id] += 1
                    sym_in_deg[target.id] += 1

    # 4. Aggregate module-level dependency graph (cross-file calls + inherits + resolved imports)
    module_ids = sorted(chunks_by_mod.keys())
    mod_adj: Dict[str, Set[str]] = {m: set() for m in module_ids}
    mod_edge_calls: Dict[Tuple[str, str], int] = {}
    mod_edge_inherits: Dict[Tuple[str, str], int] = {}
    mod_edge_imports: Dict[Tuple[str, str], int] = {}
    mod_edge_samples: Dict[Tuple[str, str], List[str]] = {}

    for src_id, tgt_id, call_name, edge_type in raw_sym_edges:
        src_mod = chunk_mod[src_id]
        tgt_mod = chunk_mod[tgt_id]
        if src_mod == tgt_mod:
            continue
        pair = (src_mod, tgt_mod)
        mod_adj[src_mod].add(tgt_mod)
        if edge_type == "inherits":
            mod_edge_inherits[pair] = mod_edge_inherits.get(pair, 0) + 1
        else:
            mod_edge_calls[pair] = mod_edge_calls.get(pair, 0) + 1
        samples = mod_edge_samples.setdefault(pair, [])
        if call_name not in samples and len(samples) < 5:
            samples.append(call_name)

    # Resolve file-level imports across modules so polyglot/sparse-call repos stay connected
    unique_dotted, unique_stems = _build_module_import_lookup(module_ids)
    seen_mod_imports: Set[Tuple[str, str, str]] = set()
    for mod_id, mod_chunks in chunks_by_mod.items():
        for c in mod_chunks:
            for raw_imp in c.imports or []:
                tgt_mod = _resolve_import_target(raw_imp, mod_id, unique_dotted, unique_stems)
                if not tgt_mod or tgt_mod == mod_id:
                    continue
                imp_key = (mod_id, tgt_mod, raw_imp.strip())
                if imp_key in seen_mod_imports:
                    continue
                seen_mod_imports.add(imp_key)
                pair = (mod_id, tgt_mod)
                mod_adj[mod_id].add(tgt_mod)
                mod_edge_imports[pair] = mod_edge_imports.get(pair, 0) + 1
                samples = mod_edge_samples.setdefault(pair, [])
                imp_label = f"import {raw_imp.strip()}"
                if imp_label not in samples and len(samples) < 5:
                    samples.append(imp_label)

    # 5. Run Tarjan's SCC & Condensation Longest-Path Depth on the Module Graph
    mod_sccs, mod_scc_id = _compute_tarjan_sccs(module_ids, mod_adj)
    mod_scc_depth, mod_dag_adj, mod_dag_in = _compute_condensation_dag_depths(mod_sccs, mod_scc_id, mod_adj)
    mod_max_depth = max(mod_scc_depth.values(), default=0)

    mod_in_cycle: Dict[str, bool] = {}
    for comp in mod_sccs:
        is_cyc = len(comp) >= 2
        for m in comp:
            mod_in_cycle[m] = is_cyc

    # Compute module-level degree counts
    mod_in_deg: Dict[str, int] = {m: 0 for m in module_ids}
    mod_out_deg: Dict[str, int] = {m: len(mod_adj[m]) for m in module_ids}
    for src_m, targets in mod_adj.items():
        for tgt_m in targets:
            mod_in_deg[tgt_m] = mod_in_deg.get(tgt_m, 0) + 1

    # Assign quantized topological tiers to every module
    mod_tier: Dict[str, int] = {}
    mod_depth: Dict[str, int] = {}
    for m in module_ids:
        scc_idx = mod_scc_id[m]
        depth = mod_scc_depth[scc_idx]
        mod_depth[m] = depth
        # Majority semantic fallback tier for strictly isolated modules
        sym_fallback_counts = Counter(fallback_tiers[c.id] for c in chunks_by_mod[m])
        majority_fallback = sym_fallback_counts.most_common(1)[0][0] if sym_fallback_counts else 2
        mod_tier[m] = _quantize_depth_to_tier(
            depth=depth,
            max_depth=mod_max_depth,
            dag_in_deg=mod_dag_in[scc_idx],
            dag_out_deg=len(mod_dag_adj[scc_idx]),
            in_cycle=mod_in_cycle[m],
            fallback_tier=majority_fallback,
        )

    # 6. Run Tarjan SCC + Condensation Depth on the Symbol Graph (for intra-module & cycle fidelity)
    sym_ids = [c.id for c in chunks]
    sym_sccs, sym_scc_id = _compute_tarjan_sccs(sym_ids, sym_adj)
    sym_scc_depth, sym_dag_adj, sym_dag_in = _compute_condensation_dag_depths(sym_sccs, sym_scc_id, sym_adj)
    sym_max_depth = max(sym_scc_depth.values(), default=0)
    sym_in_cycle: Dict[str, bool] = {}
    for comp in sym_sccs:
        is_cyc = len(comp) >= 2
        for sid in comp:
            sym_in_cycle[sid] = is_cyc

    # Assign final symbol tiers:
    # - Connected modules propagate their topological tier coherently to all contained symbols.
    # - Isolated modules (0 cross-module links) fall back to intra-module symbol topology or semantic hints.
    final_sym_tier: Dict[str, int] = {}
    final_sym_depth: Dict[str, int] = {}
    for chunk in chunks:
        m = chunk_mod[chunk.id]
        module_is_connected = (mod_in_deg[m] > 0) or (mod_out_deg[m] > 0) or mod_in_cycle[m]
        if module_is_connected:
            final_sym_tier[chunk.id] = mod_tier[m]
            final_sym_depth[chunk.id] = mod_depth[m]
        else:
            s_scc = sym_scc_id[chunk.id]
            s_depth = sym_scc_depth[s_scc]
            final_sym_depth[chunk.id] = s_depth
            final_sym_tier[chunk.id] = _quantize_depth_to_tier(
                depth=s_depth,
                max_depth=sym_max_depth,
                dag_in_deg=sym_dag_in[s_scc],
                dag_out_deg=len(sym_dag_adj[s_scc]),
                in_cycle=sym_in_cycle[chunk.id],
                fallback_tier=fallback_tiers[chunk.id],
            )

    # 7. Assemble StrataCycleInfo objects for all multi-module SCCs
    cycles: List[StrataCycleInfo] = []
    for scc_idx, comp in enumerate(mod_sccs):
        if len(comp) < 2:
            continue
        comp_set = set(comp)
        internal_edges = sum(
            1 for u in comp for v in mod_adj.get(u, set()) if v in comp_set and u != v
        )
        cycles.append(StrataCycleInfo(sccId=scc_idx, members=comp, edgeCount=internal_edges))

    # 8. Assemble StrataModuleNode & StrataModuleEdge models
    modules: List[StrataModuleNode] = []
    module_tier_counts: Dict[int, int] = {0: 0, 1: 0, 2: 0, 3: 0}
    for m in module_ids:
        m_chunks = chunks_by_mod[m]
        label, directory = _extract_module_label_and_dir(m)
        class_count = sum(1 for c in m_chunks if c.astNodeType == "ClassDef")
        func_count = sum(1 for c in m_chunks if c.astNodeType != "ClassDef")
        total_loc = max(1, sum(max(1, c.endLine - c.startLine + 1) for c in m_chunks))
        sorted_m_chunks = sorted(
            m_chunks,
            key=lambda c: (
                -(sym_in_deg[c.id] + sym_out_deg[c.id]),
                0 if c.astNodeType == "ClassDef" else 1,
                c.startLine,
                c.id,
            ),
        )
        m_t = mod_tier[m]
        module_tier_counts[m_t] = module_tier_counts.get(m_t, 0) + 1
        modules.append(
            StrataModuleNode(
                id=m,
                filePath=m,
                label=label,
                directory=directory,
                tier=m_t,
                topoDepth=mod_depth[m],
                sccId=mod_scc_id[m],
                inCycle=mod_in_cycle[m],
                symbolCount=len(m_chunks),
                classCount=class_count,
                functionCount=func_count,
                loc=total_loc,
                inDegree=mod_in_deg[m],
                outDegree=mod_out_deg[m],
                symbolIds=[c.id for c in sorted_m_chunks],
                topSymbols=[c.identifier for c in sorted_m_chunks[:6]],
            )
        )

    module_edges: List[StrataModuleEdge] = []
    for src_m in module_ids:
        for tgt_m in sorted(mod_adj[src_m]):
            pair = (src_m, tgt_m)
            c_cnt = mod_edge_calls.get(pair, 0)
            i_cnt = mod_edge_imports.get(pair, 0)
            inh_cnt = mod_edge_inherits.get(pair, 0)
            weight = max(1, c_cnt + inh_cnt * 2 + i_cnt)
            is_cyc = mod_in_cycle[src_m] and (mod_scc_id[src_m] == mod_scc_id[tgt_m])
            module_edges.append(
                StrataModuleEdge(
                    id=f"{src_m}->{tgt_m}",
                    source=src_m,
                    target=tgt_m,
                    weight=weight,
                    callCount=c_cnt,
                    importCount=i_cnt,
                    inheritsCount=inh_cnt,
                    isCycleEdge=is_cyc,
                    direction=_edge_direction(mod_tier[src_m], mod_tier[tgt_m]),
                    sampleCalls=mod_edge_samples.get(pair, []),
                )
            )

    # 9. Assemble StrataNode & StrataEdge models (100% backward compatible)
    nodes: List[StrataNode] = []
    tier_counts: Dict[int, int] = {0: 0, 1: 0, 2: 0, 3: 0}
    for chunk in chunks:
        t_val = final_sym_tier[chunk.id]
        tier_counts[t_val] = tier_counts.get(t_val, 0) + 1
        m_id = chunk_mod[chunk.id]
        nodes.append(
            StrataNode(
                id=chunk.id,
                identifier=chunk.identifier,
                filePath=chunk.filePath,
                astNodeType=chunk.astNodeType,
                tier=t_val,
                startLine=chunk.startLine,
                endLine=chunk.endLine,
                bases=list(chunk.bases or []),
                topoDepth=final_sym_depth[chunk.id],
                sccId=mod_scc_id[m_id],
                inCycle=bool(mod_in_cycle[m_id] or sym_in_cycle[chunk.id]),
                moduleId=m_id,
            )
        )

    edges: List[StrataEdge] = []
    for src_id, tgt_id, call_name, edge_type in raw_sym_edges:
        src_m = chunk_mod[src_id]
        tgt_m = chunk_mod[tgt_id]
        is_cyc_edge = (
            (sym_in_cycle[src_id] and sym_scc_id[src_id] == sym_scc_id[tgt_id])
            or (src_m != tgt_m and mod_in_cycle[src_m] and mod_scc_id[src_m] == mod_scc_id[tgt_m])
        )
        direction = _edge_direction(final_sym_tier[src_id], final_sym_tier[tgt_id])
        edge_id = (
            f"{src_id}-inherits->{tgt_id}"
            if edge_type == "inherits"
            else f"{src_id}->{tgt_id}:{call_name}"
        )
        edges.append(
            StrataEdge(
                id=edge_id,
                source=src_id,
                target=tgt_id,
                callName=call_name,
                edgeType=edge_type,
                isCycleEdge=is_cyc_edge,
                direction=direction,
            )
        )

    tiers_info = [
        StrataTierInfo(
            tier=t["tier"],
            name=t["name"],
            description=t["description"],
            color=t["color"],
            nodeCount=tier_counts.get(t["tier"], 0),
            moduleCount=module_tier_counts.get(t["tier"], 0),
        )
        for t in TIER_DEFINITIONS
    ]

    return StrataGraphResponse(
        repo_id=repo_id,
        nodes=nodes,
        edges=edges,
        tiers=tiers_info,
        total_nodes=len(nodes),
        total_edges=len(edges),
        modules=modules,
        moduleEdges=module_edges,
        cycles=cycles,
        layeringMethod="topological_scc",
    )
