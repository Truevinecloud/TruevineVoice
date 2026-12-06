-- Allow lifecycle status updates while keeping execution identity immutable.
DROP TRIGGER IF EXISTS executions_immutable ON campaign_executions;

CREATE OR REPLACE FUNCTION guard_campaign_execution_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Call history is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.campaign_id IS DISTINCT FROM OLD.campaign_id
    OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
    OR NEW.per_attempt_minor IS DISTINCT FROM OLD.per_attempt_minor
    OR NEW.policy_version IS DISTINCT FROM OLD.policy_version
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Campaign execution identity is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER executions_immutable BEFORE UPDATE OR DELETE ON campaign_executions
  FOR EACH ROW EXECUTE FUNCTION guard_campaign_execution_update();
