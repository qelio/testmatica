"""plus_pet

Revision ID: e82930d311ce
Revises: b9e6f58b49a6
Create Date: 2026-12-17 20:45:32.602643
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = 'e82930d311ce'
down_revision: str | None = 'b9e6f58b49a6'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('users', sa.Column('plus_pet', postgresql.JSONB(astext_type=sa.Text()), nullable=True))


def downgrade() -> None:
    op.drop_column('users', 'plus_pet')
