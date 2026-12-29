"""What a frozen plan keeps of store products (store products spec, "Data
model"): each item's product, which of its values were generic or missing, and
which attributes were prices. Plans from before have none of it.

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-28
"""

import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "plan_result_attributes", sa.Column("is_price", sa.Boolean(), server_default=sa.false(), nullable=False)
    )
    op.add_column("plan_result_meal_items", sa.Column("product", sa.Text(), nullable=True))
    op.create_table(
        "plan_result_marks",
        sa.Column("meal_id", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("attribute_id", sa.Integer(), nullable=False),
        sa.Column("origin", sa.String(length=7), nullable=False),
        sa.Column("contribution", sa.Numeric(precision=30, scale=6), nullable=True),
        sa.ForeignKeyConstraint(
            ["meal_id", "position"],
            ["plan_result_meal_items.meal_id", "plan_result_meal_items.position"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["attribute_id"], ["plan_result_attributes.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("meal_id", "position", "attribute_id"),
    )
    op.create_index("ix_plan_result_marks_attribute_id", "plan_result_marks", ["attribute_id"])


def downgrade() -> None:
    """The plans stay, without their products and marks."""
    op.drop_table("plan_result_marks")
    with op.batch_alter_table("plan_result_meal_items") as batch:
        batch.drop_column("product")
    with op.batch_alter_table("plan_result_attributes") as batch:
        batch.drop_column("is_price")
