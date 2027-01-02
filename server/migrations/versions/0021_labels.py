"""Food labels: the questions, their options, Jev's answers and the user's
corrections (food labels spec).

Revision ID: 0021
Revises: 0020
Create Date: 2027-01-01
"""

import sqlalchemy as sa
from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "labels",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("kind", sa.String(length=6), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("add_tag", sa.Boolean(), nullable=False),
        sa.Column("tag_cutoff", sa.Integer(), nullable=False),
        sa.Column("wording", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("name"),
    )
    op.create_table(
        "label_options",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("label_id", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("tag_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["label_id"], ["labels.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["tag_id"], ["tags.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        # The ids are keys in the answers' JSON, so one is never reused.
        sqlite_autoincrement=True,
    )
    op.create_table(
        "label_answers",
        sa.Column("label_id", sa.Integer(), nullable=False),
        sa.Column("food_id", sa.Integer(), nullable=False),
        sa.Column("wording", sa.Integer(), nullable=False),
        sa.Column("asked", sa.Text(), nullable=False),
        sa.Column("probabilities", sa.JSON(), nullable=False),
        sa.Column("score", sa.Float(), nullable=True),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("model", sa.String(length=100), nullable=False),
        sa.Column("answered_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["label_id"], ["labels.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["food_id"], ["source_foods.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("label_id", "food_id"),
    )
    op.create_table(
        "label_corrections",
        sa.Column("label_id", sa.Integer(), nullable=False),
        sa.Column("food_id", sa.Integer(), nullable=False),
        sa.Column("option_id", sa.Integer(), nullable=False),
        sa.Column("corrected_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["label_id"], ["labels.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["food_id"], ["source_foods.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["option_id"], ["label_options.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("label_id", "food_id"),
    )


def downgrade() -> None:
    op.drop_table("label_corrections")
    op.drop_table("label_answers")
    op.drop_table("label_options")
    op.drop_table("labels")
