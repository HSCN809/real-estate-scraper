"""JSON, CSV ve Excel formatları için veri dışa aktarma araçları"""

from datetime import date, datetime, time
from decimal import Decimal
import json
import os
from typing import Any, BinaryIO

from openpyxl import Workbook

from .logger import get_logger
from .timezone import now_istanbul

logger = get_logger(__name__)


def _normalize_cell(value: Any) -> Any:
    """openpyxl hücre uyumluluğu için değerleri normalize eder."""
    if value is None or isinstance(value, (bool, int, float, str, Decimal)):
        return value
    if isinstance(value, (datetime, date, time)):
        if getattr(value, "tzinfo", None) is not None:
            return value.isoformat()
        return value
    if isinstance(value, (dict, list, tuple)):
        return json.dumps(value, ensure_ascii=False, default=str)
    return str(value)


def write_excel_rows(
    rows: list[dict[str, Any]],
    target: str | os.PathLike[str] | BinaryIO,
    sheet_name: str = "Sheet1",
) -> None:
    """Satır listesini openpyxl write_only çalışma kitabına yazar."""
    wb = Workbook(write_only=True)
    ws = wb.create_sheet(title=sheet_name)

    if rows:
        columns: list[str] = []
        seen: set[str] = set()
        for row in rows:
            for key in row:
                if key not in seen:
                    seen.add(key)
                    columns.append(key)

        ws.append(columns)
        for row in rows:
            ws.append([_normalize_cell(row.get(col)) for col in columns])

    wb.save(target)
    wb.close()


class DataExporter:
    """Kazınan verileri çeşitli formatlara (JSON, CSV, Excel) dışa aktarır."""

    def __init__(
        self,
        output_dir: str = "outputs",
        listing_type: str | None = None,  # satilik/kiralik
        category: str | None = None,  # konut/arsa/isyeri vb.
        subtype: str | None = None,  # daire/villa vb.
    ):
        """Hiyerarşik klasör yapısıyla dışa aktarıcıyı başlatır."""
        self.base_output_dir = output_dir
        self.listing_type = listing_type
        self.category = category
        self.subtype = subtype

        # Hiyerarşik yol oluştur: base/listing_type/category/subtype
        path_parts = [output_dir]
        if listing_type:
            path_parts.append(listing_type)
        if category:
            path_parts.append(category)
        if subtype:
            path_parts.append(subtype)

        self.output_dir = os.path.join(*path_parts)

    def _ensure_output_dir(self):
        """Çıktı dizini yoksa oluşturur"""
        if not os.path.exists(self.output_dir):
            os.makedirs(self.output_dir, exist_ok=True)
            logger.info(f"Created output directory: {self.output_dir}")

    def _generate_filename(
        self,
        prefix: str,
        extension: str,
        timestamp: bool = True,
        subfolder: str | None = None,
    ) -> str:
        """İsteğe bağlı zaman damgası ile dosya adı üretir ve tam yolunu döndürür."""
        self._ensure_output_dir()
        if timestamp:
            ts = now_istanbul().strftime("%Y%m%d_%H%M%S")
            filename = f"{prefix}_{ts}.{extension}"
        else:
            filename = f"{prefix}.{extension}"

        if subfolder:
            folder = os.path.join(self.output_dir, subfolder)
            if not os.path.exists(folder):
                os.makedirs(folder, exist_ok=True)
            return os.path.join(folder, filename)

        return os.path.join(self.output_dir, filename)

    def save_excel(
        self,
        data: list[dict[str, Any]],
        prefix: str = "data",
        timestamp: bool = True,
        subfolder: str | None = None,
        sheet_name: str = "Data",
    ) -> str:
        """Verileri Excel dosyasına kaydeder ve dosya yolunu döndürür."""
        if not data:
            logger.warning("No data to save to Excel")
            return ""

        filepath = self._generate_filename(prefix, "xlsx", timestamp, subfolder)

        try:
            write_excel_rows(data, filepath, sheet_name=sheet_name)

            logger.info(f"✅ Excel saved: {filepath} ({len(data)} records)")
            return filepath

        except Exception as e:
            logger.error(f"Failed to save Excel: {e}")
            raise

    def save_by_city(
        self,
        data: dict[str, list[dict[str, Any]]],
        prefix: str = "data",
        format: str = "excel",
        city_district_map: dict[str, list[str]] | None = None,  # Şehir -> İlçeler mapping
    ) -> dict[str, str]:
        """Şehre göre gruplandırılmış verileri hiyerarşik klasör yapısında ayrı dosyalara kaydeder."""
        results = {}

        for city, listings in data.items():
            if not listings:
                continue

            # Şehir klasörü oluştur
            city_slug = (
                city.lower()
                .replace(" ", "_")
                .replace("ı", "i")
                .replace("ğ", "g")
                .replace("ü", "u")
                .replace("ş", "s")
                .replace("ö", "o")
                .replace("ç", "c")
            )

            # İlçe bilgisi var mı kontrol et
            if city_district_map and city in city_district_map:
                districts = city_district_map[city]
                # Eğer ilçe varsa, her ilçe için ayrı klasör
                # Ama listings içindeki ilanların hangi ilçeye ait olduğunu bilmiyoruz
                # Bu yüzden tek dosyaya kaydedip şehir klasörüne koyalım
                subfolder = city_slug
                city_prefix = f"{prefix}_{city_slug}_{'_'.join([d.lower().replace(' ', '_') for d in districts[:3]])}"  # İlk 3 ilçeyi prefix'e ekle
            else:
                # İlçe yoksa sadece şehir klasörü
                subfolder = city_slug
                city_prefix = f"{prefix}_{city_slug}"

            try:
                # Excel'i şehir klasörüne kaydet
                results[city] = self.save_excel(
                    listings, city_prefix, True, subfolder=subfolder
                )
            except Exception as e:
                logger.error(f"Failed to save data for {city}: {e}")

        return results


# Varsayılan dışa aktarıcı örneğini oluştur
default_exporter = DataExporter()


def save_excel(data: list[dict], prefix: str = "data", **kwargs) -> str:
    """Excel kaydetmek için kısayol fonksiyonu"""
    return default_exporter.save_excel(data, prefix, **kwargs)
