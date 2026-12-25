"""initial

Revision ID: df4f04a91a98
Revises:
Create Date: 2026-12-25 06:07:54.201019
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = 'df4f04a91a98'
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('batches',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('owner', sa.Uuid(), nullable=False),
    sa.Column('scope', sa.String(), nullable=False),
    sa.Column('created', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('expires', sa.DateTime(timezone=True), nullable=False),
    sa.Column('state', sa.String(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_table('devices',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('owner', sa.Uuid(), nullable=False),
    sa.Column('name', sa.String(), nullable=False),
    sa.Column('secret_hash', sa.String(), nullable=False),
    sa.Column('chip', sa.String(), nullable=False),
    sa.Column('ram', sa.Integer(), nullable=False),
    sa.Column('version', sa.String(), nullable=False),
    sa.Column('seen', sa.DateTime(timezone=True), nullable=True),
    sa.Column('network', sa.Boolean(), nullable=False),
    sa.Column('auto', sa.Boolean(), nullable=False),
    sa.Column('paused', sa.Boolean(), nullable=False),
    sa.Column('revoked', sa.Boolean(), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('secret_hash')
    )
    op.create_index(op.f('ix_devices_owner'), 'devices', ['owner'], unique=False)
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
    op.create_table('choices',
    sa.Column('device', sa.Uuid(), nullable=False),
    sa.Column('batch', sa.Uuid(), nullable=False),
    sa.Column('joined', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['batch'], ['batches.id'], ),
    sa.ForeignKeyConstraint(['device'], ['devices.id'], ),
    sa.PrimaryKeyConstraint('device', 'batch')
    )
    op.create_table('units',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('batch', sa.Uuid(), nullable=False),
    sa.Column('attempt', sa.Uuid(), nullable=False),
    sa.Column('task', sa.Uuid(), nullable=False),
    sa.Column('frames', sa.Integer(), nullable=False),
    sa.Column('checked', sa.Integer(), nullable=False),
    sa.Column('device', sa.Uuid(), nullable=True),
    sa.Column('token', sa.Uuid(), nullable=True),
    sa.Column('until', sa.DateTime(timezone=True), nullable=True),
    sa.Column('tries', sa.Integer(), nullable=False),
    sa.Column('started', sa.DateTime(timezone=True), nullable=True),
    sa.Column('finished', sa.DateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['batch'], ['batches.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['device'], ['devices.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('batch', 'attempt', 'task')
    )
    op.create_index('ix_available', 'units', ['batch', 'until'], unique=False)
    op.create_index(op.f('ix_units_device'), 'units', ['device'], unique=False)
    op.create_table('samples',
    sa.Column('unit', sa.Uuid(), nullable=False),
    sa.Column('position', sa.Integer(), nullable=False),
    sa.Column('device', sa.Uuid(), nullable=False),
    sa.Column('recorded', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('elapsed_ms', sa.Integer(), nullable=False),
    sa.Column('result', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    sa.ForeignKeyConstraint(['device'], ['devices.id'], ),
    sa.ForeignKeyConstraint(['unit'], ['units.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('unit', 'position')
    )
    op.create_index(op.f('ix_samples_recorded'), 'samples', ['recorded'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_samples_recorded'), table_name='samples')
    op.drop_table('samples')
    op.drop_index(op.f('ix_units_device'), table_name='units')
    op.drop_index('ix_available', table_name='units')
    op.drop_table('units')
    op.drop_table('choices')
    op.drop_index('ix_outbox_unpublished', table_name='outbox', postgresql_where=sa.text('published_at IS NULL'))
    op.drop_table('outbox')
    op.drop_table('inbox')
    op.drop_index(op.f('ix_devices_owner'), table_name='devices')
    op.drop_table('devices')
    op.drop_table('batches')
