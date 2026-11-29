"""initial schema baseline

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-11-29 18:40:00

"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "0001_initial_schema"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "locations",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("il", sa.String(length=100), nullable=False),
        sa.Column("ilce", sa.String(length=100), nullable=True),
        sa.Column("mahalle", sa.String(length=200), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("il", "ilce", "mahalle", name="uq_location"),
    )
    op.create_index("ix_locations_il", "locations", ["il"], unique=False)
    op.create_index("ix_locations_ilce", "locations", ["ilce"], unique=False)
    op.create_index("idx_locations_il_ilce", "locations", ["il", "ilce"], unique=False)
    op.create_index(
        "idx_locations_coalesce_key",
        "locations",
        [
            "il",
            sa.func.coalesce(sa.column("ilce"), ""),
            sa.func.coalesce(sa.column("mahalle"), ""),
        ],
        unique=False,
    )

    op.create_table(
        "scrape_sessions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("platform", sa.String(length=20), nullable=False),
        sa.Column("kategori", sa.String(length=50), nullable=False),
        sa.Column("ilan_tipi", sa.String(length=20), nullable=False),
        sa.Column("alt_kategori", sa.String(length=50), nullable=True),
        sa.Column("target_cities", sa.JSON(), nullable=True),
        sa.Column("target_districts", sa.JSON(), nullable=True),
        sa.Column("total_listings", sa.Integer(), nullable=True),
        sa.Column("new_listings", sa.Integer(), nullable=True),
        sa.Column("duplicate_listings", sa.Integer(), nullable=True),
        sa.Column("successful_pages", sa.Integer(), nullable=True),
        sa.Column("failed_pages_count", sa.Integer(), nullable=True),
        sa.Column("started_at", sa.DateTime(), nullable=True),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
        sa.Column("duration_seconds", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_scrape_sessions_platform", "scrape_sessions", ["platform"], unique=False
    )
    op.create_index(
        "ix_scrape_sessions_status", "scrape_sessions", ["status"], unique=False
    )
    op.create_index(
        "idx_sessions_started", "scrape_sessions", ["started_at"], unique=False
    )

    op.create_table(
        "users",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("username", sa.String(length=50), nullable=False),
        sa.Column("email", sa.String(length=100), nullable=False),
        sa.Column("hashed_password", sa.String(length=255), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=True),
        sa.Column("is_admin", sa.Boolean(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
        sa.Column("last_login", sa.DateTime(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_users_username", "users", ["username"], unique=True)
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    op.create_table(
        "listings",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("baslik", sa.Text(), nullable=False),
        sa.Column("fiyat", sa.Float(), nullable=True),
        sa.Column("fiyat_text", sa.String(length=50), nullable=True),
        sa.Column("platform", sa.String(length=20), nullable=False),
        sa.Column("kategori", sa.String(length=50), nullable=False),
        sa.Column("ilan_tipi", sa.String(length=20), nullable=False),
        sa.Column("alt_kategori", sa.String(length=50), nullable=True),
        sa.Column("location_id", sa.Integer(), nullable=True),
        sa.Column("ilan_url", sa.Text(), nullable=True),
        sa.Column("ilan_tarihi", sa.Date(), nullable=True),
        sa.Column("emlak_ofisi", sa.String(length=200), nullable=True),
        sa.Column("resim_url", sa.Text(), nullable=True),
        sa.Column("details", sa.JSON(), nullable=True),
        sa.Column("content_hash", sa.String(length=32), nullable=True),
        sa.Column("scrape_session_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["location_id"], ["locations.id"]),
        sa.ForeignKeyConstraint(["scrape_session_id"], ["scrape_sessions.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("ilan_url"),
    )
    op.create_index(
        "ix_listings_location_id", "listings", ["location_id"], unique=False
    )
    op.create_index(
        "ix_listings_scrape_session_id", "listings", ["scrape_session_id"], unique=False
    )
    op.create_index(
        "idx_listings_filter",
        "listings",
        ["platform", "kategori", "ilan_tipi", "alt_kategori", "location_id"],
        unique=False,
    )
    op.create_index("idx_listings_price", "listings", ["fiyat"], unique=False)
    op.create_index("idx_listings_created", "listings", ["created_at"], unique=False)

    op.create_table(
        "failed_pages",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("scrape_session_id", sa.Integer(), nullable=True),
        sa.Column("url", sa.Text(), nullable=False),
        sa.Column("page_number", sa.Integer(), nullable=True),
        sa.Column("city", sa.String(length=100), nullable=True),
        sa.Column("district", sa.String(length=100), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("retry_count", sa.Integer(), nullable=True),
        sa.Column("resolved", sa.Boolean(), nullable=True),
        sa.Column("resolved_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["scrape_session_id"], ["scrape_sessions.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_failed_pages_scrape_session_id",
        "failed_pages",
        ["scrape_session_id"],
        unique=False,
    )
    op.create_index(
        "idx_failed_resolved", "failed_pages", ["resolved"], unique=False
    )

    op.create_table(
        "price_history",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("listing_id", sa.Integer(), nullable=False),
        sa.Column("old_price", sa.Float(), nullable=False),
        sa.Column("new_price", sa.Float(), nullable=False),
        sa.Column("price_change", sa.Float(), nullable=True),
        sa.Column("price_change_percent", sa.Float(), nullable=True),
        sa.Column("changed_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["listing_id"], ["listings.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "idx_price_history_listing", "price_history", ["listing_id"], unique=False
    )
    op.create_index(
        "idx_price_history_changed", "price_history", ["changed_at"], unique=False
    )


def downgrade() -> None:
    op.drop_index("idx_price_history_changed", table_name="price_history")
    op.drop_index("idx_price_history_listing", table_name="price_history")
    op.drop_table("price_history")

    op.drop_index("idx_failed_resolved", table_name="failed_pages")
    op.drop_index("ix_failed_pages_scrape_session_id", table_name="failed_pages")
    op.drop_table("failed_pages")

    op.drop_index("idx_listings_created", table_name="listings")
    op.drop_index("idx_listings_price", table_name="listings")
    op.drop_index("idx_listings_filter", table_name="listings")
    op.drop_index("ix_listings_scrape_session_id", table_name="listings")
    op.drop_index("ix_listings_location_id", table_name="listings")
    op.drop_table("listings")

    op.drop_index("ix_users_email", table_name="users")
    op.drop_index("ix_users_username", table_name="users")
    op.drop_table("users")

    op.drop_index("idx_sessions_started", table_name="scrape_sessions")
    op.drop_index("ix_scrape_sessions_status", table_name="scrape_sessions")
    op.drop_index("ix_scrape_sessions_platform", table_name="scrape_sessions")
    op.drop_table("scrape_sessions")

    op.drop_index("idx_locations_coalesce_key", table_name="locations")
    op.drop_index("idx_locations_il_ilce", table_name="locations")
    op.drop_index("ix_locations_ilce", table_name="locations")
    op.drop_index("ix_locations_il", table_name="locations")
    op.drop_table("locations")
