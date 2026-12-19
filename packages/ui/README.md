# @truevine/ui

Shared, framework-agnostic React primitives and semantic CSS used by
`apps/web` and `apps/admin`.

The package deliberately contains primitives rather than page or product
components. Customer and platform-admin surfaces can theme the shared
`--ds-*` tokens independently without coupling their navigation or business
workflows. Import the stylesheets from an app root layout:

```tsx
import '@truevine/ui/design-tokens.css';
import '@truevine/ui/components.css';
```

The React components expose accessible structure and interaction patterns.
Application-specific authorization, tenant context and data fetching remain in
the consuming app.
