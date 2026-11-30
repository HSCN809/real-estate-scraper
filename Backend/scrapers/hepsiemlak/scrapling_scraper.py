"""HepsiEmlak Scrapling tabanli scraper."""

import logging
import os
import random
import sys
import time
from typing import Any

from scrapling.fetchers import AsyncStealthySession, FetcherSession
from scrapling.parser import Selector
from scrapling.spiders import Request, Response, Spider

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

from core.config import get_hepsiemlak_config
from core.selectors import get_common_selectors, get_selectors
from core.task_status import TaskCancelled
from utils.logger import TaskLogLayout, get_logger

from scrapers.common.http_status import (
    TR_ACCEPT_LANGUAGE_HEADERS,
    fetch_with_stealth_fallback,
    is_bot_block_response,
    is_challenge_page,
    is_failed_http_response,
    response_http_status,
    switch_to_stealth,
)

from .listings import extract_listings_from_html, extract_total_pages
from .persist import save_listings_to_db
from .urls import (
    build_location_url,
    build_page_url,
    normalize_location_slug,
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


class HepsiemlakScraplingScraper:
    """HepsiEmlak platformu icin Scrapling tabanli scraper."""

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

    def _get_district_url(self, district: str) -> str:
        return self._build_location_url(district)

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
    ) -> list[dict[str, Any]]:
        try:
            return extract_listings_from_html(
                selector,
                page_url=page_url or getattr(selector, "url", ""),
                category=self.category,
                city=city,
                district=district,
                scraping_method=self.scraping_method,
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

    def _report_page_persist_result(
        self,
        page_num: int,
        extracted_count: int,
        new_count: int,
        updated_count: int,
        unchanged_count: int,
        location_name: str,
    ) -> None:
        task_log.line(f"   ✅ Sayfa {page_num}: {extracted_count} ilan çıkarıldı")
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
    ) -> list[dict[str, Any]]:
        mode_settings: dict[str, Any] = SPIDER_SESSION_CONFIG["fetcher"]
        stealth_timeout_ms: int = SPIDER_SESSION_CONFIG["stealth"]["timeout_ms"]
        listing_results = self.common_selectors.get("listing_results")
        spider_errors: list[dict[str, str]] = []
        visited_pages: set[int] = set()
        processed_pages: set[int] = set()
        collected_items: list[dict[str, Any]] = []
        location_count = 0
        consecutive_empty_pages = 0
        cancelled_exc: TaskCancelled | None = None
        outer = self

        self._log_location_start(location_name, location_url)
        seed_page = self._fetch_spider_seed_page(location_url)
        pages_to_scrape = self._resolve_page_limit(
            self.get_total_pages(seed_page) if seed_page else None,
            max_pages,
        )
        self._log_location_plan(location_name, pages_to_scrape)

        seed_reused = False
        if seed_page is not None:
            seed_listings = self.extract_listings_from_page(
                seed_page,
                city=city,
                district=district,
                page_url=location_url,
            )
            if seed_listings or pages_to_scrape == 1:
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
                )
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
                            headers=TR_ACCEPT_LANGUAGE_HEADERS,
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

                async def start_requests(self):
                    sid = self._session_manager.default_session_id
                    for url in self.start_urls:
                        yield Request(url, sid=sid, callback=self.parse)

                async def is_blocked(self, response):
                    return await super().is_blocked(response) or is_challenge_page(
                        response.body
                    )

                async def retry_blocked_request(self, request, response):
                    if is_bot_block_response(response):
                        if switch_to_stealth(request, listing_results):
                            task_log.line(
                                f"Engellendi, stealth ile tekrar deneniyor: {request.url}",
                                level="warning",
                            )
                    else:
                        task_log.line(
                            f"Geçici sunucu hatası (HTTP {response_http_status(response)}), tekrar deneniyor: {request.url}",
                            level="warning",
                        )
                    return request

                async def on_error(self, request, error):
                    nonlocal cancelled_exc
                    if isinstance(error, TaskCancelled):
                        cancelled_exc = error
                        self.pause()
                        return
                    spider_errors.append(
                        {
                            "url": getattr(request, "url", ""),
                            "sid": getattr(request, "sid", ""),
                            "error": f"{type(error).__name__}: {error}",
                        }
                    )
                    task_log.line(
                        f"{outer.scraping_method} request error: {request.url} -> {type(error).__name__}: {error}",
                        level="warning",
                    )

                async def parse(self, response: Response):
                    if False:
                        yield None
                    status = response_http_status(response)
                    if status >= 400:
                        spider_errors.append(
                            {
                                "url": getattr(response, "url", ""),
                                "error": f"HTTP {status}",
                            }
                        )
                        task_log.line(
                            f"{outer.scraping_method} blocked: {response.url} -> HTTP {status}",
                            level="warning",
                        )
                        return

                    current_page = outer._get_page_number(response.url)
                    visited_pages.add(current_page)
                    if current_page in processed_pages:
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

                    page_listings = outer.extract_listings_from_page(
                        response,
                        city=city,
                        district=district,
                        page_url=response.url,
                    )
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
                    )
                    nonlocal location_count, consecutive_empty_pages
                    processed_pages.add(current_page)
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
                            self.pause()
                    else:
                        consecutive_empty_pages = 0

            spider_result = HepsiemlakSpider().start()
            if cancelled_exc is not None:
                raise cancelled_exc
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
        return method_items

    def _scrape_location(
        self,
        location_name: str,
        location_url: str,
        max_pages: int | None,
        city: str | None = None,
        district: str | None = None,
        progress_callback=None,
    ) -> list[dict[str, Any]]:
        return self._scrape_location_with_spider(
            location_name=location_name,
            location_url=location_url,
            max_pages=max_pages,
            city=city,
            district=district,
            progress_callback=progress_callback,
        )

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

        all_results: dict[str, Any] = {}
        all_listings: list[dict[str, Any]] = []
        total_cities = len(self.selected_cities)

        for city_idx, city in enumerate(self.selected_cities, 1):
            city_callback = self._make_city_progress_callback(
                progress_callback, city_idx, total_cities, city
            )

            if self.selected_districts and city in self.selected_districts:
                district_results: dict[str, list[dict[str, Any]]] = {}
                districts = self.selected_districts[city]
                for district_idx, district in enumerate(districts, 1):
                    district_listings = self._scrape_location(
                        location_name=f"{district} ({district_idx}/{len(districts)})",
                        location_url=self._get_district_url(district),
                        max_pages=max_pages,
                        city=city,
                        district=district,
                        progress_callback=city_callback,
                    )
                    if district_listings:
                        district_results[district] = district_listings
                        all_listings.extend(district_listings)
                    if district_idx < len(districts):
                        time.sleep(random.SystemRandom().uniform(1, 3))
                if district_results:
                    all_results[city] = district_results
            else:
                city_listings = self._scrape_location(
                    location_name=city,
                    location_url=self._get_city_url(city),
                    max_pages=max_pages,
                    city=city,
                    progress_callback=city_callback,
                )
                if city_listings:
                    all_results[city] = city_listings
                    all_listings.extend(city_listings)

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
