"""EmlakJet ilan parser'ı temel sınıfı"""

import os
import sys
from typing import Any

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", ".."))

from core.selectors import get_common_selectors, get_selectors


class BaseEmlakJetParser:
    """EmlakJet ilanları için temel parser"""

    PLATFORM = "emlakjet"

    def __init__(self, category: str):
        """Parser'ı başlat"""
        self.category = category
        self.selectors = get_selectors(self.PLATFORM, category)
        self.common_selectors = get_common_selectors(self.PLATFORM)

    def parse_category_details(self, quick_info: str, title: str) -> dict[str, Any]:
        """Kategori detaylarını parse et, alt sınıflarda override edilmeli"""
        return {}

    def get_csv_fields(self) -> list[str]:
        """Bu kategori için CSV alan adlarını getir"""
        return self.selectors.get(
            "csv_fields",
            [
                "baslik",
                "lokasyon",
                "fiyat",
                "ilan_url",
                "resim_url",
                "one_cikan",
                "yeni",
                "tarih",
            ],
        )
