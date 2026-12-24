"""attempt_activity

Revision ID: 46b831981d34
Revises: dd4de725f08b
Create Date: 2026-12-22 09:04:32.832491
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '46b831981d34'
down_revision: str | None = 'dd4de725f08b'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('attempt_activity_events',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('attempt_id', sa.Uuid(), nullable=False),
    sa.Column('task_id', sa.Uuid(), nullable=True),
    sa.Column('session_id', sa.Uuid(), nullable=True),
    sa.Column('sequence', sa.Integer(), nullable=True),
    sa.Column('elapsed_ms', sa.BigInteger(), nullable=True),
    sa.Column('client_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('received_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('kind', sa.String(length=32), nullable=False),
    sa.Column('size', sa.Integer(), nullable=True),
    sa.ForeignKeyConstraint(['attempt_id'], ['attempts.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('attempt_id', 'session_id', 'sequence', name='uq_activity_sequence')
    )
    op.create_index('ix_activity_time', 'attempt_activity_events', ['attempt_id', 'received_at'], unique=False)
    op.add_column('assignments', sa.Column('ai_proctoring', sa.Boolean(), server_default=sa.text('false'), nullable=False))
    op.add_column('attempts', sa.Column('ai_consent_id', sa.Uuid(), nullable=True))
    op.add_column('attempts', sa.Column('ai_consent_version', sa.String(length=20), nullable=True))
    op.add_column('attempts', sa.Column('ai_snapshot', postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=True))
    op.create_index(op.f('ix_attempts_ai_consent_id'), 'attempts', ['ai_consent_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_attempts_ai_consent_id'), table_name='attempts')
    op.drop_column('attempts', 'ai_snapshot')
    op.drop_column('attempts', 'ai_consent_version')
    op.drop_column('attempts', 'ai_consent_id')
    op.drop_column('assignments', 'ai_proctoring')
    op.drop_index('ix_activity_time', table_name='attempt_activity_events')
    op.drop_table('attempt_activity_events')
