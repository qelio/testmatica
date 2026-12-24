"""initial

Revision ID: 9aeedc045e78
Revises:
Create Date: 2026-12-22 09:26:13.795011
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '9aeedc045e78'
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('inbox',
    sa.Column('event_id', sa.Uuid(), nullable=False),
    sa.Column('consumer', sa.String(length=100), nullable=False),
    sa.Column('processed_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.PrimaryKeyConstraint('event_id', 'consumer')
    )
    op.create_table('outbox',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('exchange', sa.String(length=100), nullable=False),
    sa.Column('routing_key', sa.String(length=200), nullable=False),
    sa.Column('payload', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('published_at', sa.DateTime(timezone=True), nullable=True),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_outbox_unpublished', 'outbox', ['created_at'], unique=False, postgresql_where=sa.text('published_at IS NULL'))
    op.create_table('pricing_settings',
    sa.Column('version', sa.Integer(), autoincrement=False, nullable=False),
    sa.Column('parameters', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('author_id', sa.Uuid(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.PrimaryKeyConstraint('version')
    )
    op.create_table('rule_profile_versions',
    sa.Column('number', sa.Integer(), nullable=False),
    sa.Column('version', sa.Integer(), nullable=False),
    sa.Column('instruction', sa.String(), nullable=False),
    sa.Column('author_id', sa.Uuid(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('number BETWEEN 1 AND 27 AND version > 0'),
    sa.PrimaryKeyConstraint('number', 'version')
    )
    op.create_table('analysis_estimates',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('teacher_id', sa.Uuid(), nullable=False),
    sa.Column('assignment_id', sa.Uuid(), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('tariff_version', sa.Integer(), nullable=False),
    sa.Column('totals', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('items', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('rules', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['tariff_version'], ['pricing_settings.version'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_analysis_estimates_expires_at'), 'analysis_estimates', ['expires_at'], unique=False)
    op.create_table('analysis_orders',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('estimate_id', sa.Uuid(), nullable=False),
    sa.Column('teacher_id', sa.Uuid(), nullable=False),
    sa.Column('assignment_id', sa.Uuid(), nullable=False),
    sa.Column('request_id', sa.Uuid(), nullable=False),
    sa.Column('payment_id', sa.Uuid(), nullable=True),
    sa.Column('amount_kop', sa.Integer(), nullable=False),
    sa.Column('status', sa.String(), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("status IN ('pending','paying','paid','queued','failed','expired','canceled')"),
    sa.ForeignKeyConstraint(['estimate_id'], ['analysis_estimates.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('estimate_id'),
    sa.UniqueConstraint('payment_id'),
    sa.UniqueConstraint('teacher_id', 'request_id')
    )
    op.create_index(op.f('ix_analysis_orders_assignment_id'), 'analysis_orders', ['assignment_id'], unique=False)
    op.create_index(op.f('ix_analysis_orders_expires_at'), 'analysis_orders', ['expires_at'], unique=False)
    op.create_table('analysis_jobs',
    sa.Column('order_id', sa.Uuid(), nullable=False),
    sa.Column('attempt_id', sa.Uuid(), nullable=False),
    sa.Column('status', sa.String(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['order_id'], ['analysis_orders.id'], ),
    sa.PrimaryKeyConstraint('order_id', 'attempt_id')
    )
    op.create_index(op.f('ix_analysis_jobs_status'), 'analysis_jobs', ['status'], unique=False)
    op.create_table('analysis_order_items',
    sa.Column('order_id', sa.Uuid(), nullable=False),
    sa.Column('attempt_id', sa.Uuid(), nullable=False),
    sa.Column('student_id', sa.Uuid(), nullable=False),
    sa.Column('consent_id', sa.Uuid(), nullable=False),
    sa.Column('reserved', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['order_id'], ['analysis_orders.id'], ),
    sa.PrimaryKeyConstraint('order_id', 'attempt_id')
    )
    op.create_index(op.f('ix_analysis_order_items_consent_id'), 'analysis_order_items', ['consent_id'], unique=False)
    op.create_index('uq_reserved_attempt', 'analysis_order_items', ['attempt_id'], unique=True, postgresql_where=sa.text('reserved'))


def downgrade() -> None:
    op.drop_index('uq_reserved_attempt', table_name='analysis_order_items', postgresql_where=sa.text('reserved'))
    op.drop_index(op.f('ix_analysis_order_items_consent_id'), table_name='analysis_order_items')
    op.drop_table('analysis_order_items')
    op.drop_index(op.f('ix_analysis_jobs_status'), table_name='analysis_jobs')
    op.drop_table('analysis_jobs')
    op.drop_index(op.f('ix_analysis_orders_expires_at'), table_name='analysis_orders')
    op.drop_index(op.f('ix_analysis_orders_assignment_id'), table_name='analysis_orders')
    op.drop_table('analysis_orders')
    op.drop_index(op.f('ix_analysis_estimates_expires_at'), table_name='analysis_estimates')
    op.drop_table('analysis_estimates')
    op.drop_table('rule_profile_versions')
    op.drop_table('pricing_settings')
    op.drop_index('ix_outbox_unpublished', table_name='outbox', postgresql_where=sa.text('published_at IS NULL'))
    op.drop_table('outbox')
    op.drop_table('inbox')
