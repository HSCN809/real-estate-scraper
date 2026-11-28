"""Spider'ın engel -> stealth yeniden deneme davranışı (ağ yok)."""

import importlib
import os
import sys
from types import SimpleNamespace

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from scrapers.common.http_status import is_challenge_page, switch_to_stealth


@pytest.mark.parametrize(
    "body",
    [
        "<html><title>Just a moment...</title></html>",
        b"<title>Attention Required! | Cloudflare</title>",
        "<script>window._cf_chl_opt = {};</script>",
    ],
)
def test_challenge_pages_detected(body):
    assert is_challenge_page(body)


@pytest.mark.parametrize(
    "body",
    [
        "<html><body><div class='listing'>ilan</div></body></html>",
        # Normal Cloudflare sayfalarındaki beacon challenge sayılmamalı.
        "<script src='/cdn-cgi/challenge-platform/scripts/jsd/main.js'></script>",
        b"",
    ],
)
def test_normal_pages_not_challenge(body):
    assert not is_challenge_page(body)


def _fake_request(sid, **kwargs):
    return SimpleNamespace(sid=sid, _session_kwargs=dict(kwargs))


def test_blocked_request_switches_to_stealth_with_wait_selector():
    request = _fake_request("default")
    assert switch_to_stealth(request, "div.listing")
    assert request.sid == "stealth"
    assert request._session_kwargs == {"wait_selector": "div.listing"}


def test_already_stealth_request_unchanged():
    request = _fake_request("stealth", wait_selector="x")
    assert not switch_to_stealth(request, "div.listing")
    assert request._session_kwargs == {"wait_selector": "x"}


def test_stealth_switch_survives_engine_copy():
    # Engine yeniden denemede request.copy() kullanır; sid ve kwargs korunmalı.
    pytest.importorskip("playwright")
    from scrapling.spiders import Request

    request = Request("https://example.invalid/p2", sid="default")
    switch_to_stealth(request, "div.listing")
    copied = request.copy()
    assert copied.sid == "stealth"
    assert copied._session_kwargs["wait_selector"] == "div.listing"


@pytest.mark.parametrize("platform", ["emlakjet", "hepsiemlak"])
def test_fetcher_config_is_polite(platform):
    # Scraper modülleri Scrapling tarayıcı bağımlılıklarını import eder.
    pytest.importorskip("playwright")
    module = importlib.import_module(f"scrapers.{platform}.scrapling_scraper")
    config = module.SPIDER_SESSION_CONFIG
    assert config["fetcher"]["concurrent_requests"] == 2
    assert config["fetcher"]["download_delay"] == 1.0
    assert set(config) == {"fetcher", "stealth"}
