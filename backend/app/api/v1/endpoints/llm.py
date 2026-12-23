"""Local proxy endpoints for optional Ollama / OpenAI-compatible LLM providers.

Proxying through the local FastAPI backend eliminates browser CORS errors against
local Ollama (localhost:11434) / LM Studio (localhost:1234) and preserves the
frontend's localhost-only NemoIR network policy. API keys are never persisted.
"""

import ipaddress
import json
import logging
import socket
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/llm", tags=["llm"])

_BLOCKED_HOSTS = frozenset({"169.254.169.254", "metadata.google.internal", "metadata"})
_MAX_ERROR_READ_BYTES = 4096
_MAX_STREAM_BYTES = 2 * 1024 * 1024  # 2 MiB
_MAX_STREAM_SECONDS = 120.0
_BACKEND_SELF_PORTS = frozenset({8000})


class ExternalModelsRequest(BaseModel):
    base_url: str = Field(..., min_length=4, description="OpenAI-compatible API base URL (e.g., http://localhost:11434/v1)")
    api_key: Optional[str] = Field(default=None, description="Optional Bearer API key (not persisted)")


class ExternalModelsResponse(BaseModel):
    ok: bool
    models: List[str] = Field(default_factory=list)
    detail: Optional[str] = None


class ChatMessagePayload(BaseModel):
    role: str = Field(..., min_length=1, max_length=32)
    content: str = Field(..., max_length=100_000)


class ExternalChatRequest(BaseModel):
    base_url: str = Field(..., min_length=4, max_length=512)
    api_key: Optional[str] = Field(default=None, max_length=512)
    model: str = Field(..., min_length=1, max_length=256)
    messages: List[ChatMessagePayload] = Field(..., min_length=1, max_length=100)
    max_tokens: Optional[int] = Field(default=512, ge=16, le=8192)
    temperature: Optional[float] = Field(default=0.15, ge=0.0, le=2.0)
    stream: bool = True
    json_mode: bool = False


def _unwrap_ip(ip_str: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    ip_obj = ipaddress.ip_address(ip_str)
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        return ip_obj.ipv4_mapped
    return ip_obj


def _is_blocked_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if ip_obj.is_link_local or ip_obj.is_multicast or ip_obj.is_unspecified:
        return True
    # Block AWS/GCP IPv6 metadata ULA (fd00:ec2::254)
    if isinstance(ip_obj, ipaddress.IPv6Address) and str(ip_obj).lower().startswith("fd00:ec2:"):
        return True
    return False


def _validate_base_url(raw_url: str, self_port: Optional[int] = None) -> Tuple[str, bool]:
    """Validate and normalize an LLM API base URL. Returns (normalized_url, is_loopback)."""
    cleaned = raw_url.strip().rstrip("/")
    for suffix in ("/chat/completions", "/models"):
        if cleaned.lower().endswith(suffix):
            cleaned = cleaned[: -len(suffix)].rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(
            status_code=400,
            detail="Invalid base_url: must be an http:// or https:// URL.",
        )

    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname or hostname in _BLOCKED_HOSTS or hostname.startswith("169.254."):
        raise HTTPException(
            status_code=400,
            detail="Blocked base_url host: link-local metadata endpoints are not allowed.",
        )

    port = parsed.port or (443 if parsed.scheme == "https" else 80)

    # Check direct IP literals (including IPv6, IPv4-mapped IPv6, and integer/hex IPv4 via getaddrinfo)
    is_loopback = hostname in ("localhost", "127.0.0.1", "::1")
    try:
        direct_ip = _unwrap_ip(hostname)
        if _is_blocked_ip(direct_ip):
            raise HTTPException(
                status_code=400,
                detail="Blocked base_url host: link-local or reserved IP addresses are not allowed.",
            )
        is_loopback = direct_ip.is_loopback
    except ValueError:
        # Resolve hostname (handles decimal/hex IPv4 like 0xa9fea9fe & DNS names)
        try:
            infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
            resolved_ips = []
            for info in infos:
                sockaddr = info[4]
                if sockaddr:
                    ip_obj = _unwrap_ip(sockaddr[0])
                    if _is_blocked_ip(ip_obj):
                        raise HTTPException(
                            status_code=400,
                            detail="Blocked base_url host: resolved to link-local or metadata IP.",
                        )
                    resolved_ips.append(ip_obj)
            if resolved_ips and all(ip.is_loopback for ip in resolved_ips):
                is_loopback = True
        except HTTPException:
            raise
        except socket.gaierror:
            # Allow unresolved hostnames to fail cleanly during httpx request unless obviously blocked
            pass

    blocked_self_ports = set(_BACKEND_SELF_PORTS)
    if self_port is not None:
        blocked_self_ports.add(self_port)
    if is_loopback and port in blocked_self_ports:
        raise HTTPException(
            status_code=400,
            detail="Blocked base_url: cannot proxy requests back to the CodeSeek backend port.",
        )

    return cleaned, is_loopback


def _build_headers(api_key: Optional[str]) -> Dict[str, str]:
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if api_key and api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    return headers


async def _read_bounded_error(resp: httpx.Response) -> str:
    chunks: List[bytes] = []
    total = 0
    async for part in resp.aiter_bytes():
        chunks.append(part[: max(0, _MAX_ERROR_READ_BYTES - total)])
        total += len(part)
        if total >= _MAX_ERROR_READ_BYTES:
            break
    return b"".join(chunks).decode("utf-8", errors="replace")[:300]


@router.post("/models", response_model=ExternalModelsResponse)
async def list_external_models(
    req: ExternalModelsRequest,
    request: Request,
) -> ExternalModelsResponse:
    """Probe an OpenAI-compatible or local Ollama endpoint and return available model IDs."""
    base_url, is_loopback = _validate_base_url(req.base_url, self_port=request.url.port)
    headers = _build_headers(req.api_key)
    discovered: List[str] = []

    try:
        async with httpx.AsyncClient(timeout=6.0, follow_redirects=False) as client:
            # 1. Standard OpenAI-compatible /models endpoint
            try:
                resp = await client.get(f"{base_url}/models", headers=headers)
                if resp.status_code == 200:
                    payload = resp.json()
                    data = payload.get("data") if isinstance(payload, dict) else None
                    if isinstance(data, list):
                        for item in data:
                            if isinstance(item, dict) and item.get("id"):
                                discovered.append(str(item["id"]))
            except (httpx.HTTPError, ValueError):
                pass

            # 2. Fallback for local Ollama native /api/tags (never leak API keys to non-loopback roots)
            if not discovered:
                parsed = urlparse(base_url)
                origin = f"{parsed.scheme}://{parsed.netloc}"
                fallback_headers = headers if is_loopback else {"Accept": "application/json"}
                try:
                    tags_resp = await client.get(f"{origin}/api/tags", headers=fallback_headers)
                    if tags_resp.status_code == 200:
                        tags_json = tags_resp.json()
                        if isinstance(tags_json, dict):
                            for m in tags_json.get("models", []) or []:
                                if isinstance(m, dict):
                                    name = m.get("name") or m.get("model")
                                    if name:
                                        discovered.append(str(name))
                except (httpx.HTTPError, ValueError):
                    pass
    except Exception as exc:
        logger.warning("External LLM model probe failed for %s: %s", base_url, exc)
        return ExternalModelsResponse(
            ok=False,
            models=[],
            detail="Failed to connect to the configured provider endpoint.",
        )

    unique_models = list(dict.fromkeys(discovered))
    if not unique_models:
        return ExternalModelsResponse(
            ok=False,
            models=[],
            detail=f"Could not reach or list models from {base_url}. Ensure the server is running.",
        )

    return ExternalModelsResponse(ok=True, models=unique_models)


@router.post("/chat")
async def proxy_external_chat(
    req: ExternalChatRequest,
    request: Request,
) -> Any:
    """Proxy a chat completion request (streaming SSE or JSON) to an OpenAI-compatible endpoint."""
    base_url, _ = _validate_base_url(req.base_url, self_port=request.url.port)
    headers = _build_headers(req.api_key)
    endpoint = f"{base_url}/chat/completions"

    payload: Dict[str, Any] = {
        "model": req.model,
        "messages": [{"role": m.role, "content": m.content} for m in req.messages],
        "temperature": req.temperature if req.temperature is not None else 0.15,
        "max_tokens": req.max_tokens if req.max_tokens is not None else 512,
        "stream": req.stream,
    }
    if req.json_mode:
        payload["response_format"] = {"type": "json_object"}

    if not req.stream:
        try:
            async with httpx.AsyncClient(timeout=120.0, follow_redirects=False) as client:
                async with client.stream("POST", endpoint, headers=headers, json=payload) as resp:
                    if resp.status_code >= 400:
                        err_body = await _read_bounded_error(resp)
                        raise HTTPException(
                            status_code=resp.status_code,
                            detail=f"Upstream LLM error ({resp.status_code}): {err_body}",
                        )
                    body_chunks: List[bytes] = []
                    total_bytes = 0
                    async for chunk in resp.aiter_bytes():
                        total_bytes += len(chunk)
                        if total_bytes > _MAX_STREAM_BYTES:
                            raise HTTPException(
                                status_code=502,
                                detail="Upstream LLM response exceeded maximum size limit.",
                            )
                        body_chunks.append(chunk)
                try:
                    data = json.loads(b"".join(body_chunks).decode("utf-8", errors="replace"))
                except ValueError as exc:
                    raise HTTPException(
                        status_code=502,
                        detail="Upstream LLM returned a non-JSON response.",
                    ) from exc
                choices = data.get("choices") if isinstance(data, dict) else None
                first_choice = choices[0] if isinstance(choices, list) and choices else {}
                msg = first_choice.get("message") if isinstance(first_choice, dict) else {}
                content = msg.get("content", "") if isinstance(msg, dict) else ""
                return {"content": content, "model": req.model}
        except HTTPException:
            raise
        except httpx.HTTPError as exc:
            logger.warning("External LLM chat request failed for %s: %s", base_url, exc)
            raise HTTPException(
                status_code=502,
                detail="Failed to reach the configured LLM provider.",
            ) from exc

    async def event_stream():
        started = time.monotonic()
        total_bytes = 0
        try:
            async with httpx.AsyncClient(timeout=120.0, follow_redirects=False) as client:
                async with client.stream("POST", endpoint, headers=headers, json=payload) as resp:
                    if resp.status_code >= 400:
                        err_body = await _read_bounded_error(resp)
                        err_evt = json.dumps({"error": f"Upstream LLM error ({resp.status_code}): {err_body}"})
                        yield f"data: {err_evt}\n\n"
                        return
                    async for line in resp.aiter_lines():
                        if time.monotonic() - started > _MAX_STREAM_SECONDS:
                            yield f"data: {json.dumps({'error': 'Upstream LLM stream timed out.'})}\n\n"
                            return
                        if not line:
                            continue
                        total_bytes += len(line.encode("utf-8", errors="ignore"))
                        if total_bytes > _MAX_STREAM_BYTES:
                            yield f"data: {json.dumps({'error': 'Upstream LLM stream exceeded maximum size.'})}\n\n"
                            return
                        if line.startswith("data:"):
                            yield f"{line}\n\n"
                        else:
                            yield f"data: {line}\n\n"
        except httpx.HTTPError as exc:
            logger.warning("External LLM stream failed for %s: %s", base_url, exc)
            err_evt = json.dumps({"error": "Failed to reach the configured LLM provider."})
            yield f"data: {err_evt}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")
