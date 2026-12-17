-- Phase C manual onboarding compatibility.
--
-- A pending organization intentionally has no membership until its single owner
-- invitation is accepted. Platform authority issues that invitation from
-- outside the tenant. Once activated, the existing exactly-one-owner invariant
-- remains enforced.
BEGIN;

ALTER TABLE invitations
  DROP CONSTRAINT IF EXISTS invitation_non_owner;

CREATE OR REPLACE FUNCTION enforce_exactly_one_owner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  tenant uuid;
  organization_status "OrganizationStatus";
  owner_count bigint;
BEGIN
  IF TG_TABLE_NAME = 'organizations' THEN
    tenant := COALESCE(NEW.id, OLD.id);
  ELSE
    tenant := COALESCE(NEW.organization_id, OLD.organization_id);
  END IF;

  SELECT status INTO organization_status
    FROM organizations
    WHERE id = tenant;
  IF organization_status IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT count(*) INTO owner_count
    FROM memberships
    WHERE organization_id = tenant AND role = 'OWNER';

  IF (organization_status = 'PENDING_ACTIVATION' AND owner_count > 1)
     OR (organization_status <> 'PENDING_ACTIVATION' AND owner_count <> 1) THEN
    RAISE EXCEPTION 'Organization must retain exactly one OWNER; pending onboarding may have no owner until invitation acceptance.'
      USING ERRCODE = '23514';
  END IF;

  -- Moving a membership to a different tenant must also check the source.
  IF TG_TABLE_NAME = 'memberships' THEN
    -- Keep membership-only record fields inside this branch. PostgreSQL
    -- evaluates trigger-function record references at runtime, so a combined
    -- condition would still try to resolve OLD.organization_id when this
    -- function is called by the organizations trigger.
    IF TG_OP = 'UPDATE' AND OLD.organization_id <> NEW.organization_id THEN
      DECLARE
        source_status "OrganizationStatus";
        source_owner_count bigint;
      BEGIN
        SELECT status INTO source_status
          FROM organizations
          WHERE id = OLD.organization_id;
        SELECT count(*) INTO source_owner_count
          FROM memberships
          WHERE organization_id = OLD.organization_id AND role = 'OWNER';
        IF source_status IS NOT NULL
           AND ((source_status = 'PENDING_ACTIVATION' AND source_owner_count > 1)
             OR (source_status <> 'PENDING_ACTIVATION' AND source_owner_count <> 1)) THEN
          RAISE EXCEPTION 'Source organization must retain exactly one OWNER.'
            USING ERRCODE = '23514';
        END IF;
      END;
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION enforce_invitation_origin() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  organization_status "OrganizationStatus";
  platform_owner_author boolean;
BEGIN
  -- Leave unknown-organization errors to the existing organization FK.
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = NEW.organization_id) THEN
    RETURN NEW;
  END IF;

  SELECT status INTO organization_status
    FROM organizations
    WHERE id = NEW.organization_id;

  SELECT EXISTS (
    SELECT 1
      FROM platform_role_assignments p
      JOIN users u ON u.id = p.user_id
      WHERE p.user_id = NEW.invited_by_user_id
        AND p.role = 'PLATFORM_OWNER'
        AND p.revoked_at IS NULL
        AND u.status = 'ACTIVE'
  ) INTO platform_owner_author;

  -- OWNER is not a delegable tenant role. It is reserved for the one
  -- outstanding initial invitation for a pending onboarding organization.
  -- Resend revokes the previous row before inserting its replacement.
  IF NEW.role = 'OWNER' THEN
    IF organization_status <> 'PENDING_ACTIVATION' OR NOT platform_owner_author THEN
      RAISE EXCEPTION 'Only an active platform owner may issue the initial OWNER invitation for a pending organization.'
        USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1
        FROM invitations
        WHERE organization_id = NEW.organization_id
          AND role = 'OWNER'
          AND accepted_at IS NULL
          AND revoked_at IS NULL
          AND id <> NEW.id
    ) THEN
      RAISE EXCEPTION 'A pending organization may have only one outstanding OWNER invitation.'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  -- Tenant invitations must be authored by a member of that tenant. Manual
  -- onboarding is also allowed to issue non-owner invitations through the
  -- platform-scoped path. The HTTP permission guard remains the authority
  -- boundary.
  IF EXISTS (
    SELECT 1
      FROM memberships
      WHERE organization_id = NEW.organization_id
        AND user_id = NEW.invited_by_user_id
  ) OR platform_owner_author THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Invitation author must belong to its organization or hold active platform onboarding authority.'
    USING ERRCODE = '23514';
END $$;

-- The original trigger did not observe organization status changes. Keep the
-- deferred check on inserts and membership mutations, and also validate any
-- lifecycle transition that could move a pending organization to ACTIVE.
DROP TRIGGER IF EXISTS organizations_exactly_one_owner ON organizations;
CREATE CONSTRAINT TRIGGER organizations_exactly_one_owner
  AFTER INSERT OR UPDATE ON organizations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION enforce_exactly_one_owner();

COMMIT;
