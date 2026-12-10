import { AuthLayout } from '../shared/AuthLayout';

import { ForgotPasswordForm } from './ForgotPasswordForm';

/** `/forgot-password` */
export default function ForgotPasswordPage(): React.JSX.Element {
  return (
    <AuthLayout
      title="Reset your password"
      description="Enter the address you sign in with and we will send you a link."
    >
      <ForgotPasswordForm />
    </AuthLayout>
  );
}
