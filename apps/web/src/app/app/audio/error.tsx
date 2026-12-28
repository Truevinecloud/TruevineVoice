'use client';

import { ErrorState } from '../AppUI';

export default function AudioError({
  reset,
}: {
  readonly reset: () => void;
}): React.JSX.Element {
  return (
    <ErrorState
      title="Audio Library unavailable"
      message="We could not load your voice messages. Your saved audio is unchanged."
      reset={reset}
    />
  );
}
