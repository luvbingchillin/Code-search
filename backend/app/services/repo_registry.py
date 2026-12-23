"""Repository registry management for tracking indexed codebases."""

import hashlib
import json
import logging
import os
import threading
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional

from app.models.chunk import AstCodeChunk
from app.schemas.ast_chunk import GitHubRepoMetadata, RepositoryItem, RepositoryManifestResponse

_LANG_DISPLAY = {
    "python": "Python",
    "typescript": "TypeScript",
    "javascript": "JavaScript",
    "go": "Go",
    "rust": "Rust",
    "java": "Java",
    "kotlin": "Kotlin",
    "cpp": "C++",
    "c": "C",
    "csharp": "C#",
    "ruby": "Ruby",
    "php": "PHP",
    "swift": "Swift",
    "markdown": "Markdown",
}


def generate_structural_manifest(repo_name: str, chunks: List[AstCodeChunk]) -> str:
    """Auto-generate a concise, language-aware architectural manifest from extracted chunks.

    Summarizes dominant languages, file count, primary classes/functions/blocks,
    and key modules so /overview works cleanly on Python and multi-language repos.
    """
    if not chunks:
        return f"{repo_name} codebase with 0 indexed definitions."

    unique_files = sorted({c.filePath for c in chunks if c.filePath})
    lang_counts = Counter(
        (c.language or "python").lower()
        for c in chunks
        if (c.language or "python").lower() not in ("markdown", "json", "yaml", "toml")
    )
    if not lang_counts:
        lang_counts = Counter((c.language or "python").lower() for c in chunks)
    top_langs = [_LANG_DISPLAY.get(lang, lang.title()) for lang, _ in lang_counts.most_common(3)]
    lang_label = " / ".join(top_langs) if top_langs else "multi-language"

    classes = [c for c in chunks if c.astNodeType == "ClassDef"]
    top_funcs = [
        c for c in chunks
        if c.astNodeType in ("FunctionDef", "AsyncFunctionDef") and "." not in c.identifier
    ]
    blocks = [
        c for c in chunks
        if c.astNodeType == "Block" and not c.identifier.endswith(f":L{c.startLine}-{c.endLine}")
    ]

    # Rank symbols by docstring/summary presence and code size
    ranked_classes = sorted(
        classes,
        key=lambda c: (0 if c.docstring else 1, -(c.endLine - c.startLine)),
    )[:6]

    ranked_funcs = sorted(
        top_funcs,
        key=lambda c: (0 if c.docstring else 1, -(c.endLine - c.startLine)),
    )[:6]

    ranked_blocks = sorted(
        blocks,
        key=lambda c: -(c.endLine - c.startLine),
    )[:4]

    lines = [
        f"{repo_name} is a {lang_label} codebase spanning {len(unique_files)} files and {len(chunks)} indexed definitions.",
        "Core Components:",
    ]

    added = 0
    for cls in ranked_classes:
        doc_line = (
            cls.docstring.splitlines()[0].strip()
            if cls.docstring
            else (cls.summary or f"Type/Class in {cls.fileName}")
        )
        lines.append(f"- {cls.identifier}: {doc_line}")
        added += 1

    if added < 6:
        for fn in ranked_funcs[: 6 - added]:
            doc_line = (
                fn.docstring.splitlines()[0].strip()
                if fn.docstring
                else (fn.summary or f"Function in {fn.fileName}")
            )
            lines.append(f"- {fn.identifier}: {doc_line}")
            added += 1

    if added < 4:
        for blk in ranked_blocks[: 4 - added]:
            doc_line = blk.summary or f"Module block in {blk.fileName}"
            lines.append(f"- {blk.identifier}: {doc_line}")
            added += 1

    if unique_files:
        sample_modules = ", ".join(unique_files[:6])
        lines.append(f"Key Modules: {sample_modules}")

    return "\n".join(lines)

logger = logging.getLogger(__name__)

DEFAULT_REGISTRY_PATH = Path("data/repos_registry.json")

REQUESTS_MANIFEST = (
    "psf/requests is a human-friendly HTTP client library for Python.\n"
    "Core Components:\n"
    "- Session: Maintains cookies, connection pooling, and configuration across requests.\n"
    "- Request & PreparedRequest: Represents outgoing HTTP requests before and after URL/header preparation.\n"
    "- Response: Encapsulates server response data, status codes, encoding detection, and JSON parsing.\n"
    "- HTTPAdapter: Transport adapter connecting Sessions to urllib3 socket pools.\n"
    "Pipeline: Session.request() builds Request -> prepares PreparedRequest -> dispatches via HTTPAdapter.send() -> returns Response."
)

SAMPLE_CODEBASE_MANIFEST = (
    "sample_codebase is a demonstration service showcasing batch data processing, statistical utilities, async I/O retries, and decorator patterns.\n"
    "Core Components:\n"
    "- DataProcessingService: High-throughput batch transformation and async stream processing service inheriting from BaseEntity.\n"
    "- BaseEntity: Foundational domain entity managing unique identifiers, active state, and property validation.\n"
    "- calculate_statistics & fetch_remote_resource: Statistical aggregation routine and async retry-decorated HTTP resource fetcher.\n"
    "Pipeline: Input stream/records -> DataProcessingService.process_stream() -> validate_positive & transform_batch() -> sink callback."
)

SEED_MANIFESTS = {
    "requests": REQUESTS_MANIFEST,
    "sample_codebase": SAMPLE_CODEBASE_MANIFEST,
}

SEED_REPOSITORIES = [
    {
        "id": "requests",
        "name": "psf/requests",
        "path": "fixtures/requests",
        "chunks_count": 284,
        "files_count": 17,
        "status": "indexed",
        "description": "Python HTTP for Humans (284 AST nodes, Session, models, adapters)",
        "manifest": REQUESTS_MANIFEST,
    },
    {
        "id": "sample_codebase",
        "name": "sample_codebase",
        "path": "backend/sample_codebase",
        "chunks_count": 24,
        "files_count": 1,
        "status": "indexed",
        "description": "Python data processing service sample with async streams, classes, and decorators",
        "manifest": SAMPLE_CODEBASE_MANIFEST,
    },
]


class RepoRegistry:
    """Manages the persistence and querying of indexed repositories."""

    def __init__(self, registry_file: Optional[Path] = None):
        self.registry_file = registry_file or DEFAULT_REGISTRY_PATH
        self._lock = threading.RLock()

    def _ensure_registry_file(self) -> None:
        """Create the registry file with default seed repos if it does not exist."""
        if not self.registry_file.exists():
            self.registry_file.parent.mkdir(parents=True, exist_ok=True)
            now = datetime.now(timezone.utc).isoformat()
            seeded = [
                {**repo, "last_indexed": now}
                for repo in SEED_REPOSITORIES
            ]
            try:
                with open(self.registry_file, "w", encoding="utf-8") as f:
                    json.dump(seeded, f, indent=2)
            except Exception as e:
                logger.warning(f"Failed to create repo registry file: {e}")

    def _atomic_write_json(self, data: List[dict]) -> None:
        tmp_path = self.registry_file.with_suffix(".json.tmp")
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, self.registry_file)

    def _list_repositories_unlocked(self) -> List[RepositoryItem]:
        self._ensure_registry_file()
        try:
            with open(self.registry_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            results = []
            for item in data:
                item_path = str(item.get("path") or "")
                # Ignore ephemeral pytest temporary directories that no longer exist on disk
                if "pytest-of-" in item_path.replace("\\", "/") and not Path(item_path).exists():
                    continue
                if not item.get("manifest") and item.get("id") in SEED_MANIFESTS:
                    item["manifest"] = SEED_MANIFESTS[item["id"]]
                results.append(RepositoryItem(**item))
            return results
        except Exception as e:
            logger.error(f"Error reading repository registry: {e}")
            return [RepositoryItem(**item) for item in SEED_REPOSITORIES]

    def list_repositories(self) -> List[RepositoryItem]:
        """Return all tracked repositories from disk."""
        with self._lock:
            return self._list_repositories_unlocked()

    def get_repository(self, repo_id: str) -> Optional[RepositoryItem]:
        """Find a repository by its unique id or path."""
        repos = self.list_repositories()
        clean_id = repo_id.strip().lower()
        for r in repos:
            if r.id.lower() == clean_id or r.name.lower() == clean_id or r.path.lower() == clean_id:
                return r
        return None

    def record_indexed_repository(
        self,
        source_dir: str,
        files_count: int,
        chunks_count: int,
        name: Optional[str] = None,
        description: Optional[str] = None,
        manifest: Optional[str] = None,
        repo_id_override: Optional[str] = None,
        github_meta: Optional[GitHubRepoMetadata] = None,
    ) -> RepositoryItem:
        """Add or update an indexed repository entry in the registry."""
        with self._lock:
            self._ensure_registry_file()
            norm_path = source_dir.replace("\\", "/").strip().rstrip("/")
            repo_name = name or Path(norm_path).name or "codebase"
            base_id = (repo_id_override or Path(norm_path).name.lower().replace(" ", "-")) or "repo"

            now = datetime.now(timezone.utc).isoformat()
            repos = self._list_repositories_unlocked()

            # Check if already exists by exact path first, then by ID (avoiding collision across different dirs)
            found = False
            updated_repos = []
            target_item: Optional[RepositoryItem] = None

            exact_path_match = any(
                r.path.replace("\\", "/").rstrip("/").lower() == norm_path.lower() for r in repos
            )
            id_owner_different_path = any(
                r.id == base_id
                and r.path.replace("\\", "/").rstrip("/").lower() != norm_path.lower()
                for r in repos
            )
            if not exact_path_match and id_owner_different_path and not repo_id_override:
                suffix = hashlib.sha1(norm_path.lower().encode("utf-8")).hexdigest()[:4]
                repo_id = f"{base_id}-{suffix}"
            else:
                repo_id = base_id

            for r in repos:
                is_same_path = r.path.replace("\\", "/").rstrip("/").lower() == norm_path.lower()
                is_same_id = r.id == repo_id
                if is_same_path or (is_same_id and not exact_path_match):
                    found = True
                    manifest_val = manifest or r.manifest or SEED_MANIFESTS.get(r.id) or description
                    target_item = RepositoryItem(
                        id=r.id,
                        name=name or r.name,
                        path=norm_path,
                        chunks_count=chunks_count,
                        files_count=files_count,
                        status="indexed",
                        description=description or r.description or f"Indexed codebase ({chunks_count} definitions)",
                        manifest=manifest_val,
                        last_indexed=now,
                        github_meta=github_meta or r.github_meta,
                    )
                    updated_repos.append(target_item)
                else:
                    updated_repos.append(r)

            if not found:
                manifest_val = (
                    manifest
                    or SEED_MANIFESTS.get(repo_id)
                    or description
                    or f"{repo_name} codebase with {files_count} source files and {chunks_count} indexed definitions."
                )
                target_item = RepositoryItem(
                    id=repo_id,
                    name=repo_name,
                    path=norm_path,
                    chunks_count=chunks_count,
                    files_count=files_count,
                    status="indexed",
                    description=description or f"Indexed codebase ({chunks_count} definitions)",
                    manifest=manifest_val,
                    last_indexed=now,
                    github_meta=github_meta,
                )
                updated_repos.append(target_item)

            try:
                self._atomic_write_json([item.model_dump() for item in updated_repos])
            except Exception as e:
                logger.error(f"Error persisting repository registry: {e}")

            return target_item or RepositoryItem(
                id=repo_id,
                name=repo_name,
                path=norm_path,
                chunks_count=chunks_count,
                files_count=files_count,
                status="indexed",
                last_indexed=now,
            )

    def delete_repository(self, repo_id: str) -> Optional[RepositoryItem]:
        """Remove a repository entry from the registry and return the removed item if found."""
        with self._lock:
            self._ensure_registry_file()
            clean = repo_id.strip().lower()
            repos = self._list_repositories_unlocked()
            removed: Optional[RepositoryItem] = None
            remaining: List[RepositoryItem] = []
            for r in repos:
                if removed is None and (r.id.lower() == clean or r.name.lower() == clean):
                    removed = r
                else:
                    remaining.append(r)
            if removed is None:
                return None
            try:
                self._atomic_write_json([item.model_dump() for item in remaining])
            except Exception as e:
                logger.error(f"Error persisting repository deletion: {e}")
            return removed

    def get_repository_manifest(self, repo_id: str) -> Optional[RepositoryManifestResponse]:
        """Retrieve architectural manifest and core symbols for instant overview synthesis."""
        repo = self.get_repository(repo_id)
        if not repo:
            return None

        manifest_text = (
            repo.manifest
            or SEED_MANIFESTS.get(repo.id)
            or repo.description
            or f"{repo.name} codebase with {repo.chunks_count} AST symbols."
        )

        components = []
        if repo.id == "requests":
            components = ["Session", "Request", "PreparedRequest", "Response", "HTTPAdapter"]
        elif repo.id == "sample_codebase":
            components = ["DataProcessingService", "BaseEntity", "calculate_statistics", "fetch_remote_resource"]
        else:
            for line in manifest_text.splitlines():
                line_str = line.strip()
                if line_str.startswith("- "):
                    comp = line_str[2:].split(":")[0].strip()
                    if comp:
                        components.append(comp)

        return RepositoryManifestResponse(
            repo_id=repo.id,
            repo_name=repo.name,
            manifest=manifest_text,
            core_components=components,
        )


repo_registry = RepoRegistry()
