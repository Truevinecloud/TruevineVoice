# W1-11 follow-up: Admin nested `<main>` elements

## Status

Deferred as a separate technical-debt item. This is not a silent accessibility
waiver: the issue is recorded here with the affected files and must be handled
by a dedicated Admin semantics cleanup.

## Finding

`apps/admin/src/app/PlatformShell.tsx` provides the shell landmark
`<main id="main-content">`. At the time of W1-11 acceptance, 22 pre-existing
Admin source files still render 32 page-level `<main>` elements inside that
shell. The shell file also contains two alternate shell branches; those are
excluded from the page-level count:

- `apps/admin/src/app/billing/page.tsx`
- `apps/admin/src/app/operations-dashboard.tsx`
- `apps/admin/src/app/organizations/invitations/page.tsx`
- `apps/admin/src/app/organizations/page.tsx`
- `apps/admin/src/app/organizations/[organizationId]/page.tsx`
- `apps/admin/src/app/organizations/[organizationId]/tariffs/page.tsx`
- `apps/admin/src/app/platform-admin/platform-admin-ui.tsx`
- `apps/admin/src/app/route-alias.tsx`
- `apps/admin/src/app/roles/page.tsx`
- `apps/admin/src/app/settings/email-providers/page.tsx`
- `apps/admin/src/app/settings/page.tsx`
- `apps/admin/src/app/settings/payments/page.tsx`
- `apps/admin/src/app/settings/voice-providers/page.tsx`
- `apps/admin/src/app/support/customers/page.tsx`
- `apps/admin/src/app/support/customers/[organizationId]/customer-detail.tsx`
- `apps/admin/src/app/support/diagnostics/page.tsx`
- `apps/admin/src/app/support/page.tsx`
- `apps/admin/src/app/support/users/page.tsx`
- `apps/admin/src/app/support/users/[userId]/user-detail.tsx`
- `apps/admin/src/app/technical/audit/page.tsx`
- `apps/admin/src/app/technical/technical-resource.tsx`
- `apps/admin/src/app/users/page.tsx`

## W1-11 boundary

W1-11 acceptance covers the shell landmark, skip link, responsive layout,
navigation behavior, focus behavior and component accessibility baseline. The
shell now supplies one stable `main-content` target, and the acceptance matrix
verified that target and navigation behavior at all required widths. Converting
the pre-existing page roots is a broad Admin content-landmark refactor and is
not required to establish or verify the W1-11 shell; it is explicitly deferred
instead of being marked fixed.

The follow-up should replace each nested page-level `<main>` with a suitable
`<section>` or `<div>`, preserving page-specific classes and tests, then add a
structural accessibility assertion across all Admin routes.
