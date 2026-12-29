"""An ingredient's value may be blank: missing, with the source's number answered.

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-28
"""

import sqlalchemy as sa
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Batch mode: SQLite cannot drop NOT NULL by ALTER.
    with op.batch_alter_table("ingredient_values") as batch:
        batch.alter_column("value", existing_type=sa.Numeric(15, 6), nullable=True)


def downgrade() -> None:
    # Keep mine on a blank wrote a 0 before.
    op.execute("UPDATE ingredient_values SET value = 0 WHERE value IS NULL")
    with op.batch_alter_table("ingredient_values") as batch:
        batch.alter_column("value", existing_type=sa.Numeric(15, 6), nullable=False)
