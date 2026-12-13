"""Pydantic request and response schemas for AST chunk retrieval API."""

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, ConfigDict

from app.models.chunk import AstCodeChunk, AstNodeType, MatchLinePreview
from app.schemas.strata import (
    StrataNode,
    StrataEdge,
    StrataTierInfo,
    StrataGraphResponse,
)


SearchModeType = Literal["hybrid", "exact", "regex", "semantic"]


class SearchRequest(BaseModel):
    """Request payload for hybrid, exact, regex, or semantic code search."""
    model_config = ConfigDict(populate_by_name=True)

    query: str = Field(..., min_length=1, description="Natural language query, exact text, regex, or search operators")
    top_k: int = Field(default=10, ge=1, le=100, description="Maximum number of results to return (>= 1)")
    ast_node_type: Optional[AstNodeType] = Field(default=None, description="Optional AST node type filter")
    file_path: Optional[str] = Field(default=None, description="Optional relative file path filter")
    repo_id: Optional[str] = Field(default=None, description="Optional repository filter ('__all__' or omitted searches all repos)")
    search_mode: SearchModeType = Field(default="hybrid", description="Search strategy: hybrid, exact, regex, or semantic")
    language: Optional[str] = Field(default=None, description="Optional language filter (e.g. python, typescript, markdown)")
    offset: int = Field(default=0, ge=0, description="Result pagination offset")


class SearchResponse(BaseModel):
    """Response payload for hybrid code search."""
    model_config = ConfigDict(populate_by_name=True)

    query: str = Field(..., description="Original search query string")
    total_results: int = Field(..., description="Number of retrieved matching chunks")
    chunks: List[AstCodeChunk] = Field(default_factory=list, description="List of matched AST/code chunks")
    latency_ms: float = Field(..., description="Search latency in milliseconds")
    applied_operators: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Parsed search operators such as repo:, path:, lang:, type:, and regex",
    )
    regex_error: Optional[str] = Field(
        default=None,
        description="Regex compilation error message if an invalid regex pattern was supplied",
    )


class EntityLookupResponse(BaseModel):
    """Response payload for exact identifier match lookup."""
    model_config = ConfigDict(populate_by_name=True)

    identifier: str = Field(..., description="Exact queried entity name or method")
    count: int = Field(..., description="Number of matching AST chunks found")
    chunks: List[AstCodeChunk] = Field(default_factory=list, description="Matching AST code chunks")


class HealthResponse(BaseModel):
    """Response payload for backend health check."""
    model_config = ConfigDict(populate_by_name=True)

    status: str = Field(default="healthy", description="Service health status")
    vector_db: str = Field(..., description="Active vector store engine name")
    total_chunks: int = Field(..., description="Total indexed AST code chunks")
    embedding_dimension: int = Field(..., description="Vector dimensionality of active embedder")
    embedding_model: str = Field(..., description="Active embedding model name or identifier")


class IndexRequest(BaseModel):
    """Request payload to trigger codebase scanning and vector indexing."""
    model_config = ConfigDict(populate_by_name=True)

    source_dir: str = Field(..., min_length=1, description="Absolute or relative path to directory to index")
    force_reindex: bool = Field(default=False, description="Whether to re-extract and re-index all chunks")
    include_all_languages: bool = Field(default=False, description="When true, index multi-language OSS code and docs beyond Python")
    job_id: Optional[str] = Field(default=None, description="Optional client-supplied progress tracking ID")


class IndexResponse(BaseModel):
    """Response payload after indexing a codebase directory."""
    model_config = ConfigDict(populate_by_name=True)

    indexed_files: int = Field(..., description="Count of scanned Python files")
    extracted_chunks: int = Field(..., description="Count of parsed and embedded AST code chunks")
    elapsed_seconds: float = Field(..., description="Total ingestion execution time in seconds")
    repo_id: Optional[str] = Field(default=None, description="Normalized repository identifier")
    repo_path: Optional[str] = Field(default=None, description="Indexed repository path")


class UploadedSourceFile(BaseModel):
    """Single source file payload uploaded from the browser folder picker."""
    model_config = ConfigDict(populate_by_name=True)

    path: str = Field(..., min_length=1, description="Relative path inside the selected folder")
    content: str = Field(..., description="UTF-8 source content of the Python file")


class UploadIndexRequest(BaseModel):
    """Request payload for indexing Python/source files uploaded from the browser."""
    model_config = ConfigDict(populate_by_name=True)

    repo_name: str = Field(..., min_length=1, description="Display name of the uploaded repository")
    files: List[UploadedSourceFile] = Field(..., min_length=1, description="Source files to index")
    job_id: Optional[str] = Field(default=None, description="Optional client-supplied progress tracking ID")


class GitHubIndexRequest(BaseModel):
    """Request payload for shallow-cloning and indexing a public GitHub repository."""
    model_config = ConfigDict(populate_by_name=True)

    repo_url: str = Field(..., min_length=3, description="GitHub HTTPS URL (e.g. https://github.com/owner/repo) or owner/repo shorthand")
    branch: Optional[str] = Field(default=None, description="Optional branch or tag name")
    job_id: Optional[str] = Field(default=None, description="Optional client-supplied progress tracking ID")


class IndexProgressResponse(BaseModel):
    """Live stage and batch progress snapshot for an active indexing job."""
    model_config = ConfigDict(populate_by_name=True)

    job_id: str = Field(..., description="Client-supplied indexing job identifier")
    stage: str = Field(default="pending", description="cloning | scanning | embedding | finalizing | done | error | pending")
    message: str = Field(default="Preparing repository indexing…", description="Human-readable live status")
    current: int = Field(default=0, description="Completed items in current stage")
    total: int = Field(default=0, description="Total items in current stage")
    percent: int = Field(default=0, ge=0, le=100, description="Overall completion percentage (0-100)")


class GitHubRepoMetadata(BaseModel):
    """Public GitHub repository metadata fetched via the GitHub REST API."""
    model_config = ConfigDict(populate_by_name=True)

    owner: str = Field(..., description="GitHub organization or user login")
    repo: str = Field(..., description="GitHub repository name")
    full_name: str = Field(..., description="Canonical owner/repo identifier")
    html_url: str = Field(..., description="Public GitHub HTTPS URL")
    description: Optional[str] = Field(default=None, description="Repository description")
    stars: int = Field(default=0, description="Stargazer count")
    forks: int = Field(default=0, description="Fork count")
    language: Optional[str] = Field(default=None, description="Primary detected language")
    license: Optional[str] = Field(default=None, description="SPDX license identifier")
    topics: List[str] = Field(default_factory=list, description="GitHub repository topics")
    default_branch: str = Field(default="main", description="Default Git branch")
    size_kb: int = Field(default=0, description="Approximate repository size in kilobytes")
    indexed_commit_sha: Optional[str] = Field(
        default=None, description="Commit SHA pinned at index time"
    )
    pushed_at: Optional[str] = Field(default=None, description="Last upstream push ISO timestamp")


class GitHubSearchResponse(BaseModel):
    """Response payload for live GitHub repository discovery search."""
    model_config = ConfigDict(populate_by_name=True)

    query: str = Field(..., description="User search query")
    total_count: int = Field(default=0, description="Total matching public repositories on GitHub")
    items: List[GitHubRepoMetadata] = Field(default_factory=list, description="Top matching repositories")
    rate_limit_remaining: Optional[int] = Field(
        default=None, description="Remaining GitHub API rate-limit quota"
    )


class GitHubIssueItem(BaseModel):
    """Compact public GitHub issue or pull request metadata for symbol debugging."""
    model_config = ConfigDict(populate_by_name=True)

    number: int = Field(..., description="GitHub issue/PR number")
    title: str = Field(..., description="Issue or pull request title")
    state: str = Field(..., description="open or closed")
    html_url: str = Field(..., description="Public GitHub issue URL")
    is_pull_request: bool = Field(default=False, description="True if item is a pull request")
    labels: List[str] = Field(default_factory=list, description="Issue label names")
    comments: int = Field(default=0, description="Comment count")
    updated_at: Optional[str] = Field(default=None, description="Last updated ISO timestamp")


class GitHubIssuesResponse(BaseModel):
    """Response payload for on-demand symbol-related GitHub issues lookup."""
    model_config = ConfigDict(populate_by_name=True)

    repo_full_name: str = Field(..., description="Canonical owner/repo")
    query: str = Field(..., description="Symbol or keyword queried")
    total_count: int = Field(default=0, description="Total matching issues")
    items: List[GitHubIssueItem] = Field(default_factory=list, description="Top matching issues")
    rate_limit_remaining: Optional[int] = Field(default=None)


class GitHubSyncStatusResponse(BaseModel):
    """Response payload comparing a cloned repo's indexed commit SHA with upstream GitHub HEAD."""
    model_config = ConfigDict(populate_by_name=True)

    repo_id: str = Field(..., description="Local repository ID")
    full_name: str = Field(..., description="Canonical owner/repo")
    branch: str = Field(..., description="Checked upstream branch")
    indexed_sha: Optional[str] = Field(default=None, description="Locally indexed commit SHA")
    latest_sha: Optional[str] = Field(default=None, description="Upstream HEAD commit SHA")
    is_outdated: bool = Field(default=False, description="True when upstream HEAD differs from indexed SHA")
    html_url: str = Field(..., description="Public GitHub repository URL")


class SimilarChunksResponse(BaseModel):
    """Response payload for semantic Similar Code recommendations."""
    model_config = ConfigDict(populate_by_name=True)

    source_chunk_id: str = Field(..., description="Reference AST chunk ID")
    chunks: List[AstCodeChunk] = Field(default_factory=list, description="Semantically similar code chunks")


class RepositoryItem(BaseModel):
    """Metadata schema representing an indexed codebase repository."""
    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(..., description="Unique repository identifier")
    name: str = Field(..., description="Display name of the repository")
    path: str = Field(..., description="Local file system path")
    chunks_count: int = Field(default=0, description="Total AST chunks extracted and stored")
    files_count: int = Field(default=0, description="Total Python source files scanned")
    status: str = Field(default="indexed", description="Indexing status: indexed, indexing, or not_indexed")
    description: Optional[str] = Field(default=None, description="Short summary description")
    manifest: Optional[str] = Field(default=None, description="Architectural summary manifest of the repository")
    last_indexed: Optional[str] = Field(default=None, description="ISO timestamp of last successful index")
    github_meta: Optional[GitHubRepoMetadata] = Field(
        default=None,
        description="Optional public GitHub repository metadata (only for cloned GitHub repositories)",
    )


class RepositoriesResponse(BaseModel):
    """Response payload returning list of known and indexed repositories."""
    model_config = ConfigDict(populate_by_name=True)

    repositories: List[RepositoryItem] = Field(default_factory=list, description="List of repositories")
    total: int = Field(..., description="Total repository count")


class DeleteRepositoryResponse(BaseModel):
    """Response payload after deleting an indexed repository and its stored index data."""
    model_config = ConfigDict(populate_by_name=True)

    repo_id: str = Field(..., description="Deleted repository identifier")
    deleted_chunks: int = Field(default=0, description="Number of vector chunks deleted")
    deleted_managed_files: bool = Field(
        default=False,
        description="True when managed uploaded/cloned files under data/ were also removed",
    )
    message: str = Field(..., description="Human-readable confirmation message")


class FileSymbolNode(BaseModel):
    """Compact AST symbol metadata for file tree explorer."""
    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(..., description="Unique AST chunk identifier")
    identifier: str = Field(..., description="Function, method, or class name")
    ast_node_type: str = Field(..., alias="astNodeType", description="AST Node type (ClassDef, FunctionDef)")
    start_line: int = Field(..., alias="startLine", description="Starting source line number")
    end_line: int = Field(..., alias="endLine", description="Ending source line number")
    parameters: List[str] = Field(default_factory=list, description="Method parameter names")


class FileTreeNode(BaseModel):
    """File node grouping all extracted AST symbols within a source file."""
    model_config = ConfigDict(populate_by_name=True)

    file_path: str = Field(..., alias="filePath", description="Relative or normalized file path")
    file_name: str = Field(..., alias="fileName", description="Base file name")
    symbols_count: int = Field(default=0, alias="symbolsCount", description="Count of AST symbols in file")
    symbols: List[FileSymbolNode] = Field(default_factory=list, description="Nested AST symbols")


class RepositoryTreeResponse(BaseModel):
    """Hierarchical AST symbol tree for a repository."""
    model_config = ConfigDict(populate_by_name=True)

    repo_id: str = Field(..., description="Unique repository identifier")
    repo_name: str = Field(..., description="Repository display name")
    total_files: int = Field(..., description="Count of source files")
    total_symbols: int = Field(..., description="Count of total AST symbols")
    tree: List[FileTreeNode] = Field(default_factory=list, description="List of file nodes with nested symbols")


class RepositoryManifestResponse(BaseModel):
    """Architectural manifest schema for instant overview synthesis."""
    model_config = ConfigDict(populate_by_name=True)

    repo_id: str = Field(..., description="Unique repository identifier")
    repo_name: str = Field(..., description="Repository display name")
    manifest: str = Field(..., description="Architectural summary manifest")
    core_components: List[str] = Field(default_factory=list, description="List of primary classes and components")


__all__ = [
    "AstNodeType",
    "AstCodeChunk",
    "SearchRequest",
    "SearchResponse",
    "EntityLookupResponse",
    "HealthResponse",
    "IndexRequest",
    "IndexResponse",
    "RepositoryItem",
    "RepositoriesResponse",
    "FileSymbolNode",
    "FileTreeNode",
    "RepositoryTreeResponse",
    "RepositoryManifestResponse",
    "StrataNode",
    "StrataEdge",
    "StrataTierInfo",
    "StrataGraphResponse",
]
