'use client';

import { ErrorState } from '../AppUI';

export default function CampaignsError({
  reset,
}: {
  readonly reset: () => void;
}): React.JSX.Element {
  return (
    <ErrorState
      title="Campaigns unavailable"
      message="We could not load your campaigns. Your saved drafts are unchanged."
      reset={reset}
    />
  );
}
