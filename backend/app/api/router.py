"""Unified API router assembling v1 endpoints."""

from fastapi import APIRouter

from app.api.v1.endpoints import chunks, entity, github, health, index, llm, repos, search, workspace

api_router = APIRouter()

api_router.include_router(health.router, tags=["health"])
api_router.include_router(search.router, tags=["search"])
api_router.include_router(entity.router, tags=["entity"])
api_router.include_router(chunks.router, tags=["chunks"])
api_router.include_router(index.router, tags=["index"])
api_router.include_router(repos.router, tags=["repos"])
api_router.include_router(github.router, tags=["github"])
api_router.include_router(llm.router, tags=["llm"])
api_router.include_router(workspace.router, tags=["workspace"])
