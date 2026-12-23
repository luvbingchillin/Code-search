"""Workspace persistence API endpoints for per-repository conversation threads."""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.api.dependencies import get_workspace_store
from app.services.workspace_store import SQLiteWorkspaceStore

router = APIRouter()


class SaveConversationRequest(BaseModel):
    scope_key: str = Field(..., min_length=1, max_length=160)
    messages: List[Dict[str, Any]] = Field(default_factory=list, max_length=200)


class ConversationResponse(BaseModel):
    scope_key: str
    messages: List[Dict[str, Any]] = Field(default_factory=list)
    updated_at: Optional[str] = None


class SaveConversationResponse(BaseModel):
    scope_key: str
    message_count: int
    updated_at: str


class DeleteConversationResponse(BaseModel):
    scope_key: str
    deleted: bool


@router.get(
    "/workspace/conversation",
    response_model=ConversationResponse,
    summary="Load Persisted Conversation Thread for a Repository or Group",
)
def get_workspace_conversation(
    scope_key: str = Query(..., min_length=1, max_length=160),
    workspace_store: SQLiteWorkspaceStore = Depends(get_workspace_store),
) -> ConversationResponse:
    try:
        record = workspace_store.get_conversation(scope_key)
        return ConversationResponse(**record)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.put(
    "/workspace/conversation",
    response_model=SaveConversationResponse,
    summary="Save Persisted Conversation Thread for a Repository or Group",
)
def save_workspace_conversation(
    payload: SaveConversationRequest,
    workspace_store: SQLiteWorkspaceStore = Depends(get_workspace_store),
) -> SaveConversationResponse:
    try:
        result = workspace_store.save_conversation(payload.scope_key, payload.messages)
        return SaveConversationResponse(**result)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.delete(
    "/workspace/conversation",
    response_model=DeleteConversationResponse,
    summary="Delete Persisted Conversation Thread for a Repository or Group",
)
def delete_workspace_conversation(
    scope_key: str = Query(..., min_length=1, max_length=160),
    workspace_store: SQLiteWorkspaceStore = Depends(get_workspace_store),
) -> DeleteConversationResponse:
    try:
        deleted = workspace_store.delete_conversation(scope_key)
        return DeleteConversationResponse(scope_key=scope_key.strip(), deleted=deleted)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
