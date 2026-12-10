import { AuthLayout } from '../shared/AuthLayout';
import { SetPasswordForm } from '../shared/SetPasswordForm';
import { secondaryButtonClass } from '../shared/styling';

/**
 * `/set-password`
 *
 * The activation endpoint an operator's provisioning link points at. An account
 * created by `npm run provision:owner` has no usable password until this is used,
 * which is why the wording says so plainly.
 */
export default async function SetPasswordPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly token?: string | string[] }>;
}): Promise<React.JSX.Element> {
  const params = await searchParams;
  const raw = params.token;
  const token = Array.isArray(raw) ? raw[0] : raw;

  if (token === undefined || token.length === 0) {
    return (
      <AuthLayout
        title="Set your password"
        description="This activation link is incomplete. Ask whoever provisioned your account for a new one."
      >
        <a href="/sign-in" className={secondaryButtonClass}>
          Go to sign in
        </a>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Set your password"
      description="Your account has no password yet. Choose one now to finish activation."
    >
      <SetPasswordForm token={token} />
    </AuthLayout>
  );
}
