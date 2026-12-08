/**
 * Human-readable labels for sensitive-action reason codes.
 *
 * Presentation only: the submitted values remain the API's technical codes
 * (`routine_administration`, …), and the server stays authoritative for
 * which codes are accepted. Unknown codes fall back to the raw value so a
 * future server code is never silently mislabelled.
 */
export const REASON_CODE_LABELS: Readonly<Record<string, string>> = {
  routine_administration: 'Routine administration',
  security_incident: 'Security incident',
  membership_request: 'Membership request',
  correction: 'Correction',
  customer_request: 'Customer request',
  provider_incident: 'Provider incident',
  abuse_suspected: 'Abuse suspected',
  other: 'Other',
};

export function reasonCodeLabel(code: string | null | undefined): string {
  if (!code) return 'Not recorded';
  return REASON_CODE_LABELS[code] ?? code;
}
