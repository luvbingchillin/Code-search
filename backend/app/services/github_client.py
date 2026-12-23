"""Read-only GitHub REST API v3 client for public repository discovery, metadata, and issue lookup.

Strict Privacy Invariant:
- Never sends local file paths, local/private source code, or private repository names to GitHub.
- Only operates on public github.com repositories explicitly searched or cloned by the user.
- Includes a 5-minute in-memory TTL cache and graceful rate-limit handling.
"""

from __future__ import annotations

import os
import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.config import settings
from app.schemas.ast_chunk import (
    GitHubIssueItem,
    GitHubIssuesResponse,
    GitHubRepoMetadata,
    GitHubSearchResponse,
)

GITHUB_API_BASE = "https://api.github.com"
_VALID_SLUG_RE = re.compile(r"^[A-Za-z0-9_.-]{1,100}$")
_VALID_BRANCH_RE = re.compile(r"^[A-Za-z0-9._/-]{1,120}$")
_CACHE_TTL_SECONDS = 300.0


class GitHubApiError(Exception):
    """Structured error raised when a GitHub REST API request fails or hits rate limits."""

    def __init__(
        self,
        status_code: int,
        detail: str,
        rate_limit_remaining: Optional[int] = None,
        rate_limit_reset: Optional[int] = None,
    ) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail
        self.rate_limit_remaining = rate_limit_remaining
        self.rate_limit_reset = rate_limit_reset


def _parse_repo_item(raw: Dict[str, Any]) -> GitHubRepoMetadata:
    owner_obj = raw.get("owner") or {}
    license_obj = raw.get("license") or {}
    owner = str(owner_obj.get("login") or raw.get("full_name", "/").split("/")[0])
    repo = str(raw.get("name") or raw.get("full_name", "/").split("/")[-1])
    full_name = str(raw.get("full_name") or f"{owner}/{repo}")
    spdx = license_obj.get("spdx_id") if isinstance(license_obj, dict) else None
    if spdx == "NOASSERTION":
        spdx = license_obj.get("name")
    topics_raw = raw.get("topics") or []
    topics = [str(t) for t in topics_raw if isinstance(t, str)][:8]

    return GitHubRepoMetadata(
        owner=owner,
        repo=repo,
        full_name=full_name,
        html_url=str(raw.get("html_url") or f"https://github.com/{full_name}"),
        description=raw.get("description"),
        stars=int(raw.get("stargazers_count") or 0),
        forks=int(raw.get("forks_count") or 0),
        language=raw.get("language"),
        license=spdx,
        topics=topics,
        default_branch=str(raw.get("default_branch") or "main"),
        size_kb=int(raw.get("size") or 0),
        pushed_at=raw.get("pushed_at"),
    )


def _validate_owner_repo(owner: str, repo: str) -> Tuple[str, str]:
    clean_owner = owner.strip()
    clean_repo = repo.strip()
    if (
        not _VALID_SLUG_RE.match(clean_owner)
        or not _VALID_SLUG_RE.match(clean_repo)
        or ".." in clean_owner
        or ".." in clean_repo
    ):
        raise GitHubApiError(400, "Invalid GitHub owner or repository name.")
    return clean_owner, clean_repo


class GitHubApiClient:
    """Thread-safe, TTL-cached client for GitHub REST API v3."""

    def __init__(
        self,
        base_url: str = GITHUB_API_BASE,
        timeout_seconds: float = 8.0,
        cache_ttl_seconds: float = _CACHE_TTL_SECONDS,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds
        self.cache_ttl_seconds = cache_ttl_seconds
        self._cache: Dict[str, Tuple[float, Any]] = {}
        self._lock = threading.RLock()

    def clear_cache(self) -> None:
        with self._lock:
            self._cache.clear()

    def _get_cached(self, key: str) -> Optional[Any]:
        with self._lock:
            entry = self._cache.get(key)
            if not entry:
                return None
            expires_at, val = entry
            if time.monotonic() > expires_at:
                self._cache.pop(key, None)
                return None
            return val

    def _set_cached(self, key: str, value: Any) -> None:
        with self._lock:
            if len(self._cache) > 256:
                self._cache.clear()
            self._cache[key] = (time.monotonic() + self.cache_ttl_seconds, value)

    def _build_headers(self) -> Dict[str, str]:
        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "CodeSeek-AI-Local-Search/1.0",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        token = settings.github_token or os.getenv("GITHUB_TOKEN")
        if token and token.strip():
            headers["Authorization"] = f"Bearer {token.strip()}"
        return headers

    def _request_json(
        self,
        path: str,
        params: Optional[Dict[str, Any]] = None,
    ) -> Tuple[Any, Optional[int]]:
        url = f"{self.base_url}{path}"
        try:
            with httpx.Client(timeout=self.timeout_seconds, follow_redirects=True) as client:
                resp = client.get(url, params=params, headers=self._build_headers())
        except httpx.TimeoutException:
            raise GitHubApiError(504, "GitHub API request timed out.")
        except httpx.RequestError as exc:
            raise GitHubApiError(502, f"Unable to reach GitHub API: {exc}")

        remaining_hdr = resp.headers.get("X-RateLimit-Remaining")
        reset_hdr = resp.headers.get("X-RateLimit-Reset")
        remaining = int(remaining_hdr) if remaining_hdr and remaining_hdr.isdigit() else None
        reset_ts = int(reset_hdr) if reset_hdr and reset_hdr.isdigit() else None

        if resp.status_code in (403, 429) and (
            remaining == 0 or "rate limit" in resp.text.lower()
        ):
            hint = "Set APP_GITHUB_TOKEN in backend/.env to increase the limit to 5,000 req/hr."
            raise GitHubApiError(
                429,
                f"GitHub API rate limit exceeded. {hint}",
                rate_limit_remaining=0,
                rate_limit_reset=reset_ts,
            )

        if resp.status_code == 404:
            raise GitHubApiError(404, "GitHub repository or resource not found.", remaining, reset_ts)

        if resp.status_code >= 400:
            msg = f"GitHub API returned HTTP {resp.status_code}"
            try:
                body = resp.json()
                if isinstance(body, dict) and body.get("message"):
                    msg = f"GitHub API error ({resp.status_code}): {body['message']}"
            except Exception:
                pass
            raise GitHubApiError(resp.status_code, msg, remaining, reset_ts)

        try:
            return resp.json(), remaining
        except Exception:
            raise GitHubApiError(502, "GitHub API returned malformed JSON.")

    def search_repositories(
        self,
        query: str,
        language: Optional[str] = None,
        per_page: int = 8,
    ) -> GitHubSearchResponse:
        """Search public GitHub repositories sorted by stars."""
        clean_q = query.strip()
        if not clean_q:
            raise GitHubApiError(400, "Search query must not be empty.")
        safe_per_page = max(1, min(int(per_page), 20))
        effective_q = clean_q
        if language and language.strip():
            clean_lang = re.sub(r"[^A-Za-z0-9+#._-]", "", language.strip())
            if clean_lang:
                effective_q = f"{clean_q} language:{clean_lang}"

        cache_key = f"search:{effective_q.lower()}:{safe_per_page}"
        cached = self._get_cached(cache_key)
        if cached is not None:
            return cached

        payload, remaining = self._request_json(
            "/search/repositories",
            params={
                "q": effective_q,
                "sort": "stars",
                "order": "desc",
                "per_page": safe_per_page,
            },
        )
        raw_items = payload.get("items") or [] if isinstance(payload, dict) else []
        items = [_parse_repo_item(it) for it in raw_items if isinstance(it, dict)]
        result = GitHubSearchResponse(
            query=clean_q,
            total_count=int(payload.get("total_count") or len(items))
            if isinstance(payload, dict)
            else len(items),
            items=items,
            rate_limit_remaining=remaining,
        )
        self._set_cached(cache_key, result)
        return result

    def get_repository(self, owner: str, repo: str) -> GitHubRepoMetadata:
        """Fetch public metadata for a single GitHub repository."""
        clean_owner, clean_repo = _validate_owner_repo(owner, repo)
        cache_key = f"repo:{clean_owner.lower()}/{clean_repo.lower()}"
        cached = self._get_cached(cache_key)
        if cached is not None:
            return cached

        payload, _ = self._request_json(f"/repos/{clean_owner}/{clean_repo}")
        if not isinstance(payload, dict):
            raise GitHubApiError(502, "Unexpected GitHub repository response payload.")
        meta = _parse_repo_item(payload)
        self._set_cached(cache_key, meta)
        return meta

    def get_branch_head_sha(self, owner: str, repo: str, branch: str = "main") -> str:
        """Fetch latest commit SHA on the specified branch of a public GitHub repo."""
        clean_owner, clean_repo = _validate_owner_repo(owner, repo)
        clean_branch = branch.strip() or "main"
        if not _VALID_BRANCH_RE.match(clean_branch) or ".." in clean_branch:
            raise GitHubApiError(400, "Invalid branch name.")

        cache_key = f"sha:{clean_owner.lower()}/{clean_repo.lower()}@{clean_branch}"
        cached = self._get_cached(cache_key)
        if cached is not None:
            return cached

        payload, _ = self._request_json(f"/repos/{clean_owner}/{clean_repo}/commits/{clean_branch}")
        sha = str(payload.get("sha") or "") if isinstance(payload, dict) else ""
        if not sha:
            raise GitHubApiError(502, "GitHub commit response missing SHA.")
        self._set_cached(cache_key, sha)
        return sha

    def search_repo_issues(
        self,
        owner: str,
        repo: str,
        query: str,
        per_page: int = 5,
    ) -> GitHubIssuesResponse:
        """Search public issues/PRs in a specific GitHub repository mentioning a symbol or error."""
        clean_owner, clean_repo = _validate_owner_repo(owner, repo)
        clean_q = query.strip()
        if not clean_q:
            raise GitHubApiError(400, "Issue search query must not be empty.")
        safe_per_page = max(1, min(int(per_page), 10))
        full_name = f"{clean_owner}/{clean_repo}"
        # Strip GitHub search qualifiers (repo:, org:, is:, etc.) and punctuation so query stays strictly scoped
        stripped_qualifiers = re.sub(r"\b[a-zA-Z_-]+:\S*", " ", clean_q)
        sanitized_term = re.sub(r'["<>]', " ", stripped_qualifiers).strip()[:100]
        if not sanitized_term:
            raise GitHubApiError(400, "Issue search query must contain a searchable term.")

        cache_key = f"issues:{full_name.lower()}:{sanitized_term.lower()}:{safe_per_page}"
        cached = self._get_cached(cache_key)
        if cached is not None:
            return cached

        payload, remaining = self._request_json(
            "/search/issues",
            params={
                "q": f"repo:{full_name} {sanitized_term}",
                "sort": "updated",
                "order": "desc",
                "per_page": safe_per_page,
            },
        )
        raw_items = payload.get("items") or [] if isinstance(payload, dict) else []
        items: List[GitHubIssueItem] = []
        for it in raw_items:
            if not isinstance(it, dict):
                continue
            labels = [
                str(lb.get("name"))
                for lb in (it.get("labels") or [])
                if isinstance(lb, dict) and lb.get("name")
            ][:5]
            items.append(
                GitHubIssueItem(
                    number=int(it.get("number") or 0),
                    title=str(it.get("title") or ""),
                    state=str(it.get("state") or "open"),
                    html_url=str(it.get("html_url") or ""),
                    is_pull_request="pull_request" in it,
                    labels=labels,
                    comments=int(it.get("comments") or 0),
                    updated_at=it.get("updated_at"),
                )
            )

        result = GitHubIssuesResponse(
            repo_full_name=full_name,
            query=clean_q,
            total_count=int(payload.get("total_count") or len(items))
            if isinstance(payload, dict)
            else len(items),
            items=items,
            rate_limit_remaining=remaining,
        )
        self._set_cached(cache_key, result)
        return result


github_client = GitHubApiClient()
