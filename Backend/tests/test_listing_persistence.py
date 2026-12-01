"""Batch listing persistence and price history regressions."""

import os
import sys

from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import Session

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from database import crud
from database.models import (
    Base,
    FailedPage,
    Listing,
    Location,
    PriceHistory,
    ScrapeSession,
)
from utils.timezone import now_istanbul
from scrapers.emlakjet.persist import save_listings_to_db as save_emlakjet
from scrapers.hepsiemlak.persist import save_listings_to_db as save_hepsiemlak


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    try:
        with Session(engine, autoflush=False) as session:
            yield session
    finally:
        engine.dispose()


@pytest.mark.parametrize("save", [save_emlakjet, save_hepsiemlak])
def test_writers_bulk_load_urls_and_locations_and_preserve_price_history(db, save):
    db.add_all(
        ScrapeSession(id=i, platform="fixture", kategori="konut", ilan_tipi="satilik")
        for i in (1, 2)
    )
    db.commit()

    selects = []

    @event.listens_for(db.bind, "before_cursor_execute")
    def record_select(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            selects.append(statement)

    first = {
        "ilan_linki": "https://example.invalid/first",
        "baslik": "İlk ilan",
        "fiyat": "100",
        "lokasyon": " Ankara / Çankaya ",
    }
    second = {
        "ilan_url": "https://example.invalid/second",
        "baslik": "İkinci ilan",
        "fiyat": "200",
        "il": "Ankara ",
        "ilce": " Çankaya",
    }
    assert save(
        db,
        [first, second],
        "fixture",
        "konut",
        "satilik",
        alt_kategori="daire",
        scrape_session_id=1,
    ) == (2, 0, 0)
    assert len(selects) <= 2

    selects.clear()
    revised = {**second, "fiyat": "250", "baslik": "İkinci ilan güncel"}
    assert save(
        db, [first, revised], "fixture", "konut", "satilik", scrape_session_id=2
    ) == (0, 1, 1)
    assert len(selects) == 1
    assert save(
        db, [first, revised], "fixture", "konut", "satilik", scrape_session_id=2
    ) == (0, 0, 2)

    location = db.scalars(select(Location)).one()
    assert (location.il, location.ilce, location.mahalle) == ("Ankara", "Çankaya", None)
    listings = db.scalars(select(Listing).order_by(Listing.id)).all()
    assert [listing.location_id for listing in listings] == [location.id, location.id]
    assert [listing.scrape_session_id for listing in listings] == [2, 2]
    assert [listing.alt_kategori for listing in listings] == ["daire", "daire"]
    assert listings[1].baslik == "İkinci ilan güncel"
    history = db.scalars(select(PriceHistory)).one()
    assert (history.listing_id, history.old_price, history.new_price) == (
        listings[1].id,
        200,
        250,
    )
    assert (history.price_change, history.price_change_percent) == (50, 25)


@pytest.mark.parametrize("batch_size", [1, 500])
def test_batch_preserves_order_for_repeated_urls_and_creates_url_less_listings(
    db, monkeypatch, batch_size
):
    monkeypatch.setattr(crud, "_LISTING_BATCH_SIZE", batch_size)
    first = {
        "ilan_url": "https://example.invalid/repeated",
        "fiyat": "100",
        "lokasyon": "Bursa, Nilüfer",
    }
    second = {**first, "fiyat": "130", "lokasyon": "İstanbul, Kadıköy"}
    third = {**first, "fiyat": "110"}
    no_url = {"baslik": "Bağlantısız", "il": "Bursa", "ilce": "Nilüfer"}
    batch = [first, second, third, third, no_url, no_url]
    assert crud.upsert_listings(db, batch, "fixture", "konut", "satilik") == (3, 2, 1)
    db.commit()

    listing = db.scalars(select(Listing).where(Listing.ilan_url.is_not(None))).one()
    assert (listing.fiyat, listing.location.il, listing.location.ilce) == (
        110,
        "Bursa",
        "Nilüfer",
    )
    history = db.scalars(select(PriceHistory).order_by(PriceHistory.id)).all()
    assert [(row.old_price, row.new_price) for row in history] == [
        (100, 130),
        (130, 110),
    ]
    assert {row.listing_id for row in history} == {listing.id}
    assert db.scalar(select(func.count()).select_from(Listing)) == 3
    assert db.scalar(select(func.count()).select_from(Location)) == 1


def test_batch_leaves_transaction_under_callers_control(db):
    row = {"ilan_url": "https://example.invalid/rollback", "il": "Bursa"}
    assert crud.upsert_listings(db, [row], "fixture", "konut", "satilik") == (1, 0, 0)
    db.rollback()
    assert db.scalar(select(func.count()).select_from(Listing)) == 0
    assert db.scalar(select(func.count()).select_from(Location)) == 0


def test_missing_ascii_sentinel_cleaned_to_none(db):
    row = {
        "ilan_url": "https://example.invalid/sentinel-1",
        "il": "İstanbul",
        "ilce": "Belirtilmemis",
        "mahalle": "Belirtilmemis",
        "emlak_ofisi": "Belirtilmemis",
        "oda_sayisi": "Belirtilmemis",
        "metrekare": "120 m²",
        "fiyat": "5.000.000 TL",
    }
    assert crud.upsert_listings(db, [row], "hepsiemlak", "konut", "satilik") == (1, 0, 0)
    db.commit()

    listing = db.scalar(select(Listing).where(Listing.ilan_url == row["ilan_url"]))
    assert listing is not None
    assert listing.location.il == "İstanbul"
    assert listing.location.ilce is None
    assert listing.location.mahalle is None
    assert listing.emlak_ofisi is None
    assert listing.details == {"metrekare": "120 m²"}


def test_turkish_dates_and_foreign_currency_prices(db):
    today = now_istanbul().date()
    rows = [
        {
            "ilan_url": "https://example.invalid/tr-date-1",
            "il": "İstanbul",
            "fiyat": "250.000 USD",
            "ilan_tarihi": "Bugün",
        },
        {
            "ilan_url": "https://example.invalid/tr-date-2",
            "il": "Antalya",
            "fiyat": "€ 420.000",
            "ilan_tarihi": "Dün",
        },
        {
            "ilan_url": "https://example.invalid/tr-date-3",
            "il": "Muğla",
            "fiyat": "350.000 £",
            "ilan_tarihi": "28 Kasım 2026",
        },
        {
            "ilan_url": "https://example.invalid/tr-date-4",
            "il": "İzmir",
            "fiyat": "4.500.000 TL",
            "ilan_tarihi": "28-11-2026",
        },
    ]
    assert crud.upsert_listings(db, rows, "hepsiemlak", "konut", "satilik") == (4, 0, 0)
    db.commit()

    by_url = {
        row.ilan_url: row
        for row in db.scalars(select(Listing)).all()
    }
    assert by_url[rows[0]["ilan_url"]].ilan_tarihi == today
    assert by_url[rows[0]["ilan_url"]].fiyat is None
    assert by_url[rows[0]["ilan_url"]].fiyat_text == "250.000 USD"
    assert by_url[rows[0]["ilan_url"]].details == {"para_birimi": "USD"}

    assert by_url[rows[1]["ilan_url"]].ilan_tarihi == today - timedelta(days=1)
    assert by_url[rows[1]["ilan_url"]].fiyat is None
    assert by_url[rows[1]["ilan_url"]].details == {"para_birimi": "EUR"}

    assert by_url[rows[2]["ilan_url"]].ilan_tarihi == date(2026, 11, 28)
    assert by_url[rows[2]["ilan_url"]].fiyat is None
    assert by_url[rows[2]["ilan_url"]].details == {"para_birimi": "GBP"}

    assert by_url[rows[3]["ilan_url"]].ilan_tarihi == date(2026, 11, 28)
    assert by_url[rows[3]["ilan_url"]].fiyat == 4500000.0
    assert by_url[rows[3]["ilan_url"]].details is None


def test_upsert_listings_recovers_from_integrity_error_without_dropping_batch(db):
    bad_row = {
        "ilan_url": "https://example.invalid/bad-row",
        "il": "Ankara",
        "baslik": None,  # NOT NULL constraint tetikler
    }
    good_row = {
        "ilan_url": "https://example.invalid/good-row",
        "il": "Ankara",
        "baslik": "Geçerli İlan",
        "fiyat": "3.000.000 TL",
    }
    created, updated, unchanged = crud.upsert_listings(
        db, [good_row, bad_row], "emlakjet", "konut", "satilik"
    )
    assert (created, updated, unchanged) == (1, 0, 0)
    db.commit()

    saved = db.scalars(select(Listing)).all()
    assert len(saved) == 1
    assert saved[0].ilan_url == good_row["ilan_url"]


def test_create_failed_page_persists_record(db):
    session = crud.create_scrape_session(
        db, platform="hepsiemlak", kategori="konut", ilan_tipi="satilik"
    )
    db.commit()
    failed = crud.create_failed_page(
        db,
        scrape_session_id=session.id,
        url="https://www.hepsiemlak.com/istanbul-satilik?page=99",
        page_number=99,
        city="İstanbul",
        district=None,
        error_message="HTTP 429 (engellendi)",
    )
    db.commit()
    row = db.scalars(select(FailedPage)).one()
    assert row.id == failed.id
    assert row.scrape_session_id == session.id
    assert row.page_number == 99
    assert row.error_message == "HTTP 429 (engellendi)"


def test_is_active_and_last_seen_stamping_and_reactivation(db):
    from datetime import datetime

    row = {
        "ilan_url": "https://example.invalid/active-cycle",
        "baslik": "Aktif İlan",
        "fiyat": "15.000 TL",
        "il": "İstanbul",
        "ilce": "Kadıköy",
    }
    assert crud.upsert_listings(db, [row], "hepsiemlak", "konut", "kiralik") == (
        1,
        0,
        0,
    )
    db.commit()
    item = db.scalars(select(Listing)).one()
    assert item.is_active is True
    assert item.last_seen_at is not None

    # Deactivate and verify unchanged re-scrape reactivates it
    old_seen = datetime(2025, 1, 1)
    item.is_active = False
    item.last_seen_at = old_seen
    db.commit()

    assert crud.upsert_listings(db, [row], "hepsiemlak", "konut", "kiralik") == (
        0,
        0,
        1,
    )
    db.commit()
    db.refresh(item)
    assert item.is_active is True
    assert item.last_seen_at > old_seen


def test_deactivate_stale_listings_scopes_location_and_subtype(db):
    from datetime import datetime

    seen_before = datetime(2026, 12, 1, 12, 0, 0)
    old_ts = datetime(2026, 12, 1, 10, 0, 0)
    fresh_ts = datetime(2026, 12, 1, 12, 5, 0)

    loc_kadikoy = Location(il="İstanbul", ilce="Kadıköy")
    loc_besiktas = Location(il="İstanbul", ilce="Beşiktaş")
    loc_ankara = Location(il="Ankara", ilce="Çankaya")
    db.add_all([loc_kadikoy, loc_besiktas, loc_ankara])
    db.flush()

    stale_target = Listing(
        baslik="Eski Kadıköy Daire",
        fiyat=20000,
        platform="hepsiemlak",
        kategori="konut",
        ilan_tipi="kiralik",
        alt_kategori="daire",
        location_id=loc_kadikoy.id,
        ilan_url="https://example.invalid/stale-kadikoy",
        is_active=True,
        last_seen_at=old_ts,
    )
    fresh_target = Listing(
        baslik="Güncel Kadıköy Daire",
        fiyat=22000,
        platform="hepsiemlak",
        kategori="konut",
        ilan_tipi="kiralik",
        alt_kategori="daire",
        location_id=loc_kadikoy.id,
        ilan_url="https://example.invalid/fresh-kadikoy",
        is_active=True,
        last_seen_at=fresh_ts,
    )
    other_subtype = Listing(
        baslik="Eski Kadıköy Villa",
        fiyat=50000,
        platform="hepsiemlak",
        kategori="konut",
        ilan_tipi="kiralik",
        alt_kategori="villa",
        location_id=loc_kadikoy.id,
        ilan_url="https://example.invalid/stale-villa",
        is_active=True,
        last_seen_at=old_ts,
    )
    other_district = Listing(
        baslik="Eski Beşiktaş Daire",
        fiyat=30000,
        platform="hepsiemlak",
        kategori="konut",
        ilan_tipi="kiralik",
        alt_kategori="daire",
        location_id=loc_besiktas.id,
        ilan_url="https://example.invalid/stale-besiktas",
        is_active=True,
        last_seen_at=old_ts,
    )
    other_city = Listing(
        baslik="Eski Ankara Daire",
        fiyat=18000,
        platform="hepsiemlak",
        kategori="konut",
        ilan_tipi="kiralik",
        alt_kategori="daire",
        location_id=loc_ankara.id,
        ilan_url="https://example.invalid/stale-ankara",
        is_active=True,
        last_seen_at=old_ts,
    )
    db.add_all(
        [stale_target, fresh_target, other_subtype, other_district, other_city]
    )
    db.commit()

    # ASCII 'Istanbul' / 'Kadikoy' should match Turkish 'İstanbul' / 'Kadıköy'
    deactivated = crud.deactivate_stale_listings(
        db,
        platform="hepsiemlak",
        kategori="konut",
        ilan_tipi="kiralik",
        alt_kategori="daire",
        city="Istanbul",
        district="Kadikoy",
        seen_before=seen_before,
    )
    db.commit()
    assert deactivated == 1

    for obj in (stale_target, fresh_target, other_subtype, other_district, other_city):
        db.refresh(obj)
    assert stale_target.is_active is False
    assert fresh_target.is_active is True
    assert other_subtype.is_active is True
    assert other_district.is_active is True
    assert other_city.is_active is True


def test_inactive_listings_excluded_from_reads_and_analytics(db):
    from api.city_analytics import compute_city_analytics
    from database import results

    loc = Location(il="İstanbul", ilce="Kadıköy")
    db.add(loc)
    db.flush()

    active_item = Listing(
        baslik="Aktif İlan",
        fiyat=20000,
        platform="hepsiemlak",
        kategori="konut",
        ilan_tipi="kiralik",
        alt_kategori="daire",
        location_id=loc.id,
        ilan_url="https://example.invalid/active-read",
        is_active=True,
    )
    inactive_item = Listing(
        baslik="Pasif İlan",
        fiyat=99000,
        platform="hepsiemlak",
        kategori="konut",
        ilan_tipi="kiralik",
        alt_kategori="daire",
        location_id=loc.id,
        ilan_url="https://example.invalid/inactive-read",
        is_active=False,
    )
    db.add_all([active_item, inactive_item])
    db.commit()
    results.invalidate_results_cache()

    items, total = crud.get_listings(db)
    assert total == 1
    assert [i.id for i in items] == [active_item.id]

    summary = crud.get_stats_summary(db)
    assert summary["total_listings"] == 1

    page = results.get_results_page(db, results.ResultsPageQuery())
    assert page["total"] == 1
    assert page["items"][0]["count"] == 1

    filters_meta = results.get_results_filters(db)
    assert filters_meta["total_listings"] == 1

    analytics = compute_city_analytics(db, "İstanbul")
    assert analytics["total_listings"] == 1
    assert analytics["stats"]["count"] == 1
    assert analytics["stats"]["mean"] == 20000.0
