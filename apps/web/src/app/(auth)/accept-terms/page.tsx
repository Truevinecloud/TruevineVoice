import { AuthLayout } from '../shared/AuthLayout';
import { infoAlertClass, linkClass } from '../shared/styling';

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
    <AuthLayout title="Accept the terms" description="One step before you can use Truevine Voice.">
      <div className="grid gap-5">
        <div className={infoAlertClass}>
          <p>
            By accepting, you agree to our{' '}
            <a href="/legal/terms" target="_blank" rel="noopener noreferrer" className={linkClass}>
              Terms of Service
            </a>{' '}
            and{' '}
            <a href="/legal/privacy" target="_blank" rel="noopener noreferrer" className={linkClass}>
              Privacy Policy
            </a>
            .
          </p>
        </div>

        <AcceptTermsForm version={version} />
      </div>
    </AuthLayout>
  );
}
