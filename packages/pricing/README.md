# @truevine/pricing

W3-04 remains **In Progress**. Draft review reads pricing from the tenant-scoped preflight response. The API returns `unavailable` until approved rating rules are integrated. The UI can render a server estimate and formats its values without computing charges. Updating the draft or running preflight again invalidates the previous review result.

This package accepts rated line items, a wallet snapshot and a spending cap in integer minor units. It rejects invalid currencies and amounts, expired data and aggregate overflow. Its cap and shortfall results describe an estimate. Execution must independently revalidate the price and funding inside the applicable financial transaction. Existing execution gates remain in force.

Isolated tests supply synthetic rated line items. This increment introduces no configured rates, wallet reads or writes, execution authorizations, or migrations.

Activation requires signed MVP v5.1 Section 16 and the approved effective-dated tariff schedule. Confirm destination categories, minimums and billing increments, duration and retry assumptions, currency and rounding, taxes or markup, version approval, expiry and refresh rules, wallet visibility by role, and reservation and spending-cap enforcement policy. Commercial activation requires separate approval.
