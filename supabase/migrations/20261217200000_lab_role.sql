-- Add the laboratory role in its own migration. PostgreSQL will not let the
-- new enum value be used until this transaction commits.

alter type public.app_role add value if not exists 'lab';
