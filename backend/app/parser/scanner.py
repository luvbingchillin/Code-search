"""Codebase scanner for recursively discovering and parsing Python files into AST chunks."""

import fnmatch
import logging
import os
import re
from pathlib import Path
from typing import Dict, List, Optional, Set

from app.models.chunk import AstCodeChunk
from app.parser.extractor import PythonAstExtractor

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

_GENERIC_BOUNDARY_RE = re.compile(
    r"^\s*(?:export\s+)?(?:async\s+)?(?:function|class|interface|type|const|let|fn|pub\s+fn|struct|impl|enum|func|def|##?)\s+([A-Za-z0-9_.-]+)"
)
_GO_METHOD_RE = re.compile(
    r"^\s*func\s*\(\s*[A-Za-z0-9_]+\s+\*?([A-Za-z0-9_]+)(?:\[[^\]]+\])?\s*\)\s*([A-Za-z0-9_]+)"
)


def _match_generic_symbol(line: str) -> Optional[str]:
    go_m = _GO_METHOD_RE.match(line)
    if go_m:
        return f"{go_m.group(1)}.{go_m.group(2)}"
    m = _GENERIC_BOUNDARY_RE.match(line)
    if m:
        return m.group(1)
    return None


class CodebaseScanner:
    """Recursively scans a filesystem directory and parses all Python files into AST code chunks."""

    def __init__(
        self,
        extractor: Optional[PythonAstExtractor] = None,
        exclude_patterns: Optional[List[str]] = None,
    ) -> None:
        """Initialize the scanner with an AST extractor and exclusion patterns.

        Args:
            extractor: Optional PythonAstExtractor instance. If None, a new instance is created.
            exclude_patterns: Optional list of glob patterns to exclude from scanning.
        """
        self.extractor = extractor or PythonAstExtractor()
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

    def find_python_files(self, root_dir: str) -> List[str]:
        """Find all non-excluded Python files in a directory hierarchy.

        Args:
            root_dir: Root directory path to scan.

        Returns:
            Sorted list of absolute paths to discovered Python files.
        """
        root_path = Path(root_dir).resolve()
        if not root_path.exists():
            logger.warning(f"Root directory does not exist: {root_dir}")
            return []

        if root_path.is_file():
            if root_path.suffix == ".py" and not self.is_excluded(str(root_path), root_path.name):
                return [str(root_path)]
            return []

        discovered: List[str] = []
        for dirpath, dirnames, filenames in os.walk(str(root_path)):
            # Filter directories in-place to avoid descending into excluded dirs
            dirnames[:] = [
                d
                for d in dirnames
                if not self.is_excluded(os.path.relpath(os.path.join(dirpath, d), str(root_path)), d)
            ]

            for filename in filenames:
                if filename.endswith(".py"):
                    rel_file = os.path.relpath(os.path.join(dirpath, filename), str(root_path))
                    if not self.is_excluded(rel_file, filename):
                        discovered.append(os.path.normpath(os.path.join(dirpath, filename)))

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
        effective_root = repo_root or os.path.dirname(os.path.abspath(file_path))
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
        root_path = Path(root_dir).resolve()
        if not root_path.exists():
            logger.warning(f"Root directory does not exist: {root_dir}")
            return []

        if root_path.is_file():
            lang = self._detect_language(root_path)
            if lang and not self.is_excluded(str(root_path), root_path.name):
                return [str(root_path)]
            return []

        discovered: List[str] = []
        for dirpath, dirnames, filenames in os.walk(str(root_path)):
            dirnames[:] = [
                d
                for d in dirnames
                if not self.is_excluded(os.path.relpath(os.path.join(dirpath, d), str(root_path)), d)
            ]

            for filename in filenames:
                full = Path(dirpath) / filename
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

        chunks: List[AstCodeChunk] = []
        start_idx = 0
        while start_idx < total:
            end_idx = min(total, start_idx + window_lines)
            # Snap end boundary slightly earlier at a clean structural boundary if near window end
            if end_idx < total and end_idx - start_idx > 25:
                for probe in range(end_idx - 1, start_idx + 20, -1):
                    if _match_generic_symbol(lines[probe]) or not lines[probe].strip():
                        end_idx = probe
                        break

            block_lines = lines[start_idx:end_idx]
            block_code = "\n".join(block_lines).strip("\n")
            if block_code.strip():
                start_line = start_idx + 1
                end_line = end_idx
                ident = f"{file_name}:L{start_line}-{end_line}"
                for ln in block_lines[:12]:
                    sym = _match_generic_symbol(ln)
                    if sym:
                        ident = sym
                        break

                first_non_empty = next((ln.strip() for ln in block_lines if ln.strip()), "")
                chunks.append(
                    AstCodeChunk(
                        id=f"{rel_path}:{ident}:{start_line}",
                        filePath=rel_path,
                        fileName=file_name,
                        astNodeType="Block",
                        identifier=ident,
                        startLine=start_line,
                        endLine=end_line,
                        code=block_code,
                        relevanceScore=0.0,
                        language=language,
                        summary=first_non_empty[:160] if first_non_empty else None,
                    )
                )

            if end_idx >= total:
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
        return self._chunk_generic_text_file(file_path, effective_root, lang)

    def scan_repository(self, root_dir: str, repo_root: Optional[str] = None) -> List[AstCodeChunk]:
        """Scan an entire multi-language OSS repository directory into AST and source blocks."""
        effective_root = repo_root or root_dir
        files = self.find_repository_files(root_dir)
        all_chunks: List[AstCodeChunk] = []
        for fpath in files:
            all_chunks.extend(self.scan_repository_file(fpath, repo_root=effective_root))
        return all_chunks
