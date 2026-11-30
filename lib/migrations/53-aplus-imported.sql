-- Migration: 53-aplus-imported
-- Description: Jon 2026-11-30: "The master should have the A+ content from the UK, if in place. Leave blank if not." The
--              live UK A+ pages use layouts the PM page builder cannot hold (six banners plus a comparison table, Premium
--              modules), so the live UK page is kept as read from Amazon in its own column, untouched by the builder:
--              { market, ref, name, status, modules, read_at, imported_at, by }. Nothing is sent to Amazon. Idempotent.

SELECT public.backup_before_migration('53-aplus-imported');

ALTER TABLE public.listing_aplus ADD COLUMN IF NOT EXISTS imported jsonb;
COMMENT ON COLUMN public.listing_aplus.imported IS 'The live UK A+ page as read from Amazon, kept as the master A+ (Jon 2026-11-30, migration 53). Null = none live; Jon builds one.';
