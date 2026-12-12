"""Public GitHub REST API proxy endpoints for repository discovery, metadata, and symbol issue lookup."""

from typing import Optional
from fastapi import APIRouter, HTTPException, Query

from app.schemas.ast_chunk import (
    GitHubIssuesResponse,
    GitHubRepoMetadata,
    GitHubSearchResponse,
)
from app.services.github_client import GitHubApiError, github_client

router = APIRouter()


def _raise_http(exc: GitHubApiError) -> None:
    raise HTTPException(status_code=exc.status_code, detail=exc.detail)


@router.get(
    "/github/search",
    response_model=GitHubSearchResponse,
    summary="Search Public GitHub Repositories",
)
def search_github_repositories(
    q: str = Query(..., min_length=1, max_length=200, description="Keyword or repository query"),
    language: Optional[str] = Query(default=None, description="Optional language filter (e.g. python, typescript, go, rust)"),
    per_page: int = Query(default=8, ge=1, le=20, description="Max repositories to return"),
) -> GitHubSearchResponse:
    """Discover public GitHub repositories via the GitHub REST API before cloning locally."""
    try:
        return github_client.search_repositories(query=q, language=language, per_page=per_page)
    except GitHubApiError as exc:
        _raise_http(exc)


@router.get(
    "/github/repos/{owner}/{repo}",
    response_model=GitHubRepoMetadata,
    summary="Fetch Public GitHub Repository Metadata",
)
def get_github_repository_metadata(
    owner: str,
    repo: str,
) -> GitHubRepoMetadata:
    """Fetch public stars, license, topics, size, and default branch for a GitHub repository."""
    try:
        return github_client.get_repository(owner=owner, repo=repo)
    except GitHubApiError as exc:
        _raise_http(exc)


@router.get(
    "/github/repos/{owner}/{repo}/issues",
    response_model=GitHubIssuesResponse,
    summary="Search Public GitHub Issues Mentioning a Symbol",
)
def search_github_repository_issues(
    owner: str,
    repo: str,
    q: str = Query(..., min_length=1, max_length=160, description="Symbol name or error keyword"),
    per_page: int = Query(default=5, ge=1, le=10, description="Max issues to return"),
) -> GitHubIssuesResponse:
    """On-demand public GitHub issue/PR lookup scoped strictly to a public owner/repo."""
    try:
        return github_client.search_repo_issues(
            owner=owner, repo=repo, query=q, per_page=per_page
        )
    except GitHubApiError as exc:
        _raise_http(exc)
