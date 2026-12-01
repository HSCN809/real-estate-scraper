"""HepsiEmlak Scrapling tabanli scraper."""

import logging
import os
import random
import sys
import time
from datetime import datetime
from typing import Any

from scrapling.fetchers import AsyncStealthySession, FetcherSession
from scrapling.parser import Selector
from scrapling.spiders import Request, Response, Spider

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

from core.config import get_hepsiemlak_config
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

from .listings import (
    extract_listing_count,
    extract_listings_from_html,
    extract_total_pages,
)
from .persist import save_listings_to_db
from .urls import (
    build_district_url_candidates,
    build_location_url,
    build_page_url,
    load_province_districts,
    normalize_location_slug,
    page_matches_city,
    page_number_from_url,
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
    # Üst sınır 23: tam bir sayfa (24 ilan) kaybı her zaman işaretlenir.
    tol = max(2, min(23, round(expected * 0.01)))
    return max(0, expected - extracted - tol)


def should_retry_empty_page(
    cards: int, expected: int | None, page: int, pages_to_scrape: int, retry_count: int
) -> bool:
    return cards == 0 and expected != 0 and page <= pages_to_scrape and retry_count < 1


class HepsiemlakScraplingScraper:
    """HepsiEmlak platformu icin Scrapling tabanli scraper."""

    CITY_SPLIT_PAGE_THRESHOLD = 100

    def __init__(
        self,
        listing_type: str = "satilik",
        category: str = "konut",
        subtype_path: str | None = None,
        selected_cities: list[str] | None = None,
        selected_districts: dict[str, list[str]] | None = None,
        headless: bool = True,
    ):
        base_config = get_hepsiemlak_config()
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

        self.selectors = get_selectors("hepsiemlak", category)
        self.common_selectors = get_common_selectors("hepsiemlak")

        self.db = None
        self.scrape_session_id = None
        self.checkpoint_store = None
        self.incomplete_locations: list[str] = []
        self._last_location_ok = True
        self._session_state = ScraperSessionState()
        self.total_scraped_count = 0
        self.new_listings_count = 0
        self.duplicate_count = 0
        self.total_new_listings = 0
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
            parts = self.subtype_path.strip("/").split("/")
            if len(parts) >= 2:
                return parts[-1].replace("-", "_")
        return None

    def _normalize_text(self, text: str) -> str:
        return normalize_location_slug(text)

    def _build_location_url(self, location_slug: str) -> str:
        return build_location_url(
            location_slug,
            listing_type=self.listing_type,
            category=self.category,
            subtype_path=self.subtype_path,
            categories=self.base_config.categories,
        )

    def _get_city_url(self, city: str) -> str:
        return self._build_location_url(city)

    def _get_district_urls(self, district: str, city: str | None = None) -> list[str]:
        if city:
            return build_district_url_candidates(
                city,
                district,
                listing_type=self.listing_type,
                category=self.category,
                subtype_path=self.subtype_path,
                categories=self.base_config.categories,
            )
        return [self._build_location_url(district)]

    @staticmethod
    def _build_page_url(base_url: str, page_num: int) -> str:
        return build_page_url(base_url, page_num)

    @staticmethod
    def _get_page_number(url: str) -> int:
        return page_number_from_url(url)

    def _fetch_with_fallback(self, url: str):
        settings = SPIDER_SESSION_CONFIG["fetcher"]
        return fetch_with_stealth_fallback(
            url,
            headless=self.headless,
            wait_selector=self.common_selectors.get("listing_results"),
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

            if not response:
                self.metrics["failed_requests"] += 1
                return None

            if is_failed_http_response(response):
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

    def get_total_pages(self, selector: Selector) -> int:
        try:
            return extract_total_pages(selector)
        except Exception as exc:
            task_log.line(f"Error detecting pagination: {exc}", level="warning")
            return 1

    def extract_listings_from_page(
        self,
        selector: Selector,
        city: str | None = None,
        district: str | None = None,
        page_url: str = "",
        stats: dict | None = None,
    ) -> list[dict[str, Any]]:
        try:
            return extract_listings_from_html(
                selector,
                page_url=page_url or getattr(selector, "url", ""),
                category=self.category,
                city=city,
                district=district,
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
            platform="hepsiemlak",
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
            or not getattr(self, "_last_location_ok", False)
        ):
            return
        label = f"{city}/{district}" if district else city
        try:
            from database import crud

            deactivated = crud.deactivate_stale_listings(
                self.db,
                platform="hepsiemlak",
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
        task_log.line(f"   ✅ Sayfa {page_num}: {extracted_count} ilan çıkarıldı{dropped}")
        task_log.line(
            f"   💾 Sayfa {page_num}: {new_count} yeni, {updated_count} güncellendi, {unchanged_count} değişmedi"
        )

    def _log_location_start(self, location_name: str, location_url: str) -> None:
        task_log.section(
            f"📍 Taranıyor: {location_name}",
            f"🌐 {location_url}",
            f"🕸️ Yöntem: {self.scraping_method}",
        )

    def _log_location_plan(self, location_name: str, pages_to_scrape: int) -> None:
        task_log.line(
            f"{location_name}: scraping {pages_to_scrape} pages via {self.scraping_method}"
        )
        task_log.line(f"📄 {pages_to_scrape} sayfa taranacak")

    def _make_city_progress_callback(
        self, progress_callback, current_city_idx: int, num_cities: int, city_name: str
    ):
        def city_progress_callback(msg, current=None, total=None, progress=None):
            city_local_progress = progress if progress is not None else 0
            overall = int(
                ((current_city_idx - 1 + city_local_progress / 100) / num_cities) * 100
            )
            if progress_callback:
                progress_callback(
                    f"[{current_city_idx}/{num_cities}] {city_name}: {msg}",
                    current=current,
                    total=total,
                    progress=overall,
                )
            else:
                try:
                    from api.status import task_status

                    task_status.update(
                        message=f"[{current_city_idx}/{num_cities}] {city_name}: {msg}",
                        progress=overall,
                        current=current,
                        total=total,
                    )
                except Exception:  # nosec
                    pass

        return city_progress_callback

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

    def _find_province_districts(self, city_name: str) -> list[str]:
        target_slug = self._normalize_text(city_name)
        for province, districts in load_province_districts().items():
            if self._normalize_text(province) == target_slug:
                return districts
        return []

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

    @property
    def _retain_listings(self) -> bool:
        """DB bagliyken ilan dict'lerini RAM'de biriktirme (sayfa bazli persist edilir)."""
        return self.db is None

    def _scrape_location_with_spider(
        self,
        location_name: str,
        location_url: str,
        max_pages: int | None,
        city: str | None = None,
        district: str | None = None,
        progress_callback=None,
        prefetched_first_page: Selector | None = None,
        fallback_urls: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        mode_settings: dict[str, Any] = SPIDER_SESSION_CONFIG["fetcher"]
        stealth_timeout_ms: int = SPIDER_SESSION_CONFIG["stealth"]["timeout_ms"]
        listing_results = self.common_selectors.get("listing_results")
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
        candidate_urls = [location_url, *(fallback_urls or [])]
        seed_page = None
        for idx, candidate in enumerate(candidate_urls):
            page = (
                prefetched_first_page
                if idx == 0 and prefetched_first_page is not None
                else self._fetch_spider_seed_page(candidate)
            )
            # Tek aday doğrudan kabul edilir; çoklu adayda sayım ve şehir eşleşmesi aranır.
            if page is not None and (
                len(candidate_urls) == 1
                or (
                    extract_listing_count(page) is not None
                    and page_matches_city(page, city or "")
                )
            ):
                seed_page, location_url = page, candidate
                if len(candidate_urls) > 1:
                    task_log.line(f"🔗 {location_name}: kullanılan URL {candidate}")
                break
        if seed_page is None:
            _record_spider_failure(location_url, "Seed sayfası alınamadı")
        expected = extract_listing_count(seed_page) if seed_page is not None else None
        detected_pages = self.get_total_pages(seed_page) if seed_page else None
        pages_to_scrape = self._resolve_page_limit(detected_pages, max_pages)
        self._log_location_plan(location_name, pages_to_scrape)

        seed_reused = False
        if seed_page is not None:
            seed_stats: dict[str, int] = {}
            seed_listings = self.extract_listings_from_page(
                seed_page,
                city=city,
                district=district,
                page_url=location_url,
                stats=seed_stats,
            )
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
                new_count, updated_count, unchanged_count = self._persist_listings(
                    seed_listings
                )
                self._report_page_persist_result(
                    page_num=1,
                    extracted_count=len(seed_listings),
                    new_count=new_count,
                    updated_count=updated_count,
                    unchanged_count=unchanged_count,
                    location_name=location_name,
                    dropped_count=seed_stats.get("dropped", 0),
                )
                seen_links.update(item["ilan_linki"] for item in seed_listings)
                location_count += len(seed_listings)
                if self._retain_listings:
                    collected_items.extend(seed_listings)

        start_page = 2 if seed_reused else 1
        target_urls = [
            self._build_page_url(location_url, page_num)
            for page_num in range(start_page, pages_to_scrape + 1)
        ]

        if target_urls:
            logging.getLogger("scrapling").setLevel(logging.ERROR)
            logging.getLogger("scrapling.spiders").setLevel(logging.ERROR)
            pending_urls = iter(target_urls)

            class HepsiemlakSpider(Spider):
                name = f"hepsiemlak_fetcher_{outer._normalize_text(location_name)}"
                start_urls = target_urls
                allowed_domains = {"hepsiemlak.com"}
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
                        if listing_results:
                            req._session_kwargs["wait_selector"] = listing_results
                        return req
                    return Request(url, sid="default", callback=self.parse)

                def _pop_next_request(self) -> Request | None:
                    if cancelled_exc is not None:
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
                        if switch_to_stealth(request, listing_results):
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
                        city=city,
                        district=district,
                        page_url=response.url,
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
                        switch_to_stealth(retry_req, listing_results)
                        yield retry_req
                        return
                    if not page_listings and expected != 0:
                        error_text = "0 kart (zaman aşımı?)"
                        spider_errors.append(
                            {"url": response.url, "error": error_text}
                        )
                        _record_spider_failure(response.url, error_text)
                    for listing in page_listings:
                        listing["page"] = current_page
                        listing["scraping_method"] = outer.scraping_method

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
                    seen_links.update(item["ilan_linki"] for item in page_listings)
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

            spider_result = HepsiemlakSpider().start()
            if cancelled_exc is not None:
                raise cancelled_exc
            for failed_url, error_text in blocked_attempts.items():
                if (
                    outer._get_page_number(failed_url) not in processed_pages
                    and failed_url not in recorded_failed_urls
                ):
                    _record_spider_failure(failed_url, error_text)
        else:
            spider_result = None
        method_items = list(collected_items)
        method_items.sort(
            key=lambda item: (item.get("page", 1), item.get("ilan_linki", ""))
        )
        blocked_dropped = (
            getattr(getattr(spider_result, "stats", None), "blocked_requests_count", 0)
            or 0
        )
        self.metrics["total_pages"] += len(visited_pages)
        self.metrics["successful_requests"] += len(visited_pages)
        self.metrics["failed_requests"] += max(len(spider_errors), blocked_dropped)

        if location_count == 0:
            task_log.line(f"⚠️ {location_name} için ilan bulunamadı", level="warning")
        else:
            task_log.line(
                f"✅ {location_name} tamamlandı - {location_count} ilan işlendi"
            )

        shortfall = 0
        capped = bool(
            max_pages and max_pages > 0 and pages_to_scrape < (detected_pages or 1)
        )
        if expected is not None and not capped:
            extracted = len(seen_links)
            task_log.line(f"🔎 {location_name}: sitede {expected}, çekilen {extracted}")
            shortfall = reconciliation_shortfall(expected, extracted)
            if shortfall:
                task_log.line(
                    f"⚠️ {location_name}: {expected - extracted} ilan eksik, konum tamamlanmadı",
                    level="warning",
                )
        self._last_location_ok = not (spider_errors or recorded_failed_urls or shortfall)
        self._deactivate_stale_for_location(
            city=city,
            district=district,
            seen_before=location_started_at,
            max_pages=max_pages,
        )
        return method_items

    def _scrape_location(
        self,
        location_name: str,
        location_url: str,
        max_pages: int | None,
        city: str | None = None,
        district: str | None = None,
        progress_callback=None,
        prefetched_first_page: Selector | None = None,
        fallback_urls: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        return self._scrape_location_with_spider(
            location_name=location_name,
            location_url=location_url,
            max_pages=max_pages,
            city=city,
            district=district,
            progress_callback=progress_callback,
            prefetched_first_page=prefetched_first_page,
            fallback_urls=fallback_urls,
        )

    def _scrape_districts_for_city(
        self,
        *,
        city: str,
        districts: list[str],
        max_pages: int | None,
        city_callback,
        all_listings: list[dict[str, Any]],
    ) -> dict[str, list[dict[str, Any]]]:
        district_results: dict[str, list[dict[str, Any]]] = {}
        for district_idx, district in enumerate(districts, 1):
            district_key = normalize_checkpoint_location(city, district)
            district_callback = self._make_sub_progress_callback(
                city_callback, district_idx, len(districts)
            )
            if self.checkpoint_store and self.checkpoint_store.is_completed(
                district_key
            ):
                task_log.line(
                    f"⏭️ Checkpoint: {city} / {district} daha önce tamamlandı, atlanıyor."
                )
                district_callback(
                    f"{district} atlandı (checkpoint)", progress=100
                )
                continue

            district_url, *district_fallbacks = self._get_district_urls(district, city)
            district_listings = self._scrape_location(
                location_name=f"{district} ({district_idx}/{len(districts)})",
                location_url=district_url,
                fallback_urls=district_fallbacks,
                max_pages=max_pages,
                city=city,
                district=district,
                progress_callback=district_callback,
            )
            if district_listings:
                district_results[district] = district_listings
                all_listings.extend(district_listings)
            if not self._last_location_ok:
                self.incomplete_locations.append(f"{city}/{district}")
            elif self.checkpoint_store:
                self.checkpoint_store.mark_completed(district_key)
            if district_idx < len(districts):
                time.sleep(random.SystemRandom().uniform(1, 3))
        return district_results

    def _run_scraping(
        self, max_pages: int | None, progress_callback=None
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        task_log.line(
            f"Starting _run_scraping with method={self.scraping_method}, "
            f"cities={self.selected_cities}, max_pages={max_pages}"
        )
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
        self.total_scraped_count = 0
        self.new_listings_count = 0
        self.duplicate_count = 0
        self.total_new_listings = 0

        self.incomplete_locations = []
        all_results: dict[str, Any] = {}
        all_listings: list[dict[str, Any]] = []
        total_cities = len(self.selected_cities)

        for city_idx, city in enumerate(self.selected_cities, 1):
            city_callback = self._make_city_progress_callback(
                progress_callback, city_idx, total_cities, city
            )
            city_key = normalize_checkpoint_location(city)
            if self.checkpoint_store and self.checkpoint_store.is_completed(city_key):
                task_log.line(
                    f"⏭️ Checkpoint: {city} daha önce tamamlandı, atlanıyor."
                )
                city_callback(f"{city} atlandı (checkpoint)", progress=100)
                continue

            incomplete_before = len(self.incomplete_locations)
            if self.selected_districts and city in self.selected_districts:
                district_results = self._scrape_districts_for_city(
                    city=city,
                    districts=self.selected_districts[city],
                    max_pages=max_pages,
                    city_callback=city_callback,
                    all_listings=all_listings,
                )
                if district_results:
                    all_results[city] = district_results
            else:
                city_url = self._get_city_url(city)
                seed_page = None
                split_districts: list[str] = []
                if max_pages is None or max_pages <= 0:
                    seed_page = self._fetch_spider_seed_page(city_url)
                    if (
                        seed_page is not None
                        and self.get_total_pages(seed_page)
                        > self.CITY_SPLIT_PAGE_THRESHOLD
                    ):
                        split_districts = self._find_province_districts(city)

                if split_districts:
                    task_log.line(
                        f"🏙️ {city} > {self.CITY_SPLIT_PAGE_THRESHOLD} sayfa tespit edildi, "
                        f"{len(split_districts)} ilçeye bölünerek taranıyor..."
                    )
                    district_results = self._scrape_districts_for_city(
                        city=city,
                        districts=split_districts,
                        max_pages=max_pages,
                        city_callback=city_callback,
                        all_listings=all_listings,
                    )
                    if district_results:
                        all_results[city] = district_results
                else:
                    city_listings = self._scrape_location(
                        location_name=city,
                        location_url=city_url,
                        max_pages=max_pages,
                        city=city,
                        progress_callback=city_callback,
                        prefetched_first_page=seed_page,
                    )
                    if city_listings:
                        all_results[city] = city_listings
                        all_listings.extend(city_listings)
                    if not self._last_location_ok:
                        self.incomplete_locations.append(city)

            # Eksik konum varsa şehir tamamlanmış sayılmaz; devam modu tekrar dener.
            if (
                self.checkpoint_store
                and len(self.incomplete_locations) == incomplete_before
            ):
                self.checkpoint_store.mark_completed(city_key)

            if city_idx < total_cities:
                time.sleep(random.SystemRandom().uniform(2, 4))

        self.metrics["end_time"] = time.time()
        self.metrics["total_duration"] = (
            self.metrics["end_time"] - self.metrics["start_time"]
        )
        self.metrics["total_listings"] = self.total_scraped_count
        if self.total_scraped_count == 0 and self.metrics["failed_requests"] > 0:
            raise RuntimeError(
                f"Tarama başarısız: 0 ilan, {self.metrics['failed_requests']} başarısız istek"
            )
        return all_results, all_listings

    def start_scraping(
        self, max_pages_per_city: int = 3, max_pages_per_district: int = 2
    ) -> dict[str, Any]:
        task_log.line(
            f"Starting Scrapling-based scraping with method={self.scraping_method}"
        )
        results, listings = self._run_scraping(
            max_pages=max(max_pages_per_city, max_pages_per_district),
            progress_callback=None,
        )
        return {
            "results": results,
            "listings": listings,
            "metrics": self.metrics,
            "summary": self.get_summary(),
        }

    def start_scraping_api(
        self, max_pages: int | None = None, progress_callback=None
    ):
        task_log.line(
            f"API: HepsiEmlak {self.listing_type.capitalize()} {self.category.capitalize()} Scraper ({self.scraping_method})",
        )
        task_log.line(
            f"start_scraping_api called with method={self.scraping_method}, "
            f"cities={self.selected_cities}, max_pages={max_pages}"
        )
        if not self.selected_cities:
            task_log.line("No cities provided for API scrape", level="error")
            return {}
        results, _listings = self._run_scraping(
            max_pages=max_pages,
            progress_callback=progress_callback,
        )
        if self.total_scraped_count > 0:
            task_log.section(
                "SCRAPLING TARAMA TAMAMLANDI",
                f"Yontem: {self.scraping_method}",
                f"Taranan Sehir Sayisi: {len(self.selected_cities)}",
                f"Toplam Ilan Sayisi: {self.total_scraped_count}",
            )
        else:
            task_log.section("HIC ILAN BULUNAMADI", level="warning")
        return results

    def get_summary(self) -> dict[str, Any]:
        total_requests = (
            self.metrics["successful_requests"] + self.metrics["failed_requests"]
        )
        return {
            "scraping_method": self.scraping_method,
            "total_duration_seconds": round(self.metrics["total_duration"], 2),
            "total_listings": self.metrics["total_listings"],
            "total_pages": self.metrics["total_pages"],
            "successful_requests": self.metrics["successful_requests"],
            "failed_requests": self.metrics["failed_requests"],
            "success_rate": round(
                self.metrics["successful_requests"] / max(1, total_requests) * 100, 2
            ),
            "listings_per_second": round(
                self.metrics["total_listings"] / max(1, self.metrics["total_duration"]),
                2,
            ),
            "pages_per_second": round(
                self.metrics["total_pages"] / max(1, self.metrics["total_duration"]), 2
            ),
        }

    def print_summary(self):
        summary = self.get_summary()
        task_log.section(
            "SCRAPLING SCRAPER - OZET RAPOR",
            f"Yontem: {summary['scraping_method']}",
            f"Toplam Sure: {summary['total_duration_seconds']} saniye",
            f"Toplam Ilan: {summary['total_listings']}",
            f"Toplam Sayfa: {summary['total_pages']}",
            f"Basarili Istek: {summary['successful_requests']}",
            f"Basarisiz Istek: {summary['failed_requests']}",
            f"Basari Orani: {summary['success_rate']}%",
            f"Saniyede Ilan: {summary['listings_per_second']}",
            f"Saniyede Sayfa: {summary['pages_per_second']}",
        )


def test_scrapling_scraper():
    task_log.line("Scrapling Scraper Testi Basliyor...")
    scraper = HepsiemlakScraplingScraper(
        listing_type="kiralik",
        category="konut",
        selected_cities=["Istanbul"],
        selected_districts={"Istanbul": ["Kadikoy"]},
        headless=True,
    )
    try:
        result = scraper.start_scraping(max_pages_per_city=2, max_pages_per_district=1)
        scraper.print_summary()
        task_log.line(f"Toplam {len(result['listings'])} ilan bulundu.")
        return result
    except Exception as exc:
        task_log.line(f"Test hatasi: {exc}", level="error")
        return None


if __name__ == "__main__":
    test_scrapling_scraper()
