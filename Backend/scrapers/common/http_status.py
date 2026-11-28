from typing import Any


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


def is_challenge_page(body: str | bytes) -> bool:
    if isinstance(body, bytes):
        body = body.decode("utf-8", errors="ignore")
    lowered = body.lower()
    return any(marker in lowered for marker in _CHALLENGE_MARKERS)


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
):
    """Önce nazik FetcherSession; engel/hata varsa tek seferlik StealthySession."""
    # Tarayıcı bağımlılıkları yalnızca gerektiğinde yüklensin diye geç import edilir.
    from scrapling.fetchers import FetcherSession, StealthySession

    try:
        with FetcherSession(
            stealthy_headers=True,
            follow_redirects=True,
            timeout=timeout_s,
            retries=retries,
            retry_delay=retry_delay,
        ) as session:
            response = session.get(url)
        if not is_failed_http_response(response) and not is_challenge_page(
            response.body
        ):
            return response
    except Exception:  # nosec
        pass

    fetch_kwargs: dict[str, Any] = {"timeout": stealth_timeout_ms}
    if wait_selector:
        fetch_kwargs["wait_selector"] = wait_selector
    with StealthySession(
        headless=headless,
        solve_cloudflare=True,
        google_search=False,
        timeout=stealth_timeout_ms,
        network_idle=True,
        disable_resources=True,
    ) as session:
        return session.fetch(url, **fetch_kwargs)
