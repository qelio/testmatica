"""required_ai_proctoring

Revision ID: 1766da08e69c
Revises: 46b831981d34
Create Date: 2026-12-22 09:17:15.408906
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '1766da08e69c'
down_revision: str | None = '46b831981d34'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('assignments', sa.Column('ai_proctoring_required', sa.Boolean(), server_default=sa.text('false'), nullable=False))


def downgrade() -> None:
    op.drop_column('assignments', 'ai_proctoring_required')
