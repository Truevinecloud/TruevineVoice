'use client';

import { ErrorState } from '../AppUI';

export default function ContactsError({
  reset,
}: {
  readonly reset: () => void;
}): React.JSX.Element {
  return (
    <ErrorState
      title="Contacts unavailable"
      message="We could not load your contacts. Your saved records are unchanged."
      reset={reset}
    />
  );
}
