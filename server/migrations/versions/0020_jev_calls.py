"""The daily count of requests to Jev (food labels spec, "Runs").

Revision ID: 0020
Revises: 0019
Create Date: 2027-01-01
"""

import sqlalchemy as sa
from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "jev_calls",
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("calls", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("day", name="pk_jev_calls"),
    )


def downgrade() -> None:
    op.drop_table("jev_calls")
