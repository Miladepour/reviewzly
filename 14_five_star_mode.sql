-- ====================================================================================
-- REVIEWZLY 5-STAR REDIRECT MODE (Migration 14)
-- Run in the Supabase SQL Editor. Safe to re-run. Does NOT delete data.
--
-- Adds an OPTIONAL second path for the 5-star flow without touching the old one.
--
--   five_star_mode = 'sms'      -> EXISTING behaviour (default). After a 5-star
--                                  rating we text the client the Google link via
--                                  /api/public_sms_reward. Nothing changes.
--
--   five_star_mode = 'redirect' -> NEW behaviour. After a 5-star rating the public
--                                  review page sends the client straight to Google
--                                  in the same browser session. NO reward SMS is
--                                  sent in this mode.
--
-- The public review RPC (get_public_tracking_link) returns the full businesses row
-- via row_to_json / SELECT *, exactly like the branding columns added in migration
-- 12. So this new column (and the already-existing gmb_url) flow through to the
-- public page automatically — there is NO need to redefine that function here.
-- ====================================================================================

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS five_star_mode TEXT NOT NULL DEFAULT 'sms';

-- Guard the value so the front-end only ever sees one of the two known modes.
ALTER TABLE businesses DROP CONSTRAINT IF EXISTS businesses_five_star_mode_chk;
ALTER TABLE businesses
  ADD CONSTRAINT businesses_five_star_mode_chk
  CHECK (five_star_mode IN ('sms', 'redirect'));

-- ------------------------------------------------------------------------------------
-- mark_five_star_redirect(p_client_id)
--
-- Bookkeeping for the NEW redirect mode. The public page calls this when a client
-- taps 5 stars and the business is in 'redirect' mode. It mirrors what the existing
-- reward-SMS RPC records (rating_status + a communications log row) but sends NO SMS
-- and deducts NO credit. It does NOT touch businesses or the old reward RPC.
--
-- SECURITY DEFINER so the unauthenticated public review page can call it through RLS,
-- exactly like execute_public_sms_reward / submit_internal_feedback.
-- ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_five_star_redirect(p_client_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_business_id UUID;
    v_rating_status TEXT;
BEGIN
    SELECT business_id, rating_status INTO v_business_id, v_rating_status
    FROM clients WHERE id = p_client_id;

    IF v_business_id IS NULL THEN
        RETURN json_build_object('error', 'Client not found.');
    END IF;

    -- Idempotent: if we already marked this client, don't log a duplicate.
    IF v_rating_status = '5-Star Redirect' THEN
        RETURN json_build_object('success', true, 'already_marked', true);
    END IF;

    UPDATE clients SET rating_status = '5-Star Redirect' WHERE id = p_client_id;

    INSERT INTO communications (client_id, business_id, type, text, is_outbound)
    VALUES (p_client_id, v_business_id, 'REWARD_SMS',
            '[REDIRECT MODE] Client sent straight to Google after 5-star rating (no SMS sent).', true);

    RETURN json_build_object('success', true);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.mark_five_star_redirect(uuid) TO anon, authenticated;
