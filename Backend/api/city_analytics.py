"""Şehir bazlı detaylı analitik ve KPI hesaplamaları (yalnızca API okuma yolu)."""

from collections import Counter, defaultdict
import re
from statistics import median as _stat_median
from typing import Any

from database import crud
from database.results import price_stat_condition
from database.models import Listing, Location
from sqlalchemy import func, select
from sqlalchemy.orm import Session

_THOUSANDS_DOT_RE = re.compile(r"(?<=\d)\.(?=\d{3}\b)")
_M2_NUMBER_RE = re.compile(r"(\d+(?:[.,]\d+)?)")
_ROOM_PLUS_RE = re.compile(r"\s*\+\s*")


def _parse_m2(details: Any) -> float | None:
    """details JSON içinden geçerli metrekare değerini çıkar."""
    if not isinstance(details, dict):
        return None
    raw = details.get("metrekare") or details.get("arsa_metrekare")
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        return val if 10.0 <= val <= 50_000.0 else None

    text = _THOUSANDS_DOT_RE.sub("", str(raw).strip())
    match = _M2_NUMBER_RE.search(text)
    if not match:
        return None
    try:
        val = float(match.group(1).replace(",", "."))
    except ValueError:
        return None
    return val if 10.0 <= val <= 50_000.0 else None


def _normalize_room(details: Any) -> str | None:
    """Oda sayısını platformlar arası tutarlı biçime getir (ör. '3 + 1' -> '3+1')."""
    if not isinstance(details, dict):
        return None
    raw = details.get("oda_sayisi")
    if not raw:
        return None
    cleaned = crud._clean_optional_str(raw)
    if not cleaned:
        return None
    normalized = _ROOM_PLUS_RE.sub("+", cleaned)
    if normalized.lower() in {"stüdyo (1+0)", "studyo (1+0)", "stüdyo", "studyo", "1+0"}:
        return "Stüdyo"
    return normalized


def _format_compact_price(price: float) -> str:
    if price >= 1_000_000:
        return f"{price / 1_000_000:.1f}M"
    if price >= 1_000:
        return f"{price / 1_000:.0f}K"
    return f"{price:.0f}"


def _build_fixed_histogram(
    sorted_prices: list[float],
    q25: float,
    q75: float,
    num_core_bins: int = 5,
) -> tuple[list[dict[str, Any]], int, float | None]:
    """Sabit adımlı fiyat histogramı + üst segment uç değer kovası oluştur."""
    n = len(sorted_prices)
    if n == 0:
        return [], 0, None

    min_p = sorted_prices[0]
    max_p = sorted_prices[-1]
    if min_p == max_p:
        return (
            [
                {
                    "range": _format_compact_price(min_p),
                    "count": n,
                    "percentage": 100.0,
                    "is_peak": True,
                    "is_tail": False,
                }
            ],
            0,
            None,
        )

    iqr = max(0.0, q75 - q25)
    tukey_fence = q75 + 1.5 * iqr if iqr > 0 else q75 * 1.6
    use_tail = max_p > tukey_fence > min_p and n >= 8
    upper = tukey_fence if use_tail else max_p

    step = (upper - min_p) / num_core_bins
    if step <= 0:
        upper = max_p
        use_tail = False
        step = (upper - min_p) / num_core_bins

    counts = [0] * num_core_bins
    tail_count = 0
    for price in sorted_prices:
        if use_tail and price > upper:
            tail_count += 1
            continue
        idx = int((price - min_p) / step)
        if idx >= num_core_bins:
            idx = num_core_bins - 1
        counts[idx] += 1

    buckets: list[dict[str, Any]] = []
    for i in range(num_core_bins):
        low = min_p + i * step
        high = min_p + (i + 1) * step
        cnt = counts[i]
        buckets.append(
            {
                "range": f"{_format_compact_price(low)} – {_format_compact_price(high)}",
                "count": cnt,
                "percentage": round(cnt / n * 100, 1),
                "is_peak": False,
                "is_tail": False,
            }
        )

    if use_tail and tail_count > 0:
        buckets.append(
            {
                "range": f"{_format_compact_price(upper)}+ (Üst)",
                "count": tail_count,
                "percentage": round(tail_count / n * 100, 1),
                "is_peak": False,
                "is_tail": True,
            }
        )

    max_cnt = max((b["count"] for b in buckets if not b["is_tail"]), default=0)
    if max_cnt > 0:
        for bucket in buckets:
            if not bucket["is_tail"] and bucket["count"] == max_cnt:
                bucket["is_peak"] = True
                break

    return buckets, tail_count, round(upper, 2) if use_tail else None


def _normalize_city_key(text: str) -> str:
    return crud._normalize_turkish(text.strip())


def compute_city_analytics(
    db: Session,
    city_name: str,
    platform: str | None = None,
    kategori: str | None = None,
    ilan_tipi: str | None = None,
    alt_kategori: str | None = None,
) -> dict[str, Any]:
    """Şehir için özet istatistikler, birim m², ilçe/oda kırılımı ve gerçek histogramı hesapla."""
    city_normalized = _normalize_city_key(city_name)

    matching_cities = [
        loc_il
        for loc_il in db.scalars(select(Location.il).distinct())
        if loc_il and _normalize_city_key(loc_il) == city_normalized
    ]

    empty_extras = {
        "histogram": [],
        "district_stats": [],
        "room_stats": [],
        "platform_counts": {},
        "median_price_per_m2": None,
        "m2_sample_count": 0,
        "outlier_count": 0,
        "outlier_threshold": None,
    }

    if not matching_cities:
        return {
            "city": city_name,
            "total_listings": 0,
            "districts": [],
            "error": "Şehir bulunamadı",
            "stats": None,
            "price_ranges": [],
            **empty_extras,
        }

    district_names = list(
        db.scalars(
            select(Location.ilce)
            .where(Location.il.in_(matching_cities), Location.ilce.isnot(None))
            .distinct()
            .order_by(Location.ilce)
        )
    )

    conditions = [Location.il.in_(matching_cities), Listing.is_active.is_(True)]
    if platform and platform != "all":
        conditions.append(Listing.platform == platform)
    if kategori and kategori != "all":
        conditions.append(Listing.kategori == kategori)
    if ilan_tipi and ilan_tipi != "all":
        conditions.append(Listing.ilan_tipi == ilan_tipi)
    if alt_kategori and alt_kategori != "all":
        conditions.append(Listing.alt_kategori == alt_kategori)

    total_listings = (
        db.scalar(
            select(func.count(Listing.id))
            .join_from(Listing, Location)
            .where(*conditions)
        )
        or 0
    )

    rows = db.execute(
        select(Location.ilce, Listing.fiyat, Listing.details, Listing.platform)
        .join_from(Listing, Location)
        .where(
            *conditions,
            Listing.fiyat.isnot(None),
            Listing.fiyat > 0,
            price_stat_condition(),
        )
    ).all()

    if not rows:
        return {
            "city": city_name,
            "total_listings": int(total_listings),
            "districts": district_names,
            "error": "Fiyat verisi bulunamadı",
            "stats": None,
            "price_ranges": [],
            **empty_extras,
        }

    prices: list[float] = []
    city_m2_prices: list[float] = []
    platform_counts: Counter[str] = Counter()
    district_prices: dict[str, list[float]] = defaultdict(list)
    district_m2_prices: dict[str, list[float]] = defaultdict(list)
    room_prices: dict[str, list[float]] = defaultdict(list)

    for ilce, fiyat, details, plat in rows:
        price_val = float(fiyat)
        prices.append(price_val)
        if plat:
            platform_counts[str(plat)] += 1

        m2 = _parse_m2(details)
        price_per_m2 = (price_val / m2) if m2 else None
        if price_per_m2 is not None:
            city_m2_prices.append(price_per_m2)

        if ilce:
            district_prices[ilce].append(price_val)
            if price_per_m2 is not None:
                district_m2_prices[ilce].append(price_per_m2)

        room = _normalize_room(details)
        if room:
            room_prices[room].append(price_val)

    sorted_prices = sorted(prices)
    stats, price_ranges = crud.compute_price_stats_and_ranges(sorted_prices)
    histogram, outlier_count, outlier_threshold = _build_fixed_histogram(
        sorted_prices, stats["q25"], stats["q75"]
    )

    priced_total = len(sorted_prices)
    district_stats = [
        {
            "name": name,
            "count": len(d_prices),
            "share_pct": round(len(d_prices) / priced_total * 100, 1),
            "median_price": round(float(_stat_median(d_prices)), 2),
            "median_price_per_m2": (
                round(float(_stat_median(district_m2_prices[name])), 0)
                if district_m2_prices[name]
                else None
            ),
        }
        for name, d_prices in sorted(
            district_prices.items(), key=lambda item: len(item[1]), reverse=True
        )
    ]

    room_total = sum(len(v) for v in room_prices.values()) or 1
    room_stats = [
        {
            "room_type": room_type,
            "count": len(r_prices),
            "share_pct": round(len(r_prices) / room_total * 100, 1),
            "median_price": round(float(_stat_median(r_prices)), 2),
        }
        for room_type, r_prices in sorted(
            room_prices.items(), key=lambda item: len(item[1]), reverse=True
        )[:6]
    ]

    return {
        "city": city_name,
        "total_listings": int(total_listings),
        "districts": district_names,
        "stats": stats,
        "price_ranges": price_ranges,
        "histogram": histogram,
        "district_stats": district_stats,
        "room_stats": room_stats,
        "platform_counts": dict(platform_counts),
        "median_price_per_m2": (
            round(float(_stat_median(city_m2_prices)), 0) if city_m2_prices else None
        ),
        "m2_sample_count": len(city_m2_prices),
        "outlier_count": outlier_count,
        "outlier_threshold": outlier_threshold,
    }
