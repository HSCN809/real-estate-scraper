"""Tests for database URL normalization, SQLite FK pragma, Alembic, and psycopg v3."""

import os

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from database.connection import enable_sqlite_foreign_keys, normalize_database_url


def test_normalize_database_url_converts_legacy_and_bare_postgres_urls():
    assert (
        normalize_database_url("postgresql://user:pass@host:5432/db")
        == "postgresql+psycopg://user:pass@host:5432/db"
    )
    assert (
        normalize_database_url("postgres://user:pass@host:5432/db")
        == "postgresql+psycopg://user:pass@host:5432/db"
    )
    assert (
        normalize_database_url("postgresql+psycopg2://user:pass@host:5432/db")
        == "postgresql+psycopg://user:pass@host:5432/db"
    )
    assert (
        normalize_database_url("postgresql+psycopg://user:pass@host:5432/db")
        == "postgresql+psycopg://user:pass@host:5432/db"
    )
    assert normalize_database_url("sqlite:///./real_estate.db") == "sqlite:///./real_estate.db"


def test_sqlalchemy_creates_psycopg3_engine():
    engine = create_engine("postgresql+psycopg://user:pass@localhost:5432/db")
    try:
        assert engine.dialect.name == "postgresql"
        assert engine.dialect.driver == "psycopg"
    finally:
        engine.dispose()


def test_sqlite_enables_foreign_keys_pragma():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False})
    enable_sqlite_foreign_keys(engine)
    try:
        with engine.connect() as conn:
            fk_enabled = conn.execute(text("PRAGMA foreign_keys")).scalar_one()
            assert fk_enabled == 1
    finally:
        engine.dispose()


def test_alembic_upgrade_downgrade_roundtrip(tmp_path):
    db_file = tmp_path / "alembic_test.db"
    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    cfg = Config(os.path.join(backend_dir, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(backend_dir, "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_file.as_posix()}")

    command.upgrade(cfg, "head")
    engine = create_engine(f"sqlite:///{db_file.as_posix()}")
    try:
        tables = set(inspect(engine).get_table_names())
        assert {
            "locations",
            "scrape_sessions",
            "listings",
            "price_history",
            "failed_pages",
            "users",
            "alembic_version",
        }.issubset(tables)
    finally:
        engine.dispose()

    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
