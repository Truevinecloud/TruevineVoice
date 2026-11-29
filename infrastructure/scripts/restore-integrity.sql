-- Read-only W6-03 integrity evidence. Output contains counts and an opaque
-- wallet projection digest only; no tenant ids or record contents are emitted.
SELECT 'R|users|' || count(*) FROM users;
SELECT 'R|wallet_entries|' || count(*) FROM wallet_entries;
SELECT 'R|voice_usage_quotes|' || count(*) FROM voice_usage_quotes;
SELECT 'R|voice_usage_events|' || count(*) FROM voice_usage_events;
SELECT 'R|voice_usage_reversals|' || count(*) FROM voice_usage_reversals;
SELECT 'R|campaign_dispatch_reservations|' || count(*) FROM campaign_dispatch_reservations;
SELECT 'R|voice_callback_bindings|' || count(*) FROM voice_callback_bindings;
SELECT 'R|voice_callback_receipts|' || count(*) FROM voice_callback_receipts;
SELECT 'R|call_initiation_reconciliations|' || count(*) FROM call_initiation_reconciliations;
SELECT 'R|migration_history|' || count(*) FROM _prisma_migrations;
SELECT 'R|top_up_requests|' || count(*) FROM top_up_requests;
SELECT 'R|payment_intents|' || count(*) FROM payment_intents;
SELECT 'R|payment_attempts|' || count(*) FROM payment_attempts;
SELECT 'R|payment_provider_events|' || count(*) FROM payment_provider_events;
SELECT 'R|campaigns|' || count(*) FROM campaigns;
SELECT 'R|campaign_recipients|' || count(*) FROM campaign_recipients;
SELECT 'R|campaign_executions|' || count(*) FROM campaign_executions;
SELECT 'R|call_attempts|' || count(*) FROM call_attempts;
SELECT 'R|call_operations|' || count(*) FROM call_operations;
SELECT 'R|call_events|' || count(*) FROM call_events;
SELECT 'R|sms_fallback_operations|' || count(*) FROM sms_fallback_operations;
SELECT 'R|contacts|' || count(*) FROM contacts;
SELECT 'R|contact_groups|' || count(*) FROM contact_groups;
SELECT 'R|contact_group_members|' || count(*) FROM contact_group_members;
SELECT 'R|campaign_audience_groups|' || count(*) FROM campaign_audience_groups;
SELECT 'R|audio_assets|' || count(*) FROM audio_assets;
SELECT 'R|audio_asset_usage|' || count(*) FROM audio_asset_usage;

-- Wallet balance is derived from the append-only ledger, separately by
-- organization and currency. Hash the projection so operational output does
-- not disclose tenant balances. There is no mutable wallet-balance row to
-- reconcile against in this schema.
SELECT 'W|ledger_projection|' || md5(COALESCE(string_agg(
  organization_id::text || ':' || currency || ':' || balance_minor::text,
  '|' ORDER BY organization_id, currency), ''))
  FROM (SELECT organization_id, currency, sum(amount_minor) AS balance_minor
          FROM wallet_entries GROUP BY organization_id, currency) balances;
SELECT 'W|migration_history|' || md5(COALESCE(string_agg(
  migration_name || ':' || COALESCE(checksum, '') || ':' || COALESCE(finished_at::text, '') || ':' || COALESCE(rolled_back_at::text, ''),
  '|' ORDER BY migration_name), '')) FROM _prisma_migrations;
SELECT 'I|callback_receipt_status|' || status || '|' || count(*)
  FROM voice_callback_receipts GROUP BY status ORDER BY status;
SELECT 'I|callback_receipts_awaiting_binding|' || count(*)
  FROM voice_callback_receipts r WHERE NOT EXISTS (
    SELECT 1 FROM voice_callback_bindings b
    WHERE b.source = r.source AND b.session_id = r.session_id
  );
SELECT 'I|campaign_status|' || status || '|' || count(*)
  FROM campaigns GROUP BY status ORDER BY status;
SELECT 'I|reservation_state|' || state || '|' || count(*)
  FROM campaign_dispatch_reservations GROUP BY state ORDER BY state;
SELECT 'I|public_index_count|' || count(*) FROM pg_index i
  JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public';
SELECT 'I|public_foreign_key_count|' || count(*) FROM pg_constraint
  WHERE connamespace = 'public'::regnamespace AND contype = 'f';

-- Billing integrity follows the immutable usage/ledger relationships in the
-- deployed schema. Amounts are compared as PostgreSQL BIGINT values.
SELECT 'X|usage_quote_event|' || count(*)
  FROM voice_usage_events e
  LEFT JOIN voice_usage_quotes q
    ON q.organization_id = e.organization_id AND q.id = e.quote_id
  LEFT JOIN wallet_entries w
    ON w.organization_id = e.organization_id AND w.id = e.debit_entry_id
  LEFT JOIN call_attempts a
    ON a.organization_id = e.organization_id AND a.id = e.attempt_id
  LEFT JOIN voice_callback_bindings b
    ON b.source = e.source AND b.session_id = e.session_id
   AND b.organization_id = e.organization_id AND b.attempt_id = e.attempt_id
  WHERE q.id IS NULL OR w.id IS NULL OR a.id IS NULL OR b.source IS NULL
     OR q.attempt_id <> e.attempt_id OR q.customer_charge_minor <> e.customer_charge_minor
     OR q.currency <> e.currency OR q.pricing_version <> e.pricing_version
     OR w.amount_minor <> -e.customer_charge_minor OR w.currency <> e.currency
     OR e.customer_charge_minor < 0 OR e.billed_seconds < 0;
SELECT 'X|usage_reversal_ledger|' || count(*)
  FROM voice_usage_reversals r
  LEFT JOIN voice_usage_events e
    ON e.organization_id = r.organization_id AND e.id = r.usage_event_id
  LEFT JOIN wallet_entries w
    ON w.organization_id = r.organization_id AND w.id = r.credit_entry_id
  WHERE e.id IS NULL OR w.id IS NULL OR w.amount_minor <> e.customer_charge_minor
     OR w.currency <> e.currency;
SELECT 'X|usage_ledger_orphan|' || count(*)
  FROM wallet_entries w
  WHERE (w.reference LIKE 'voice-usage:%' AND NOT EXISTS (
    SELECT 1 FROM voice_usage_events e
    WHERE e.organization_id = w.organization_id AND e.debit_entry_id = w.id
  )) OR (w.reference LIKE 'voice-usage-reversal:%' AND NOT EXISTS (
    SELECT 1 FROM voice_usage_reversals r
    WHERE r.organization_id = w.organization_id AND r.credit_entry_id = w.id
  ));
SELECT 'X|payment_wallet_credit|' || count(*)
  FROM wallet_entries w JOIN payment_intents p
    ON p.organization_id = w.organization_id AND p.id = w.payment_intent_id
  WHERE w.amount_minor <> p.amount_minor OR w.currency <> p.currency;
SELECT 'X|reservation_state|' || count(*) FROM campaign_dispatch_reservations
  WHERE state NOT IN ('HELD', 'SETTLED', 'RELEASED') OR amount_minor <= 0 OR currency <> 'UGX';
SELECT 'X|duplicate_attempt_reservation|' || COALESCE(sum(n - 1), 0)
  FROM (SELECT count(*) AS n FROM campaign_dispatch_reservations
        GROUP BY organization_id, attempt_id HAVING count(*) > 1) duplicates;
SELECT 'X|reservation_attempt|' || count(*)
  FROM campaign_dispatch_reservations r LEFT JOIN call_attempts a
    ON a.organization_id = r.organization_id AND a.id = r.attempt_id
  WHERE a.id IS NULL;
SELECT 'X|call_initiation_attempt|' || count(*)
  FROM call_initiation_reconciliations r LEFT JOIN call_attempts a
    ON a.organization_id = r.organization_id AND a.id = r.attempt_id
  WHERE a.id IS NULL;
SELECT 'X|incomplete_migration|' || count(*) FROM _prisma_migrations
  WHERE finished_at IS NULL AND rolled_back_at IS NULL;
SELECT 'X|invalid_public_index|' || count(*)
  FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public' AND (NOT i.indisvalid OR NOT i.indisready);

-- Every X/TI count is a fail-closed invariant and must be zero.
SELECT 'TI|wallet_entries|' || count(*) FROM wallet_entries w LEFT JOIN organizations o ON w.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|voice_usage_quotes|' || count(*) FROM voice_usage_quotes v LEFT JOIN organizations o ON v.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|voice_usage_events|' || count(*) FROM voice_usage_events v LEFT JOIN organizations o ON v.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|voice_usage_reversals|' || count(*) FROM voice_usage_reversals v LEFT JOIN organizations o ON v.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|campaign_dispatch_reservations|' || count(*) FROM campaign_dispatch_reservations r LEFT JOIN organizations o ON r.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|voice_callback_bindings|' || count(*) FROM voice_callback_bindings b LEFT JOIN organizations o ON b.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|call_initiation_reconciliation|' || count(*) FROM call_initiation_reconciliations r LEFT JOIN organizations o ON r.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|voice_callback_binding_attempt|' || count(*)
  FROM voice_callback_bindings b LEFT JOIN call_attempts a
    ON a.organization_id = b.organization_id AND a.id = b.attempt_id
  WHERE a.id IS NULL;
SELECT 'TI|top_up_requests|' || count(*) FROM top_up_requests t LEFT JOIN organizations o ON t.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|payment_intents|' || count(*) FROM payment_intents p LEFT JOIN organizations o ON p.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|payment_attempts|' || count(*) FROM payment_attempts p LEFT JOIN organizations o ON p.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|payment_provider_events|' || count(*) FROM payment_provider_events p LEFT JOIN organizations o ON p.organization_id = o.id WHERE p.organization_id IS NOT NULL AND o.id IS NULL;
SELECT 'TI|campaigns|' || count(*) FROM campaigns c LEFT JOIN organizations o ON c.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|campaign_recipients|' || count(*) FROM campaign_recipients cr LEFT JOIN organizations o ON cr.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|campaign_executions_organization|' || count(*) FROM campaign_executions ce LEFT JOIN organizations o ON ce.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|call_attempts|' || count(*) FROM call_attempts ca LEFT JOIN organizations o ON ca.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|sms_fallback_operations|' || count(*) FROM sms_fallback_operations s LEFT JOIN organizations o ON s.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|contacts|' || count(*) FROM contacts c LEFT JOIN organizations o ON c.organization_id = o.id WHERE o.id IS NULL;
SELECT 'TI|top_up_creator_membership|' || count(*) FROM top_up_requests t LEFT JOIN memberships m ON m.organization_id = t.organization_id AND m.user_id = t.created_by_user_id WHERE m.user_id IS NULL;
SELECT 'TI|campaign_recipients_campaign|' || count(*) FROM campaign_recipients cr LEFT JOIN campaigns c ON c.organization_id = cr.organization_id AND c.id = cr.campaign_id WHERE c.id IS NULL;
SELECT 'TI|campaign_recipients_contact|' || count(*) FROM campaign_recipients cr LEFT JOIN contacts c ON c.organization_id = cr.organization_id AND c.id = cr.contact_id WHERE c.id IS NULL;
SELECT 'TI|campaign_executions|' || count(*) FROM campaign_executions ce LEFT JOIN campaigns c ON ce.organization_id = c.organization_id AND ce.campaign_id = c.id WHERE c.id IS NULL;
SELECT 'TI|call_attempts_execution|' || count(*) FROM call_attempts ca LEFT JOIN campaign_executions ce ON ce.organization_id = ca.organization_id AND ce.campaign_id = ca.campaign_id AND ce.id = ca.execution_id WHERE ce.id IS NULL;
SELECT 'TI|call_attempts_recipient|' || count(*) FROM call_attempts ca LEFT JOIN campaign_recipients cr ON cr.organization_id = ca.organization_id AND cr.campaign_id = ca.campaign_id AND cr.id = ca.recipient_id WHERE cr.id IS NULL;
SELECT 'TI|call_operations_attempt|' || count(*) FROM call_operations co LEFT JOIN call_attempts ca ON ca.organization_id = co.organization_id AND ca.id = co.attempt_id WHERE ca.id IS NULL;
SELECT 'TI|call_events_attempt|' || count(*) FROM call_events ce LEFT JOIN call_attempts ca ON ca.organization_id = ce.organization_id AND ca.id = ce.attempt_id WHERE ca.id IS NULL;
SELECT 'TI|campaign_audio_asset|' || count(*) FROM campaigns c LEFT JOIN audio_assets a ON a.organization_id = c.audio_organization_id AND a.id = c.audio_asset_id WHERE (c.audio_organization_id IS NULL) <> (c.audio_asset_id IS NULL) OR (c.audio_asset_id IS NOT NULL AND a.id IS NULL);
SELECT 'TI|contact_group_members_group|' || count(*) FROM contact_group_members gm LEFT JOIN contact_groups g ON g.organization_id = gm.organization_id AND g.id = gm.group_id WHERE g.id IS NULL;
SELECT 'TI|contact_group_members_contact|' || count(*) FROM contact_group_members gm LEFT JOIN contacts c ON c.organization_id = gm.organization_id AND c.id = gm.contact_id WHERE c.id IS NULL;
SELECT 'TI|campaign_audience_groups_campaign|' || count(*) FROM campaign_audience_groups ag LEFT JOIN campaigns c ON c.organization_id = ag.organization_id AND c.id = ag.campaign_id WHERE c.id IS NULL;
SELECT 'TI|campaign_audience_groups_group|' || count(*) FROM campaign_audience_groups ag LEFT JOIN contact_groups g ON g.organization_id = ag.organization_id AND g.id = ag.group_id WHERE g.id IS NULL;
SELECT 'TI|audio_asset_usage_asset|' || count(*) FROM audio_asset_usage u LEFT JOIN audio_assets a ON a.organization_id = u.organization_id AND a.id = u.asset_id WHERE a.id IS NULL;
SELECT 'TI|audio_asset_usage_campaign|' || count(*) FROM audio_asset_usage u LEFT JOIN campaigns c ON c.organization_id = u.organization_id AND c.id = u.campaign_id WHERE u.campaign_id IS NOT NULL AND c.id IS NULL;
SELECT 'TI|wallet_payment_intent|' || count(*) FROM wallet_entries w LEFT JOIN payment_intents p ON p.organization_id = w.organization_id AND p.id = w.payment_intent_id WHERE w.payment_intent_id IS NOT NULL AND (p.id IS NULL OR p.currency <> w.currency);
SELECT 'TI|payment_attempt_intent|' || count(*) FROM payment_attempts pa LEFT JOIN payment_intents p ON p.organization_id = pa.organization_id AND p.id = pa.payment_intent_id WHERE p.id IS NULL;
SELECT 'TI|payment_event_intent|' || count(*) FROM payment_provider_events pe LEFT JOIN payment_intents p ON p.organization_id = pe.organization_id AND p.id = pe.payment_intent_id WHERE pe.payment_intent_id IS NOT NULL AND (pe.organization_id IS NULL OR p.id IS NULL);
SELECT 'TI|duplicate_wallet_reference|' || COALESCE(sum(duplicates - 1), 0) FROM (SELECT count(*) AS duplicates FROM wallet_entries GROUP BY organization_id, reference HAVING count(*) > 1) d;
SELECT 'TI|duplicate_wallet_payment_intent|' || COALESCE(sum(duplicates - 1), 0) FROM (SELECT count(*) AS duplicates FROM wallet_entries WHERE payment_intent_id IS NOT NULL GROUP BY organization_id, payment_intent_id HAVING count(*) > 1) d;
SELECT 'TI|unvalidated_foreign_keys|' || count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype = 'f' AND NOT convalidated;
SELECT 'FK|' || conname || '|' || conrelid::regclass::text || '|' || pg_get_constraintdef(oid)
  FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype = 'f' ORDER BY 1;
