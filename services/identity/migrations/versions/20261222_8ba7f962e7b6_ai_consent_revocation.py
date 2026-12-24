"""ai_consent_revocation

Revision ID: 8ba7f962e7b6
Revises: e82930d311ce
Create Date: 2026-12-22 09:04:31.168506
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '8ba7f962e7b6'
down_revision: str | None = 'e82930d311ce'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('consents', sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('consents', 'revoked_at')
