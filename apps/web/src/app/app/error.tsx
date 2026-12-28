'use client';

import { ErrorState } from './AppUI';

export default function AppError({
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}): React.JSX.Element {
  return <ErrorState reset={reset} />;
}
