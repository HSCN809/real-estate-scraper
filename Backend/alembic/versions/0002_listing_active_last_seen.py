"""add is_active and last_seen_at to listings

Revision ID: 0002_listing_active_last_seen
Revises: 0001_initial_schema
Create Date: 2026-12-01 16:48:00

"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "0002_listing_active_last_seen"
down_revision: Union[str, Sequence[str], None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "listings",
        sa.Column(
            "is_active",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )
    op.add_column(
        "listings",
        sa.Column("last_seen_at", sa.DateTime(), nullable=True),
    )
    op.execute(
        "UPDATE listings SET last_seen_at = COALESCE(updated_at, created_at) WHERE last_seen_at IS NULL"
    )
    op.create_index(
        "idx_listings_is_active", "listings", ["is_active"], unique=False
    )
    op.create_index(
        "idx_listings_last_seen", "listings", ["last_seen_at"], unique=False
    )


def downgrade() -> None:
    op.drop_index("idx_listings_last_seen", table_name="listings")
    op.drop_index("idx_listings_is_active", table_name="listings")
    op.drop_column("listings", "last_seen_at")
    op.drop_column("listings", "is_active")
