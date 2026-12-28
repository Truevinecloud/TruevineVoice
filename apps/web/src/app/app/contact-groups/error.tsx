'use client';

import { ErrorState } from '../AppUI';

export default function ContactGroupsError({
  reset,
}: {
  readonly reset: () => void;
}): React.JSX.Element {
  return (
    <ErrorState
      title="Contact groups unavailable"
      message="We could not load your contact groups. Your saved groups are unchanged."
      reset={reset}
    />
  );
}
