-- Migration: 54-requests-amazon-ads
-- Description: Jon 2026-12-01: "I think we need to turn on the Amazon Ads agent" … "Yes, build all this". A new request
--              type in the Requests hub, "Amazon ads" (kind amazon_ads, always ongoing): HQ writes a strategy to sign off,
--              then builds it card by card in Approvals, with a weekly tracking report on the request (doddl-hq
--              src/hq/ads-requests.ts). Only the kind check widens; no row changes. Idempotent.

SELECT public.backup_before_migration('54-requests-amazon-ads');

ALTER TABLE public.requests DROP CONSTRAINT IF EXISTS requests_kind_check;
ALTER TABLE public.requests ADD CONSTRAINT requests_kind_check
  CHECK (kind IN ('report', 'presentation', 'campaign', 'page', 'product', 'amazon', 'amazon_ads', 'content', 'ip', 'pm', 'other'));
