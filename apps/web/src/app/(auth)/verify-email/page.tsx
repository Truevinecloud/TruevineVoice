import { Suspense } from 'react';

import { VerifyEmail } from './VerifyEmail';

/**
 * `/verify-email`
 *
 * Email verification page (FE-002). Reads the token from the URL query
 * parameter and calls the verification API.
 */
export default function VerifyEmailPage(): React.JSX.Element {
  return (
    <main className="auth-shell">
      <h1>Verify your email</h1>
      <Suspense fallback={<p>Verifying your email...</p>}>
        <VerifyEmail />
      </Suspense>
    </main>
  );
}
