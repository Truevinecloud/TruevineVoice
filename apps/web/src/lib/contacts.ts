import { request } from './api';

/** Public fields returned by the existing Contacts API. Phone is server-normalized. */
export interface Contact {
  readonly id: string;
  readonly phone: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly voiceConsent: 'RECORDED' | 'NOT_RECORDED';
  readonly voiceConsentAt: string | null;
  readonly suppressed: boolean;
  readonly suppressedAt: string | null;
  readonly groups?: readonly { readonly id: string; readonly name: string }[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ContactPage {
  readonly items: readonly Contact[];
  readonly nextCursor: string | null;
}

export function contactsPath(organizationId: string): string {
  return `/organizations/${encodeURIComponent(organizationId)}/contacts`;
}

export function contactPath(organizationId: string, contactId: string): string {
  return `${contactsPath(organizationId)}/${encodeURIComponent(contactId)}`;
}

/** Server-side list filters. Every value is optional and validated by the API. */
export interface ContactListQuery {
  readonly cursor?: string;
  readonly limit?: number;
  readonly search?: string;
  readonly groupId?: string;
  readonly status?: 'active' | 'suppressed';
  readonly consent?: 'recorded' | 'not_recorded';
}

/** Organization-wide directory totals from the bounded stats endpoint. */
export interface ContactCounts {
  readonly total: number;
  readonly active: number;
  readonly suppressed: number;
  readonly consented: number;
}

export function contactStats(organizationId: string): Promise<ContactCounts> {
  return request(`${contactsPath(organizationId)}/stats`);
}

export function listContacts(
  organizationId: string,
  query: ContactListQuery = {},
): Promise<ContactPage> {
  const params = new URLSearchParams({ limit: String(query.limit ?? 50) });
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.search?.trim()) params.set('search', query.search.trim());
  if (query.groupId) params.set('groupId', query.groupId);
  if (query.status) params.set('status', query.status);
  if (query.consent) params.set('consent', query.consent);
  return request(`${contactsPath(organizationId)}?${params}`);
}

/** Hard cap on pages followed by searchContacts, so a very broad match cannot page forever. */
export const CONTACT_SEARCH_MAX_PAGES = 20;

export interface ContactSearchResult extends ContactPage {
  /** True when the page cap stopped the scan while more matches existed. */
  readonly truncated: boolean;
}

/**
 * Finds contacts matching a search across the organization, used by the
 * group-membership picker. The filtering happens on the server; the client
 * only follows cursors up to CONTACT_SEARCH_MAX_PAGES. When the cap stops
 * the scan early, `truncated` is set so the UI can tell the user that more
 * matches exist instead of silently omitting them. The contacts directory
 * itself uses single filtered pages with "Load more" instead.
 */
export async function searchContacts(
  organizationId: string,
  query: string,
): Promise<ContactSearchResult> {
  const items: Contact[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let truncated = false;
  for (let pageNumber = 0; pageNumber < CONTACT_SEARCH_MAX_PAGES; pageNumber += 1) {
    const page = await listContacts(organizationId, {
      cursor,
      search: query.trim() || undefined,
    });
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
    if (!cursor) break;
    if (seen.has(cursor)) throw new Error('Repeated contact cursor');
    seen.add(cursor);
    if (pageNumber === CONTACT_SEARCH_MAX_PAGES - 1) truncated = true;
  }
  return { items, nextCursor: null, truncated };
}

/** The reasons the API accepts when a contact is suppressed. */
export const SUPPRESSION_REASONS = [
  'user_opt_out',
  'operator_request',
  'invalid_number',
  'other',
] as const;

export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

export const SUPPRESSION_REASON_LABELS: Readonly<Record<SuppressionReason, string>> = {
  user_opt_out: 'The contact asked not to be called',
  operator_request: 'An operator decided to stop calling this contact',
  invalid_number: 'The number is invalid or unreachable',
  other: 'Another documented reason',
};

/**
 * The exact body `POST /contacts/:id/voice-consent` accepts.
 *
 * Every field is evidence the operator must supply. Nothing here is derived,
 * defaulted or inferred, and the API rejects extra or missing keys - consent is
 * never recorded on the application's behalf.
 */
export interface VoiceConsentEvidence {
  readonly consentedAt: string;
  readonly source: string;
  readonly purpose: 'voice_calling';
  readonly evidenceReference: string;
  readonly sourceVerified: true;
}

export function recordVoiceConsent(
  organizationId: string,
  contactId: string,
  evidence: VoiceConsentEvidence,
): Promise<Contact> {
  return request(`${contactPath(organizationId, contactId)}/voice-consent`, {
    method: 'POST',
    body: evidence,
  });
}

/** Suppression is recorded with a reason and cannot be reversed from this app. */
export function suppressContact(
  organizationId: string,
  contactId: string,
  reason: SuppressionReason,
): Promise<Contact> {
  return request(`${contactPath(organizationId, contactId)}/suppress`, {
    method: 'POST',
    body: { reason },
  });
}

/**
 * The API's source/evidence format: 3-128 characters beginning with an
 * alphanumeric, then alphanumerics or `._:-`. Mirrored here so the form can
 * explain the rule before a round trip, not to replace the server check.
 */
export const SAFE_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;

export function isSafeReference(value: string): boolean {
  return SAFE_REFERENCE_PATTERN.test(value.trim());
}

/**
 * The API's consent-source format: 3-80 characters beginning with an
 * alphanumeric, then alphanumerics or `._:-`.
 *
 * A source is a stable identifier (`signed_form`, `call_recording`), not a
 * description. Free text is rejected on purpose, because a source that reads
 * like a sentence tends to carry personal data and cannot be matched reliably.
 * Mirrored here so the form can explain the rule before a round trip; the
 * server still validates every request.
 */
export const SAFE_SOURCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,79}$/;

export function isSafeConsentSource(value: string): boolean {
  return SAFE_SOURCE_PATTERN.test(value.trim());
}
