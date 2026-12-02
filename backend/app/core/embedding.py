"""Embedding models abstraction and implementations for code retrieval."""

from abc import ABC, abstractmethod
from collections import OrderedDict
import hashlib
import os
import threading
from typing import List, Optional
import numpy as np


class BaseEmbeddingModel(ABC):
    """Abstract base class for text and code embedding models."""

    @property
    @abstractmethod
    def dimension(self) -> int:
        """Embedding vector dimension."""
        pass

    @abstractmethod
    def embed_query(self, text: str) -> np.ndarray:
        """Embed a single search query text.
        
        Returns:
            1D numpy array of shape (dimension,) and dtype float32 (unit-normalized).
        """
        pass

    @abstractmethod
    def embed_documents(self, texts: List[str]) -> np.ndarray:
        """Embed a batch of document texts or code chunks.
        
        Returns:
            2D numpy array of shape (len(texts), dimension) and dtype float32 (unit-normalized).
        """
        pass

    def warmup(self) -> None:
        """Pre-warm model weights and execution caches if applicable."""
        pass


class MockEmbeddingModel(BaseEmbeddingModel):
    """Deterministic, offline embedding model generating unit-normalized vectors.
    
    Uses SHA-256 string hashing to seed a NumPy pseudo-random generator,
    guaranteeing identical vectors for identical strings across processes
    without requiring external model downloads or internet connectivity.
    """

    def __init__(self, dimension: int = 384, dim: Optional[int] = None) -> None:
        self._dimension = dim if dim is not None else dimension

    @property
    def dimension(self) -> int:
        return self._dimension

    def embed_query(self, text: str) -> np.ndarray:
        if not text:
            # Handle empty string with fixed non-zero vector
            v = np.ones(self._dimension, dtype=np.float32)
            return (v / np.linalg.norm(v)).astype(np.float32)

        # Seed pseudo-random generator deterministically via SHA-256
        h = hashlib.sha256(text.encode("utf-8")).digest()
        seed = int.from_bytes(h[:4], "big")
        rng = np.random.RandomState(seed)
        v = rng.randn(self._dimension).astype(np.float32)
        norm = float(np.linalg.norm(v))
        if norm > 0.0:
            v = v / norm
        return v.astype(np.float32)

    def embed_documents(self, texts: List[str]) -> np.ndarray:
        if not texts:
            return np.empty((0, self._dimension), dtype=np.float32)
        return np.stack([self.embed_query(t) for t in texts]).astype(np.float32)


class SentenceTransformerEmbedder(BaseEmbeddingModel):
    """Embedding model powered by Hugging Face sentence-transformers.
    
    Loads the underlying neural network lazily upon first embedding request.
    Defaults to 'all-MiniLM-L6-v2' (384-dimensional output).
    """

    def __init__(
        self,
        model_name: str = "all-MiniLM-L6-v2",
        device: Optional[str] = None,
        dimension: int = 384,
        query_cache_size: int = 256,
    ) -> None:
        self.model_name = model_name
        self.device = device
        self._default_dimension = dimension
        self._model = None
        self._model_lock = threading.Lock()
        self._query_cache_size = max(0, query_cache_size)
        self._query_cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self._cache_lock = threading.Lock()

    def _configure_torch_threads(self) -> None:
        try:
            import torch

            raw_threads = os.getenv("CODESEEK_TORCH_THREADS")
            target_threads = (
                int(raw_threads)
                if raw_threads and raw_threads.isdigit()
                else min(4, max(1, (os.cpu_count() or 2) // 2))
            )
            torch.set_num_threads(target_threads)
        except Exception:
            pass

    def _get_model(self):
        if self._model is not None:
            return self._model
        with self._model_lock:
            if self._model is not None:
                return self._model
            try:
                from sentence_transformers import SentenceTransformer
            except ImportError as exc:
                raise ImportError(
                    "sentence-transformers is not installed. "
                    "Install it via `pip install sentence-transformers` or "
                    "use MockEmbeddingModel for offline testing."
                ) from exc
            self._configure_torch_threads()
            try:
                self._model = SentenceTransformer(
                    self.model_name,
                    device=self.device,
                    local_files_only=True,
                )
            except Exception:
                self._model = SentenceTransformer(self.model_name, device=self.device)
        return self._model

    @property
    def dimension(self) -> int:
        if self._model is not None:
            return int(self._model.get_sentence_embedding_dimension())
        return self._default_dimension

    def _inference_context(self):
        try:
            import torch

            return torch.inference_mode()
        except Exception:
            from contextlib import nullcontext

            return nullcontext()

    def embed_query(self, text: str) -> np.ndarray:
        if self._query_cache_size > 0:
            with self._cache_lock:
                cached = self._query_cache.get(text)
                if cached is not None:
                    self._query_cache.move_to_end(text)
                    return cached.copy()

        model = self._get_model()
        with self._inference_context():
            emb = model.encode(
                text,
                normalize_embeddings=True,
                convert_to_numpy=True,
                show_progress_bar=False,
            )
        vec = np.asarray(emb, dtype=np.float32)

        if self._query_cache_size > 0:
            with self._cache_lock:
                self._query_cache[text] = vec.copy()
                self._query_cache.move_to_end(text)
                while len(self._query_cache) > self._query_cache_size:
                    self._query_cache.popitem(last=False)

        return vec

    def embed_documents(self, texts: List[str]) -> np.ndarray:
        if not texts:
            return np.empty((0, self.dimension), dtype=np.float32)
        model = self._get_model()
        with self._inference_context():
            embs = model.encode(
                texts,
                normalize_embeddings=True,
                convert_to_numpy=True,
                show_progress_bar=False,
            )
        return np.asarray(embs, dtype=np.float32)

    def warmup(self) -> None:
        """Pre-loads the underlying neural network weights and executes a warmup inference."""
        self._get_model()
        self.embed_query("warmup")
