-- Migration: 55-requests-delete-signed
-- Description: Jon 2026-12-01: "give me the power to delete the request in HQ, so I can start again". A request can be
--              deleted by a person: deleted_at/deleted_by set, hidden from every list and from HQ; the row and its
--              history stay (nothing in the hub is hard-deleted). signed_output keeps the strategy a person signed off
--              when HQ revises a running Amazon ads request, so the version its approval cards came from is not lost.
--              Columns only; no row changes. Idempotent.

SELECT public.backup_before_migration('55-requests-delete-signed');

ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS deleted_by text;
ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS signed_output jsonb;

COMMENT ON COLUMN public.requests.deleted_at IS 'When a person deleted the request (hidden from lists and HQ; the row stays).';
COMMENT ON COLUMN public.requests.signed_output IS 'The output a person signed off, kept when HQ revises a running request.';
