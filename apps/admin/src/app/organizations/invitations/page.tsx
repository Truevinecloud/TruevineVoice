'use client';

import Link from 'next/link';
import { InvitationDirectory } from './invitation-directory';

export default function InvitationsPage() {
  return (
    <main className="operations-shell">
      <header className="page-header">
        <div>
          <p className="eyebrow">Platform management</p>
          <h1>Invitation directory</h1>
          <p className="subtitle">Manage secure seven-day customer owner invitations.</p>
        </div>
        <Link className="quiet-button" href="/organizations">
          Organizations
        </Link>
      </header>
      <InvitationDirectory />
    </main>
  );
}
