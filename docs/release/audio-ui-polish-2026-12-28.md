# Audio UI polish — separate follow-up task (2026-12-28)

Status: **Implementation complete; hosted and authenticated live acceptance
pending.** This task remains separate from the already complete FE-007 / W3-02
functional acceptance.

This record tracks **visual/interaction polish only**, separately from the
functional and security acceptance of FE-006 / W3-01 (Audio library + storage)
and FE-007 / W3-02 (Recording + basic TTS). None of these defects blocks the
mandatory upload, playback, deletion, quota, recording, TTS, campaign-reference,
tenant-isolation or permission criteria. No code changes for these defects were
made in the FE-006/FE-007 acceptance pass; the deployed release is
`95fadbfd555a52c24ba4a92d4b681756fa7f99dc`.

## Observed defects

1. **Duplicate audio preview players** — a saved/recorded asset shows more than
   one preview/playback player in the same view. Consolidate on the shared
   `SavedAudioPlayer` / single preview control.
2. **Horizontal scrolling inside the recording modal** — modal content overflows
   horizontally at narrow widths; constrain content and controls to the modal
   viewport without page-level horizontal scroll.
3. **Inconsistent recording duration displays** — duration text is formatted
   differently between the live timer, preview and saved asset metadata. Use one
   documented duration format across recording, preview and library views.
4. **Incorrect recording success colours** — success/status styling uses the
   wrong semantic colour. Align with the existing status palette and contrast
   expectations.
5. **Responsive modal sizing and button placement** — modal width/height and
   footer/action button order or placement are inconsistent across breakpoints,
   including small mobile viewports. Use the established modal layout and touch
   targets.

## Acceptance for the polish task

- Reproduce each defect with the hosted `Audio Library browser regression`
  screenshots (`audio-browser.yml`) at the supported widths, plus a live
  authenticated check on `https://voice.truevinecloud.online/app/audio`.
- Fix the UI without changing the audio API contract, quota rules, permission
  matrix, ledger or provider behaviour.
- Add or update browser/unit assertions covering single preview player, no
  modal horizontal overflow, consistent duration format, success status styling
  and responsive modal footer placement.
- Pass the required CI checks before any separately authorized deployment.

## Implementation record

The focused FE-007 polish branch keeps the existing recording engine, API
contract, quota enforcement, tenant isolation, permissions, idempotency and
failure recovery unchanged.

- Saved assets and local recording previews now use one accessible custom
  transport. The underlying `<audio>` element remains the playback engine but
  no longer exposes a second native controls surface.
- Recording, pause and captured states use distinct semantic red, amber and
  emerald treatments. Saving and error phases have explicit status styling,
  while the existing save-failure path continues to preserve the captured blob
  and reuse its idempotency key.
- Captured duration starts from the timer fallback and is replaced by rounded
  audio metadata when the preview reports a finite duration. The captured
  summary, preview transport and saved-library metadata use the same `m:ss`
  format.
- Modal width, max height, overflow containment, field sizing, action wrapping
  and mobile footer layout were tightened for 320px through 1920px viewports.
- Unit coverage now asserts the single playback surface, metadata-driven
  captured duration, semantic paused/error/success states and preserved
  preview behavior. The hosted audio regression captures recorder screenshots
  at 320, 390, 768, 1024, 1440 and 1920px and checks for duplicate native
  players and modal overflow.

## Tracker reconciliation

`FE-007 / W3-02 Recording + basic TTS` remains **Complete** in
`Truevine_Voice_MVP_Workplan_v4.csv`; the functional task is not being
reopened. The five visual defects are tracked here as the separate P1 polish
task. This record should move to **Complete** only after the hosted checks and
the authenticated live screenshot review pass; no production deployment or
owner review is claimed by this implementation record.

## Ownership and priority

P1 visual/UX follow-up to W3-01/W3-02; customer-facing polish, not a release
block for the already accepted audio functionality. No infrastructure, R2, paid
services, real calls, SMS, payments or wallet changes are involved.
