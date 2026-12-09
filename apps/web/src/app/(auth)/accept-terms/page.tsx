import { AcceptTermsForm } from './AcceptTermsForm';

/** `/accept-terms` */
export default async function AcceptTermsPage(): Promise<React.JSX.Element> {
  // Fetch current terms version from the API
  let version = '2026-10-01';
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'}/auth/terms`, {
      cache: 'no-store',
    });
    if (response.ok) {
      const data = await response.json();
      version = data.version ?? version;
    }
  } catch {
    // Fall back to hardcoded version
  }

  return (
    <main className="auth-shell">
      <h1>Accept the terms</h1>
      <p className="auth-subtitle">One step before you can use Truevine Voice.</p>

      <div className="notice notice-info">
        <p style={{ margin: 0 }}>
          By accepting, you agree to our <a href="/legal/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a> and <a href="/legal/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
        </p>
      </div>

      <AcceptTermsForm version={version} />
    </main>
  );
}
