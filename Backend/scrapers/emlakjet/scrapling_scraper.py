"""EmlakJet Scrapling tabanli scraper."""

import logging
import os
import random
import re
import sys
import time
from datetime import datetime
from typing import Any

from scrapling.fetchers import AsyncStealthySession, FetcherSession
from scrapling.parser import Selector
from scrapling.spiders import Request, Response, Spider

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

from core.config import get_emlakjet_config
from core.scrape_checkpoint import normalize_checkpoint_location
from core.selectors import get_common_selectors, get_selectors
from core.task_status import TaskCancelled
from utils.logger import TaskLogLayout, get_logger

from scrapers.common.http_status import (
    ScraperSessionState,
    fetch_with_stealth_fallback,
    is_bot_block_response,
    is_challenge_page,
    is_failed_http_response,
    record_failed_page,
    response_http_status,
    switch_to_stealth,
)

from .listings import CATEGORY_PARSERS, extract_listings_from_html, extract_total_pages
from .persist import save_listings_to_db
from .subtype_fetcher import extract_subtype_id
from .urls import (
    build_city_url,
    build_page_url,
    extract_location_name,
    normalize_text,
    page_number_from_url,
    parse_location_options,
    should_scrape_city_level,
)

logger = get_logger(__name__)
task_log = TaskLogLayout(logger)

SPIDER_SESSION_CONFIG: dict[str, dict[str, Any]] = {
    "fetcher": {
        "concurrent_requests": 2,
        "download_delay": 1.0,
        "timeout_ms": 30000,
        "retries": 3,
        "retry_delay": 1,
        "max_blocked_retries": 3,
    },
    "stealth": {
        "timeout_ms": 60000,
    },
}


def reconciliation_shortfall(expected: int, extracted: int) -> int:
    # Üst sınır 29: tam bir sayfa (30 ilan) kaybı her zaman işaretlenir.
    tol = max(2, min(29, round(expected * 0.01)))
    return max(0, expected - extracted - tol)


def should_retry_empty_page(
    cards: int, expected: int | None, page: int, pages_to_scrape: int, retry_count: int
) -> bool:
    return cards == 0 and expected != 0 and page <= pages_to_scrape and retry_count < 1


class EmlakJetScraplingScraper:
    """EmlakJet platformu icin Scrapling tabanli scraper."""

    PAGINATION_LIMIT = 1500

    def __init__(
        self,
        listing_type: str = "satilik",
        category: str = "konut",
        subtype_path: str | None = None,
        selected_cities: list[str] | None = None,
        selected_districts: dict[str, list[str]] | None = None,
        headless: bool = True,
    ):
        base_config = get_emlakjet_config()
        category_path = subtype_path or base_config.categories.get(
            listing_type, {}
        ).get(category, "")

        self.base_config = base_config
        self.base_url = base_config.base_url + category_path
        self.listing_type = listing_type
        self.category = category
        self.subtype_path = subtype_path
        self.selected_cities = selected_cities or []
        self.selected_districts = selected_districts or {}
        self.headless = headless
        self.request_timeout_ms = 45000
        self.scraping_method = "scrapling_spider_fetcher_session"

        self.selectors = get_selectors("emlakjet", category)
        self.common_selectors = get_common_selectors("emlakjet")
        parser_class = CATEGORY_PARSERS.get(category, CATEGORY_PARSERS["konut"])
        self.parser = parser_class()

        self._max_listings = 0

        self.db = None
        self.scrape_session_id = None
        self.checkpoint_store = None
        self.incomplete_locations: list[str] = []
        self._last_location_ok = True
        self._session_state = ScraperSessionState()
        self.all_listings: list[dict[str, Any]] = []
        self.total_scraped_count = 0
        self.new_listings_count = 0
        self.duplicate_count = 0
        self.total_new_listings = 0
        self._last_location_count = 0
        self.metrics: dict[str, Any] = {
            "start_time": None,
            "end_time": None,
            "total_pages": 0,
            "total_listings": 0,
            "successful_requests": 0,
            "failed_requests": 0,
            "total_duration": 0,
        }

    @property
    def subtype_name(self) -> str | None:
        if self.subtype_path:
            return extract_subtype_id(self.subtype_path) or None
        return None

    def _normalize_text(self, text: str) -> str:
        return normalize_text(text)

    @staticmethod
    def _build_page_url(base_url: str, page_num: int) -> str:
        return build_page_url(base_url, page_num)

    def _build_city_url(self, city_name: str) -> str:
        return build_city_url(
            city_name,
            base_url=self.base_url,
            site_base=self.base_config.base_url,
            subtype_path=self.subtype_path,
        )

    @staticmethod
    def _get_page_number(url: str) -> int:
        return page_number_from_url(url)

    @property
    def _retain_listings(self) -> bool:
        """DB bagliyken ilan dict'lerini RAM'de biriktirme (sayfa bazli persist edilir)."""
        return self.db is None

    def _is_listing_limit_reached(self) -> bool:
        return (
            self._max_listings > 0
            and self.total_scraped_count >= self._max_listings
        )

    def _fetch_with_fallback(self, url: str):
        settings = SPIDER_SESSION_CONFIG["fetcher"]
        return fetch_with_stealth_fallback(
            url,
            headless=self.headless,
            wait_selector=self.common_selectors.get("listing_container"),
            timeout_s=settings["timeout_ms"] // 1000,
            retries=settings["retries"],
            retry_delay=settings["retry_delay"],
            stealth_timeout_ms=SPIDER_SESSION_CONFIG["stealth"]["timeout_ms"],
            session_state=self._session_state,
        )

    def fetch_page(self, url: str) -> Selector | None:
        try:
            start_time = time.time()
            response = self._fetch_with_fallback(url)

            if not response or is_failed_http_response(response):
                self.metrics["failed_requests"] += 1
                return None

            self.metrics["successful_requests"] += 1
            task_log.line(
                f"Fetched {url} in {time.time() - start_time:.2f}s via {self.scraping_method}"
            )
            return response
        except Exception as exc:
            self.metrics["failed_requests"] += 1
            task_log.line(f"Error fetching {url}: {exc}", level="error")
            return None

    def _extract_text(
        self, element: Selector, css_selector: str, default: str = ""
    ) -> str:
        try:
            elements = element.css(css_selector) if css_selector else []
            if not elements:
                return default
            value = " ".join(str(elements[0].get_all_text()).split())
            return value or default
        except Exception:
            return default

    def _extract_attribute(
        self, element: Selector, css_selector: str, attribute: str, default: str = ""
    ) -> str:
        try:
            elements = element.css(css_selector) if css_selector else []
            value = (
                str(elements[0].attrib.get(attribute, "")).strip() if elements else ""
            )
            return value or default
        except Exception:
            return default

    def extract_listings_from_page(
        self,
        selector: Selector,
        page_url: str = "",
        city: str | None = None,
        district: str | None = None,
        neighborhood: str | None = None,
        stats: dict[str, int] | None = None,
    ) -> list[dict[str, Any]]:
        try:
            return extract_listings_from_html(
                selector,
                page_url=page_url or getattr(selector, "url", ""),
                category=self.category,
                city=city,
                district=district,
                neighborhood=neighborhood,
                scraping_method=self.scraping_method,
                stats=stats,
            )
        except Exception as exc:
            task_log.line(f"Error extracting listings from page: {exc}", level="error")
            return []

    def _persist_listings(self, listings: list[dict[str, Any]]) -> tuple[int, int, int]:
        if not listings:
            return 0, 0, 0
        self.total_scraped_count += len(listings)
        if not self.db:
            return len(listings), 0, 0
        new_count, updated_count, unchanged_count = save_listings_to_db(
            self.db,
            listings,
            platform="emlakjet",
            kategori=self.category,
            ilan_tipi=self.listing_type,
            alt_kategori=self.subtype_name,
            scrape_session_id=self.scrape_session_id,
            log_db_save=False,
        )
        self.new_listings_count += new_count
        self.duplicate_count += unchanged_count
        self.total_new_listings += new_count
        return new_count, updated_count, unchanged_count

    def _deactivate_stale_for_location(
        self,
        *,
        city: str | None,
        district: str | None,
        seen_before: datetime,
        max_pages: int | None,
    ) -> None:
        if (
            not self.db
            or not city
            or (max_pages is not None and max_pages > 0)
            or self._is_listing_limit_reached()
            or not getattr(self, "_last_location_ok", False)
        ):
            return
        label = f"{city}/{district}" if district else city
        try:
            from database import crud

            deactivated = crud.deactivate_stale_listings(
                self.db,
                platform="emlakjet",
                kategori=self.category,
                ilan_tipi=self.listing_type,
                alt_kategori=self.subtype_name,
                city=city,
                district=district,
                seen_before=seen_before,
            )
            if deactivated > 0:
                self.db.commit()
                task_log.line(
                    f"🧹 {label}: {deactivated} yayından kalkmış ilan pasife alındı"
                )
        except Exception as exc:
            self.db.rollback()
            task_log.line(
                f"⚠️ {label} eski ilan pasife alma hatası: {exc}", level="warning"
            )

    def _report_page_persist_result(
        self,
        page_num: int,
        extracted_count: int,
        new_count: int,
        updated_count: int,
        unchanged_count: int,
        location_name: str,
        dropped_count: int = 0,
    ) -> None:
        dropped = f" ({dropped_count} kart atlandı)" if dropped_count else ""
        task_log.line(f"   ✅ Sayfa {page_num}: {extracted_count} ilan cikarildi{dropped}")
        task_log.line(
            f"   💾 Sayfa {page_num}: {new_count} yeni, {updated_count} guncellendi, {unchanged_count} degismedi"
        )

    def _log_location_start(self, location_name: str, location_url: str) -> None:
        task_log.section(
            f"📍 Taraniyor: {location_name}",
            f"🌐 {location_url}",
            f"🕸️ Yontem: {self.scraping_method}",
        )

    def _log_location_plan(self, location_name: str, pages_to_scrape: int) -> None:
        task_log.line(
            f"{location_name}: scraping {pages_to_scrape} pages via {self.scraping_method}"
        )
        task_log.line(f"📄 {pages_to_scrape} sayfa taranacak")

    def get_total_pages(self, selector: Selector) -> int:
        try:
            return extract_total_pages(selector)
        except Exception as exc:
            task_log.line(f"Error detecting pagination: {exc}", level="warning")
            return 1

    def _parse_listing_count(self, selector: Selector) -> int | None:
        if not selector:
            return None
        try:
            # Yeni yapı: meta description "N adet ... ilanı" bilgisi içerir
            meta_description = self._extract_attribute(
                selector, "meta[name='description']", "content"
            )
            if meta_description:
                match = re.search(r"(\d[\d\.]*)\s*adet", meta_description)
                if match:
                    return int(re.sub(r"[^\d]", "", match.group(1)))

            for css_selector in [
                self.common_selectors.get(
                    "listing_count", "p.text-body span.font-semibold"
                ),
                "span.styles_adsCount__A1YW5 strong.styles_strong__cw1jn",
                "strong.styles_strong__cw1jn",
            ]:
                text = self._extract_text(selector, css_selector)
                if not text:
                    continue
                digits = re.sub(r"[^\d]", "", text)
                if digits.isdigit():
                    return int(digits)

            for element in selector.css(
                "span.styles_adsCount__A1YW5, span.styles_title__e_y3h"
            ):
                normalized_text = self._normalize_text(str(element.text))
                if "bulunamadi" in normalized_text:
                    return 0

            return None
        except Exception:
            return None

    def get_listing_count(self, url: str) -> int | None:
        selector = self.fetch_page(url)
        return self._parse_listing_count(selector) if selector else None

    @staticmethod
    def _format_listing_count(listing_count: int | None) -> str:
        return str(listing_count) if listing_count is not None else "Bilinmiyor"

    def _clean_location_name(self, text: str) -> str:
        return extract_location_name(text)

    def get_location_options(
        self, location_type: str, current_url: str
    ) -> tuple[list[dict[str, str]], int | None]:
        task_log.line(f"Getting {location_type} options via {self.scraping_method}")
        selector = self.fetch_page(current_url)
        if not selector:
            return [], None

        listing_count = self._parse_listing_count(selector)
        return (
            parse_location_options(selector, current_url, location_type),
            listing_count,
        )

    def _match_requested_locations(
        self, options: list[dict[str, str]], requested: list[str]
    ) -> list[dict[str, str]]:
        requested_set = {self._normalize_text(name) for name in requested}
        return [
            option
            for option in options
            if self._normalize_text(option["name"]) in requested_set
        ]

    def _trim_page_listings(
        self, page_listings: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        if self._max_listings <= 0:
            return page_listings
        remaining = self._max_listings - self.total_scraped_count
        if remaining <= 0:
            return []
        return page_listings[:remaining]

    def _resolve_page_limit(
        self, detected_total_pages: int | None, requested_max_pages: int | None
    ) -> int:
        total_pages = max(1, detected_total_pages or 1)
        if requested_max_pages is None or requested_max_pages <= 0:
            return total_pages
        return min(requested_max_pages, total_pages)

    def _fetch_spider_seed_page(self, url: str) -> Selector | None:
        try:
            response = self._fetch_with_fallback(url)
            if not response or is_failed_http_response(response):
                return None
            return response
        except Exception as exc:
            task_log.line(
                f"Could not detect pagination seed for {url}: {exc}", level="warning"
            )
            return None

    def _scrape_location_with_spider(
        self,
        location_name: str,
        location_url: str,
        max_pages: int | None,
        city: str | None = None,
        district: str | None = None,
        neighborhood: str | None = None,
        progress_callback=None,
        prefetched_first_page: Selector | None = None,
    ) -> list[dict[str, Any]]:
        mode_settings: dict[str, Any] = SPIDER_SESSION_CONFIG["fetcher"]
        stealth_timeout_ms: int = SPIDER_SESSION_CONFIG["stealth"]["timeout_ms"]
        listing_selector = self.common_selectors.get("listing_container")
        spider_errors: list[dict[str, str]] = []
        blocked_attempts: dict[str, str] = {}
        recorded_failed_urls: set[str] = set()
        visited_pages: set[int] = set()
        processed_pages: set[int] = set()
        collected_items: list[dict[str, Any]] = []
        seen_links: set[str] = set()
        location_count = 0
        pages_to_scrape = 1
        consecutive_empty_pages = 0
        cancelled_exc: TaskCancelled | None = None
        location_started_at = datetime.utcnow()
        outer = self

        def _record_spider_failure(failed_url: str, error_text: str) -> None:
            if not failed_url or failed_url in recorded_failed_urls:
                return
            recorded_failed_urls.add(failed_url)
            record_failed_page(
                url=failed_url,
                page_number=outer._get_page_number(failed_url),
                city=city,
                district=district,
                error=error_text,
                max_pages=pages_to_scrape,
                listing_type=outer.listing_type,
                category=outer.category,
                subtype_path=outer.subtype_path,
                db=outer.db,
                scrape_session_id=outer.scrape_session_id,
            )

        self._log_location_start(location_name, location_url)
        seed_page = (
            prefetched_first_page
            if prefetched_first_page is not None
            else self._fetch_spider_seed_page(location_url)
        )
        if seed_page is None:
            _record_spider_failure(location_url, "Seed sayfası alınamadı")
        expected = self._parse_listing_count(seed_page) if seed_page is not None else None
        detected_pages = self.get_total_pages(seed_page) if seed_page else None
        pages_to_scrape = self._resolve_page_limit(detected_pages, max_pages)
        self._log_location_plan(location_name, pages_to_scrape)

        seed_reused = False
        if seed_page is not None and not self._is_listing_limit_reached():
            seed_stats: dict[str, int] = {}
            seed_listings = self.extract_listings_from_page(
                seed_page,
                page_url=location_url,
                city=city,
                district=district,
                neighborhood=neighborhood,
                stats=seed_stats,
            )
            seed_listings = self._trim_page_listings(seed_listings)
            # Kartsız ama sayımı >0 olan sayfa yeniden denemek üzere spider'a bırakılır.
            if seed_listings or (pages_to_scrape == 1 and expected == 0):
                seed_reused = True
                visited_pages.add(1)
                processed_pages.add(1)
                for listing in seed_listings:
                    listing["page"] = 1
                    listing["scraping_method"] = self.scraping_method
                if progress_callback:
                    progress_callback(
                        f"{location_name} - Sayfa 1/{pages_to_scrape}",
                        current=1,
                        total=pages_to_scrape,
                        progress=int((1 / max(1, pages_to_scrape)) * 100),
                    )
                if self._retain_listings:
                    self.all_listings.extend(seed_listings)
                    collected_items.extend(seed_listings)
                new_count, updated_count, unchanged_count = self._persist_listings(
                    seed_listings
                )
                seen_links.update(
                    item["ilan_url"] for item in seed_listings if item.get("ilan_url")
                )
                location_count += len(seed_listings)
                self._report_page_persist_result(
                    page_num=1,
                    extracted_count=len(seed_listings),
                    new_count=new_count,
                    updated_count=updated_count,
                    unchanged_count=unchanged_count,
                    location_name=location_name,
                    dropped_count=seed_stats.get("dropped", 0),
                )

        start_page = 2 if seed_reused else 1
        target_urls = (
            []
            if self._is_listing_limit_reached()
            else [
                self._build_page_url(location_url, page_num)
                for page_num in range(start_page, pages_to_scrape + 1)
            ]
        )

        logging.getLogger("scrapling").setLevel(logging.ERROR)
        logging.getLogger("scrapling.spiders").setLevel(logging.ERROR)
        pending_urls = iter(target_urls)

        class EmlakjetSpider(Spider):
            name = f"emlakjet_fetcher_{outer._normalize_text(location_name).replace(' ', '-')}"
            start_urls = target_urls
            allowed_domains = {"emlakjet.com"}
            concurrent_requests = mode_settings["concurrent_requests"]
            download_delay = mode_settings["download_delay"]
            max_blocked_retries = mode_settings["max_blocked_retries"]
            autothrottle_enabled = True
            autothrottle_start_delay = mode_settings["download_delay"]
            autothrottle_max_delay = 15.0
            autothrottle_block_backoff = 2.0
            logging_level = logging.WARNING

            def configure_sessions(self, manager):
                manager.add(
                    "default",
                    FetcherSession(
                        stealthy_headers=True,
                        headers=outer._session_state.build_headers(),
                        follow_redirects=True,
                        timeout=mode_settings["timeout_ms"] // 1000,
                        retries=mode_settings["retries"],
                        retry_delay=mode_settings["retry_delay"],
                    ),
                    default=True,
                )
                # Engellenen istekler için tembel açılır; max_pages eşzamanlı istek sayısına eşit.
                manager.add(
                    "stealth",
                    AsyncStealthySession(
                        headless=outer.headless,
                        solve_cloudflare=True,
                        google_search=False,
                        locale="tr-TR",
                        timezone_id="Europe/Istanbul",
                        disable_resources=False,
                        timeout=stealth_timeout_ms,
                        network_idle=False,
                        max_pages=mode_settings["concurrent_requests"],
                    ),
                    lazy=True,
                )

            def _make_request(self, url: str) -> Request:
                if outer._session_state.prefer_stealth:
                    req = Request(url, sid="stealth", callback=self.parse)
                    if listing_selector:
                        req._session_kwargs["wait_selector"] = listing_selector
                    return req
                return Request(url, sid="default", callback=self.parse)

            def _pop_next_request(self) -> Request | None:
                if cancelled_exc is not None or outer._is_listing_limit_reached():
                    return None
                if consecutive_empty_pages >= 3:
                    for pending_url in pending_urls:
                        _record_spider_failure(
                            pending_url, "3 ardışık boş sayfa, taranmadı"
                        )
                    return None
                next_url = next(pending_urls, None)
                return self._make_request(next_url) if next_url else None

            async def _enqueue_next(self) -> None:
                req = self._pop_next_request()
                if req is not None and getattr(self, "_engine", None) is not None:
                    await self._engine.scheduler.enqueue(req)

            async def start_requests(self):
                for _ in range(max(1, self.concurrent_requests)):
                    next_url = next(pending_urls, None)
                    if not next_url:
                        break
                    yield self._make_request(next_url)

            async def is_blocked(self, response):
                blocked = await super().is_blocked(response) or is_challenge_page(
                    response.body
                )
                if (
                    blocked
                    and getattr(getattr(response, "request", None), "_retry_count", 0)
                    >= self.max_blocked_retries
                ):
                    await self._enqueue_next()
                return blocked

            async def retry_blocked_request(self, request, response):
                status = response_http_status(response)
                blocked_attempts[getattr(request, "url", "")] = (
                    f"HTTP {status} (engellendi)"
                )
                if is_bot_block_response(response):
                    outer._session_state.mark_stealth()
                    if switch_to_stealth(request, listing_selector):
                        task_log.line(
                            f"Engellendi, stealth ile tekrar deneniyor: {request.url}",
                            level="warning",
                        )
                else:
                    task_log.line(
                        f"Geçici sunucu hatası (HTTP {status}), tekrar deneniyor: {request.url}",
                        level="warning",
                    )
                return request

            async def on_error(self, request, error):
                nonlocal cancelled_exc
                if isinstance(error, TaskCancelled):
                    cancelled_exc = error
                    self.pause()
                    return
                failed_url = getattr(request, "url", "")
                error_text = f"{type(error).__name__}: {error}"
                spider_errors.append(
                    {
                        "url": failed_url,
                        "sid": getattr(request, "sid", ""),
                        "error": error_text,
                    }
                )
                _record_spider_failure(failed_url, error_text)
                task_log.line(
                    f"{outer.scraping_method} request error: {request.url} -> {error_text}",
                    level="warning",
                )
                await self._enqueue_next()

            async def parse(self, response: Response):
                outer._session_state.update_cookies(response)
                status = response_http_status(response)
                if status >= 400:
                    failed_url = getattr(response, "url", "")
                    error_text = f"HTTP {status}"
                    spider_errors.append(
                        {
                            "url": failed_url,
                            "error": error_text,
                        }
                    )
                    _record_spider_failure(failed_url, error_text)
                    task_log.line(
                        f"{outer.scraping_method} blocked: {response.url} -> HTTP {status}",
                        level="warning",
                    )
                    next_req = self._pop_next_request()
                    if next_req is not None:
                        yield next_req
                    return

                current_page = outer._get_page_number(response.url)
                visited_pages.add(current_page)
                if current_page in processed_pages:
                    next_req = self._pop_next_request()
                    if next_req is not None:
                        yield next_req
                    return
                if outer._is_listing_limit_reached():
                    return

                done_pages = len(processed_pages) + 1
                task_log.line(
                    f"🔍 [{done_pages}/{pages_to_scrape}] {location_name} - Sayfa {current_page} taranıyor..."
                )
                if progress_callback:
                    progress_callback(
                        f"{location_name} - Sayfa {done_pages}/{pages_to_scrape}",
                        current=done_pages,
                        total=pages_to_scrape,
                        progress=int((done_pages / max(1, pages_to_scrape)) * 100),
                    )

                page_stats: dict[str, int] = {}
                page_listings = outer.extract_listings_from_page(
                    response,
                    page_url=response.url,
                    city=city,
                    district=district,
                    neighborhood=neighborhood,
                    stats=page_stats,
                )
                page_request = getattr(response, "request", None)
                empty_retries = (
                    getattr(page_request, "meta", {}).get("empty_retry", 0)
                    if page_request is not None
                    else 0
                )
                if page_request is not None and should_retry_empty_page(
                    len(page_listings),
                    expected,
                    current_page,
                    pages_to_scrape,
                    empty_retries,
                ):
                    task_log.line(
                        f"⚠️ {location_name}: Sayfa {current_page} 0 kart, tekrar deneniyor",
                        level="warning",
                    )
                    retry_req = page_request.copy()
                    retry_req.dont_filter = True
                    retry_req.meta["empty_retry"] = empty_retries + 1
                    switch_to_stealth(retry_req, listing_selector)
                    yield retry_req
                    return
                if not page_listings and expected != 0:
                    error_text = "0 kart (zaman aşımı?)"
                    spider_errors.append({"url": response.url, "error": error_text})
                    _record_spider_failure(response.url, error_text)
                page_listings = outer._trim_page_listings(page_listings)
                for listing in page_listings:
                    listing["page"] = current_page
                    listing["scraping_method"] = outer.scraping_method

                if outer._retain_listings:
                    outer.all_listings.extend(page_listings)
                new_count, updated_count, unchanged_count = outer._persist_listings(
                    page_listings
                )
                outer._report_page_persist_result(
                    page_num=current_page,
                    extracted_count=len(page_listings),
                    new_count=new_count,
                    updated_count=updated_count,
                    unchanged_count=unchanged_count,
                    location_name=location_name,
                    dropped_count=page_stats.get("dropped", 0),
                )
                nonlocal location_count, consecutive_empty_pages
                processed_pages.add(current_page)
                seen_links.update(
                    item["ilan_url"] for item in page_listings if item.get("ilan_url")
                )
                location_count += len(page_listings)
                if outer._retain_listings:
                    collected_items.extend(page_listings)

                if not page_listings:
                    consecutive_empty_pages += 1
                    if consecutive_empty_pages >= 3:
                        task_log.line(
                            f"⚠️ {location_name}: Ardışık 3 boş sayfa, lokasyon taraması erken durduruluyor.",
                            level="warning",
                        )
                        # Kalan sayfaları başarısız olarak kaydeder (None döner).
                        self._pop_next_request()
                        self.pause()
                        return
                else:
                    consecutive_empty_pages = 0

                next_req = self._pop_next_request()
                if next_req is not None:
                    yield next_req

        spider_result = EmlakjetSpider().start() if target_urls else None
        if cancelled_exc is not None:
            raise cancelled_exc
        for failed_url, error_text in blocked_attempts.items():
            if (
                outer._get_page_number(failed_url) not in processed_pages
                and failed_url not in recorded_failed_urls
            ):
                _record_spider_failure(failed_url, error_text)
        method_items = list(collected_items)
        method_items.sort(
            key=lambda item: (item.get("page", 1), item.get("ilan_url", ""))
        )
        blocked_dropped = (
            getattr(getattr(spider_result, "stats", None), "blocked_requests_count", 0)
            or 0
        )
        self.metrics["total_pages"] += len(processed_pages)
        self.metrics["successful_requests"] += len(visited_pages)
        self.metrics["failed_requests"] += max(len(spider_errors), blocked_dropped)
        self._last_location_count = location_count

        if self._is_listing_limit_reached():
            task_log.line(
                f"🎯 İlan limitine ulaşıldı: {self.total_scraped_count} / {self._max_listings}"
            )

        if location_count == 0:
            task_log.line(
                f"⚠️ {location_name} için ilan bulunamadı", level="warning"
            )
        else:
            task_log.line(
                f"✅ {location_name} tamamlandı - {location_count} ilan işlendi"
            )
        shortfall = 0
        capped = bool(
            self._is_listing_limit_reached()
            or (max_pages and max_pages > 0 and pages_to_scrape < (detected_pages or 1))
        )
        if expected is not None and not capped:
            effective_expected = min(expected, self.PAGINATION_LIMIT)
            extracted = len(seen_links)
            task_log.line(f"🔎 {location_name}: sitede {expected}, çekilen {extracted}")
            shortfall = reconciliation_shortfall(effective_expected, extracted)
            if shortfall:
                task_log.line(
                    f"⚠️ {location_name}: {effective_expected - extracted} ilan eksik, konum tamamlanmadı",
                    level="warning",
                )
        self._last_location_ok = bool(
            seed_page is not None
            and not spider_errors
            and not recorded_failed_urls
            and not blocked_dropped
            and not shortfall
            and not self._is_listing_limit_reached()
        )
        if neighborhood is None:
            self._deactivate_stale_for_location(
                city=city,
                district=district,
                seen_before=location_started_at,
                max_pages=max_pages,
            )
        return method_items

    @staticmethod
    def _sleep_between_locations() -> None:
        time.sleep(random.uniform(1.0, 2.5))

    def _scrape_location(
        self,
        location_name: str,
        location_url: str,
        max_pages: int | None,
        city: str | None = None,
        district: str | None = None,
        neighborhood: str | None = None,
        progress_callback=None,
        prefetched_first_page: Selector | None = None,
    ) -> list[dict[str, Any]]:
        return self._scrape_location_with_spider(
            location_name=location_name,
            location_url=location_url,
            max_pages=max_pages,
            city=city,
            district=district,
            neighborhood=neighborhood,
            progress_callback=progress_callback,
            prefetched_first_page=prefetched_first_page,
        )

    def _scrape_target(
        self,
        target: dict[str, str],
        max_pages: int | None,
        city: str | None = None,
        district: str | None = None,
        neighborhood: str | None = None,
        progress_callback=None,
        prefetched_first_page: Selector | None = None,
    ) -> tuple[bool, int]:
        before_new = self.total_new_listings
        self._last_location_count = 0
        self._scrape_location(
            location_name=target["label"],
            location_url=target["url"],
            max_pages=max_pages,
            city=city,
            district=district,
            neighborhood=neighborhood,
            progress_callback=progress_callback,
            prefetched_first_page=prefetched_first_page,
        )
        return self._last_location_count == 0, self.total_new_listings - before_new

    def _make_progress_callback(
        self, progress_callback, current_idx: int, total_count: int, name: str
    ):
        def callback(msg, current=None, total=None, progress=None):
            overall = int(
                ((current_idx - 1 + (progress or 0) / 100) / max(1, total_count)) * 100
            )
            if progress_callback:
                progress_callback(
                    f"[{current_idx}/{total_count}] {name}: {msg}",
                    current=current,
                    total=total,
                    progress=overall,
                )

        return callback

    @staticmethod
    def _make_sub_progress_callback(
        parent_callback, current_idx: int, total_count: int
    ):
        def sub_callback(msg, current=None, total=None, progress=None):
            if not parent_callback:
                return
            local_pct = progress if progress is not None else 0
            scaled = int(
                ((current_idx - 1 + local_pct / 100) / max(1, total_count)) * 100
            )
            parent_callback(msg, current=current, total=total, progress=scaled)

        return sub_callback

    def _requested_districts_for(self, province_name: str) -> list[str] | None:
        normalized_province = self._normalize_text(province_name)
        for city_name, district_names in (self.selected_districts or {}).items():
            if self._normalize_text(city_name) == normalized_province and district_names:
                return district_names
        return None

    def _finalize_location_checkpoint(
        self, checkpoint_key: str, label: str, ok: bool
    ) -> None:
        if self._is_listing_limit_reached():
            return
        if not ok:
            self.incomplete_locations.append(label)
        elif self.checkpoint_store:
            self.checkpoint_store.mark_completed(checkpoint_key)

    def start_scraping_api(
        self,
        cities: list[str] | None = None,
        districts: dict[str, list[str]] | None = None,
        max_listings: int = 0,
        max_pages: int | None = None,
        progress_callback=None,
    ):
        self.selected_cities = cities or self.selected_cities
        self.selected_districts = districts or self.selected_districts
        self._max_listings = max_listings or 0
        self.all_listings = []
        self.incomplete_locations = []
        self.total_scraped_count = 0
        self.new_listings_count = 0
        self.duplicate_count = 0
        self.total_new_listings = 0
        self.metrics.update(
            {
                "start_time": time.time(),
                "end_time": None,
                "total_pages": 0,
                "total_listings": 0,
                "successful_requests": 0,
                "failed_requests": 0,
                "total_duration": 0,
            }
        )

        task_log.line(
            f"🚀 API: EmlakJet {self.listing_type.capitalize()} {self.category.capitalize()} Scrapling Scraper baslatiliyor"
        )
        task_log.line(f"🕸️ Yontem: {self.scraping_method}")

        if not self.selected_cities:
            task_log.line("API taramasi icin sehir belirtilmedi", level="error")
            return {}

        scrape_stats: dict[str, dict[str, int]] = {}
        page_limit = max_pages
        stopped = False

        task_log.line("Il listesi aliniyor...")
        all_provinces, _ = self.get_location_options("Iller", self.base_url)
        provinces = self._match_requested_locations(
            all_provinces, self.selected_cities
        )
        if len(provinces) < len(self.selected_cities):
            matched = {self._normalize_text(p["name"]) for p in provinces}
            for city_name in self.selected_cities:
                if self._normalize_text(city_name) in matched:
                    continue
                provinces.append(
                    {"name": city_name, "url": self._build_city_url(city_name)}
                )
        if not provinces:
            task_log.line(
                f"Sehirler icin eslesen il bulunamadi: {self.selected_cities}",
                level="error",
            )
            return {}

        for prov_idx, province in enumerate(provinces, 1):
            province_name = province["name"]
            province_callback = self._make_progress_callback(
                progress_callback, prov_idx, len(provinces), province_name
            )
            if self._is_listing_limit_reached():
                stopped = True
                break
            city_key = normalize_checkpoint_location(province_name)
            if self.checkpoint_store and self.checkpoint_store.is_completed(city_key):
                task_log.line(
                    f"⏭️ Checkpoint: {province_name} daha önce tamamlandı, atlanıyor."
                )
                province_callback(
                    f"{province_name} atlandı (checkpoint)", progress=100
                )
                continue
            if prov_idx > 1:
                self._sleep_between_locations()

            province_selector = self.fetch_page(province["url"])
            province_count = (
                self._parse_listing_count(province_selector)
                if province_selector
                else None
            )
            if province_count is None:
                task_log.line(
                    f"{province_name} ilan sayisi parse edilemedi; il seviyesinde tarama yapilacak.",
                    level="warning",
                )
                target = {
                    "url": province["url"],
                    "label": province_name,
                    "type": "il",
                }
                should_skip, new_count = self._scrape_target(
                    target,
                    page_limit,
                    city=province_name,
                    progress_callback=province_callback,
                    prefetched_first_page=province_selector,
                )
                if not should_skip:
                    scrape_stats[province_name] = {"(il seviyesi)": new_count}
                self._finalize_location_checkpoint(
                    city_key, province_name, self._last_location_ok
                )
                continue
            task_log.section(
                f"🏙️ IL {prov_idx}/{len(provinces)}: {province_name} (Toplam Ilan: {province_count})"
            )

            if province_count == 0:
                task_log.line(f"⏭️ {province_name} → 0 ilan, il atlanıyor.")
                province_callback(f"{province_name} atlandı (0 ilan)", progress=100)
                if self.checkpoint_store:
                    self.checkpoint_store.mark_completed(city_key)
                continue

            requested_districts = self._requested_districts_for(province_name)

            if should_scrape_city_level(
                page_limit,
                province_count,
                has_district_filter=bool(requested_districts),
                pagination_limit=self.PAGINATION_LIMIT,
            ):
                target = {
                    "url": province["url"],
                    "label": province_name,
                    "type": "il",
                }
                should_skip, new_count = self._scrape_target(
                    target,
                    page_limit,
                    city=province_name,
                    progress_callback=province_callback,
                    prefetched_first_page=province_selector,
                )
                if not should_skip:
                    scrape_stats[province_name] = {"(il seviyesi)": new_count}
                self._finalize_location_checkpoint(
                    city_key, province_name, self._last_location_ok
                )
                continue

            district_list = parse_location_options(
                province_selector, province["url"], "Ilceler"
            )
            if not district_list:
                task_log.line(
                    f"⚠️ {province_name} için ilçe bulunamadı; il seviyesinde tarama yapılacak.",
                    level="warning",
                )
                target = {
                    "url": province["url"],
                    "label": province_name,
                    "type": "il",
                }
                should_skip, new_count = self._scrape_target(
                    target,
                    page_limit,
                    city=province_name,
                    progress_callback=province_callback,
                    prefetched_first_page=province_selector,
                )
                if not should_skip:
                    scrape_stats[province_name] = {"(il seviyesi)": new_count}
                self._finalize_location_checkpoint(
                    city_key, province_name, self._last_location_ok
                )
                self._sleep_between_locations()
                continue

            if requested_districts:
                district_list = self._match_requested_locations(
                    district_list, requested_districts
                )
                if not district_list:
                    task_log.line(
                        f"⏭️ {province_name} için eşleşen ilçe bulunamadı."
                    )
                    province_callback(f"{province_name} atlandı", progress=100)
                    continue

            incomplete_before = len(self.incomplete_locations)
            for district_idx, district_item in enumerate(district_list):
                district_name = district_item["name"]
                if self._is_listing_limit_reached():
                    stopped = True
                    break
                district_key = normalize_checkpoint_location(
                    province_name, district_name
                )
                district_callback = self._make_sub_progress_callback(
                    province_callback, district_idx + 1, len(district_list)
                )
                if self.checkpoint_store and self.checkpoint_store.is_completed(
                    district_key
                ):
                    task_log.line(
                        f"⏭️ Checkpoint: {province_name} / {district_name} daha önce tamamlandı, atlanıyor."
                    )
                    district_callback(
                        f"{district_name} atlandı (checkpoint)", progress=100
                    )
                    continue
                if district_idx > 0:
                    self._sleep_between_locations()

                district_selector = self.fetch_page(district_item["url"])
                district_count = (
                    self._parse_listing_count(district_selector)
                    if district_selector
                    else None
                )
                if district_count is None:
                    task_log.line(
                        f"{province_name}/{district_name} ilan sayisi parse edilemedi; ilce seviyesinde tarama yapilacak.",
                        level="warning",
                    )
                    target = {
                        "url": district_item["url"],
                        "label": f"{province_name} / {district_name}",
                        "type": "ilce",
                    }
                    should_skip, new_count = self._scrape_target(
                        target,
                        page_limit,
                        city=province_name,
                        district=district_name,
                        progress_callback=district_callback,
                        prefetched_first_page=district_selector,
                    )
                    if not should_skip:
                        scrape_stats.setdefault(province_name, {})[
                            district_name
                        ] = new_count
                    self._finalize_location_checkpoint(
                        district_key,
                        f"{province_name}/{district_name}",
                        self._last_location_ok,
                    )
                    continue
                if district_count == 0:
                    if self.checkpoint_store:
                        self.checkpoint_store.mark_completed(district_key)
                    continue

                if district_count <= self.PAGINATION_LIMIT:
                    target = {
                        "url": district_item["url"],
                        "label": f"{province_name} / {district_name}",
                        "type": "ilce",
                    }
                    should_skip, new_count = self._scrape_target(
                        target,
                        page_limit,
                        city=province_name,
                        district=district_name,
                        progress_callback=district_callback,
                        prefetched_first_page=district_selector,
                    )
                    if not should_skip:
                        scrape_stats.setdefault(province_name, {})[
                            district_name
                        ] = new_count
                    self._finalize_location_checkpoint(
                        district_key,
                        f"{province_name}/{district_name}",
                        self._last_location_ok,
                    )
                    continue

                neighborhoods = parse_location_options(
                    district_selector, district_item["url"], "Mahalleler"
                )
                if not neighborhoods:
                    target = {
                        "url": district_item["url"],
                        "label": f"{province_name} / {district_name}",
                        "type": "ilce",
                    }
                    should_skip, new_count = self._scrape_target(
                        target,
                        page_limit,
                        city=province_name,
                        district=district_name,
                        progress_callback=district_callback,
                        prefetched_first_page=district_selector,
                    )
                    if not should_skip:
                        scrape_stats.setdefault(province_name, {})[
                            district_name
                        ] = new_count
                    self._finalize_location_checkpoint(
                        district_key,
                        f"{province_name}/{district_name}",
                        self._last_location_ok,
                    )
                    continue

                district_started_at = datetime.utcnow()
                all_neighborhoods_ok = True
                for neighborhood_idx, neighborhood_item in enumerate(neighborhoods):
                    neighborhood_name = neighborhood_item["name"]
                    if self._is_listing_limit_reached():
                        stopped = True
                        break
                    if neighborhood_idx > 0:
                        self._sleep_between_locations()

                    neighborhood_callback = self._make_sub_progress_callback(
                        district_callback, neighborhood_idx + 1, len(neighborhoods)
                    )
                    target = {
                        "url": neighborhood_item["url"],
                        "label": f"{province_name} / {district_name} / {neighborhood_name}",
                        "type": "mahalle",
                    }
                    should_skip, new_count = self._scrape_target(
                        target,
                        page_limit,
                        city=province_name,
                        district=district_name,
                        neighborhood=neighborhood_name,
                        progress_callback=neighborhood_callback,
                    )
                    all_neighborhoods_ok = all_neighborhoods_ok and getattr(
                        self, "_last_location_ok", False
                    )
                    if not should_skip and new_count > 0:
                        scrape_stats.setdefault(province_name, {})
                        scrape_stats[province_name][district_name] = (
                            scrape_stats[province_name].get(district_name, 0)
                            + new_count
                        )

                if stopped:
                    break
                if all_neighborhoods_ok:
                    self._last_location_ok = True
                    self._deactivate_stale_for_location(
                        city=province_name,
                        district=district_name,
                        seen_before=district_started_at,
                        max_pages=page_limit,
                    )
                self._finalize_location_checkpoint(
                    district_key,
                    f"{province_name}/{district_name}",
                    all_neighborhoods_ok,
                )

            if stopped:
                break
            # Eksik konum varsa şehir tamamlanmış sayılmaz; devam modu tekrar dener.
            if (
                self.checkpoint_store
                and len(self.incomplete_locations) == incomplete_before
            ):
                self.checkpoint_store.mark_completed(city_key)

        self.metrics["end_time"] = time.time()
        self.metrics["total_duration"] = (
            self.metrics["end_time"] - self.metrics["start_time"]
        )
        self.metrics["total_listings"] = self.total_scraped_count
        if self.total_scraped_count == 0 and self.metrics["failed_requests"] > 0:
            raise RuntimeError(
                f"Tarama başarısız: 0 ilan, {self.metrics['failed_requests']} başarısız istek"
            )

        task_log.divider()
        if stopped:
            task_log.line("⚠️ ERKEN DURDURULDU", level="warning")
        elif self.total_scraped_count > 0:
            task_log.line("✅ TARAMA BASARIYLA TAMAMLANDI")
        else:
            task_log.line("❌ HIC ILAN BULUNAMADI", level="warning")
        task_log.divider()
        return scrape_stats
