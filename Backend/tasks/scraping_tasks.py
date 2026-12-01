"""Celery kazima gorevleri - ayri worker konteynerinde calisir."""

from celery import current_task
from celery.exceptions import SoftTimeLimitExceeded
from celery_app import celery_app
from core.task_status import (
    TASK_STATUS_RUNNING,
    TaskCancelled,
    TaskStatusStore,
    is_final_task_status,
)
from utils.logger import get_logger

logger = get_logger("celery.scraping")


class TaskProgressManager:
    """Redis üzerinden görev ilerleme güncellemelerini yönetir"""

    def __init__(self, task_id: str):
        self.task_id = task_id
        self.store = TaskStatusStore()

    def update(
        self,
        message: str | None = None,
        progress: int | None = None,
        current: int | None = None,
        total: int | None = None,
        details: str | None = None,
        status: str = TASK_STATUS_RUNNING,
        error: str | None = None,
        platform: str | None = None,
        unit: str | None = None,
        log_message: str | None = None,
        log_level: str = "info",
        check_cancel: bool = False,
    ):
        data = self.store.update(
            self.task_id,
            status=status,
            message=message,
            progress=progress,
            current=current,
            total=total,
            details=details,
            error=error,
            platform=platform,
            unit=unit,
            log_message=log_message,
            log_level=log_level,
            check_cancel=check_cancel,
        )

        current_task.update_state(
            state="PROGRESS",
            meta={
                "message": data["message"],
                "progress": data["progress"],
                "current": data["current"],
                "total": data["total"],
            },
        )

    def complete(self, message: str = "Tamamlandı", success: bool = True):
        """Görevi tamamlanmış olarak işaretle."""
        if success:
            self.store.mark_completed(self.task_id, message=message)
        else:
            self.fail(message)

    def fail(self, error: str):
        """Görevi başarısız olarak işaretle."""
        self.store.mark_failed(
            self.task_id,
            message="Tarama başarısız oldu.",
            error=error,
            details=error,
        )

    def raise_if_cancelled(self) -> None:
        if self.store.is_cancel_requested(self.task_id):
            raise TaskCancelled("Tarama iptal edildi")

    def is_final(self) -> bool:
        task = self.store.get_task(self.task_id)
        return task is not None and is_final_task_status(task.get("status"))

    def log(self, message: str, level: str = "info") -> None:
        self.store.append_log(self.task_id, message, level)


def _listing_count(scraper) -> int:
    if scraper is None:
        return 0
    count = getattr(scraper, "total_scraped_count", 0) or 0
    if count:
        return int(count)
    listings = getattr(scraper, "all_listings", None)
    if listings is not None:
        return len(listings)
    return 0


def _infer_unit(message: str | None, unit: str | None) -> str | None:
    if unit:
        return unit
    compact = (message or "").casefold()
    if "sayfa" in compact:
        return "sayfa"
    if "ilçe" in compact or "ilce" in compact:
        return "ilçe"
    if "şehir" in compact or "sehir" in compact or " il " in f" {compact} ":
        return "şehir"
    return None


def _make_progress_callback(progress_manager: TaskProgressManager):
    def progress_callback(
        message, current=None, total=None, progress=None, details=None, unit=None
    ):
        progress_manager.update(
            message=message,
            current=current,
            total=total,
            progress=progress,
            details=details,
            unit=_infer_unit(message, unit),
            log_message=str(message) if message else None,
            log_level="info",
            check_cancel=True,
        )

    return progress_callback


@celery_app.task(bind=True, name="scrape_hepsiemlak")
def scrape_hepsiemlak_task(
    self,
    listing_type: str,
    category: str,
    subtype_path: str | None,
    cities: list[str],
    districts: dict[str, list[str]] | None,
    max_pages: int = 50,
    resume: bool = True,
):
    """Celery worker'da calisan HepsiEmlak kazima gorevi."""
    task_id = self.request.id
    progress_manager = TaskProgressManager(task_id)

    # Broker yeniden teslimi bitmiş görevi baştan çalıştırmasın
    if progress_manager.is_final():
        logger.warning(f"[Task {task_id}] Görev zaten sonlanmış, yeniden teslim atlandı")
        return {"status": "skipped", "task_id": task_id}

    logger.info(
        f"[Task {task_id}] Starting HepsiEmlak scrape: {listing_type}/{category}, "
        f"cities={cities}"
    )
    progress_manager.update(
        message="HepsiEmlak taraması başlatılıyor...",
        progress=0,
        status=TASK_STATUS_RUNNING,
        platform="hepsiemlak",
    )

    # Dongusel import'lari onlemek ve dogru baslatmayi saglamak icin burada import et
    from core.failed_pages_tracker import failed_pages_tracker
    from core.scrape_checkpoint import ScrapeCheckpointStore
    from database import crud
    from database.connection import get_db_session

    db = None
    scrape_session = None
    scraper = None

    try:
        db = get_db_session()

        # Basarisiz sayfa takipcisini sifirla
        failed_pages_tracker.reset()

        checkpoint_store = ScrapeCheckpointStore(
            platform="hepsiemlak",
            listing_type=listing_type,
            category=category,
            subtype_path=subtype_path,
            cities=cities,
            districts=districts,
        )
        if not resume:
            checkpoint_store.clear()

        # subtype_path'tan alt_kategori çıkar
        alt_kategori = None
        if subtype_path:
            parts = subtype_path.strip("/").split("/")
            if len(parts) >= 2:
                alt_kategori = parts[-1].replace("-", "_")

        # Veritabaninda kazima oturumu olustur
        scrape_session = crud.create_scrape_session(
            db,
            platform="hepsiemlak",
            kategori=category,
            ilan_tipi=listing_type,
            alt_kategori=alt_kategori,
            target_cities=cities,
            target_districts=districts,
        )
        db.commit()
        logger.info(f"[Task {task_id}] ScrapeSession created: ID={scrape_session.id}")

        progress_callback = _make_progress_callback(progress_manager)

        # Kaziyiciyi olustur
        from scrapers.hepsiemlak.scrapling_scraper import HepsiemlakScraplingScraper

        scraper = HepsiemlakScraplingScraper(
            listing_type=listing_type,
            category=category,
            subtype_path=subtype_path,
            selected_cities=cities,
            selected_districts=districts,
            headless=True,
        )

        # Veritabanı oturumunu ve checkpoint'i ayarla
        scraper.db = db
        scraper.scrape_session_id = scrape_session.id
        scraper.checkpoint_store = checkpoint_store

        logger.info(f"[Task {task_id}] Starting scraping API call")

        from utils.logger import reset_task_ui_log_sink, set_task_ui_log_sink

        sink_token = set_task_ui_log_sink(progress_manager.log)
        try:
            scraper.start_scraping_api(
                max_pages=max_pages,
                progress_callback=progress_callback,
            )
        finally:
            reset_task_ui_log_sink(sink_token)

        incomplete = getattr(scraper, "incomplete_locations", None) or []
        if not incomplete:
            checkpoint_store.clear()
        _final_status = "completed"
        total_listings = _listing_count(scraper)

        message = f"Tarama tamamlandı! {total_listings} ilan bulundu."
        if incomplete:
            logger.warning(
                f"[Task {task_id}] {len(incomplete)} konum eksik: "
                f"{', '.join(incomplete[:10])}"
            )
            message += (
                f" {len(incomplete)} konum eksik; "
                "'Kaldığı Yerden' ile tamamlanabilir."
            )
        progress_manager.complete(message=message)

        return {
            "status": "completed",
            "task_id": task_id,
            "total_listings": total_listings,
            "new_listings": getattr(scraper, "new_listings_count", 0),
            "duplicates": getattr(scraper, "duplicate_count", 0),
        }

    except TaskCancelled:
        logger.info(f"[Task {task_id}] Task cancelled by user")
        _final_status = "cancelled"
        _error_msg = "İptal edildi"
        return {"status": "cancelled", "task_id": task_id}

    except SoftTimeLimitExceeded:
        logger.error(f"[Task {task_id}] Task exceeded time limit")
        progress_manager.fail("Zaman limiti aşıldı, tamamlanan lokasyonlar kaydedildi.")
        _final_status = "failed"
        _error_msg = "Zaman limiti aşıldı (kısmi ilerleme kaydedildi)"
        raise

    except Exception as e:
        logger.exception("[Task %s] Task failed with error", task_id)
        progress_manager.fail(str(e))
        _final_status = "failed"
        _error_msg = str(e)
        raise

    finally:
        # Her durumda (SIGTERM dahil) session'ı kapat ve kaydet
        try:
            if scrape_session and db:
                total_listings = _listing_count(scraper)
                new_listings = (
                    getattr(scraper, "new_listings_count", 0) if scraper else 0
                )
                duplicate_listings = (
                    getattr(scraper, "duplicate_count", 0) if scraper else 0
                )
                failed_pages_count = max(
                    scraper.metrics.get("failed_requests", 0) if scraper else 0,
                    failed_pages_tracker.get_failed_count(),
                )

                crud.update_scrape_session(
                    db,
                    scrape_session.id,
                    total_listings=total_listings,
                    new_listings=new_listings,
                    duplicate_listings=duplicate_listings,
                    successful_pages=scraper.metrics.get("total_pages", 0)
                    if scraper
                    else 0,
                    failed_pages_count=failed_pages_count,
                )
                status = locals().get("_final_status", "failed")
                error_msg = locals().get("_error_msg", None)
                crud.complete_scrape_session(
                    db, scrape_session.id, status=status, error_message=error_msg
                )
                db.commit()
                logger.info(
                    f"[Task {task_id}] Finally: session closed (status={status}, total={total_listings})"
                )
        except Exception as save_err:
            logger.error(f"[Task {task_id}] Finally save failed: {save_err}")
            try:
                db.rollback()
            except Exception:  # nosec
                pass
        finally:
            if db:
                db.close()


@celery_app.task(bind=True, name="scrape_emlakjet")
def scrape_emlakjet_task(
    self,
    listing_type: str,
    category: str,
    subtype_path: str | None,
    cities: list[str],
    districts: dict[str, list[str]] | None,
    max_listings: int = 0,
    max_pages: int | None = None,
    resume: bool = True,
):
    """Celery worker'da calisan EmlakJet kazima gorevi."""
    task_id = self.request.id
    progress_manager = TaskProgressManager(task_id)

    # Broker yeniden teslimi bitmiş görevi baştan çalıştırmasın
    if progress_manager.is_final():
        logger.warning(f"[Task {task_id}] Görev zaten sonlanmış, yeniden teslim atlandı")
        return {"status": "skipped", "task_id": task_id}

    logger.info(f"[Task {task_id}] Starting EmlakJet scrape: {listing_type}/{category}")
    progress_manager.update(
        message="EmlakJet taraması başlatılıyor...",
        progress=0,
        status=TASK_STATUS_RUNNING,
        platform="emlakjet",
    )

    from core.failed_pages_tracker import failed_pages_tracker
    from core.scrape_checkpoint import ScrapeCheckpointStore
    from database import crud
    from database.connection import get_db_session

    db = None
    scrape_session = None
    scraper = None

    try:
        db = get_db_session()
        failed_pages_tracker.reset()

        checkpoint_store = ScrapeCheckpointStore(
            platform="emlakjet",
            listing_type=listing_type,
            category=category,
            subtype_path=subtype_path,
            cities=cities,
            districts=districts,
        )
        if not resume:
            checkpoint_store.clear()

        # subtype_path'tan alt_kategori çıkar
        from scrapers.emlakjet.subtype_fetcher import extract_subtype_id

        alt_kategori = (extract_subtype_id(subtype_path) or None) if subtype_path else None

        # Veritabaninda kazima oturumu olustur
        scrape_session = crud.create_scrape_session(
            db,
            platform="emlakjet",
            kategori=category,
            ilan_tipi=listing_type,
            alt_kategori=alt_kategori,
            target_cities=cities,
            target_districts=districts,
        )
        db.commit()
        logger.info(f"[Task {task_id}] ScrapeSession created: ID={scrape_session.id}")

        progress_callback = _make_progress_callback(progress_manager)

        from scrapers.emlakjet.scrapling_scraper import EmlakJetScraplingScraper

        scraper = EmlakJetScraplingScraper(
            listing_type=listing_type,
            category=category,
            subtype_path=subtype_path,
            selected_cities=cities,
            selected_districts=districts,
            headless=True,
        )

        # Veritabanı oturumunu ve checkpoint'i kazıyıcıya ayarla
        scraper.db = db
        scraper.scrape_session_id = scrape_session.id
        scraper.checkpoint_store = checkpoint_store

        from utils.logger import reset_task_ui_log_sink, set_task_ui_log_sink

        sink_token = set_task_ui_log_sink(progress_manager.log)
        try:
            scraper.start_scraping_api(
                cities=cities,
                districts=districts,
                max_listings=max_listings,
                max_pages=max_pages,
                progress_callback=progress_callback,
            )
        finally:
            reset_task_ui_log_sink(sink_token)

        incomplete = getattr(scraper, "incomplete_locations", None) or []
        if not incomplete:
            checkpoint_store.clear()
        _final_status = "completed"

        total_listings = _listing_count(scraper)
        logger.info(
            f"[Task {task_id}] Scraping completed: {total_listings} listings collected"
        )
        message = f"EmlakJet taraması tamamlandı! {total_listings} ilan bulundu."
        if incomplete:
            logger.warning(
                f"[Task {task_id}] {len(incomplete)} konum eksik: "
                f"{', '.join(incomplete[:10])}"
            )
            message += (
                f" {len(incomplete)} konum eksik; "
                "'Kaldığı Yerden' ile tamamlanabilir."
            )
        progress_manager.complete(message=message)

        return {
            "status": "completed",
            "task_id": task_id,
            "total_listings": total_listings,
        }

    except TaskCancelled:
        logger.info(f"[Task {task_id}] Task cancelled by user")
        _final_status = "cancelled"
        _error_msg = "İptal edildi"
        return {"status": "cancelled", "task_id": task_id}

    except SoftTimeLimitExceeded:
        logger.error(f"[Task {task_id}] Task exceeded time limit")
        progress_manager.fail("Zaman limiti aşıldı, tamamlanan lokasyonlar kaydedildi.")
        _final_status = "failed"
        _error_msg = "Zaman limiti aşıldı (kısmi ilerleme kaydedildi)"
        raise

    except Exception as e:
        logger.exception("[Task %s] Task failed", task_id)
        progress_manager.fail(str(e))
        _final_status = "failed"
        _error_msg = str(e)
        raise

    finally:
        # Her durumda (SIGTERM dahil) session'ı kapat
        # Listing'ler zaten sayfa bazlı kaydedildi, tekrar kaydetmeye gerek yok
        try:
            if scrape_session and db:
                total_listings = _listing_count(scraper)
                failed_pages_count = max(
                    scraper.metrics.get("failed_requests", 0) if scraper else 0,
                    failed_pages_tracker.get_failed_count(),
                )

                crud.update_scrape_session(
                    db,
                    scrape_session.id,
                    total_listings=total_listings,
                    new_listings=getattr(scraper, "new_listings_count", 0)
                    if scraper
                    else 0,
                    duplicate_listings=getattr(scraper, "duplicate_count", 0)
                    if scraper
                    else 0,
                    successful_pages=scraper.metrics.get("total_pages", 0)
                    if scraper
                    else 0,
                    failed_pages_count=failed_pages_count,
                )
                status = locals().get("_final_status", "failed")
                error_msg = locals().get("_error_msg", None)
                crud.complete_scrape_session(
                    db, scrape_session.id, status=status, error_message=error_msg
                )
                db.commit()
                logger.info(
                    f"[Task {task_id}] Finally: session closed (status={status}, total={total_listings})"
                )
        except Exception as save_err:
            logger.error(f"[Task {task_id}] Finally save failed: {save_err}")
            try:
                db.rollback()
            except Exception:  # nosec
                pass
        finally:
            if db:
                db.close()
