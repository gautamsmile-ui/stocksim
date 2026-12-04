"""HTTP helper with retries, exponential backoff and an on-disk response cache."""
from __future__ import annotations

import hashlib
import logging
import time
from pathlib import Path

import httpx

log = logging.getLogger(__name__)


class NotFound(Exception):
    """The resource does not exist (e.g. no bhavcopy for a market holiday)."""


class CachedHttpClient:
    def __init__(
        self,
        cache_dir: Path,
        timeout: float = 30.0,
        max_retries: int = 3,
        headers: dict[str, str] | None = None,
        backoff_base: float = 2.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.cache_dir = Path(cache_dir)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.max_retries = max_retries
        self.backoff_base = backoff_base
        self._client = httpx.Client(
            timeout=timeout, headers=headers or {}, follow_redirects=True, transport=transport
        )

    def close(self) -> None:
        self._client.close()

    def _cache_path(self, key: str, suffix: str) -> Path:
        digest = hashlib.sha256(key.encode()).hexdigest()[:24]
        return self.cache_dir / f"{digest}{suffix}"

    def get_bytes(
        self,
        url: str,
        params: dict | None = None,
        cache_key: str | None = None,
        suffix: str = ".bin",
        cache_params_exclude: tuple[str, ...] = (),
    ) -> tuple[bytes, bool]:
        """GET a URL returning (content, from_cache). Raises NotFound on 404.

        ``cache_key`` should uniquely identify immutable content; pass None to bypass the cache.
        """
        path = self._cache_path(cache_key, suffix) if cache_key else None
        if path and path.exists():
            return path.read_bytes(), True

        last_exc: Exception | None = None
        for attempt in range(1, self.max_retries + 1):
            try:
                resp = self._client.get(url, params=params)
                if resp.status_code == 404:
                    raise NotFound(url)
                if resp.status_code in (429,) or resp.status_code >= 500:
                    raise httpx.HTTPStatusError(
                        f"HTTP {resp.status_code}", request=resp.request, response=resp
                    )
                resp.raise_for_status()
                content = resp.content
                if path:
                    tmp = path.with_suffix(path.suffix + ".tmp")
                    tmp.write_bytes(content)
                    tmp.replace(path)
                return content, False
            except NotFound:
                raise
            except (httpx.TransportError, httpx.HTTPStatusError) as exc:
                status = getattr(getattr(exc, "response", None), "status_code", None)
                if status is not None and 400 <= status < 500 and status != 429:
                    raise  # client errors are not retried
                last_exc = exc
                if attempt < self.max_retries:
                    delay = self.backoff_base ** attempt
                    log.warning("GET %s failed (%s), retry %d/%d in %.1fs", url, exc, attempt, self.max_retries, delay)
                    time.sleep(delay)
        assert last_exc is not None
        raise last_exc
