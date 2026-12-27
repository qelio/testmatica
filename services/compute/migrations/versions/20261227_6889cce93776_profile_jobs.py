"""Очередь уточнения навыков публичных задач

Revision ID: 6889cce93776
Revises: df4f04a91a98
Create Date: 2026-12-27 22:38:40.275810
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '6889cce93776'
down_revision: str | None = 'df4f04a91a98'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('profile_jobs',
    sa.Column('revision', sa.Uuid(), nullable=False),
    sa.Column('task', sa.Uuid(), nullable=False),
    sa.Column('item', sa.Uuid(), nullable=False),
    sa.Column('digest', sa.String(), nullable=False),
    sa.Column('choices', sa.Integer(), nullable=False),
    sa.Column('fragments', sa.Integer(), nullable=False),
    sa.Column('expires', sa.DateTime(timezone=True), nullable=False),
    sa.Column('device', sa.Uuid(), nullable=True),
    sa.Column('token', sa.Uuid(), nullable=True),
    sa.Column('until', sa.DateTime(timezone=True), nullable=True),
    sa.Column('tries', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['device'], ['devices.id'], ),
    sa.PrimaryKeyConstraint('revision'),
    sa.UniqueConstraint('token')
    )
    op.create_index('ix_profile_jobs_available', 'profile_jobs', ['expires', 'until'], unique=False)
    op.create_index(op.f('ix_profile_jobs_device'), 'profile_jobs', ['device'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_profile_jobs_device'), table_name='profile_jobs')
    op.drop_index('ix_profile_jobs_available', table_name='profile_jobs')
    op.drop_table('profile_jobs')
