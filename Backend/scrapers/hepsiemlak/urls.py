from collections import Counter
from functools import lru_cache
import json
from pathlib import Path
import unicodedata
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse

from scrapling.parser import Selector

from scrapers.common.html import as_html

BASE_HOST = "https://www.hepsiemlak.com"
_DISTRICTS_INDEX_PATH = (
    Path(__file__).resolve().parents[2] / "data" / "districts" / "index.json"
)


@lru_cache(maxsize=1)
def load_province_districts() -> dict[str, list[str]]:
    if not _DISTRICTS_INDEX_PATH.exists():
        return {}
    try:
        data = json.loads(_DISTRICTS_INDEX_PATH.read_text(encoding="utf-8"))
        return {
            province: list(entry.get("districts") or [])
            for province, entry in data.items()
            if isinstance(entry, dict)
        }
    except Exception:  # nosec
        return {}


@lru_cache(maxsize=1)
def get_ambiguous_district_slugs() -> frozenset[str]:
    counts: Counter[str] = Counter()
    for districts in load_province_districts().values():
        for district in districts:
            counts[normalize_location_slug(district)] += 1
    ambiguous = {slug for slug, count in counts.items() if count > 1}
    ambiguous.add("merkez")
    return frozenset(ambiguous)


def normalize_location_slug(text: str) -> str:
    value = unicodedata.normalize("NFC", text or "")
    replacements = {
        "İ": "i",
        "I": "i",
        "Ğ": "g",
        "Ü": "u",
        "Ş": "s",
        "Ö": "o",
        "Ç": "c",
        "ı": "i",
        "ğ": "g",
        "ü": "u",
        "ş": "s",
        "ö": "o",
        "ç": "c",
    }
    for tr_char, en_char in replacements.items():
        value = value.replace(tr_char, en_char)
    return value.lower().replace(" ", "-")


def category_or_subtype_slug(
    listing_type: str,
    category: str,
    subtype_path: str | None,
    categories: dict | None = None,
) -> str:
    if subtype_path:
        parts = subtype_path.strip("/").split("/")
        return parts[-1] if len(parts) >= 2 else ""
    category_path = (categories or {}).get(listing_type, {}).get(category, "")
    parts = category_path.strip("/").split("/") if category_path else []
    return parts[-1] if len(parts) >= 2 else ""


def build_location_url(
    location_name: str,
    listing_type: str,
    category: str = "konut",
    subtype_path: str | None = None,
    categories: dict | None = None,
) -> str:
    location_slug = normalize_location_slug(location_name)
    suffix = category_or_subtype_slug(
        listing_type, category, subtype_path, categories
    )
    base_url = f"{BASE_HOST}/{location_slug}-{listing_type}"
    return f"{base_url}/{suffix}" if suffix else base_url


def build_district_url_candidates(
    city_name: str,
    district_name: str,
    listing_type: str,
    category: str = "konut",
    subtype_path: str | None = None,
    categories: dict | None = None,
) -> list[str]:
    city_slug = normalize_location_slug(city_name)
    district_slug = normalize_location_slug(district_name)
    location_slugs = [district_slug]
    if (
        district_slug in get_ambiguous_district_slugs()
        and not district_slug.startswith(f"{city_slug}-")
    ):
        # Yalın slug önce denenir: başka ili açarsa breadcrumb reddeder ve hızlı geçilir;
        # önekli form bazen 404 verip 60 sn bekletir (izmir-kemalpasa).
        location_slugs.append(f"{city_slug}-{district_slug}")
    suffix = category_or_subtype_slug(
        listing_type, category, subtype_path, categories
    )
    urls = []
    for location_slug in location_slugs:
        base_url = f"{BASE_HOST}/{location_slug}-{listing_type}"
        urls.append(f"{base_url}/{suffix}" if suffix else base_url)
    return urls


def build_district_url(
    city_name: str,
    district_name: str,
    listing_type: str,
    category: str = "konut",
    subtype_path: str | None = None,
    categories: dict | None = None,
) -> str:
    # Belirsiz ilçelerde önekli (benzersiz) form son adaydır.
    return build_district_url_candidates(
        city_name, district_name, listing_type, category, subtype_path, categories
    )[-1]


def page_matches_city(source, city: str) -> bool:
    tree = source if isinstance(source, Selector) else Selector(as_html(source))
    crumbs = tree.css("[class*=breadcrumb]")
    if not crumbs:
        return False
    text = " ".join(crumbs[0].get_all_text(" ", strip=True).split())
    # Kelime bazlı eşleşme: "van" gibi kısa il adları başka kelimelerin içinde eşleşmesin.
    return normalize_location_slug(city) in normalize_location_slug(text).split("-")


def build_page_url(base_url: str, page_num: int) -> str:
    if page_num <= 1:
        return base_url
    parsed = urlparse(base_url)
    query = parse_qs(parsed.query)
    query["page"] = [str(page_num)]
    return urlunparse(parsed._replace(query=urlencode(query, doseq=True)))


def page_number_from_url(url: str) -> int:
    try:
        page_values = parse_qs(urlparse(url).query).get("page")
        if page_values and page_values[0].isdigit():
            return int(page_values[0])
    except Exception:  # nosec
        pass
    return 1
