"""Semantic vector search endpoints for AST code chunks."""

from typing import Optional
from fastapi import APIRouter, Depends, Query

from app.api.dependencies import get_retrieval_service
from app.models.chunk import AstNodeType
from app.schemas.ast_chunk import SearchModeType, SearchRequest, SearchResponse
from app.services.retrieval import RetrievalService

router = APIRouter()


@router.post("/search", response_model=SearchResponse, summary="Hybrid Code Search (POST)")
def search_chunks_post(
    request: SearchRequest,
    retrieval_service: RetrievalService = Depends(get_retrieval_service),
) -> SearchResponse:
    """Retrieve ranked matching AST & source blocks via hybrid, exact, regex, or semantic search."""
    return retrieval_service.search_semantic(
        query=request.query,
        top_k=request.top_k,
        ast_node_type=request.ast_node_type,
        file_path=request.file_path,
        repo_id=request.repo_id,
        search_mode=request.search_mode,
        language=request.language,
        offset=request.offset,
    )


@router.get("/search", response_model=SearchResponse, summary="Hybrid Code Search (GET)")
def search_chunks_get(
    query: str = Query(..., min_length=1, description="Search query, literal phrase, regex, or operators"),
    top_k: int = Query(default=10, ge=1, le=100, description="Max results to return (>= 1)"),
    ast_node_type: Optional[AstNodeType] = Query(default=None, description="Filter by node type"),
    file_path: Optional[str] = Query(default=None, description="Filter by file path"),
    repo_id: Optional[str] = Query(default=None, description="Filter by repository ID (or __all__)"),
    search_mode: SearchModeType = Query(default="hybrid", description="Search strategy: hybrid, exact, regex, or semantic"),
    language: Optional[str] = Query(default=None, description="Filter by source language"),
    offset: int = Query(default=0, ge=0, description="Pagination offset"),
    retrieval_service: RetrievalService = Depends(get_retrieval_service),
) -> SearchResponse:
    """Retrieve ranked matching AST & source blocks via GET query parameters."""
    return retrieval_service.search_semantic(
        query=query,
        top_k=top_k,
        ast_node_type=ast_node_type,
        file_path=file_path,
        repo_id=repo_id,
        search_mode=search_mode,
        language=language,
        offset=offset,
    )
