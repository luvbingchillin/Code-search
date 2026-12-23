"""SQLite-backed workspace persistence for per-repository conversation threads."""

from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

_SCOPE_KEY_RE = re.compile(r"^[a-zA-Z0-9_.:/@-]{1,160}$")
MAX_MESSAGES_PER_SCOPE = 40
MAX_SCOPES = 50
MAX_PAYLOAD_BYTES = 1024 * 1024  # 1 MiB safety cap per conversation


def validate_scope_key(scope_key: str) -> str:
    clean = (scope_key or "").strip()
    if not clean or not _SCOPE_KEY_RE.match(clean):
        raise ValueError("Invalid conversation scope_key format.")
    return clean


class SQLiteWorkspaceStore:
    """Thread-safe SQLite store for persisted per-repository conversation threads."""

    def __init__(self, db_path: str = ":memory:") -> None:
        self.db_path = str(db_path)
        self._lock = threading.RLock()
        self._conn: Optional[sqlite3.Connection] = None

    def _ensure_initialized(self) -> sqlite3.Connection:
        with self._lock:
            if self._conn is not None:
                return self._conn
            if self.db_path != ":memory:":
                os.makedirs(os.path.dirname(os.path.abspath(self.db_path)), exist_ok=True)
            conn = sqlite3.connect(self.db_path, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            if self.db_path != ":memory:":
                try:
                    conn.execute("PRAGMA journal_mode=WAL;")
                    conn.execute("PRAGMA synchronous=NORMAL;")
                except sqlite3.OperationalError:
                    pass
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS workspace_conversations (
                    scope_key TEXT PRIMARY KEY,
                    messages_json TEXT NOT NULL,
                    message_count INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );
                """
            )
            conn.commit()
            self._conn = conn
            return conn

    def get_conversation(self, scope_key: str) -> Dict[str, Any]:
        clean = validate_scope_key(scope_key)
        conn = self._ensure_initialized()
        with self._lock:
            row = conn.execute(
                "SELECT scope_key, messages_json, updated_at FROM workspace_conversations WHERE scope_key = ?",
                (clean,),
            ).fetchone()
        if not row:
            return {"scope_key": clean, "messages": [], "updated_at": None}
        try:
            parsed = json.loads(row["messages_json"])
            messages = parsed if isinstance(parsed, list) else []
        except Exception:
            messages = []
        return {
            "scope_key": row["scope_key"],
            "messages": messages,
            "updated_at": row["updated_at"],
        }

    def save_conversation(
        self, scope_key: str, messages: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        clean = validate_scope_key(scope_key)
        trimmed = list(messages[-MAX_MESSAGES_PER_SCOPE:]) if messages else []
        payload = json.dumps(trimmed, ensure_ascii=False)
        if len(payload.encode("utf-8")) > MAX_PAYLOAD_BYTES:
            raise ValueError("Conversation payload exceeds 1 MiB storage limit.")

        now_iso = datetime.now(timezone.utc).isoformat()
        conn = self._ensure_initialized()
        with self._lock:
            if not trimmed:
                conn.execute(
                    "DELETE FROM workspace_conversations WHERE scope_key = ?",
                    (clean,),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO workspace_conversations (scope_key, messages_json, message_count, updated_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(scope_key) DO UPDATE SET
                        messages_json = excluded.messages_json,
                        message_count = excluded.message_count,
                        updated_at = excluded.updated_at
                    """,
                    (clean, payload, len(trimmed), now_iso),
                )
                # Keep total stored scopes bounded to prevent unbounded disk growth
                conn.execute(
                    """
                    DELETE FROM workspace_conversations
                    WHERE scope_key NOT IN (
                        SELECT scope_key FROM workspace_conversations
                        ORDER BY updated_at DESC
                        LIMIT ?
                    )
                    """,
                    (MAX_SCOPES,),
                )
            conn.commit()
        return {
            "scope_key": clean,
            "message_count": len(trimmed),
            "updated_at": now_iso,
        }

    def delete_conversation(self, scope_key: str) -> bool:
        clean = validate_scope_key(scope_key)
        conn = self._ensure_initialized()
        with self._lock:
            cur = conn.execute(
                "DELETE FROM workspace_conversations WHERE scope_key = ?",
                (clean,),
            )
            conn.commit()
            return cur.rowcount > 0

    def list_conversations(self) -> List[Dict[str, Any]]:
        conn = self._ensure_initialized()
        with self._lock:
            rows = conn.execute(
                """
                SELECT scope_key, message_count, updated_at
                FROM workspace_conversations
                ORDER BY updated_at DESC
                """
            ).fetchall()
        return [
            {
                "scope_key": r["scope_key"],
                "message_count": int(r["message_count"]),
                "updated_at": r["updated_at"],
            }
            for r in rows
        ]

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.close()
                except Exception:
                    pass
                self._conn = None
