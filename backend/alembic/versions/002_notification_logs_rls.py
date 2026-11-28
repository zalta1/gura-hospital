"""Tenant RLS for notification_logs (patient SMS message history).

Like 001, the table itself is created by SQLAlchemy metadata in the local MVP;
this revision installs the same tenant-isolation policy used for other tables.

Revision ID: 002
"""

from alembic import op

revision = "002"
down_revision = "001"
branch_labels = None
depends_on = None

TABLE = "notification_logs"


def upgrade() -> None:
    op.execute(f"ALTER TABLE {TABLE} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {TABLE} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"""
        CREATE POLICY tenant_isolation_{TABLE} ON {TABLE}
        USING (organization_id::text = current_setting('app.current_org_id', true))
        WITH CHECK (organization_id::text = current_setting('app.current_org_id', true))
        """
    )


def downgrade() -> None:
    op.execute(f"DROP POLICY IF EXISTS tenant_isolation_{TABLE} ON {TABLE}")
    op.execute(f"ALTER TABLE {TABLE} NO FORCE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {TABLE} DISABLE ROW LEVEL SECURITY")
