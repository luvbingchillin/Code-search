"""Repository registry and metadata endpoints."""

from collections import OrderedDict
import threading
from pathlib import Path
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.dependencies import get_retrieval_service, get_workspace_store
from app.services.workspace_store import SQLiteWorkspaceStore
from app.models.chunk import AstCodeChunk
from app.parser.scanner import (
    CodebaseScanner,
    LANGUAGE_BY_EXTENSION,
    MAX_TEXT_FILE_BYTES,
    SPECIAL_FILENAMES,
)
from app.schemas.ast_chunk import (
    DeleteRepositoryResponse,
    GitHubSyncStatusResponse,
    RepositoriesResponse,
    RepositoryItem,
    FileSymbolNode,
    FileTreeNode,
    RepositoryTreeResponse,
    RepositoryManifestResponse,
    StrataGraphResponse,
)
from app.services.github_client import GitHubApiError, github_client
from app.services.ingestion import _DUAL_STORE_WRITE_LOCK
from app.services.repo_registry import repo_registry
from app.services.retrieval import RetrievalService
from app.services.strata import build_strata_graph

router = APIRouter()

# Bounded, lock-protected LRU caches for computed strata graphs & symbol trees
_CACHE_LOCK = threading.RLock()
_MAX_CACHE_ENTRIES = 32
_strata_graph_cache: "OrderedDict[tuple[int, int, str], StrataGraphResponse]" = OrderedDict()
_repo_tree_cache: "OrderedDict[tuple[int, int, str], RepositoryTreeResponse]" = OrderedDict()


def _cache_get(cache: OrderedDict, key: tuple[int, int, str]):
    with _CACHE_LOCK:
        val = cache.get(key)
        if val is not None:
            cache.move_to_end(key)
        return val


def _cache_set(cache: OrderedDict, key: tuple[int, int, str], value) -> None:
    with _CACHE_LOCK:
        cache[key] = value
        cache.move_to_end(key)
        while len(cache) > _MAX_CACHE_ENTRIES:
            cache.popitem(last=False)


def invalidate_strata_cache(repo_id: Optional[str] = None) -> None:
    """Clear cached strata graphs and repository symbol trees (all or for a specific repository)."""
    with _CACHE_LOCK:
        if repo_id is None:
            _strata_graph_cache.clear()
            _repo_tree_cache.clear()
            return
        clean_id = repo_id.strip().lower()
        for k in [k for k in _strata_graph_cache if k[2].lower() == clean_id]:
            _strata_graph_cache.pop(k, None)
        for k in [k for k in _repo_tree_cache if k[2].lower() == clean_id]:
            _repo_tree_cache.pop(k, None)


@router.get("/repos", response_model=RepositoriesResponse, summary="List Indexed & Available Repositories")
def list_repositories() -> RepositoriesResponse:
    """Return all tracked, indexed, and available repositories with chunk and file counts."""
    repos = repo_registry.list_repositories()
    return RepositoriesResponse(
        repositories=repos,
        total=len(repos),
    )


@router.get("/repos/{repo_id}", response_model=RepositoryItem, summary="Get Repository Metadata by ID")
def get_repository(repo_id: str) -> RepositoryItem:
    """Return metadata for a specific repository by ID or path."""
    repo = repo_registry.get_repository(repo_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository '{repo_id}' not found in registry",
        )
    return repo


@router.get("/repos/{repo_id}/manifest", response_model=RepositoryManifestResponse, summary="Get Repository Architectural Manifest")
def get_repository_manifest(repo_id: str) -> RepositoryManifestResponse:
    """Retrieve pre-computed architectural manifest and core symbols for instant overview synthesis."""
    manifest = repo_registry.get_repository_manifest(repo_id)
    if not manifest:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository '{repo_id}' not found in registry",
        )
    return manifest


@router.delete(
    "/repos/{repo_id}",
    response_model=DeleteRepositoryResponse,
    summary="Delete an Indexed Repository and Its Vectors",
)
def delete_repository(
    repo_id: str,
    retrieval_service: RetrievalService = Depends(get_retrieval_service),
    workspace_store: SQLiteWorkspaceStore = Depends(get_workspace_store),
) -> DeleteRepositoryResponse:
    """Remove a repository from the registry, vector store, and FTS5 index.

    Safely deletes managed disk copies ONLY when located inside data/uploaded_repos
    or data/cloned_repos; user-owned local directories are never modified on disk.
    """
    repo = repo_registry.get_repository(repo_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository '{repo_id}' not found in registry",
        )

    deleted_chunks = 0
    vs = retrieval_service.vector_store
    fts = getattr(retrieval_service, "fts_index", None)
    with _DUAL_STORE_WRITE_LOCK:
        if vs is not None and hasattr(vs, "delete_by_repo"):
            try:
                deleted_chunks = int(vs.delete_by_repo(repo.id) or 0)
            except Exception as exc:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail=f"Failed to delete vector chunks for '{repo.id}': {exc}",
                ) from exc

        if fts is not None and hasattr(fts, "delete_by_repo"):
            try:
                fts.delete_by_repo(repo.id)
            except Exception as exc:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail=f"Failed to delete search index rows for '{repo.id}': {exc}",
                ) from exc

        if fts is not None and hasattr(fts, "invalidate_strata_cache"):
            try:
                fts.invalidate_strata_cache(repo.id)
            except Exception:
                pass

    repo_registry.delete_repository(repo.id)
    invalidate_strata_cache(repo.id)
    if workspace_store is not None and hasattr(workspace_store, "delete_conversation"):
        try:
            workspace_store.delete_conversation(f"repo:{repo.id}")
        except Exception:
            pass

    deleted_managed_files = False
    try:
        from app.api.v1.endpoints.index import CLONED_REPOS_ROOT, UPLOAD_REPOS_ROOT, _force_rmtree

        project_root = Path(__file__).resolve().parent.parent.parent.parent.parent
        norm_repo_path = repo.path.replace("\\", "/")
        candidates = [Path(repo.path), project_root / repo.path]
        if norm_repo_path.startswith("data/uploaded_repos/"):
            candidates.append(UPLOAD_REPOS_ROOT / Path(norm_repo_path).name)
        elif norm_repo_path.startswith("data/cloned_repos/"):
            candidates.append(CLONED_REPOS_ROOT / Path(norm_repo_path).name)
        resolved_roots = [UPLOAD_REPOS_ROOT.resolve(), CLONED_REPOS_ROOT.resolve()]
        for cand in candidates:
            if not cand.exists():
                continue
            resolved = cand.resolve()
            is_managed = any(
                resolved != root and root in resolved.parents
                for root in resolved_roots
            )
            if is_managed:
                _force_rmtree(resolved)
                deleted_managed_files = True
                break
    except Exception:
        deleted_managed_files = False

    return DeleteRepositoryResponse(
        repo_id=repo.id,
        deleted_chunks=deleted_chunks,
        deleted_managed_files=deleted_managed_files,
        message=(
            f"Deleted repository '{repo.name}' ({deleted_chunks} chunks removed"
            + (", managed files cleaned up)." if deleted_managed_files else ").")
        ),
    )


@router.get(
    "/repos/{repo_id}/github-status",
    response_model=GitHubSyncStatusResponse,
    summary="Check Upstream GitHub Commit Status for a Cloned Repository",
)
def get_repository_github_status(repo_id: str) -> GitHubSyncStatusResponse:
    """Compare locally indexed commit SHA against upstream GitHub HEAD for cloned public repos."""
    repo = repo_registry.get_repository(repo_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository '{repo_id}' not found in registry",
        )
    if not repo.github_meta:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Repository '{repo_id}' is a local repository without GitHub upstream metadata.",
        )

    meta = repo.github_meta
    branch = meta.default_branch or "main"
    try:
        latest_sha = github_client.get_branch_head_sha(meta.owner, meta.repo, branch)
    except GitHubApiError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)

    is_outdated = bool(
        meta.indexed_commit_sha and latest_sha and meta.indexed_commit_sha != latest_sha
    )
    return GitHubSyncStatusResponse(
        repo_id=repo.id,
        full_name=meta.full_name,
        branch=branch,
        indexed_sha=meta.indexed_commit_sha,
        latest_sha=latest_sha,
        is_outdated=is_outdated,
        html_url=meta.html_url,
    )


@router.get("/repos/{repo_id}/chunks", response_model=List[AstCodeChunk], summary="Get Sample AST Chunks for Repository")
def get_repository_chunks(
    repo_id: str,
    limit: int = Query(default=10, ge=1, le=50, description="Max chunks to return"),
    retrieval_service: RetrievalService = Depends(get_retrieval_service),
) -> List[AstCodeChunk]:
    """Retrieve representative code chunks belonging to the specified repository (language-agnostic)."""
    repo = repo_registry.get_repository(repo_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository '{repo_id}' not found in registry",
        )

    vs = retrieval_service.vector_store
    if vs is not None and hasattr(vs, "list_by_repo"):
        try:
            listed = vs.list_by_repo(repo.id, limit=max(limit * 4, 40))
            if listed:
                priority = {"ClassDef": 0, "FunctionDef": 1, "AsyncFunctionDef": 1, "Block": 2}
                listed.sort(
                    key=lambda c: (
                        priority.get(c.astNodeType, 3),
                        -(c.endLine - c.startLine),
                    )
                )
                return listed[:limit]
        except Exception:
            pass

    resp = retrieval_service.search_semantic(
        query=repo.name or "main",
        top_k=limit,
        repo_id=repo.id,
    )
    return resp.chunks


@router.get("/repos/{repo_id}/tree", response_model=RepositoryTreeResponse, summary="Get Repository AST Symbol Tree")
def get_repository_tree(
    repo_id: str,
    retrieval_service: RetrievalService = Depends(get_retrieval_service),
) -> RepositoryTreeResponse:
    """Retrieve full hierarchical file and AST symbol tree for repository exploration."""
    repo = repo_registry.get_repository(repo_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository '{repo_id}' not found in registry",
        )

    vs = retrieval_service.vector_store
    try:
        try:
            store_count = vs.count(repo_id=repo.id) if vs is not None else 0
        except TypeError:
            store_count = vs.count() if vs is not None else 0
    except Exception:
        store_count = 0
    cache_key = (id(vs), store_count, repo.id.lower())
    cached_tree = _cache_get(_repo_tree_cache, cache_key)
    if cached_tree is not None:
        return cached_tree

    try:
        repo_chunks: List[AstCodeChunk] = (
            vs.list_by_repo(repo.id, limit=5000, include_code=False) if vs is not None else []
        )
    except TypeError:
        repo_chunks = vs.list_by_repo(repo.id, limit=5000) if vs is not None else []

    # Deduplicate chunks by id
    seen_ids = set()
    unique_chunks: List[AstCodeChunk] = []
    for c in repo_chunks:
        if c.id and c.id not in seen_ids:
            seen_ids.add(c.id)
            unique_chunks.append(c)

    # Group by filePath
    files_map = {}
    for c in unique_chunks:
        f_path = c.filePath or "unknown.py"
        f_name = c.fileName or f_path.split("/")[-1].split("\\")[-1]

        if f_path not in files_map:
            files_map[f_path] = {
                "filePath": f_path,
                "fileName": f_name,
                "symbols": [],
            }

        files_map[f_path]["symbols"].append(
            FileSymbolNode(
                id=c.id,
                identifier=c.identifier,
                astNodeType=c.astNodeType,
                startLine=c.startLine,
                endLine=c.endLine,
                parameters=list(c.parameters or []),
            )
        )

    # Fallback to scanning repository files directly from disk if vector store had no matching chunks
    if not files_map:
        project_root = Path(__file__).resolve().parent.parent.parent.parent.parent
        candidates = [
            Path(repo.path),
            project_root / repo.path,
            Path("backend") / repo.path,
            Path("..") / repo.path,
        ]
        repo_dir = next((cand for cand in candidates if cand.exists() and cand.is_dir()), None)
        if repo_dir is not None:
            scanner = CodebaseScanner()
            scanned_chunks = scanner.scan_repository(str(repo_dir), repo_root=str(repo_dir))
            for sc in scanned_chunks:
                if sc.id in seen_ids:
                    continue
                seen_ids.add(sc.id)
                f_path = sc.filePath or "unknown.py"
                f_name = sc.fileName or f_path.split("/")[-1].split("\\")[-1]
                if f_path not in files_map:
                    files_map[f_path] = {
                        "filePath": f_path,
                        "fileName": f_name,
                        "symbols": [],
                    }
                files_map[f_path]["symbols"].append(
                    FileSymbolNode(
                        id=sc.id,
                        identifier=sc.identifier,
                        astNodeType=sc.astNodeType,
                        startLine=sc.startLine,
                        endLine=sc.endLine,
                        parameters=list(sc.parameters or []),
                    )
                )

    tree_nodes = []
    for f_path, data in sorted(files_map.items()):
        data["symbols"].sort(key=lambda s: s.start_line)
        tree_nodes.append(
            FileTreeNode(
                filePath=data["filePath"],
                fileName=data["fileName"],
                symbolsCount=len(data["symbols"]),
                symbols=data["symbols"],
            )
        )

    total_symbols = sum(node.symbols_count for node in tree_nodes)

    tree_response = RepositoryTreeResponse(
        repo_id=repo.id,
        repo_name=repo.name,
        total_files=len(tree_nodes),
        total_symbols=total_symbols,
        tree=tree_nodes,
    )
    _cache_set(_repo_tree_cache, cache_key, tree_response)
    return tree_response


@router.get(
    "/repos/{repo_id}/strata-graph",
    response_model=StrataGraphResponse,
    summary="Get 3D Layered Strata Code Dependency Graph",
)
def get_repository_strata_graph(
    repo_id: str,
    retrieval_service: RetrievalService = Depends(get_retrieval_service),
) -> StrataGraphResponse:
    """Retrieve 3D layered strata nodes, call dependency edges, and tier metadata for a repository."""
    repo = repo_registry.get_repository(repo_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository '{repo_id}' not found in registry",
        )

    vs = retrieval_service.vector_store
    try:
        try:
            repo_chunk_count = vs.count(repo_id=repo.id) if vs is not None else 0
        except TypeError:
            repo_chunk_count = vs.count() if vs is not None else 0
    except Exception:
        repo_chunk_count = 0
    cache_key = (id(vs), repo_chunk_count, repo.id.lower())
    cached_graph = _cache_get(_strata_graph_cache, cache_key)
    if cached_graph is not None:
        return cached_graph

    fts = getattr(retrieval_service, "fts_index", None)
    strata_fingerprint: Optional[str] = None
    if fts is not None and hasattr(fts, "compute_repo_fingerprint") and hasattr(fts, "get_strata_cache"):
        try:
            strata_fingerprint = fts.compute_repo_fingerprint(repo.id, extra_salt=f"repo_count={repo_chunk_count}")
            persisted_json = fts.get_strata_cache(repo.id, strata_fingerprint)
            if persisted_json:
                restored = StrataGraphResponse.model_validate_json(persisted_json)
                _cache_set(_strata_graph_cache, cache_key, restored)
                return restored
        except Exception:
            strata_fingerprint = None

    try:
        all_chunks: List[AstCodeChunk] = (
            vs.list_by_repo(repo.id, limit=5000, include_code=False) if vs is not None else []
        )
    except TypeError:
        all_chunks = vs.list_by_repo(repo.id, limit=5000) if vs is not None else []

    # 2. Fallback to scanning repository files directly from disk if vector store has no chunks
    if not all_chunks:
        project_root = Path(__file__).resolve().parent.parent.parent.parent.parent
        candidates = [
            Path(repo.path),
            project_root / repo.path,
            Path("backend") / repo.path,
            Path("..") / repo.path,
        ]
        repo_dir = next((cand for cand in candidates if cand.exists()), None)

        if repo_dir is not None:
            scanner = CodebaseScanner()
            scanned = scanner.scan_repository(str(repo_dir), repo_root=str(repo_dir))
            all_chunks.extend(scanned)

    # Deduplicate chunks by ID
    seen_ids = set()
    unique_chunks = []
    for c in all_chunks:
        if c.id not in seen_ids:
            seen_ids.add(c.id)
            unique_chunks.append(c)

    graph_response = build_strata_graph(unique_chunks, repo_id=repo.id)
    _cache_set(_strata_graph_cache, cache_key, graph_response)
    if fts is not None and strata_fingerprint and hasattr(fts, "set_strata_cache"):
        try:
            fts.set_strata_cache(repo.id, strata_fingerprint, graph_response.model_dump_json())
        except Exception:
            pass
    return graph_response


@router.get(
    "/repos/{repo_id}/file",
    summary="Get Full Source File Content for Context Viewing",
)
def get_repository_file_content(
    repo_id: str,
    path: str = Query(..., min_length=1, description="Relative file path inside the repository"),
):
    """Safely read a full Python source file belonging to an indexed repository."""
    repo = repo_registry.get_repository(repo_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository '{repo_id}' not found in registry",
        )

    project_root = Path(__file__).resolve().parent.parent.parent.parent.parent
    candidates = [
        Path(repo.path),
        project_root / repo.path,
        Path("backend") / repo.path,
        Path("..") / repo.path,
    ]
    repo_dir: Optional[Path] = None
    for cand in candidates:
        if cand.exists() and cand.is_dir():
            repo_dir = cand.resolve()
            break

    if repo_dir is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository directory for '{repo_id}' is not accessible on disk",
        )

    norm_rel = path.replace("\\", "/").lstrip("/")
    # Strip redundant repo path prefix if chunk.filePath already includes it
    repo_prefix = repo.path.replace("\\", "/").strip("/")
    if repo_prefix and norm_rel.lower().startswith(repo_prefix.lower() + "/"):
        norm_rel = norm_rel[len(repo_prefix) + 1 :]

    raw_target = repo_dir / norm_rel
    # Check target AND every intermediate ancestor inside repo_dir for symlinks/junctions
    scanner_guard = CodebaseScanner()
    probe = repo_dir
    for part in Path(norm_rel).parts:
        probe = probe / part
        if probe.is_symlink() or getattr(probe, "is_junction", lambda: False)():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Access denied: symbolic links cannot be viewed",
            )

    try:
        target_file = raw_target.resolve()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file path",
        )

    # Strict path traversal protection: target must reside inside repo_dir
    try:
        rel_inside = target_file.relative_to(repo_dir)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Access denied: file path escapes repository root",
        )

    # Security hardening: allow only supported non-excluded source/doc files and cap size
    is_supported_source = (
        target_file.suffix.lower() in LANGUAGE_BY_EXTENSION
        or target_file.name in SPECIAL_FILENAMES
    )
    rel_posix = rel_inside.as_posix()
    is_excluded_part = any(
        part.startswith(".") or scanner_guard.is_excluded(rel_posix, part)
        for part in rel_inside.parts
    )
    if not is_supported_source or is_excluded_part:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Access denied: only supported non-hidden source and documentation files can be viewed",
        )

    if not target_file.exists() or not target_file.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"File '{path}' not found in repository '{repo_id}'",
        )

    if target_file.stat().st_size > MAX_TEXT_FILE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File '{path}' exceeds maximum viewable size ({MAX_TEXT_FILE_BYTES} bytes)",
        )

    content = target_file.read_text(encoding="utf-8", errors="replace")
    total_lines = len(content.splitlines())
    return {
        "repo_id": repo.id,
        "file_path": norm_rel,
        "content": content,
        "total_lines": total_lines,
    }
