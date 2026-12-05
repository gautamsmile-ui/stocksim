"""Add PRIVATE exchange and simulation parameters on stocks.

Revision ID: 0003
Revises: 0002
"""
import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            op.execute("ALTER TYPE exchange_enum ADD VALUE IF NOT EXISTS 'PRIVATE'")
    op.add_column("stocks", sa.Column("reference_price", sa.Numeric(20, 4), nullable=True))
    op.add_column("stocks", sa.Column("sim_volatility", sa.Numeric(6, 4), nullable=True))


def downgrade() -> None:
    op.drop_column("stocks", "sim_volatility")
    op.drop_column("stocks", "reference_price")
    # PostgreSQL cannot drop a single enum value; PRIVATE stays defined (harmless).
