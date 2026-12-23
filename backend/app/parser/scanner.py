"""Codebase scanner for recursively discovering and parsing Python files into AST chunks."""

import fnmatch
import logging
import os
import re
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

from app.models.chunk import AstCodeChunk
from app.parser.extractor import PythonAstExtractor
from app.parser.ts_extractor import TS_JS_EXTENSIONS, TypeScriptAstExtractor

logger = logging.getLogger(__name__)

PYTHON_EXTENSIONS: Set[str] = {".py", ".pyi"}

LANGUAGE_BY_EXTENSION: Dict[str, str] = {
    ".py": "python",
    ".pyi": "python",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".js": "javascript",
    ".jsx": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".go": "go",
    ".rs": "rust",
    ".java": "java",
    ".kt": "kotlin",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".c": "c",
    ".h": "c",
    ".hpp": "cpp",
    ".cs": "csharp",
    ".rb": "ruby",
    ".php": "php",
    ".swift": "swift",
    ".sql": "sql",
    ".sh": "bash",
    ".bash": "bash",
    ".md": "markdown",
    ".mdx": "markdown",
    ".yml": "yaml",
    ".yaml": "yaml",
    ".toml": "toml",
    ".json": "json",
}

SPECIAL_FILENAMES: Dict[str, str] = {
    "Dockerfile": "dockerfile",
    "Makefile": "makefile",
}

MAX_TEXT_FILE_BYTES = 512 * 1024

DEFAULT_EXCLUDE_PATTERNS = [
    ".*",
    "__pycache__",
    "venv",
    ".venv",
    "env",
    ".env",
    "node_modules",
    "target",
    "build",
    "dist",
    ".git",
    ".pytest_cache",
    ".agents",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "Cargo.lock",
    "poetry.lock",
    "*.min.js",
    "*.min.css",
    "*.map",
    "*.pyc",
    "*.pyo",
    "*.pyd",
    "*.egg-info",
]

_GENERIC_CLASS_RE = re.compile(
    r"^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:pub(?:\([^)]+\))?\s+)?(?:class|interface|struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*(?:extends|implements|:)\s*([A-Za-z0-9_.,\s]+))?"
)
_GO_STRUCT_RE = re.compile(r"^\s*type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(?:struct|interface)\b")
_GENERIC_FUNC_RE = re.compile(
    r"^\s*(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]+\))?\s+)?(?:async\s+)?(?:function|fn|func|def)\s+([A-Za-z_][A-Za-z0-9_]*)"
)
_JS_ARROW_RE = re.compile(
    r"^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_][A-Za-z0-9_]*)\s*=>"
)
_GENERIC_BOUNDARY_RE = re.compile(
    r"^\s*(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]+\))?\s+)?(?:async\s+)?(?:function|class|interface|type|const|let|fn|struct|impl|enum|trait|func|def|##?)\s+([A-Za-z0-9_.-]+)"
)
_GO_METHOD_RE = re.compile(
    r"^\s*func\s*\(\s*[A-Za-z0-9_]+\s+\*?([A-Za-z0-9_]+)(?:\[[^\]]+\])?\s*\)\s*([A-Za-z0-9_]+)"
)
_CALL_IDENT_RE = re.compile(r"\b([A-Za-z_][A-Za-z0-9_]{1,48})\s*\(")
_IMPORT_RE = re.compile(
    r'^\s*(?:import\s+.*?\s+from\s+["\']([^"\']+)["\']|import\s+["\']([^"\']+)["\']|use\s+([A-Za-z0-9_:]+)|from\s+([A-Za-z0-9_.]+)\s+import)'
)
_NON_CALL_KEYWORDS = frozenset({
    "if", "for", "while", "switch", "catch", "return", "sizeof", "typeof", "new", "delete",
    "match", "func", "function", "async", "await", "export", "import", "from", "class",
    "struct", "interface", "enum", "type", "const", "let", "var", "def", "fn", "pub",
    "else", "try", "finally", "throw", "yield", "super", "this", "self", "print", "len",
    "make", "append", "cap", "panic", "recover", "Some", "None", "Ok", "Err", "Vec",
})
_CODE_GRAPH_LANGUAGES = frozenset({"typescript", "javascript", "go", "rust", "java", "kotlin", "csharp", "cpp", "c"})


def _match_generic_symbol(line: str) -> Optional[str]:
    go_m = _GO_METHOD_RE.match(line)
    if go_m:
        return f"{go_m.group(1)}.{go_m.group(2)}"
    go_st = _GO_STRUCT_RE.match(line)
    if go_st:
        return go_st.group(1)
    m = _GENERIC_BOUNDARY_RE.match(line)
    if m:
        return m.group(1)
    return None


def _classify_generic_block(
    lines: List[str],
    language: str,
    file_imports: List[str],
) -> tuple[str, Optional[str], List[str], List[str], List[str]]:
    """Extract lightweight (astNodeType, identifier, calls, imports, bases) for JS/TS/Go/Rust."""
    node_type = "Block"
    ident: Optional[str] = None
    bases: List[str] = []

    for ln in lines[:12]:
        go_m = _GO_METHOD_RE.match(ln)
        if go_m:
            node_type = "FunctionDef"
            ident = f"{go_m.group(1)}.{go_m.group(2)}"
            break
        go_st = _GO_STRUCT_RE.match(ln)
        if go_st:
            node_type = "ClassDef"
            ident = go_st.group(1)
            break
        cls_m = _GENERIC_CLASS_RE.match(ln)
        if cls_m:
            node_type = "ClassDef"
            ident = cls_m.group(1)
            if cls_m.group(2):
                raw_bases = re.split(r"[,&]", cls_m.group(2).split("{")[0])
                bases = [b.strip().split("<")[0].split()[0] for b in raw_bases if b.strip()][:4]
            break
        fn_m = _GENERIC_FUNC_RE.match(ln)
        if fn_m:
            node_type = "FunctionDef"
            ident = fn_m.group(1)
            break
        arrow_m = _JS_ARROW_RE.match(ln)
        if arrow_m:
            node_type = "FunctionDef"
            ident = arrow_m.group(1)
            break
        fallback_sym = _match_generic_symbol(ln)
        if fallback_sym and ident is None:
            ident = fallback_sym

    calls: List[str] = []
    if language in _CODE_GRAPH_LANGUAGES:
        own_leaf = ident.split(".")[-1] if ident else ""
        seen_calls: Set[str] = set()
        for ln in lines:
            stripped = ln.strip()
            if stripped.startswith("//") or stripped.startswith("/*") or stripped.startswith("*"):
                continue
            for call_m in _CALL_IDENT_RE.finditer(ln):
                callee = call_m.group(1)
                if callee in _NON_CALL_KEYWORDS or callee == own_leaf or callee in seen_calls:
                    continue
                seen_calls.add(callee)
                calls.append(callee)
                if len(calls) >= 16:
                    break
            if len(calls) >= 16:
                break

    return node_type, ident, calls, list(file_imports[:12]), bases


class CodebaseScanner:
    """Recursively scans a filesystem directory and parses all Python files into AST code chunks."""

    def __init__(
        self,
        extractor: Optional[PythonAstExtractor] = None,
        exclude_patterns: Optional[List[str]] = None,
        ts_extractor: Optional[TypeScriptAstExtractor] = None,
    ) -> None:
        """Initialize the scanner with AST extractors and exclusion patterns.

        Args:
            extractor: Optional PythonAstExtractor instance. If None, a new instance is created.
            exclude_patterns: Optional list of glob patterns to exclude from scanning.
            ts_extractor: Optional TypeScriptAstExtractor instance for TS/TSX/JS/JSX files.
        """
        self.extractor = extractor or PythonAstExtractor()
        self.ts_extractor = ts_extractor or TypeScriptAstExtractor()
        self.exclude_patterns = exclude_patterns if exclude_patterns is not None else list(DEFAULT_EXCLUDE_PATTERNS)

    def is_excluded(self, path: str, name: str) -> bool:
        """Check whether a given directory or file should be excluded.

        Args:
            path: Relative or absolute path of the item.
            name: File or directory name.

        Returns:
            True if excluded, False otherwise.
        """
        for pattern in self.exclude_patterns:
            if fnmatch.fnmatch(name, pattern) or fnmatch.fnmatch(path, pattern):
                return True
        return False

    def _is_safe_path(self, candidate: Path, root_path: Path) -> bool:
        """Reject symlinks, NTFS junctions, and paths that resolve outside the repository root."""
        try:
            if candidate.is_symlink() or getattr(candidate, "is_junction", lambda: False)():
                logger.warning("Skipping symlink/junction outside security boundary: %s", candidate)
                return False
            resolved = candidate.resolve()
            resolved.relative_to(root_path)
            return True
        except (OSError, ValueError):
            logger.warning("Skipping path escaping repository root: %s", candidate)
            return False

    def find_python_files(self, root_dir: str) -> List[str]:
        """Find all non-excluded Python files in a directory hierarchy.

        Args:
            root_dir: Root directory path to scan.

        Returns:
            Sorted list of absolute paths to discovered Python files.
        """
        raw_root = Path(root_dir)
        if raw_root.is_symlink():
            logger.warning("Refusing to scan symlinked root path: %s", root_dir)
            return []
        root_path = raw_root.resolve()
        if not root_path.exists():
            logger.warning(f"Root directory does not exist: {root_dir}")
            return []

        if root_path.is_file():
            if root_path.suffix == ".py" and not self.is_excluded(str(root_path), root_path.name):
                return [str(root_path)]
            return []

        discovered: List[str] = []
        for dirpath, dirnames, filenames in os.walk(str(root_path), followlinks=False):
            # Filter directories in-place to avoid descending into excluded or symlinked dirs
            safe_dirs: List[str] = []
            for d in dirnames:
                dir_candidate = Path(dirpath) / d
                if not self._is_safe_path(dir_candidate, root_path):
                    continue
                if not self.is_excluded(os.path.relpath(str(dir_candidate), str(root_path)), d):
                    safe_dirs.append(d)
            dirnames[:] = safe_dirs

            for filename in filenames:
                if filename.endswith(".py"):
                    full = Path(dirpath) / filename
                    if not self._is_safe_path(full, root_path):
                        continue
                    rel_file = os.path.relpath(str(full), str(root_path))
                    if not self.is_excluded(rel_file, filename):
                        discovered.append(os.path.normpath(str(full)))

        discovered.sort()
        return discovered

    def scan_file(self, file_path: str, repo_root: Optional[str] = None) -> List[AstCodeChunk]:
        """Scan a single Python file and extract its AST chunks.

        Args:
            file_path: Path to the Python file.
            repo_root: Optional repository root directory for computing relative paths.

        Returns:
            List of AstCodeChunk objects extracted from the file.
        """
        candidate = Path(file_path)
        effective_root = repo_root or os.path.dirname(os.path.abspath(file_path))
        if not self._is_safe_path(candidate, Path(effective_root).resolve()):
            return []
        try:
            return self.extractor.parse_file(file_path=file_path, repo_root=effective_root)
        except Exception as e:
            logger.error(f"Failed to parse file {file_path}: {e}", exc_info=True)
            return []

    def scan_directory(self, root_dir: str, repo_root: Optional[str] = None) -> List[AstCodeChunk]:
        """Recursively scan a directory, parse all Python files, and return aggregated chunks.

        Args:
            root_dir: Root directory path to scan.
            repo_root: Optional repository root for computing relative paths. If None, root_dir is used.

        Returns:
            List of all AstCodeChunk objects discovered across the directory.
        """
        effective_root = repo_root or root_dir
        py_files = self.find_python_files(root_dir)
        all_chunks: List[AstCodeChunk] = []

        for file_path in py_files:
            try:
                chunks = self.extractor.parse_file(file_path=file_path, repo_root=effective_root)
                all_chunks.extend(chunks)
            except Exception as e:
                logger.error(f"Error extracting AST from {file_path}: {e}", exc_info=True)
                continue

        return all_chunks

    def _detect_language(self, file_path: Path) -> Optional[str]:
        if file_path.name in SPECIAL_FILENAMES:
            return SPECIAL_FILENAMES[file_path.name]
        return LANGUAGE_BY_EXTENSION.get(file_path.suffix.lower())

    def find_repository_files(self, root_dir: str) -> List[str]:
        """Discover all supported Python and multi-language source/doc files in a repository."""
        raw_root = Path(root_dir)
        if raw_root.is_symlink():
            logger.warning("Refusing to scan symlinked repository root: %s", root_dir)
            return []
        root_path = raw_root.resolve()
        if not root_path.exists():
            logger.warning(f"Root directory does not exist: {root_dir}")
            return []

        if root_path.is_file():
            lang = self._detect_language(root_path)
            if lang and not self.is_excluded(str(root_path), root_path.name):
                return [str(root_path)]
            return []

        discovered: List[str] = []
        for dirpath, dirnames, filenames in os.walk(str(root_path), followlinks=False):
            safe_dirs: List[str] = []
            for d in dirnames:
                dir_candidate = Path(dirpath) / d
                if not self._is_safe_path(dir_candidate, root_path):
                    continue
                if not self.is_excluded(os.path.relpath(str(dir_candidate), str(root_path)), d):
                    safe_dirs.append(d)
            dirnames[:] = safe_dirs

            for filename in filenames:
                full = Path(dirpath) / filename
                if not self._is_safe_path(full, root_path):
                    continue
                lang = self._detect_language(full)
                if not lang:
                    continue
                rel_file = os.path.relpath(str(full), str(root_path))
                if not self.is_excluded(rel_file, filename):
                    try:
                        if full.stat().st_size <= MAX_TEXT_FILE_BYTES:
                            discovered.append(os.path.normpath(str(full)))
                    except OSError:
                        continue

        discovered.sort()
        return discovered

    def _chunk_generic_text_file(
        self,
        file_path: str,
        repo_root: str,
        language: str,
        window_lines: int = 55,
        overlap_lines: int = 10,
    ) -> List[AstCodeChunk]:
        """Split a non-Python source or documentation file into line-bounded search blocks."""
        try:
            text = Path(file_path).read_text(encoding="utf-8", errors="replace")
        except OSError:
            return []
        if not text.strip():
            return []

        rel_path = os.path.relpath(file_path, repo_root).replace("\\", "/") if repo_root else os.path.normpath(file_path).replace("\\", "/")
        file_name = os.path.basename(file_path)
        lines = text.splitlines()
        total = len(lines)

        file_imports: List[str] = []
        if language in _CODE_GRAPH_LANGUAGES:
            for ln in lines[:80]:
                imp_m = _IMPORT_RE.match(ln)
                if imp_m:
                    mod = next((g for g in imp_m.groups() if g), None)
                    if mod and mod not in file_imports:
                        file_imports.append(mod)

        chunks: List[AstCodeChunk] = []

        # For code-graph languages (JS/TS/Go/Rust/Java/C/C++/C#), prefer splitting cleanly at top-level
        # declaration boundaries so each class/struct/function becomes its own searchable chunk & Strata node.
        segment_ranges: List[Tuple[int, int]] = []
        if language in _CODE_GRAPH_LANGUAGES:
            decl_starts: List[int] = []
            for idx, ln in enumerate(lines):
                # Only split at column-0 declarations (no leading indentation) so nested methods stay with their class
                if ln and not ln[0].isspace() and _match_generic_symbol(ln):
                    decl_starts.append(idx)
            if len(decl_starts) >= 2:
                # Attach leading preamble/imports to the first declaration
                for i, start_at in enumerate(decl_starts):
                    seg_start = 0 if i == 0 else start_at
                    seg_end = decl_starts[i + 1] if i + 1 < len(decl_starts) else total
                    if seg_end > seg_start:
                        segment_ranges.append((seg_start, seg_end))

        if not segment_ranges:
            segment_ranges = [(0, total)]

        for seg_start, seg_end in segment_ranges:
            start_idx = seg_start
            while start_idx < seg_end:
                end_idx = min(seg_end, start_idx + window_lines)
                # Snap end boundary slightly earlier at a clean structural boundary if near window end
                if end_idx < seg_end and end_idx - start_idx > 25:
                    for probe in range(end_idx - 1, start_idx + 20, -1):
                        if _match_generic_symbol(lines[probe]) or not lines[probe].strip():
                            end_idx = probe
                            break

                block_lines = lines[start_idx:end_idx]
                block_code = "\n".join(block_lines).strip("\n")
                if block_code.strip():
                    start_line = start_idx + 1
                    end_line = end_idx
                    node_type, extracted_ident, calls, imports, bases = _classify_generic_block(
                        block_lines, language, file_imports
                    )
                    ident = extracted_ident or f"{file_name}:L{start_line}-{end_line}"

                    first_non_empty = next((ln.strip() for ln in block_lines if ln.strip()), "")
                    chunks.append(
                        AstCodeChunk(
                            id=f"{rel_path}:{ident}:{start_line}",
                            filePath=rel_path,
                            fileName=file_name,
                            astNodeType=node_type,
                            identifier=ident,
                            startLine=start_line,
                            endLine=end_line,
                            code=block_code,
                            relevanceScore=0.0,
                            language=language,
                            imports=imports,
                            calls=calls,
                            bases=bases,
                            summary=first_non_empty[:160] if first_non_empty else None,
                        )
                    )

                if end_idx >= seg_end:
                    break
                next_start = max(start_idx + 1, end_idx - overlap_lines)
                start_idx = next_start

        return chunks

    def scan_repository_file(
        self,
        file_path: str,
        repo_root: Optional[str] = None,
    ) -> List[AstCodeChunk]:
        """Parse a Python file via Tree-sitter AST or chunk another supported OSS file by semantic blocks."""
        p = Path(file_path)
        effective_root = repo_root or os.path.dirname(os.path.abspath(file_path))
        if not self._is_safe_path(p, Path(effective_root).resolve()):
            return []
        lang = self._detect_language(p)
        if not lang:
            return []
        if p.suffix.lower() in PYTHON_EXTENSIONS:
            try:
                return self.extractor.parse_file(
                    file_path=file_path,
                    repo_root=effective_root,
                    include_assignments=True,
                )
            except Exception as e:
                logger.error(f"Failed to parse Python AST {file_path}: {e}", exc_info=True)
                return []
        if p.suffix.lower() in TS_JS_EXTENSIONS and self.ts_extractor.is_available:
            try:
                ts_chunks = self.ts_extractor.parse_file(
                    file_path=file_path,
                    repo_root=effective_root,
                )
                if ts_chunks:
                    return ts_chunks
            except Exception as e:
                logger.error(f"Failed to parse TS/JS AST {file_path}: {e}", exc_info=True)
        return self._chunk_generic_text_file(file_path, effective_root, lang)

    def scan_repository(self, root_dir: str, repo_root: Optional[str] = None) -> List[AstCodeChunk]:
        """Scan an entire multi-language OSS repository directory into AST and source blocks."""
        effective_root = repo_root or root_dir
        files = self.find_repository_files(root_dir)
        all_chunks: List[AstCodeChunk] = []
        for fpath in files:
            all_chunks.extend(self.scan_repository_file(fpath, repo_root=effective_root))
        return all_chunks
