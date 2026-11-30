from scrapers.common.http_status import (
    ScraperSessionState,
    is_bot_block_response,
    is_failed_http_response,
    response_http_status,
)


class _Resp:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


def test_prefers_status_code_when_status_missing():
    assert response_http_status(_Resp(status_code=403)) == 403


def test_403_html_is_failed_even_if_body_is_long():
    assert is_failed_http_response(_Resp(status=403, body=b"x" * 500))


def test_200_with_tiny_body_is_failed():
    assert is_failed_http_response(_Resp(status=200, body=b"no"))


def test_bot_block_response_separates_cf_from_plain_5xx():
    assert is_bot_block_response(_Resp(status=403, body=b"Forbidden"))
    assert is_bot_block_response(_Resp(status=429, body=b"Rate limited"))
    assert is_bot_block_response(_Resp(status=503, body=b"<title>Just a moment...</title>"))
    assert not is_bot_block_response(_Resp(status=502, body=b"Bad Gateway"))
    assert not is_bot_block_response(_Resp(status=503, body=b"Service Unavailable"))
    assert not is_bot_block_response(_Resp(status=504, body=b"Gateway Timeout"))


def test_session_state_tracks_sticky_stealth_and_cookies():
    state = ScraperSessionState()
    assert not state.prefer_stealth
    assert "Cookie" not in state.build_headers()

    state.update_cookies(_Resp(cookies={"cf_clearance": "abc123", "__cf_bm": "xyz"}))
    headers = state.build_headers()
    assert "cf_clearance=abc123" in headers["Cookie"]
    assert "__cf_bm=xyz" in headers["Cookie"]
    assert "tr-TR" in headers["Accept-Language"]

    state.mark_stealth()
    assert state.prefer_stealth
