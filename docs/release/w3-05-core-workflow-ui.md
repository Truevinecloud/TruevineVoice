# W3-05 Core workflow UI integration — implementation record (2026-12-28)

Status: **In Progress** in `Truevine_Voice_MVP_Workplan_v4.csv`. Workplan
acceptance ("Core screens deployed to test and owner-reviewed", Live) requires
an authorized deployment and owner authenticated review; this record does not
claim completion of that live step.

## Reused implementation and evidence

The core customer workflow screens were already implemented and deployed at
`95fadbfd555a52c24ba4a92d4b681756fa7f99dc` (main now
`3c15f3fc69545486ee8f9c55fa5cf20bc2ed1d39` with the FE-006/FE-007 acceptance
record). No existing screen, API contract, permission matrix or pricing/wallet
logic was rewritten. Reused passing evidence: exact-main CI `52164417039`,
audio browser `52164416968`, campaign browser `52164417017` (60 PNGs), role-switch
`52164417038`, auth UI `52164417074`, admin-organizations `52164417011`,
billing browser, owner live Audio Library acceptance, and campaign production
acceptance. Completed manual tests were not repeated.

## Integration gaps closed here

- **Screen-level loading/error boundaries**: added `loading.tsx` and `error.tsx`
  for Audio Library, Campaigns, Contacts, Contact Groups and Reports using the
  shared `Loading` and new `ErrorState` components. Every boundary announces its
  state accessibly, states that saved data is unchanged, and offers a retry.
  The workspace-level `loading.tsx` / `error.tsx` now reuse the same components.
- **Campaign option retry against real APIs**: extracted `loadResources` in
  `campaigns-workspace.tsx` and added a `Retry loading options` action when
  contact groups or audio assets fail, instead of only telling the operator to
  refresh with no control. The builder's `Refresh choices` uses the same path.
  Read-only roles still trigger no library requests and render no buttons.
- **Accurate dashboard product status**: replaced the stale "Campaign execution,
  call history and campaign outcomes are not available yet" notice with the
  deployed reality — drafts, readiness/pricing review, analytics and call
  history are available, while live calling and payment activation remain gated
  on approved tariffs and provider authorization.

## Verification and remaining acceptance

- Local tests added/updated: `workflow-boundaries.spec.tsx` (10 boundary cases),
  `campaigns-workspace.spec.tsx` (transient option failure retry),
  `campaign-manager-permissions.spec.tsx` (dashboard status copy).
- Required CI checks run on the W3-05 PR before merge.
- Remaining: authorized deployment of the merged W3-05 SHA and owner
  authenticated review of the core screens on
  `https://voice.truevinecloud.online/app` (Live). Externally blocked
  dependencies remain W3-04 approved tariffs and W4-01 provider authorization /
  issue #89; no tariff, provider, real call, SMS, payment or wallet action was
  taken. Audio UI polish remains a separate P1 task
  (`docs/release/audio-ui-polish-2026-12-28.md`).
