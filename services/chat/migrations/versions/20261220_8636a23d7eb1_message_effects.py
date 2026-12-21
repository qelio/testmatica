"""message_effects

Revision ID: 8636a23d7eb1
Revises: c810e412ddbf
Create Date: 2026-12-20 09:49:48.326752
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '8636a23d7eb1'
down_revision: str | None = 'c810e412ddbf'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('messages', sa.Column('effect', sa.String(length=16), nullable=True))
    op.add_column('messages', sa.Column('reactions', postgresql.JSONB(astext_type=sa.Text()), server_default='{}', nullable=False))
    op.add_column('messages', sa.Column('reaction_version', sa.Integer(), server_default='0', nullable=False))


def downgrade() -> None:
    op.drop_column('messages', 'reaction_version')
    op.drop_column('messages', 'reactions')
    op.drop_column('messages', 'effect')
