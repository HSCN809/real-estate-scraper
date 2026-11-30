from collections.abc import Mapping
from dataclasses import dataclass, field
import logging
from typing import Any

logger = logging.getLogger(__name__)


@dataclass
class ScraperSessionState:
    """Tarama boyunca sticky stealth durumunu ve çerezleri taşır."""

    prefer_stealth: bool = False
    cookies: dict[str, str] = field(default_factory=dict)

    def mark_stealth(self) -> None:
        self.prefer_stealth = True

    def update_cookies(self, response: object) -> None:
        raw = getattr(response, "cookies", None)
        if not raw:
            return
        if isinstance(raw, Mapping):
            for key, val in raw.items():
                if key and val is not None:
                    self.cookies[str(key)] = str(val)
            return
        try:
            for item in raw:
                if isinstance(item, tuple) and len(item) >= 2:
                    self.cookies[str(item[0])] = str(item[1])
                elif hasattr(item, "name") and hasattr(item, "value"):
                    self.cookies[str(item.name)] = str(item.value)
        except TypeError:
            pass

    def build_headers(self) -> dict[str, str]:
        headers = dict(TR_ACCEPT_LANGUAGE_HEADERS)
        if self.cookies:
            headers["Cookie"] = "; ".join(
                f"{name}={value}" for name, value in self.cookies.items()
            )
        return headers


def response_http_status(response: object, default: int = 200) -> int:
    for attr in ("status", "status_code"):
        value = getattr(response, attr, None)
        if isinstance(value, int):
            return value
    return default


def is_failed_http_response(response: object) -> bool:
    status = response_http_status(response)
    body = getattr(response, "body", b"")
    return status >= 400 or not body or len(body) <= 100


# Düz "challenge-platform" normal Cloudflare sayfalarında da beacon olarak geçtiği için aranmaz.
_CHALLENGE_MARKERS = (
    "just a moment...",
    "attention required! | cloudflare",
    "_cf_chl_opt",
    "cf-chl-",
    "cf-browser-verification",
)
_BOT_BLOCK_STATUS_CODES = frozenset({401, 403, 407, 429, 444})
TR_ACCEPT_LANGUAGE_HEADERS = {"Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7"}


def is_challenge_page(body: str | bytes) -> bool:
    if isinstance(body, bytes):
        body = body.decode("utf-8", errors="ignore")
    lowered = body.lower()
    return any(marker in lowered for marker in _CHALLENGE_MARKERS)


def is_bot_block_response(response: object) -> bool:
    """HTTP 5xx sunucu hatalarını bot/Cloudflare engelinden ayır."""
    if response_http_status(response) in _BOT_BLOCK_STATUS_CODES:
        return True
    return is_challenge_page(getattr(response, "body", b""))


def switch_to_stealth(request: Any, wait_selector: str | None = None) -> bool:
    """Engellenen isteği stealth oturumuna taşır; zaten stealth ise dokunmaz."""
    if request.sid == "stealth":
        return False
    request.sid = "stealth"
    if wait_selector:
        request._session_kwargs["wait_selector"] = wait_selector
    return True


def fetch_with_stealth_fallback(
    url: str,
    *,
    headless: bool = True,
    wait_selector: str | None = None,
    timeout_s: int = 30,
    retries: int = 3,
    retry_delay: int = 1,
    stealth_timeout_ms: int = 60000,
    session_state: ScraperSessionState | None = None,
):
    """Önce nazik FetcherSession; engel/hata varsa veya sticky stealth aktifse StealthySession."""
    # Tarayıcı bağımlılıkları yalnızca gerektiğinde yüklensin diye geç import edilir.
    from scrapling.fetchers import FetcherSession, StealthySession

    if not (session_state and session_state.prefer_stealth):
        headers = (
            session_state.build_headers()
            if session_state
            else dict(TR_ACCEPT_LANGUAGE_HEADERS)
        )
        try:
            with FetcherSession(
                stealthy_headers=True,
                headers=headers,
                follow_redirects=True,
                timeout=timeout_s,
                retries=retries,
                retry_delay=retry_delay,
            ) as session:
                response = session.get(url)
            if not is_failed_http_response(response) and not is_challenge_page(
                response.body
            ):
                if session_state:
                    session_state.update_cookies(response)
                return response
            if session_state and is_bot_block_response(response):
                session_state.mark_stealth()
        except Exception:  # nosec
            if session_state:
                session_state.mark_stealth()

    fetch_kwargs: dict[str, Any] = {"timeout": stealth_timeout_ms}
    if wait_selector:
        fetch_kwargs["wait_selector"] = wait_selector
    with StealthySession(
        headless=headless,
        solve_cloudflare=True,
        google_search=False,
        locale="tr-TR",
        timezone_id="Europe/Istanbul",
        timeout=stealth_timeout_ms,
        network_idle=False,
        disable_resources=False,
    ) as session:
        response = session.fetch(url, **fetch_kwargs)
        if session_state and response is not None:
            session_state.mark_stealth()
            session_state.update_cookies(response)
        return response


def record_failed_page(
    *,
    url: str,
    page_number: int | None,
    city: str | None,
    district: str | None = None,
    error: str = "",
    max_pages: int = 1,
    listing_type: str = "",
    category: str = "",
    subtype_path: str | None = None,
    db: Any = None,
    scrape_session_id: int | None = None,
) -> None:
    """Başarısız sayfayı bellek içi takipçiye ve varsa DB'ye kaydet."""
    from core.failed_pages_tracker import FailedPageInfo, failed_pages_tracker

    failed_pages_tracker.add_failed_page(
        FailedPageInfo(
            url=url,
            page_number=page_number or 1,
            city=city or "",
            district=district,
            error=error,
            max_pages=max_pages,
            listing_type=listing_type,
            category=category,
            subtype_path=subtype_path,
        )
    )
    if db is not None and scrape_session_id is not None:
        try:
            from database import crud

            crud.create_failed_page(
                db,
                scrape_session_id=scrape_session_id,
                url=url,
                page_number=page_number,
                city=city,
                district=district,
                error_message=error,
            )
            db.commit()
        except Exception as exc:
            logger.warning("Başarısız sayfa DB kaydı başarısız (%s): %s", url, exc)
            try:
                db.rollback()
            except Exception:  # nosec
                pass
