"""api/schemas.py testleri."""

import os
import sys

import pytest
from pydantic import ValidationError

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from api.schemas import ScrapeRequest


def test_legacy_method_fields_are_ignored():
    request = ScrapeRequest(scraping_method="selenium", proxy_enabled=True)
    assert not hasattr(request, "scraping_method")
    assert not hasattr(request, "proxy_enabled")


def test_scrape_request_rejects_invalid_field_types():
    with pytest.raises(ValidationError):
        ScrapeRequest(max_pages="abc")
