"""Add INDEX exchange, exchange-reported previous close, market days and corporate actions.

Revision ID: 0004
Revises: 0003
"""
import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            op.execute("ALTER TYPE exchange_enum ADD VALUE IF NOT EXISTS 'INDEX'")
    # Index names with their historical aliases ("Nifty 50|CNX Nifty|S&P CNX Nifty") need more room.
    with op.batch_alter_table("stocks") as batch:
        batch.alter_column("provider_symbol", type_=sa.String(100), existing_type=sa.String(32), existing_nullable=True)
    op.add_column("stock_prices", sa.Column("prev_close", sa.Numeric(20, 4), nullable=True))
    op.add_column("holdings", sa.Column("adjusted_through", sa.Date(), nullable=True))
    op.create_table(
        "market_days",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("exchange", sa.String(16), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.UniqueConstraint("exchange", "day", name="uq_market_day"),
    )
    op.create_index("ix_market_days_day", "market_days", ["day"])
    op.create_table(
        "corporate_actions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("stock_id", sa.Integer(), sa.ForeignKey("stocks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("ex_date", sa.Date(), nullable=False),
        sa.Column("ratio", sa.Numeric(20, 10), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("stock_id", "ex_date", name="uq_corp_action"),
    )
    op.create_index("ix_corporate_actions_stock_id", "corporate_actions", ["stock_id"])


def downgrade() -> None:
    op.drop_index("ix_corporate_actions_stock_id", table_name="corporate_actions")
    op.drop_table("corporate_actions")
    op.drop_index("ix_market_days_day", table_name="market_days")
    op.drop_table("market_days")
    op.drop_column("holdings", "adjusted_through")
    op.drop_column("stock_prices", "prev_close")
    with op.batch_alter_table("stocks") as batch:
        batch.alter_column("provider_symbol", type_=sa.String(32), existing_type=sa.String(100), existing_nullable=True)
    # PostgreSQL cannot drop a single enum value; INDEX stays defined (harmless).
