"""Single chunk retrieval and semantic similarity recommendation endpoints."""

from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Path, Query, status

from app.api.dependencies import get_retrieval_service
from app.schemas.ast_chunk import AstCodeChunk, SimilarChunksResponse
from app.services.retrieval import RetrievalService

router = APIRouter()


@router.get(
    "/chunks/{id:path}/similar",
    response_model=SimilarChunksResponse,
    summary="Find Semantically Similar Code Chunks",
)
def get_similar_chunks(
    id: str = Path(..., min_length=1, description="Reference AST chunk identifier"),
    top_k: int = Query(default=5, ge=1, le=12, description="Max similar chunks to return"),
    repo_id: Optional[str] = Query(
        default=None,
        description="Optional repository ID, comma-separated Repo Group IDs, or '__all__'",
    ),
    retrieval_service: RetrievalService = Depends(get_retrieval_service),
) -> SimilarChunksResponse:
    """Recommend semantically similar code definitions via local vector neighbors (excluding self)."""
    similar = retrieval_service.find_similar_chunks(chunk_id=id, top_k=top_k, repo_id=repo_id)
    if similar is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"AST code chunk with id '{id}' not found",
        )
    return SimilarChunksResponse(source_chunk_id=id, chunks=similar)


@router.get("/chunks/{id:path}", response_model=AstCodeChunk, summary="Get AST Chunk by ID")
def get_chunk_by_id(
    id: str = Path(..., min_length=1, description="Unique chunk identifier"),
    retrieval_service: RetrievalService = Depends(get_retrieval_service),
) -> AstCodeChunk:
    """Retrieve a specific AST code chunk by its unique ID. Returns 404 if not found."""
    chunk = retrieval_service.get_chunk_by_id(id)
    if chunk is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"AST code chunk with id '{id}' not found",
        )
    return chunk
