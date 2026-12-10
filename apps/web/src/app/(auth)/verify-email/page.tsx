import { Suspense } from 'react';

import { AuthLayout } from '../shared/AuthLayout';
import { infoAlertClass } from '../shared/styling';

import { VerifyEmail } from './VerifyEmail';

/**
 * `/verify-email`
 *
 * Email verification page (FE-002). Reads the token from the URL query
 * parameter and calls the verification API.
 */
export default function VerifyEmailPage(): React.JSX.Element {
  return (
    <AuthLayout title="Verify your email">
      <Suspense fallback={<p className={infoAlertClass}>Verifying your email...</p>}>
        <VerifyEmail />
      </Suspense>
    </AuthLayout>
  );
}
