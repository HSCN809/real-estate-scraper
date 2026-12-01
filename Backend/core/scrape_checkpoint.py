"""Redis tabanlı tarama checkpoint / resume deposu."""

from __future__ import annotations

import hashlib
import json
import logging
import unicodedata
from typing import Any

from core.task_status import get_redis_client

logger = logging.getLogger(__name__)

_TR_MAP = str.maketrans("İIĞÜŞÖÇığüşöç", "iigusocigusoc")


def _slugify(value: str) -> str:
    text = unicodedata.normalize("NFC", value or "").translate(_TR_MAP).lower().strip()
    return "-".join(text.split())


def build_scope_hash(
    cities: list[str] | None = None,
    districts: dict[str, list[str]] | None = None,
) -> str | None:
    """Seçilen il/ilçe kapsamı için deterministik kısa hash üretir."""
    if cities is None and districts is None:
        return None
    norm_cities = sorted({_slugify(c) for c in (cities or []) if c})
    norm_districts = {
        _slugify(c): sorted({_slugify(d) for d in ds if d})
        for c, ds in (districts or {}).items()
        if ds
    }
    payload = json.dumps(
        {"c": norm_cities, "d": norm_districts},
        separators=(",", ":"),
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:12]


def build_checkpoint_key(
    platform: str,
    listing_type: str,
    category: str,
    subtype_path: str | None = None,
    cities: list[str] | None = None,
    districts: dict[str, list[str]] | None = None,
) -> str:
    subtype_slug = (
        subtype_path.strip("/").replace("/", "_") if subtype_path else "all"
    )
    base_key = f"scrape_checkpoint:{platform}:{listing_type}:{category}:{subtype_slug}"
    scope_hash = build_scope_hash(cities, districts)
    return f"{base_key}:{scope_hash}" if scope_hash else base_key


def normalize_checkpoint_location(city: str, district: str | None = None) -> str:
    city_slug = _slugify(city)
    if district:
        return f"district:{city_slug}:{_slugify(district)}"
    return f"city:{city_slug}"


class ScrapeCheckpointStore:
    """Tamamlanan il/ilçe lokasyonlarını Redis Set içinde saklar."""

    def __init__(
        self,
        platform: str,
        listing_type: str,
        category: str,
        subtype_path: str | None = None,
        cities: list[str] | None = None,
        districts: dict[str, list[str]] | None = None,
        redis_client: Any = None,
        ttl_seconds: int = 604800,
    ):
        self.key = build_checkpoint_key(
            platform,
            listing_type,
            category,
            subtype_path,
            cities=cities,
            districts=districts,
        )
        self.ttl_seconds = ttl_seconds
        self._client = redis_client
        self._client_checked = redis_client is not None
        self._completed: set[str] | None = None

    def _get_client(self):
        if not self._client_checked:
            self._client_checked = True
            try:
                self._client = get_redis_client()
            except Exception as exc:
                logger.warning("Checkpoint Redis erişilemez, devre dışı: %s", exc)
                self._client = None
        return self._client

    def load_completed(self) -> set[str]:
        if self._completed is not None:
            return self._completed
        client = self._get_client()
        if client is None:
            self._completed = set()
            return self._completed
        try:
            members = client.smembers(self.key) or set()
            self._completed = {str(m) for m in members}
        except Exception as exc:
            logger.warning("Checkpoint okuma hatası (%s): %s", self.key, exc)
            self._completed = set()
        return self._completed

    def is_completed(self, location_key: str) -> bool:
        return location_key in self.load_completed()

    def get_summary(self) -> dict[str, Any]:
        completed = self.load_completed()
        return {
            "has_checkpoint": bool(completed),
            "completed_count": len(completed),
            "completed_cities": sum(1 for k in completed if k.startswith("city:")),
            "completed_districts": sum(
                1 for k in completed if k.startswith("district:")
            ),
        }

    def mark_completed(self, location_key: str) -> None:
        self.load_completed().add(location_key)
        client = self._get_client()
        if client is None:
            return
        try:
            client.sadd(self.key, location_key)
            client.expire(self.key, self.ttl_seconds)
        except Exception as exc:
            logger.warning("Checkpoint yazma hatası (%s): %s", self.key, exc)

    def clear(self) -> None:
        self._completed = set()
        client = self._get_client()
        if client is None:
            return
        try:
            client.delete(self.key)
        except Exception as exc:
            logger.warning("Checkpoint temizleme hatası (%s): %s", self.key, exc)
