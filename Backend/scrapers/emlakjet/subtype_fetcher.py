"""EmlakJet alt kategori çekici ve önbellek yöneticisi"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

from utils.logger import get_logger

logger = get_logger(__name__)

# JSON dosya yolu
SUBCATEGORIES_JSON_PATH = Path(__file__).parent / "subcategories.json"
_SUBCATEGORIES_CACHE: tuple[tuple[str, int], dict[str, dict[str, list[dict]]]] | None = None

# Ana kategoriler ve URL'leri
MAIN_CATEGORIES = {
    "satilik": {
        "konut": "/satilik-konut",
        "arsa": "/satilik-arsa",
        "kat_karsiligi_arsa": "/kat-karsiligi-arsa",
        "isyeri": "/satilik-isyeri",
        "devren_isyeri": "/devren-isyeri",
        "turistik_tesis": "/satilik-turistik-tesis",
    },
    "kiralik": {
        "konut": "/kiralik-konut",
        "gunluk_kiralik": "/gunluk-kiralik-konut",
        "arsa": "/kiralik-arsa",
        "isyeri": "/kiralik-isyeri",
        "turistik_tesis": "/kiralik-turistik-tesis",
    },
}


def load_subcategories_from_json() -> dict[str, dict[str, list[dict]]]:
    """JSON dosyasından subcategories yükle (mtime tabanlı bellek önbellekli)."""
    global _SUBCATEGORIES_CACHE
    if SUBCATEGORIES_JSON_PATH.exists():
        try:
            cache_key = (
                str(SUBCATEGORIES_JSON_PATH),
                SUBCATEGORIES_JSON_PATH.stat().st_mtime_ns,
            )
            if _SUBCATEGORIES_CACHE is not None and _SUBCATEGORIES_CACHE[0] == cache_key:
                return _SUBCATEGORIES_CACHE[1]
            with open(SUBCATEGORIES_JSON_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
            _SUBCATEGORIES_CACHE = (cache_key, data)
            return data
        except Exception as e:
            logger.error(f"JSON okuma hatası: {e}")
    return {}


def save_subcategories_to_json(data: dict[str, dict[str, list[dict]]]):
    """Subcategories'i JSON dosyasına kaydet"""
    global _SUBCATEGORIES_CACHE
    try:
        with open(SUBCATEGORIES_JSON_PATH, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        _SUBCATEGORIES_CACHE = None
        logger.info(f"Subcategories kaydedildi: {SUBCATEGORIES_JSON_PATH}")
    except Exception as e:
        logger.error(f"JSON yazma hatası: {e}")


def candidate_node_ids(path: str) -> list[str]:
    slug = path.strip("/").replace("/", "-")
    aliases = [slug, slug.replace("isyeri", "is-yeri"), slug.replace("is-yeri", "isyeri")]
    return list(dict.fromkeys(aliases))


def merge_subcategories(
    new_data: dict[str, dict[str, list[dict]]],
    old_data: dict[str, dict[str, list[dict]]],
) -> dict[str, dict[str, list[dict]]]:
    merged = {lt: dict(cats) for lt, cats in new_data.items()}
    for listing_type, categories in old_data.items():
        merged.setdefault(listing_type, {})
        for category, subtypes in categories.items():
            if not merged[listing_type].get(category) and subtypes:
                merged[listing_type][category] = subtypes
    return merged


def extract_subtype_id(path: str) -> str:
    """URL path'inden subtype ID çıkar"""
    # Path'i temizle
    path = path.strip("/")

    # İlan tipi prefix'ini kaldır
    prefixes = ["satilik-", "kiralik-", "devren-", "gunluk-kiralik-", "kat-karsiligi-"]
    for prefix in prefixes:
        if path.startswith(prefix):
            path = path[len(prefix) :]
            break

    # Tire'ları alt çizgiye çevir
    return path.replace("-", "_")


def fetch_subtypes(listing_type: str, category: str) -> list[dict]:
    """JSON dosyasından alt kategorileri oku"""
    data = load_subcategories_from_json()
    return data.get(listing_type, {}).get(category, [])


def get_cached_subtypes(listing_type: str, category: str) -> list[dict] | None:
    """Cache kontrolü - JSON dosyası varsa veri döner"""
    if SUBCATEGORIES_JSON_PATH.exists():
        return fetch_subtypes(listing_type, category)
    return None


# CLI icin: mevcut verileri goster
if __name__ == "__main__":
    data = load_subcategories_from_json()
    if data:
        print("[i] Mevcut subcategories:")
        for lt, cats in data.items():
            print(f"\n{lt.upper()}:")
            for cat, subs in cats.items():
                print(f"  {cat}: {len(subs)} alt kategori")
    else:
        print("[!] JSON dosyasi bulunamadi veya bos")
