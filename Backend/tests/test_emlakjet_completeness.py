"""EmlakJet: ilan kaybının sessiz kalmaması (sayım, atlanan kart, checkpoint kapısı)."""

import os
import sys
from unittest.mock import MagicMock

import pytest
from scrapling.parser import Selector

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from core.scrape_checkpoint import normalize_checkpoint_location
from core.task_status import TaskStatusStore
from scrapers.emlakjet.listings import extract_listings_from_html
from scrapers.emlakjet.scrapling_scraper import (
    EmlakJetScraplingScraper,
    reconciliation_shortfall,
    should_retry_empty_page,
)
from tasks import scraping_tasks

from tests.fake_task_redis import FakeRedis


def test_dropped_cards_are_counted():
    html = """<html><body>
    <article data-listing-id="1">
      <h3 data-listing-title="true"><a href="/ilan/ornek-daire-12345">Örnek Daire</a></h3>
      <p class="text-xs">İzmir - Bornova</p>
      <p class="text-xs">2+1 | 100 m²</p>
      <span class="shrink-0 whitespace-nowrap">20.000 TL</span>
    </article>
    <article data-listing-id="2"><p>eksik kart</p></article>
    </body></html>"""
    stats: dict[str, int] = {}
    listings = extract_listings_from_html(
        html, page_url="https://www.emlakjet.com/kiralik-konut/izmir", stats=stats
    )
    assert len(listings) == 1
    assert stats["dropped"] == 1


@pytest.mark.parametrize(
    ("expected", "extracted", "shortfall"),
    [(100, 98, 0), (3000, 2970, 1), (50, 47, 1), (0, 0, 0), (10, 15, 0)],
)
def test_reconciliation_shortfall(expected, extracted, shortfall):
    assert reconciliation_shortfall(expected, extracted) == shortfall


def test_should_retry_empty_page():
    assert should_retry_empty_page(0, 100, 9, 10, 0)
    assert not should_retry_empty_page(0, 100, 9, 10, 1)
    assert not should_retry_empty_page(0, 0, 1, 1, 0)
    assert not should_retry_empty_page(0, 100, 11, 10, 0)
    assert not should_retry_empty_page(5, 100, 9, 10, 0)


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
    [(["İzmir/Bornova"], 0, "konum eksik"), ([], 1, "taraması tamamlandı")],
)
def test_checkpoint_cleared_only_when_complete(
    monkeypatch, incomplete, cleared, message_part
):
    import core.scrape_checkpoint as checkpoint_module
    import database.connection as connection
    import scrapers.emlakjet.scrapling_scraper as scraper_module
    from database import crud

    store = TaskStatusStore(redis_client=FakeRedis())
    store.create_queued_task("ej-t2", message="queued")
    monkeypatch.setattr(scraping_tasks, "TaskStatusStore", lambda: store)
    monkeypatch.setattr(connection, "get_db_session", lambda: MagicMock())
    for name in (
        "create_scrape_session",
        "update_scrape_session",
        "complete_scrape_session",
    ):
        monkeypatch.setattr(crud, name, MagicMock())
    _FakeScraper.incomplete = incomplete
    _FakeCheckpoint.cleared = 0
    monkeypatch.setattr(scraper_module, "EmlakJetScraplingScraper", _FakeScraper)
    monkeypatch.setattr(checkpoint_module, "ScrapeCheckpointStore", _FakeCheckpoint)
    monkeypatch.setattr(
        scraping_tasks.scrape_emlakjet_task.backend,
        "store_result",
        lambda *a, **kw: None,
    )

    result = scraping_tasks.scrape_emlakjet_task.apply(
        args=("satilik", "konut", None, ["izmir"], None, 0, 5, True), task_id="ej-t2"
    ).get()

    assert result["status"] == "completed"
    assert _FakeCheckpoint.cleared == cleared
    assert message_part in store.get_task("ej-t2")["message"]


def test_incomplete_district_not_marked_completed(monkeypatch):
    scraper = EmlakJetScraplingScraper(
        listing_type="satilik",
        category="konut",
        selected_cities=["İzmir"],
    )
    completed_keys: list[str] = []

    class _TrackingCheckpoint:
        def is_completed(self, key: str) -> bool:
            return False

        def mark_completed(self, key: str) -> None:
            completed_keys.append(key)

    scraper.checkpoint_store = _TrackingCheckpoint()

    province_html = Selector(
        """<html>
        <head><meta name="description" content="2.000 adet İzmir Satılık Konut ilanı" /></head>
        <body>
          <a href="/satilik-konut/izmir-bornova">Bornova (1200)</a>
          <a href="/satilik-konut/izmir-konak">Konak (800)</a>
        </body></html>"""
    )
    district_html = Selector(
        """<html>
        <head><meta name="description" content="100 adet Satılık Konut ilanı" /></head>
        <body></body></html>"""
    )

    monkeypatch.setattr(
        scraper,
        "get_location_options",
        lambda *args, **kwargs: (
            [{"name": "İzmir", "url": "https://www.emlakjet.com/satilik-konut/izmir"}],
            2000,
        ),
    )
    monkeypatch.setattr(
        scraper,
        "fetch_page",
        lambda url: province_html if url.endswith("/izmir") else district_html,
    )
    monkeypatch.setattr(scraper, "_sleep_between_locations", lambda: None)

    def _fake_scrape_target(target, max_pages, city=None, district=None, **kwargs):
        scraper._last_location_ok = district != "Bornova"
        scraper.total_scraped_count += 5
        return False, 5

    monkeypatch.setattr(scraper, "_scrape_target", _fake_scrape_target)

    scraper.start_scraping_api(cities=["İzmir"], max_pages=None)

    assert scraper.incomplete_locations == ["İzmir/Bornova"]
    assert normalize_checkpoint_location("İzmir") not in completed_keys
    assert normalize_checkpoint_location("İzmir", "Bornova") not in completed_keys
    assert normalize_checkpoint_location("İzmir", "Konak") in completed_keys
