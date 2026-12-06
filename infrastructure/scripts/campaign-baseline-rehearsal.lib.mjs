export function migrationNamesFromTreePaths(paths) {
  return [...new Set(paths
    .filter(Boolean)
    .map((p) => p.replace(/^packages\/database\/prisma\/migrations\//, ''))
    .filter((p) => p.endsWith('/migration.sql'))
    .map((p) => p.replace(/\/migration\.sql$/, ''))
    .filter((n) => n && !n.includes('/') && n !== 'migration_lock.toml' && n !== 'README.md')
  )].sort();
}

export function pendingMigrations(baseline, current) {
  const base = new Set(baseline);
  return current.filter((m) => !base.has(m));
}
