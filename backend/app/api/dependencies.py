"""FastAPI dependencies for injecting services, stores, and embedders."""

import threading
from pathlib import Path
from typing import cast
from fastapi import Depends, Request

from app.config import Settings, settings
from app.core.embedding import BaseEmbeddingModel
from app.services.ingestion import VectorIngestionService
from app.services.retrieval import RetrievalService
from app.services.workspace_store import SQLiteWorkspaceStore
from app.vector_store.base import BaseVectorStore
from app.vector_store.fts_index import SQLiteFTSIndex

_INIT_LOCK = threading.RLock()


def get_settings() -> Settings:
    """Return application settings instance."""
    return settings


def get_vector_store(request: Request) -> BaseVectorStore:
    """Return active vector store from application state with lazy initialization fallback."""
    if not hasattr(request.app.state, "vector_store") or request.app.state.vector_store is None:
        with _INIT_LOCK:
            if not hasattr(request.app.state, "vector_store") or request.app.state.vector_store is None:
                from app.vector_store.lance_store import LanceDBVectorStore
                from app.vector_store.sqlite_store import SQLiteVectorStore

                app_settings = getattr(request.app.state, "settings", settings)
                if app_settings.vector_db_type.lower() == "sqlite":
                    store = SQLiteVectorStore(db_path=app_settings.sqlite_db_path)
                else:
                    store = LanceDBVectorStore(db_path=app_settings.db_path)
                store.initialize()
                request.app.state.vector_store = store
    return cast(BaseVectorStore, request.app.state.vector_store)


def get_fts_index(
    request: Request,
    vector_store: BaseVectorStore = Depends(get_vector_store),
) -> SQLiteFTSIndex:
    """Return embedded SQLite FTS5 index, auto-syncing existing vector store rows on first access."""
    if not hasattr(request.app.state, "fts_index") or request.app.state.fts_index is None:
        with _INIT_LOCK:
            if not hasattr(request.app.state, "fts_index") or request.app.state.fts_index is None:
                app_settings = getattr(request.app.state, "settings", settings)
                sqlite_path = getattr(vector_store, "db_path", None)
                if sqlite_path == ":memory:":
                    fts_path = ":memory:"
                elif getattr(app_settings, "vector_db_type", "lancedb").lower() == "sqlite":
                    raw_sqlite = str(sqlite_path or app_settings.sqlite_db_path)
                    fts_path = str(Path(raw_sqlite).resolve().parent / "fts_index.db")
                else:
                    base_dir = Path(str(sqlite_path or app_settings.db_path)).resolve()
                    fts_path = str(base_dir / "fts_index.db")

                fts = SQLiteFTSIndex(db_path=fts_path)
                fts.ensure_synced_from_store(vector_store)
                request.app.state.fts_index = fts
    return cast(SQLiteFTSIndex, request.app.state.fts_index)


def get_embedder(request: Request) -> BaseEmbeddingModel:
    """Return active embedding model from application state with lazy initialization fallback."""
    if not hasattr(request.app.state, "embedder") or request.app.state.embedder is None:
        with _INIT_LOCK:
            if not hasattr(request.app.state, "embedder") or request.app.state.embedder is None:
                from app.core.embedding import MockEmbeddingModel, SentenceTransformerEmbedder

                app_settings = getattr(request.app.state, "settings", settings)
                if app_settings.use_mock_embedder:
                    emb = MockEmbeddingModel(dimension=app_settings.embedding_dimension)
                else:
                    emb = SentenceTransformerEmbedder(model_name=app_settings.model_name)
                request.app.state.embedder = emb
    return cast(BaseEmbeddingModel, request.app.state.embedder)


def get_retrieval_service(
    vector_store: BaseVectorStore = Depends(get_vector_store),
    embedder: BaseEmbeddingModel = Depends(get_embedder),
    fts_index: SQLiteFTSIndex = Depends(get_fts_index),
) -> RetrievalService:
    """Provide RetrievalService instance configured with active store, embedder, and FTS5 index."""
    return RetrievalService(vector_store=vector_store, embedder=embedder, fts_index=fts_index)


def get_ingestion_service(
    vector_store: BaseVectorStore = Depends(get_vector_store),
    embedder: BaseEmbeddingModel = Depends(get_embedder),
    fts_index: SQLiteFTSIndex = Depends(get_fts_index),
) -> VectorIngestionService:
    """Provide VectorIngestionService instance configured with active store, embedder, and FTS5 index."""
    return VectorIngestionService(embedder=embedder, vector_store=vector_store, fts_index=fts_index)


def get_workspace_store(
    request: Request,
    vector_store: BaseVectorStore = Depends(get_vector_store),
) -> SQLiteWorkspaceStore:
    """Return embedded SQLite workspace conversation store (data/workspace.db or :memory: in tests)."""
    if not hasattr(request.app.state, "workspace_store") or request.app.state.workspace_store is None:
        with _INIT_LOCK:
            if not hasattr(request.app.state, "workspace_store") or request.app.state.workspace_store is None:
                app_settings = getattr(request.app.state, "settings", settings)
                sqlite_path = getattr(vector_store, "db_path", None)
                if sqlite_path == ":memory:":
                    ws_path = ":memory:"
                elif getattr(app_settings, "vector_db_type", "lancedb").lower() == "sqlite":
                    raw_sqlite = str(sqlite_path or app_settings.sqlite_db_path)
                    ws_path = str(Path(raw_sqlite).resolve().parent / "workspace.db")
                else:
                    base_dir = Path(str(sqlite_path or app_settings.db_path)).resolve().parent
                    ws_path = str(base_dir / "workspace.db")
                request.app.state.workspace_store = SQLiteWorkspaceStore(db_path=ws_path)
    return cast(SQLiteWorkspaceStore, request.app.state.workspace_store)
