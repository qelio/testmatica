"""student plus

Revision ID: cd410d210eae
Revises: a393f581eb41
Create Date: 2026-12-17 09:21:10.732501
"""

from collections.abc import Sequence

from alembic import op


revision: str = 'cd410d210eae'
down_revision: str | None = 'a393f581eb41'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_constraint("plan_valid", "subscriptions", type_="check")
    op.create_check_constraint("plan_valid", "subscriptions", "plan IN ('basic', 'student')")


def downgrade() -> None:
    # При наличии ученических подписок откат остановится без потери данных и повышения прав.
    op.drop_constraint("plan_valid", "subscriptions", type_="check")
    op.create_check_constraint("plan_valid", "subscriptions", "plan IN ('basic')")
