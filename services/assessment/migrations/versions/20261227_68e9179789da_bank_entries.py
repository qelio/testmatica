"""bank_entries

Revision ID: 68e9179789da
Revises: 7ccb2424aff9
Create Date: 2026-12-27 20:27:58.139988
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '68e9179789da'
down_revision: str | None = '7ccb2424aff9'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('bank_entries',
    sa.Column('task_id', sa.Uuid(), nullable=False),
    sa.Column('edition', sa.String(length=48), nullable=False),
    sa.Column('key', sa.String(length=32), nullable=False),
    sa.Column('digest', sa.String(length=64), nullable=False),
    sa.Column('original_update', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['task_id'], ['tasks.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('task_id'),
    sa.UniqueConstraint('edition', 'key', name='uq_bank_entries_edition_key')
    )


def downgrade() -> None:
    op.drop_table('bank_entries')
