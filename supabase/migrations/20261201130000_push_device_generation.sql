-- Protect device registrations against stale asynchronous delivery receipts.
-- This migration does not enable notification delivery.

ALTER TABLE public.push_devices
  ADD COLUMN IF NOT EXISTS registration_generation bigint NOT NULL DEFAULT 1
  CHECK (registration_generation > 0);

-- Registration is performed through the authenticated SECURITY DEFINER RPC.
-- Clients need neither direct INSERT nor UPDATE access to device rows.
REVOKE INSERT, UPDATE ON public.push_devices FROM authenticated;

-- Without the privileges these policies can never apply; keep RLS free of dead
-- rules. The owner-run RPC is not subject to RLS (the table does not FORCE it).
-- Owner SELECT and DELETE policies stay: the API removes devices directly.
DROP POLICY IF EXISTS "push devices owner insert" ON public.push_devices;
DROP POLICY IF EXISTS "push devices owner update" ON public.push_devices;

-- Increment the generation whenever an existing registration is claimed again.
CREATE OR REPLACE FUNCTION public.register_push_device(
  p_platform text,
  p_token text DEFAULT NULL,
  p_subscription jsonb DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '28000';
  END IF;

  IF p_platform = 'android' THEN
    IF p_token IS NULL
      OR char_length(p_token) NOT BETWEEN 20 AND 512
      OR p_token !~ ('^(ExponentPushToken|ExpoPushToken)' || chr(91) || '[A-Za-z0-9+/_=-]+' || chr(93) || '$')
      OR p_subscription IS NOT NULL
    THEN
      RAISE EXCEPTION 'Invalid Android push device' USING errcode = '22023';
    END IF;

    INSERT INTO public.push_devices (
      user_id, platform, token, subscription, enabled,
      last_seen_at, updated_at
    )
    VALUES (
      v_user_id, 'android', p_token, NULL, true, now(), now()
    )
    ON CONFLICT (token) WHERE platform = 'android'
    DO UPDATE SET
      user_id = EXCLUDED.user_id,
      enabled = true,
      registration_generation =
        public.push_devices.registration_generation + 1,
      last_seen_at = now(),
      updated_at = now();

  ELSIF p_platform = 'web' THEN
    IF p_token IS NOT NULL
      OR jsonb_typeof(p_subscription) IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_subscription->'endpoint') IS DISTINCT FROM 'string'
      OR char_length(coalesce(p_subscription->>'endpoint', '')) NOT BETWEEN 20 AND 2048
      OR (p_subscription->>'endpoint') !~ '^https://'
      OR jsonb_typeof(p_subscription->'keys') IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_subscription->'keys'->'p256dh') IS DISTINCT FROM 'string'
      OR char_length(coalesce(p_subscription->'keys'->>'p256dh', '')) NOT BETWEEN 20 AND 256
      OR jsonb_typeof(p_subscription->'keys'->'auth') IS DISTINCT FROM 'string'
      OR char_length(coalesce(p_subscription->'keys'->>'auth', '')) NOT BETWEEN 10 AND 128
    THEN
      RAISE EXCEPTION 'Invalid web push device' USING errcode = '22023';
    END IF;

    INSERT INTO public.push_devices (
      user_id, platform, token, subscription, enabled,
      last_seen_at, updated_at
    )
    VALUES (
      v_user_id, 'web', NULL, p_subscription, true, now(), now()
    )
    ON CONFLICT ((subscription->>'endpoint')) WHERE platform = 'web'
    DO UPDATE SET
      user_id = EXCLUDED.user_id,
      subscription = EXCLUDED.subscription,
      enabled = true,
      registration_generation =
        public.push_devices.registration_generation + 1,
      last_seen_at = now(),
      updated_at = now();

  ELSE
    RAISE EXCEPTION 'Unsupported push platform' USING errcode = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_device(text, text, jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_device(text, text, jsonb)
  TO authenticated;

-- A non-login group role for a separately provisioned worker login.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'rentmate_push_worker'
  ) THEN
    CREATE ROLE rentmate_push_worker NOLOGIN;
  END IF;
END;
$$;

GRANT USAGE ON SCHEMA private TO rentmate_push_worker;
REVOKE CREATE ON SCHEMA private FROM rentmate_push_worker;

-- Disable only the exact device registration used by the failed send.
-- The worker must supply its captured row ID, owner, platform, endpoint/token,
-- and registration generation. A stale receipt matches zero rows.
CREATE OR REPLACE FUNCTION private.disable_push_device_if_current(
  p_device_id uuid,
  p_user_id uuid,
  p_platform text,
  p_token_or_endpoint text,
  p_registration_generation bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated integer;
BEGIN
  IF p_device_id IS NULL
    OR p_user_id IS NULL
    OR p_platform IS NULL
    OR p_platform NOT IN ('android', 'web')
    OR p_token_or_endpoint IS NULL
    OR p_registration_generation IS NULL
    OR p_registration_generation < 1
  THEN
    RAISE EXCEPTION 'Invalid device cleanup request'
      USING errcode = '22023';
  END IF;

  UPDATE public.push_devices AS d
  SET enabled = false,
      updated_at = now()
  WHERE d.id = p_device_id
    AND d.user_id = p_user_id
    AND d.platform = p_platform
    AND d.registration_generation = p_registration_generation
    AND d.enabled = true
    AND (
      (p_platform = 'android' AND d.token = p_token_or_endpoint)
      OR
      (p_platform = 'web'
       AND d.subscription->>'endpoint' = p_token_or_endpoint)
    );

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;

REVOKE ALL ON FUNCTION private.disable_push_device_if_current(
  uuid, uuid, text, text, bigint
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION private.disable_push_device_if_current(
  uuid, uuid, text, text, bigint
) TO rentmate_push_worker;
