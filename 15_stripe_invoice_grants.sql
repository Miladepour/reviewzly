-- ====================================================================================
-- STRIPE INVOICE GRANTS (Migration 15)
-- Idempotent ledger: one invite grant per paid renewal invoice.
-- Run in Supabase SQL Editor. Safe to run multiple times.
-- ====================================================================================

CREATE TABLE IF NOT EXISTS stripe_invoice_grants (
  invoice_id TEXT PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  credit_amount INTEGER NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE stripe_invoice_grants ENABLE ROW LEVEL SECURITY;
