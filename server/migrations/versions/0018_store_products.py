"""Store products (store products spec, "Data model"): products, their values
and their matches with ingredients; when an ingredient's products were searched
and whether it needs none; and the kind of a data source.

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-28
"""

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Every source so far came from a data file.
    op.add_column("data_sources", sa.Column("kind", sa.String(length=5), server_default="file", nullable=False))
    op.add_column("ingredients", sa.Column("products_searched_at", sa.DateTime(), nullable=True))
    op.add_column(
        "ingredients", sa.Column("no_product_needed", sa.Boolean(), server_default=sa.false(), nullable=False)
    )
    op.create_table(
        "products",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store", sa.String(length=50), nullable=False),
        sa.Column("store_id", sa.String(length=50), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("brand", sa.Text(), nullable=False),
        sa.Column("pack_text", sa.Text(), nullable=False),
        sa.Column("pack_amount", sa.Numeric(precision=15, scale=6), nullable=True),
        sa.Column("pack_unit", sa.String(length=20), nullable=True),
        sa.Column("price", sa.Numeric(precision=15, scale=6), nullable=False),
        sa.Column("unit_price", sa.Numeric(precision=15, scale=6), nullable=True),
        sa.Column("unit_price_unit", sa.String(length=20), nullable=True),
        sa.Column("availability", sa.String(length=15), nullable=False),
        sa.Column("url", sa.String(length=2000), nullable=False),
        sa.Column("category", sa.Text(), nullable=False),
        sa.Column("ingredients_text", sa.Text(), nullable=False),
        sa.Column("nutrition_basis", sa.String(length=2), nullable=True),
        sa.Column("fetched_at", sa.DateTime(), nullable=True),
        sa.Column("removed_at", sa.DateTime(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("store", "store_id", name="uq_products_store_store_id"),
    )
    op.create_table(
        "product_values",
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("column_id", sa.Integer(), nullable=False),
        sa.Column("value", sa.Numeric(precision=15, scale=6), nullable=False),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["column_id"], ["source_columns.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("product_id", "column_id"),
    )
    op.create_table(
        "product_matches",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("ingredient_id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=9), nullable=False),
        sa.Column("rank", sa.Integer(), nullable=True),
        sa.Column("is_default", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("conversion_unit", sa.String(length=20), nullable=True),
        sa.Column("conversion_factor", sa.Numeric(precision=15, scale=6), nullable=True),
        sa.ForeignKeyConstraint(["ingredient_id"], ["ingredients.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("ingredient_id", "product_id", name="uq_product_matches_ingredient_id_product_id"),
        sa.CheckConstraint("NOT is_default OR status = 'accepted'", name="ck_product_matches_default_is_accepted"),
        sa.CheckConstraint(
            "(conversion_unit IS NULL) = (conversion_factor IS NULL)", name="ck_product_matches_whole_conversion"
        ),
        sa.CheckConstraint(
            "status <> 'rejected' OR conversion_unit IS NULL", name="ck_product_matches_rejected_no_conversion"
        ),
    )
    op.create_index("ix_product_matches_product_id", "product_matches", ["product_id"])
    # At most one default per ingredient.
    op.create_index(
        "product_matches_one_default",
        "product_matches",
        ["ingredient_id"],
        unique=True,
        sqlite_where=sa.text("is_default"),
        postgresql_where=sa.text("is_default"),
    )


def downgrade() -> None:
    """The products and matches are dropped, and so is each store's data
    source, which would read as a data file's without its kind. An attribute
    made for a store's column stays."""
    op.drop_table("product_matches")
    op.drop_table("product_values")
    op.drop_table("products")
    # SQLite's migrations run without foreign keys, so nothing cascades.
    op.execute(
        "DELETE FROM source_columns WHERE source_id IN (SELECT id FROM data_sources WHERE kind = 'store')"
    )
    op.execute("DELETE FROM data_sources WHERE kind = 'store'")
    with op.batch_alter_table("ingredients") as batch:
        batch.drop_column("no_product_needed")
        batch.drop_column("products_searched_at")
    with op.batch_alter_table("data_sources") as batch:
        batch.drop_column("kind")
