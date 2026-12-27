"""Раздел индивидуальных экзаменационных работ

Revision ID: 7ccb2424aff9
Revises: 3cf0411e12c7
Create Date: 2026-12-27 19:15:37.887479
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '7ccb2424aff9'
down_revision: str | None = '3cf0411e12c7'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('assignments', sa.Column('practice_exam_id', sa.Uuid(), nullable=True))
    op.add_column('assignments', sa.Column('practice_batch_id', sa.Uuid(), nullable=True))
    op.add_column('tests', sa.Column('practice_exam_id', sa.Uuid(), nullable=True))


def downgrade() -> None:
    op.drop_column('tests', 'practice_exam_id')
    op.drop_column('assignments', 'practice_batch_id')
    op.drop_column('assignments', 'practice_exam_id')
