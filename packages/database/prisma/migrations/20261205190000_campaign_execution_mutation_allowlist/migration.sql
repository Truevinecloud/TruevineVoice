-- Tighten campaign execution updates to an explicit mutable-column allowlist.
CREATE OR REPLACE FUNCTION guard_campaign_execution_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  allowed campaign_executions%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Call history is immutable' USING ERRCODE='23514';
  END IF;

  allowed := OLD;
  allowed.status := NEW.status;
  allowed.scheduled_at := NEW.scheduled_at;
  allowed.dispatch_epoch := NEW.dispatch_epoch;
  allowed.updated_at := NEW.updated_at;

  IF NEW IS DISTINCT FROM allowed THEN
    RAISE EXCEPTION 'Campaign execution field is immutable' USING ERRCODE='23514';
  END IF;

  RETURN NEW;
END $$;
