-- RentMate transactional push outbox.
-- Database-only foundation: no provider calls and no delivery activation.

CREATE TABLE private.push_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Stable source-event key prevents duplicate queue entries.
  event_key text NOT NULL UNIQUE
    CHECK (char_length(event_key) BETWEEN 1 AND 256),

  recipient_id uuid NOT NULL
    REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Must equal PushEventKind in apps/api/src/push/payload.ts: a kind the API
  -- has no copy for could be queued but never delivered.
  event_kind text NOT NULL
    CHECK (event_kind IN (
      'like_received',
      'match_created',
      'message_received',
      'booking_requested',
      'booking_accepted',
      'booking_confirmed',
      'booking_cancelled',
      'booking_reminder',
      'call_incoming',
      'call_missed',
      'nearby_activity',
      'verification_update',
      'account_safety_update'
    )),

  -- Internal reference only. Never copy this into notification content.
  entity_id uuid,

  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'processed', 'dead')),

  attempt_count integer NOT NULL DEFAULT 0
    CHECK (attempt_count >= 0),

  available_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  claim_token uuid,
  processed_at timestamptz,

  -- Store machine-readable codes only, never provider response bodies
  -- or personal notification content.
  last_error_code text
    CHECK (last_error_code IS NULL OR char_length(last_error_code) <= 128),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CHECK (
    (status = 'processing' AND claimed_at IS NOT NULL AND claim_token IS NOT NULL)
    OR
    (status <> 'processing' AND claimed_at IS NULL AND claim_token IS NULL)
  ),

  CHECK (
    (status = 'processed' AND processed_at IS NOT NULL)
    OR
    (status <> 'processed' AND processed_at IS NULL)
  )
);

CREATE INDEX push_outbox_pending_idx
  ON private.push_outbox (available_at, created_at)
  WHERE status = 'pending';

CREATE INDEX push_outbox_processing_idx
  ON private.push_outbox (claimed_at)
  WHERE status = 'processing';

-- Only trusted database-side business functions should enqueue events.
CREATE OR REPLACE FUNCTION private.enqueue_push_event(
  p_event_key text,
  p_recipient_id uuid,
  p_event_kind text,
  p_entity_id uuid DEFAULT NULL,
  p_available_at timestamptz DEFAULT now()
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_event_key IS NULL
     OR char_length(p_event_key) NOT BETWEEN 1 AND 256
     OR p_recipient_id IS NULL
     OR p_event_kind NOT IN (
       'like_received',
       'match_created',
       'message_received',
       'booking_requested',
       'booking_accepted',
       'booking_confirmed',
       'booking_cancelled',
       'booking_reminder',
       'call_incoming',
       'call_missed',
       'nearby_activity',
       'verification_update',
       'account_safety_update'
     )
     OR p_available_at IS NULL
  THEN
    RAISE EXCEPTION 'Invalid push outbox event'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.push_outbox (
    event_key,
    recipient_id,
    event_kind,
    entity_id,
    available_at
  )
  VALUES (
    p_event_key,
    p_recipient_id,
    p_event_kind,
    p_entity_id,
    p_available_at
  )
  ON CONFLICT (event_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id
      INTO v_id
      FROM private.push_outbox
     WHERE event_key = p_event_key;
  END IF;

  RETURN v_id;
END;
$$;

-- No direct access for application roles. Worker permissions will be
-- introduced separately with narrowly scoped claim/acknowledgement functions.
REVOKE ALL ON TABLE private.push_outbox
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION private.enqueue_push_event(
  text, uuid, text, uuid, timestamptz
) FROM PUBLIC, anon, authenticated, service_role;

