'use client';

import { ErrorState } from '../AppUI';

export default function ReportsError({
  reset,
}: {
  readonly reset: () => void;
}): React.JSX.Element {
  return (
    <ErrorState
      title="Reports unavailable"
      message="We could not load reports and call history. Your records are unchanged."
      reset={reset}
    />
  );
}
