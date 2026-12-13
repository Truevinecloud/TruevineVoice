'use client';

import { useEffect, useMemo, useState } from 'react';

import { api, ApiError } from '../../lib/api';

type Role = { id: string; name: string; description: string; permissions: string[]; builtIn: boolean };
type Catalog = { platform: Role[]; organization: Role[]; permissionCatalog: { code: string; namespace: string }[] };

function label(value: string) {
  return value.replace(/[:_]/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function RolesPage() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    void api<Catalog>('/platform/admin/role-catalog').then(setCatalog).catch((caught) => setError(caught instanceof ApiError ? caught.detail ?? 'Role catalog unavailable.' : 'Role catalog unavailable.'));
  }, []);
  const permissions = useMemo(() => (catalog?.permissionCatalog ?? []).filter((item) => item.code.toLowerCase().includes(query.toLowerCase())), [catalog, query]);
  return (
    <main className="operations-shell">
      <section className="operations-header"><div><p className="eyebrow">Platform administration</p><h1>Roles &amp; permissions</h1><p className="muted">Registry-backed role descriptions and effective permission previews. Built-in roles are protected.</p></div></section>
      {error && <p className="notice form-error" role="alert">{error}</p>}
      {!catalog ? <section className="card" aria-busy="true"><p>Loading role catalog…</p></section> : <>
        <section className="card"><div className="section-heading"><h2>Platform roles</h2><span>{catalog.platform.length} built-in</span></div><div className="table-wrap"><table><thead><tr><th>Role</th><th>Description</th><th>Effective permissions</th></tr></thead><tbody>{catalog.platform.map((role) => <tr key={role.id}><td><strong>{label(role.name)}</strong></td><td>{role.description}</td><td><div className="permission-tags">{role.permissions.map((permission) => <span className="permission-tag" key={permission}>{label(permission)}</span>)}</div></td></tr>)}</tbody></table></div></section>
        <section className="card"><div className="section-heading"><h2>Organization roles</h2><span>{catalog.organization.length} built-in</span></div><div className="table-wrap"><table><thead><tr><th>Role</th><th>Permissions</th></tr></thead><tbody>{catalog.organization.map((role) => <tr key={role.id}><td><strong>{label(role.name)}</strong></td><td><div className="permission-tags">{role.permissions.map((permission) => <span className="permission-tag" key={permission}>{label(permission)}</span>)}</div></td></tr>)}</tbody></table></div></section>
        <section className="card"><div className="section-heading"><h2>Permission catalog</h2><span>{permissions.length} shown</span></div><label>Search permissions<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="billing, organization, audit…" /></label><div className="permission-catalog">{permissions.map((permission) => <div className="permission-catalog-row" key={`${permission.namespace}:${permission.code}`}><strong>{label(permission.code)}</strong><small>{permission.namespace}</small></div>)}</div></section>
      </>}
    </main>
  );
}
