-- ====================================================================================
-- REVIEWZLY: REWARD SMS IS FREE (Migration 13)
-- Run in the Supabase SQL Editor. Safe to run multiple times. Does NOT delete data.
--
-- Only the initial invite costs an SMS credit. The 5-star reward link is a free
-- follow-on message and must NOT deduct from the balance. This previously:
--   1. Refused to send when sms_credits < 1, and
--   2. Did `UPDATE businesses SET sms_credits = sms_credits - 1`.
-- Both are removed below. The replay guard (rating_status = '5-Star Redirect'),
-- the Google Maps URL check, the communications log, and the returned JSON are
-- all preserved unchanged.
--
-- Companion change: functions/api/cron_dispatch.js now only charges for the
-- invite step; the follow-up and birthday messages no longer deduct credits.
-- ====================================================================================

CREATE OR REPLACE FUNCTION public.execute_public_sms_reward(p_client_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_business_id UUID;
    v_phone TEXT;
    v_client_name TEXT;
    v_rating_status TEXT;
    v_gmb_url TEXT;
    v_business_name TEXT;
    v_reward_sms TEXT;
BEGIN
    SELECT business_id, phone, name, rating_status INTO v_business_id, v_phone, v_client_name, v_rating_status
    FROM clients WHERE id = p_client_id;

    IF NOT FOUND THEN
        RETURN json_build_object('error', 'Invalid Client Tracker ID.');
    END IF;

    -- Replay guard: never dispatch the reward twice for the same client.
    IF v_rating_status = '5-Star Redirect' THEN
        RETURN json_build_object('error', 'SMS already dispatched for this client. Preventing duplicate reward.');
    END IF;

    SELECT gmb_url, name, reward_sms
    INTO v_gmb_url, v_business_name, v_reward_sms
    FROM businesses WHERE id = v_business_id;

    -- NOTE: No credit check and no credit deduction here. The reward SMS is free;
    -- only the initial invite is billable.

    IF v_gmb_url IS NULL OR v_gmb_url = '' THEN
        RETURN json_build_object('error', 'Business has not configured a Google Maps URL.');
    END IF;

    -- Mark dispatched so the replay guard above blocks any repeat send.
    UPDATE clients SET rating_status = '5-Star Redirect' WHERE id = p_client_id;

    INSERT INTO communications (client_id, business_id, type, text, is_outbound)
    VALUES (p_client_id, v_business_id, 'REWARD_SMS', '[AUTO-DISPATCH SUCCESS] 5-Star Reward Google Link sent (free).', true);

    RETURN json_build_object(
        'success', true,
        'dest', v_phone,
        'gmb_url', v_gmb_url,
        'business_name', COALESCE(v_business_name, 'Our Business'),
        'client_name', COALESCE(v_client_name, 'Valued Customer'),
        'reward_sms', v_reward_sms
    );
END;
$function$;
