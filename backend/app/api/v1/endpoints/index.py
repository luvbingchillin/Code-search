"""Codebase scanning, browser folder upload, and vector indexing trigger endpoints."""

import os
import re
import shutil
import stat
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from fastapi import APIRouter, Depends, HTTPException, status

from app.api.dependencies import get_ingestion_service
from app.models.chunk import AstCodeChunk
from app.parser.scanner import LANGUAGE_BY_EXTENSION, MAX_TEXT_FILE_BYTES, SPECIAL_FILENAMES
from app.schemas.ast_chunk import (
    GitHubIndexRequest,
    GitHubRepoMetadata,
    IndexProgressResponse,
    IndexRequest,
    IndexResponse,
    UploadIndexRequest,
)
from app.services.github_client import github_client
from app.services.ingestion import VectorIngestionService
from app.services.repo_registry import SEED_MANIFESTS, generate_structural_manifest, repo_registry

router = APIRouter()

_PROGRESS_LOCK = threading.Lock()
_INDEX_PROGRESS: Dict[str, IndexProgressResponse] = {}


def _set_progress(
    job_id: Optional[str],
    stage: str,
    message: str,
    current: int = 0,
    total: int = 0,
    percent: int = 0,
) -> None:
    if not job_id:
        return
    clamped = max(0, min(100, int(percent)))
    with _PROGRESS_LOCK:
        if len(_INDEX_PROGRESS) > 64:
            oldest_key = next(iter(_INDEX_PROGRESS))
            _INDEX_PROGRESS.pop(oldest_key, None)
        _INDEX_PROGRESS[job_id] = IndexProgressResponse(
            job_id=job_id,
            stage=stage,
            message=message,
            current=current,
            total=total,
            percent=clamped,
        )


def _make_embed_progress_cb(job_id: Optional[str], start_pct: int = 20, end_pct: int = 95):
    def _cb(done: int, total: int) -> None:
        ratio = (done / total) if total > 0 else 1.0
        pct = start_pct + int(ratio * (end_pct - start_pct))
        _set_progress(
            job_id,
            stage="embedding",
            message=f"Embedding {done:,} / {total:,} definitions…",
            current=done,
            total=total,
            percent=pct,
        )
    return _cb


@router.get("/index/progress/{job_id}", response_model=IndexProgressResponse, summary="Poll Live Indexing Progress")
async def get_index_progress(job_id: str) -> IndexProgressResponse:
    """Return the latest stage, batch counts, and percentage for an active indexing job."""
    with _PROGRESS_LOCK:
        snapshot = _INDEX_PROGRESS.get(job_id)
    if snapshot is not None:
        return snapshot
    return IndexProgressResponse(
        job_id=job_id,
        stage="pending",
        message="Starting repository indexing…",
        current=0,
        total=0,
        percent=4,
    )

DATA_ROOT = Path(__file__).resolve().parent.parent.parent.parent.parent / "data"
UPLOAD_REPOS_ROOT = DATA_ROOT / "uploaded_repos"
CLONED_REPOS_ROOT = DATA_ROOT / "cloned_repos"
_MAX_UPLOAD_FILES = 500
_MAX_FILE_BYTES = MAX_TEXT_FILE_BYTES


def _force_rmtree(target: Path) -> None:
    """Remove a directory tree reliably on Windows even when .git packfiles are read-only."""
    if not target.exists():
        return

    def _on_rm_error(func, path, _exc_info):
        try:
            os.chmod(path, stat.S_IWRITE)
            func(path)
        except OSError:
            pass

    try:
        shutil.rmtree(target, onexc=_on_rm_error)
    except TypeError:
        shutil.rmtree(target, onerror=_on_rm_error)
_GITHUB_URL_RE = re.compile(
    r"^(?:https://github\.com/)?([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$"
)


def parse_github_repo_spec(raw_url: str) -> Tuple[str, str, str]:
    """Validate and normalize a GitHub repository URL or owner/repo shorthand.

    Returns (owner, repo, canonical_https_url).
    """
    cleaned = raw_url.strip()
    m = _GITHUB_URL_RE.match(cleaned)
    if not m:
        raise ValueError(
            "Invalid GitHub repository URL. Provide https://github.com/owner/repo or owner/repo."
        )
    owner, repo = m.group(1), m.group(2)
    if ".." in owner or ".." in repo or owner.startswith("-") or repo.startswith("-"):
        raise ValueError("Invalid GitHub owner or repository name.")
    canonical_url = f"https://github.com/{owner}/{repo}.git"
    return owner, repo, canonical_url


def _sanitize_repo_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", name.strip()).strip("-.").lower()
    return slug or "uploaded-repo"


@router.post("/index", response_model=IndexResponse, summary="Trigger Codebase Ingestion and Indexing")
def trigger_indexing(
    request: IndexRequest,
    ingestion_service: VectorIngestionService = Depends(get_ingestion_service),
) -> IndexResponse:
    """Scan the given filesystem directory for Python files, extract AST chunks, and persist them idempotently."""
    project_root = Path(__file__).resolve().parent.parent.parent.parent.parent
    raw_dir = request.source_dir.strip()
    candidates = [
        Path(raw_dir),
        project_root / raw_dir,
        Path("backend") / raw_dir,
        Path("..") / raw_dir,
    ]
    if raw_dir.replace("\\", "/").lower().startswith("backend/"):
        stripped = raw_dir.replace("\\", "/")[len("backend/") :]
        candidates.append(Path(stripped))
        candidates.append(project_root / "backend" / stripped)

    raw_selected: Optional[Path] = None
    for cand in candidates:
        if cand.exists() or cand.is_symlink():
            raw_selected = cand
            break

    if raw_selected is not None and (
        raw_selected.is_symlink() or getattr(raw_selected, "is_junction", lambda: False)()
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Source directory cannot be a symbolic link or junction.",
        )

    src_path = raw_selected.resolve() if raw_selected is not None else Path(raw_dir).resolve()

    if not src_path.exists():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Source directory '{request.source_dir}' does not exist",
        )

    norm_path = request.source_dir.replace("\\", "/").strip().rstrip("/")
    repo_name = Path(norm_path).name or "codebase"
    base_repo_id = repo_name.lower().replace(" ", "-") or "repo"

    # Resolve collision-safe repo_id if another distinct path already owns base_repo_id
    existing_repos = repo_registry.list_repositories()
    exact_owner = next(
        (r for r in existing_repos if r.path.replace("\\", "/").rstrip("/").lower() == norm_path.lower()),
        None,
    )
    if exact_owner is not None:
        repo_id = exact_owner.id
    elif any(r.id == base_repo_id for r in existing_repos):
        import hashlib
        suffix = hashlib.sha1(norm_path.lower().encode("utf-8")).hexdigest()[:4]
        repo_id = f"{base_repo_id}-{suffix}"
    else:
        repo_id = base_repo_id

    start_time = time.perf_counter()
    _set_progress(request.job_id, "scanning", f"Hashing & scanning source files in {repo_name}…", 0, 0, 10)
    if request.include_all_languages:
        files = ingestion_service.scanner.find_repository_files(str(src_path))
    else:
        files = ingestion_service.scanner.find_python_files(str(src_path))

    def _scan_cb(done: int, total_f: int) -> None:
        _set_progress(
            request.job_id,
            "scanning",
            f"Parsed {done:,} / {total_f:,} changed files…",
            done,
            total_f,
            10 + int((done / max(1, total_f)) * 10),
        )

    sync_result = ingestion_service.ingest_repository_incremental(
        repo_id=repo_id,
        root_dir=src_path,
        files=files,
        include_all_languages=request.include_all_languages,
        force_reindex=request.force_reindex,
        progress_callback=_make_embed_progress_cb(request.job_id, 20, 95),
        scan_progress_callback=_scan_cb,
    )
    chunks_count = int(sync_result["total_chunks"])
    elapsed = time.perf_counter() - start_time
    _set_progress(request.job_id, "finalizing", "Saving repository manifest…", chunks_count, chunks_count, 97)

    # Auto-generate structural manifest for custom repositories (preserve curated manifests for seeds)
    if repo_id in SEED_MANIFESTS:
        manifest_text = SEED_MANIFESTS[repo_id]
    elif sync_result["mode"] == "full":
        manifest_text = generate_structural_manifest(repo_name, sync_result["extracted_chunks"])
    else:
        all_repo_chunks = ingestion_service.vector_store.list_by_repo(repo_id, limit=5000, include_code=False)
        manifest_text = generate_structural_manifest(repo_name, all_repo_chunks or sync_result["extracted_chunks"])

    # Record indexed repository in registry
    repo_registry.record_indexed_repository(
        source_dir=request.source_dir,
        files_count=len(files),
        chunks_count=chunks_count,
        manifest=manifest_text,
        repo_id_override=repo_id,
    )

    # Invalidate cached 3D strata graph for this repository
    from app.api.v1.endpoints.repos import invalidate_strata_cache
    invalidate_strata_cache(repo_id)
    done_msg = (
        f"Up to date ({chunks_count:,} definitions, 0 changed files)"
        if sync_result["mode"] == "unchanged"
        else f"Indexed {chunks_count:,} definitions"
    )
    _set_progress(request.job_id, "done", done_msg, chunks_count, chunks_count, 100)

    return IndexResponse(
        indexed_files=len(files),
        extracted_chunks=chunks_count,
        elapsed_seconds=round(elapsed, 4),
        repo_id=repo_id,
        repo_path=request.source_dir,
    )


@router.post("/index/upload", response_model=IndexResponse, summary="Index Python Files Uploaded from Browser Folder Picker")
def trigger_upload_indexing(
    request: UploadIndexRequest,
    ingestion_service: VectorIngestionService = Depends(get_ingestion_service),
) -> IndexResponse:
    """Persist and AST-index Python files selected in the browser via webkitdirectory."""
    if len(request.files) > _MAX_UPLOAD_FILES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Too many files uploaded ({len(request.files)} > {_MAX_UPLOAD_FILES} max)",
        )

    repo_name = Path(request.repo_name.strip().replace("\\", "/")).name or "uploaded-repo"
    base_slug = _sanitize_repo_slug(repo_name)
    proposed_path_str = f"data/uploaded_repos/{base_slug}"
    existing_repos = repo_registry.list_repositories()
    exact_upload_owner = next(
        (r for r in existing_repos if r.path.replace("\\", "/").rstrip("/").lower() == proposed_path_str.lower()),
        None,
    )
    if exact_upload_owner is not None:
        repo_id = exact_upload_owner.id
    elif any(r.id == base_slug for r in existing_repos):
        import hashlib
        suffix = hashlib.sha1(proposed_path_str.lower().encode("utf-8")).hexdigest()[:4]
        repo_id = f"{base_slug}-{suffix}"
    else:
        repo_id = base_slug

    upload_dir = (UPLOAD_REPOS_ROOT / repo_id).resolve()
    staging_dir = (UPLOAD_REPOS_ROOT / f".staging-{repo_id}-{uuid.uuid4().hex[:8]}").resolve()
    staging_dir.mkdir(parents=True, exist_ok=True)

    max_total_upload_bytes = 25 * 1024 * 1024  # 25 MB aggregate cap
    total_upload_bytes = 0
    staged_rel_paths: List[Path] = []
    try:
        for item in request.files:
            rel_norm = item.path.replace("\\", "/").lstrip("/")
            if not rel_norm:
                continue
            rel_path = Path(rel_norm)
            if rel_path.is_absolute() or ".." in rel_path.parts:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Invalid relative file path: '{item.path}'",
                )
            # Strip top-level folder prefix if webkitRelativePath repeats repo_name
            parts = list(rel_path.parts)
            if len(parts) > 1 and _sanitize_repo_slug(parts[0]) == base_slug:
                rel_path = Path(*parts[1:])
            is_supported = (
                rel_path.suffix.lower() in LANGUAGE_BY_EXTENSION
                or rel_path.name in SPECIAL_FILENAMES
            )
            if not is_supported or any(p.startswith(".") for p in rel_path.parts):
                continue
            file_bytes = len(item.content.encode("utf-8", errors="ignore"))
            if file_bytes > _MAX_FILE_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Uploaded file '{item.path}' exceeds 1MB limit",
                )
            total_upload_bytes += file_bytes
            if total_upload_bytes > max_total_upload_bytes:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Total uploaded payload exceeds 25MB limit",
                )

            dest = (staging_dir / rel_path).resolve()
            try:
                dest.relative_to(staging_dir)
            except ValueError:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"File path escapes upload root: '{item.path}'",
                )
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(item.content, encoding="utf-8")
            staged_rel_paths.append(rel_path)

        if not staged_rel_paths:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No valid supported source or documentation files found in uploaded folder",
            )

        if upload_dir.exists():
            _force_rmtree(upload_dir)
        os.replace(staging_dir, upload_dir)
        valid_files: List[Path] = [(upload_dir / rp).resolve() for rp in staged_rel_paths]
    except Exception:
        _force_rmtree(staging_dir)
        raise

    start_time = time.perf_counter()
    _set_progress(request.job_id, "scanning", f"Hashing & scanning {len(valid_files):,} uploaded files…", 0, len(valid_files), 12)

    def _upload_scan_cb(done: int, total_f: int) -> None:
        _set_progress(
            request.job_id,
            "scanning",
            f"Parsed {done:,} / {total_f:,} files…",
            done,
            total_f,
            12 + int((done / max(1, total_f)) * 10),
        )

    sync_result = ingestion_service.ingest_repository_incremental(
        repo_id=repo_id,
        root_dir=upload_dir,
        files=sorted(valid_files),
        include_all_languages=True,
        progress_callback=_make_embed_progress_cb(request.job_id, 22, 95),
        scan_progress_callback=_upload_scan_cb,
    )
    chunks_count = int(sync_result["total_chunks"])
    elapsed = time.perf_counter() - start_time
    _set_progress(request.job_id, "finalizing", "Saving repository manifest…", chunks_count, chunks_count, 97)

    if sync_result["mode"] == "full":
        manifest_chunks = sync_result["extracted_chunks"]
    else:
        manifest_chunks = (
            ingestion_service.vector_store.list_by_repo(repo_id, limit=5000, include_code=False)
            or sync_result["extracted_chunks"]
        )
    manifest_text = generate_structural_manifest(repo_name, manifest_chunks)
    repo_path_str = f"data/uploaded_repos/{repo_id}"

    repo_registry.record_indexed_repository(
        source_dir=repo_path_str,
        files_count=len(valid_files),
        chunks_count=chunks_count,
        name=repo_name,
        manifest=manifest_text,
        repo_id_override=repo_id,
    )

    from app.api.v1.endpoints.repos import invalidate_strata_cache
    invalidate_strata_cache(repo_id)
    _set_progress(request.job_id, "done", f"Indexed {chunks_count:,} definitions", chunks_count, chunks_count, 100)

    return IndexResponse(
        indexed_files=len(valid_files),
        extracted_chunks=chunks_count,
        elapsed_seconds=round(elapsed, 4),
        repo_id=repo_id,
        repo_path=repo_path_str,
    )


@router.post("/index/github", response_model=IndexResponse, summary="Shallow-Clone and Index a Public GitHub Repository")
def trigger_github_indexing(
    request: GitHubIndexRequest,
    ingestion_service: VectorIngestionService = Depends(get_ingestion_service),
) -> IndexResponse:
    """Shallow-clone (depth=1) a public GitHub repository and index its Python & multi-language files."""
    try:
        owner, repo_name, clone_url = parse_github_repo_spec(request.repo_url)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    repo_id = _sanitize_repo_slug(f"{owner}__{repo_name}")
    clone_dir = (CLONED_REPOS_ROOT / repo_id).resolve()
    staging_clone_dir = (CLONED_REPOS_ROOT / f".staging-{repo_id}-{uuid.uuid4().hex[:8]}").resolve()
    staging_clone_dir.parent.mkdir(parents=True, exist_ok=True)

    safe_branch: Optional[str] = None
    if request.branch and request.branch.strip():
        candidate_branch = request.branch.strip()
        if not re.match(r"^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,120}$", candidate_branch):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid Git branch name: '{candidate_branch}'",
            )
        safe_branch = candidate_branch

    cmd = [
        "git",
        "-c", f"core.hooksPath={os.devnull}",
        "-c", "core.symlinks=false",
        "-c", "core.fsmonitor=false",
        "-c", "protocol.file.allow=never",
        "-c", "protocol.ext.allow=never",
        "clone",
        "--depth", "1",
        "--single-branch",
        "--no-recurse-submodules",
    ]
    if safe_branch:
        cmd.extend(["--branch", safe_branch])
    cmd.extend(["--", clone_url, str(staging_clone_dir)])

    env = dict(os.environ)
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GIT_LFS_SKIP_SMUDGE"] = "1"

    start_time = time.perf_counter()
    _set_progress(request.job_id, "cloning", f"Cloning {owner}/{repo_name} from GitHub…", 0, 0, 8)
    try:
        proc = subprocess.run(
            cmd,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
    except FileNotFoundError:
        _force_rmtree(staging_clone_dir)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="git CLI is not installed on the local backend host.",
        )
    except subprocess.TimeoutExpired:
        _force_rmtree(staging_clone_dir)
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=f"Timed out cloning {owner}/{repo_name} after 60s.",
        )

    if proc.returncode != 0 or not staging_clone_dir.exists():
        _force_rmtree(staging_clone_dir)
        err_detail = (proc.stderr or proc.stdout or "git clone failed").strip().splitlines()[-1]
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to clone {owner}/{repo_name}: {err_detail}",
        )

    if clone_dir.exists():
        _force_rmtree(clone_dir)
    os.replace(staging_clone_dir, clone_dir)

    files = ingestion_service.scanner.find_repository_files(str(clone_dir))
    _set_progress(request.job_id, "scanning", f"Hashing & parsing {len(files):,} files in {owner}/{repo_name}…", 0, len(files), 15)

    def _gh_scan_cb(done: int, total_f: int) -> None:
        _set_progress(
            request.job_id,
            "scanning",
            f"Parsed {done:,} / {total_f:,} files…",
            done,
            total_f,
            15 + int((done / max(1, total_f)) * 10),
        )

    sync_result = ingestion_service.ingest_repository_incremental(
        repo_id=repo_id,
        root_dir=clone_dir,
        files=files,
        include_all_languages=True,
        progress_callback=_make_embed_progress_cb(request.job_id, 25, 94),
        scan_progress_callback=_gh_scan_cb,
    )
    chunks_count = int(sync_result["total_chunks"])

    if chunks_count == 0:
        _force_rmtree(clone_dir)
        _set_progress(request.job_id, "error", f"No supported files found in {owner}/{repo_name}", 0, 0, 0)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No supported source or documentation files found in {owner}/{repo_name}.",
        )

    elapsed = time.perf_counter() - start_time
    _set_progress(request.job_id, "finalizing", "Saving manifest & GitHub metadata…", chunks_count, chunks_count, 96)

    display_name = f"{owner}/{repo_name}"

    # Capture pinned HEAD commit SHA from shallow clone (best-effort)
    head_sha: Optional[str] = None
    try:
        sha_proc = subprocess.run(
            ["git", "-C", str(clone_dir), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if sha_proc.returncode == 0 and sha_proc.stdout.strip():
            head_sha = sha_proc.stdout.strip()
    except Exception:
        head_sha = None

    # Best-effort GitHub REST API metadata enrichment (never blocks cloning if offline/rate-limited)
    gh_meta: Optional[GitHubRepoMetadata] = None
    try:
        gh_meta = github_client.get_repository(owner, repo_name)
    except Exception:
        gh_meta = GitHubRepoMetadata(
            owner=owner,
            repo=repo_name,
            full_name=display_name,
            html_url=f"https://github.com/{display_name}",
            default_branch=(request.branch.strip() if request.branch else "main"),
        )

    if gh_meta is not None:
        gh_meta = gh_meta.model_copy(
            update={
                "indexed_commit_sha": head_sha,
                "default_branch": (
                    request.branch.strip()
                    if request.branch and request.branch.strip()
                    else gh_meta.default_branch
                ),
            }
        )

    if sync_result["mode"] == "full":
        gh_manifest_chunks = sync_result["extracted_chunks"]
    else:
        gh_manifest_chunks = (
            ingestion_service.vector_store.list_by_repo(repo_id, limit=5000, include_code=False)
            or sync_result["extracted_chunks"]
        )
    structural_manifest = generate_structural_manifest(display_name, gh_manifest_chunks)
    header_notes: List[str] = []
    if gh_meta and gh_meta.description:
        header_notes.append(f"{display_name}: {gh_meta.description}")
    if gh_meta and gh_meta.topics:
        header_notes.append(f"Topics: {', '.join(gh_meta.topics[:8])}")
    manifest_text = (
        "\n".join(header_notes) + "\n\n" + structural_manifest
        if header_notes
        else structural_manifest
    )

    repo_path_str = f"data/cloned_repos/{repo_id}"
    repo_description = (
        gh_meta.description
        if gh_meta and gh_meta.description
        else f"GitHub OSS repo {display_name} ({len(files)} files, {chunks_count} definitions)"
    )

    repo_registry.record_indexed_repository(
        source_dir=repo_path_str,
        files_count=len(files),
        chunks_count=chunks_count,
        name=display_name,
        description=repo_description,
        manifest=manifest_text,
        repo_id_override=repo_id,
        github_meta=gh_meta,
    )

    from app.api.v1.endpoints.repos import invalidate_strata_cache
    invalidate_strata_cache(repo_id)
    _set_progress(request.job_id, "done", f"Indexed {chunks_count:,} definitions", chunks_count, chunks_count, 100)

    return IndexResponse(
        indexed_files=len(files),
        extracted_chunks=chunks_count,
        elapsed_seconds=round(elapsed, 4),
        repo_id=repo_id,
        repo_path=repo_path_str,
    )
