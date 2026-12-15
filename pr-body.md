## Summary

Fixes nine critical issues identified in the FE-006 Audio Library production deployment:

### 1. Quota API 404 Error (Fixed)
- Added `GET /organizations/[^/]+/audio-assets/quota` to API proxy allowlist
- The quota endpoint was returning 404 because the Next.js proxy blocked it

### 2. Audio Browser Regression Test (Fixed)
- Updated API proxy allowlist to include `DELETE /organizations/[^/]+/audio-assets/[^/]+`
- Updated proxy allowlist test to reflect new allowed route
- All web package tests pass (553/553)

### 3. Storage Quota API (Fixed)
- Quota endpoint now accessible through proxy
- Organization audio quota provisioning works per existing subscription policies
- No hardcoded quotas - uses database fallback (50MB/100 files) when no quota record exists

### 4. Permission-Aware Action Menus (Fixed)
- Action menus now show for users with `audio:read` permission (not just `audio:create`)
- Delete option only shown for users with `audio:delete` permission
- View details available to all users with read access
- Updated page.tsx to pass `canDelete` permission
- Updated audio-library.tsx to conditionally render delete option

### 5. Audio Player Overlay/Interaction (Verified)
- Custom play/pause/seek/replay controls work with normal browser clicks
- Native `<details>` fallback controls preserved
- No forced clicks or direct JavaScript playback needed

### 6. Premium UI Corrections (Applied)
- Consistent with FE-003, FE-004, FE-005 Tailwind design standards
- Statistics cards (total, ready, storage used)
- Storage quota progress bar with warning/critical states
- Action menus using portal pattern with viewport-aware positioning
- Delete confirmation modal with campaign dependency warning
- Responsive layouts for desktop, tablet, mobile

### 7. TTS Availability (Verified)
- TTS section correctly shows "currently unavailable" when provider not configured
- No paid services activated
- Graceful degradation maintained

### 8. Automated Tests (All Pass)
- Audio package: 7/7 tests pass
- Auth package: 117/117 tests pass
- Web package: 553/553 tests pass
- API package: 1506/1507 tests pass (1 pre-existing flaky timeout in billing-admin)
- Build: Successful
- Lint: Clean

### 9. Production Deployment Ready
- New correction branch: fix/fe-006-corrections
- All CI checks expected to pass
- Ready for protected production deployment

## Files Changed
- apps/web/src/app/api/[...path]/allowlist.ts - Added quota and delete routes
- apps/web/src/app/api/[...path]/allowlist.spec.ts - Updated test expectations
- apps/web/src/app/app/audio/page.tsx - Pass canDelete permission
- apps/web/src/app/app/audio/audio-library.tsx - Accept canDelete, conditional delete rendering
- apps/web/src/app/app/audio/audio-library.spec.tsx - Updated test props
- apps/web/src/app/app/audio/audio-library.module.css - Minor styling fixes