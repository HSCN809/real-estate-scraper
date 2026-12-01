"""HepsiEmlak: ilan kaybının sessiz kalmaması (sayım, URL adayları, checkpoint kapısı)."""

import os
import sys
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from core.task_status import TaskStatusStore
from scrapers.hepsiemlak.listings import (
    extract_listing_count,
    extract_listings_from_html,
)
from scrapers.hepsiemlak.scrapling_scraper import (
    reconciliation_shortfall,
    should_retry_empty_page,
)
from scrapers.hepsiemlak.urls import (
    build_district_url,
    build_district_url_candidates,
    page_matches_city,
)
from tasks import scraping_tasks

from tests.fake_task_redis import FakeRedis


def test_extract_listing_count():
    assert extract_listing_count(
        '<span class="applied-filters__count">için 33.244 ilan bulundu</span>'
    ) == 33244
    assert extract_listing_count(
        '<span class="applied-filters__count">için 0 ilan bulundu</span>'
    ) == 0
    assert extract_listing_count("<html><body><p>x</p></body></html>") is None


def test_dropped_cards_are_counted():
    html = """<html><body>
    <article class="listingCard__box"><a class="card-link" href="/a/1"></a></article>
    <article class="listingCard__box"><p>linksiz</p></article>
    </body></html>"""
    stats: dict = {}
    listings = extract_listings_from_html(html, stats=stats)
    assert len(listings) == 1
    assert stats["dropped"] == 1


@pytest.mark.parametrize(
    ("expected", "extracted", "shortfall"),
    [(100, 98, 0), (2400, 2376, 1), (50, 47, 1), (0, 0, 0), (10, 15, 0)],
)
def test_reconciliation_shortfall(expected, extracted, shortfall):
    assert reconciliation_shortfall(expected, extracted) == shortfall


def test_should_retry_empty_page():
    assert should_retry_empty_page(0, 100, 9, 10, 0)
    assert not should_retry_empty_page(0, 100, 9, 10, 1)
    assert not should_retry_empty_page(0, 0, 1, 1, 0)
    assert not should_retry_empty_page(0, 100, 11, 10, 0)
    assert not should_retry_empty_page(5, 100, 9, 10, 0)


def test_district_url_candidates():
    kwargs = {"listing_type": "kiralik", "subtype_path": "/kiralik/daire"}
    assert build_district_url_candidates("İzmir", "Kemalpaşa", **kwargs) == [
        "https://www.hepsiemlak.com/kemalpasa-kiralik/daire",
        "https://www.hepsiemlak.com/izmir-kemalpasa-kiralik/daire",
    ]
    assert build_district_url_candidates("İstanbul", "Kadıköy", **kwargs) == [
        "https://www.hepsiemlak.com/kadikoy-kiralik/daire"
    ]
    assert (
        build_district_url("İzmir", "Kemalpaşa", **kwargs)
        == "https://www.hepsiemlak.com/izmir-kemalpasa-kiralik/daire"
    )


def test_page_matches_city():
    html = (
        '<html><body><ul class="breadcrumb"><li>Ana Sayfa</li>'
        "<li>İzmir Kiralık</li><li>Kemalpaşa Kiralık</li></ul></body></html>"
    )
    assert page_matches_city(html, "İzmir")
    assert not page_matches_city(html, "Artvin")
    assert not page_matches_city(html.replace("İzmir", "Ayvansaray"), "Van")
    assert not page_matches_city("<html><body></body></html>", "İzmir")


class _FakeScraper:
    incomplete: list[str] = []

    def __init__(self, **kwargs):
        self.incomplete_locations = list(type(self).incomplete)
        self.total_scraped_count = 5
        self.metrics = {}

    def start_scraping_api(self, **kwargs):
        pass


class _FakeCheckpoint:
    cleared = 0

    def __init__(self, **kwargs):
        pass

    def clear(self):
        type(self).cleared += 1


@pytest.mark.parametrize(
    ("incomplete", "cleared", "message_part"),
    [(["İzmir/Kemalpaşa"], 0, "konum eksik"), ([], 1, "Tarama tamamlandı")],
)
def test_checkpoint_cleared_only_when_complete(
    monkeypatch, incomplete, cleared, message_part
):
    import core.scrape_checkpoint as checkpoint_module
    import database.connection as connection
    import scrapers.hepsiemlak.scrapling_scraper as scraper_module
    from database import crud

    store = TaskStatusStore(redis_client=FakeRedis())
    store.create_queued_task("t2", message="queued")
    monkeypatch.setattr(scraping_tasks, "TaskStatusStore", lambda: store)
    monkeypatch.setattr(connection, "get_db_session", lambda: MagicMock())
    for name in ("create_scrape_session", "update_scrape_session", "complete_scrape_session"):
        monkeypatch.setattr(crud, name, MagicMock())
    _FakeScraper.incomplete = incomplete
    _FakeCheckpoint.cleared = 0
    monkeypatch.setattr(scraper_module, "HepsiemlakScraplingScraper", _FakeScraper)
    monkeypatch.setattr(checkpoint_module, "ScrapeCheckpointStore", _FakeCheckpoint)

    result = scraping_tasks.scrape_hepsiemlak_task.apply(
        args=("satilik", "konut", None, ["izmir"], None, 5, True), task_id="t2"
    ).get()

    assert result["status"] == "completed"
    assert _FakeCheckpoint.cleared == cleared
    assert message_part in store.get_task("t2")["message"]
